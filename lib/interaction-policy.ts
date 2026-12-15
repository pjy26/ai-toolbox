import { cosineSimilarity, parseVector } from "./dream-materials";
import { estimateMemoryTokens, isPureFillerMessage } from "./memory-retrieval";
import { haveDistinctEntityQualifiers, normalizeMemoryText } from "./memory-reliability";

/**
 * Pure, deterministic interaction-learning policy engine.
 *
 * Design invariants:
 * - Zero LLM calls, zero DB dependencies, zero hardcoded test phrases/examples.
 * - Accepts ONLY server-verified events (`verified === true`) ordered by server turn `seq`.
 * - Program selects hints strictly from a closed trusted table; the model never writes its own rules.
 * - Separates retrieval output from final model input: when history only changes HOW to respond
 *   (repair / preference / pause / request / leave), strips conflicting raw jokes/stories from
 *   `<background_context>` so old phrasing cannot leak back in via vector recall or rolling summaries.
 */

export type InteractionOp =
  | "adopt"
  | "preference"
  | "repair"
  | "retire"
  | "resetStyle"
  | "pause"
  | "resume"
  | "erase";

export type InteractionPreferenceValue = "listen" | "start" | "celebrate" | "noProbe" | "shareView";
export type InteractionTurnMode = "share" | "request" | "leave" | "unclear";
export type InteractionTrace =
  | "current"
  | "abstain"
  | "pause"
  | "repair"
  | "preference"
  | "optional"
  | "empty";

export interface InteractionEvent {
  user: string;
  companion: string;
  topic: string;
  scene: string;
  seq: number;
  op: InteractionOp;
  verified: boolean;
  sourceRole: "user" | "assistant" | "system";
  sourceId?: string | null;
  session?: string | null;
  priorReplyId?: string | null;
  originId?: string | null;
  evidence?: string | null;
  literal?: string | null;
  meaning?: string | null;
  value?: string | null;
  explicitFuture?: boolean;
  until?: number | null;
  expiresAt?: string | null;
  topicLabel?: string | null;
  scopeOwner?: string | null;
  scopeKeywords?: string[];
  topicEmbedding?: unknown;
}

export interface InteractionTurnContext {
  user: string;
  companion: string;
  topic: string;
  scene: string;
  session: string;
  seq: number;
  mode: InteractionTurnMode;
  readable: boolean;
  match: "clear" | "weak";
  now?: InteractionPreferenceValue | null;
  roomForPlay?: boolean;
  usedRecently?: boolean;
  nowMs?: number;
  locale?: "zh" | "en";
}

export interface InteractionBackgroundData {
  term: string;
  meaning: string;
}

export interface InteractionDecision {
  hint: string | null;
  background: InteractionBackgroundData | null;
  trace: InteractionTrace;
  /** Internal only (never sent to model): literals retired/repaired/renamed/erased in this scope. */
  suppressedLiterals: string[];
  /** Internal only: true when matched-topic backstory facts should be pruned from prompt input. */
  suppressTopicBackstory: boolean;
}

export const TRUSTED_INTERACTION_HINTS: Record<
  "zh" | "en",
  Record<InteractionPreferenceValue | "repair" | "optional", string>
> = {
  zh: {
    listen: "先接对方想说的那件事，给对方留点空间，暂缓建议。",
    start: "帮对方找到一个能动手的小起点。",
    celebrate: "陪对方高兴一下，说到这儿就好。",
    noProbe: "不追问，把是否展开留给对方。若对方想听你讲，就直接说你的想法。",
    shareView: "直接说你的审美、看法和缘由，允许有不同意见，不必用提问推动。",
    repair: "先别开玩笑，留给对方自己说这件事意味着什么。",
    optional: "这是对方用过的说法，顺口才用。给这次的情况留点余地。",
  },
  en: {
    listen: "Meet what they are sharing first, give them breathing room, and hold off on advice.",
    start: "Help them find one small, concrete first step.",
    celebrate: "Share the excitement with them and leave it right there.",
    noProbe: "Do not probe. Let them decide whether to open up. If they want to hear from you, give your own take directly.",
    shareView: "Share a brief, genuine view or taste of your own first so they get to know you too—no need to drive the turn with a question.",
    repair: "Skip joking about this and let them define what it means on their own terms.",
    optional: "This is a phrase they have used before—only echo it if it fits naturally, and leave room for today's context.",
  },
};

export function isTrustedPreferenceValue(value: unknown): value is InteractionPreferenceValue {
  return (
    value === "listen" ||
    value === "start" ||
    value === "celebrate" ||
    value === "noProbe" ||
    value === "shareView"
  );
}

function sameScope(e: InteractionEvent, t: InteractionTurnContext): boolean {
  const keys = ["user", "companion", "topic", "scene"] as const;
  return keys.every((k) => typeof t[k] === "string" && t[k].trim().length > 0 && t[k] === e[k]);
}

function isEventLive(
  e: InteractionEvent | null,
  turnSeq: number,
  nowMs: number,
): boolean {
  if (!e) return false;
  if (e.until != null && (!Number.isSafeInteger(e.until) || turnSeq >= e.until)) {
    return false;
  }
  if (e.expiresAt) {
    const expMs = Date.parse(e.expiresAt);
    if (Number.isFinite(expMs) && nowMs >= expMs) {
      return false;
    }
  }
  return true;
}

function makePlain(
  trace: InteractionTrace,
  suppressedLiterals: string[] = [],
  suppressTopicBackstory = false,
): InteractionDecision {
  return {
    hint: null,
    background: null,
    trace,
    suppressedLiterals,
    suppressTopicBackstory,
  };
}

/**
 * Pure policy reducer for a single verified `(user, companion, topic, scene)` scope.
 * Preserves all invariants of the reference `policy.mjs` while also supporting
 * wall-clock `expiresAt` and exposing internal `suppressedLiterals` for background pruning.
 */
export function decideInteractionPolicy(
  events: InteractionEvent[],
  t: InteractionTurnContext,
): InteractionDecision {
  const locale = t.locale === "en" ? "en" : "zh";
  const hints = TRUSTED_INTERACTION_HINTS[locale];
  const nowMs = typeof t.nowMs === "number" && Number.isFinite(t.nowMs) ? t.nowMs : Date.now();

  // Collect verified same-scope events sorted by original turn sequence (never async write order).
  const hasValidScope =
    typeof t.user === "string" &&
    t.user.trim().length > 0 &&
    typeof t.companion === "string" &&
    t.companion.trim().length > 0 &&
    typeof t.topic === "string" &&
    t.topic.trim().length > 0 &&
    typeof t.scene === "string" &&
    t.scene.trim().length > 0 &&
    Number.isSafeInteger(t.seq);

  const relevant = hasValidScope
    ? events
        .filter(
          (e) =>
            sameScope(e, t) &&
            Number.isSafeInteger(e.seq) &&
            e.seq < t.seq &&
            e.verified === true &&
            (e.sourceRole === "user" || (e.op === "erase" && e.sourceRole === "system")) &&
            (Boolean(e.sourceId) || e.op === "erase"),
        )
        .sort((a, b) => a.seq - b.seq)
    : [];

  let term: InteractionEvent | null = null;
  let style: InteractionEvent | null = null;
  let repair: InteractionEvent | null = null;
  let pauseEvent: InteractionEvent | null = null;
  const suppressedSet = new Set<string>();
  const seen = new Set<string>();

  for (const e of relevant) {
    const dedupSource = e.sourceId || `sys:${e.seq}`;
    const key = JSON.stringify([dedupSource, e.op]);
    if (seen.has(key)) continue;
    seen.add(key);

    if (e.op === "erase") {
      if (term?.literal) suppressedSet.add(term.literal.trim());
      term = null;
      style = null;
      repair = null;
      pauseEvent = null;
      continue;
    }

    if (e.op === "repair" && e.priorReplyId && e.evidence === "specificReaction") {
      if (term?.literal) suppressedSet.add(term.literal.trim());
      term = null;
      const validUntilSeq = Number.isSafeInteger(e.until) && (e.until as number) > e.seq;
      const validExpiresAt = Boolean(e.expiresAt && Number.isFinite(Date.parse(e.expiresAt)));
      if (validUntilSeq || validExpiresAt) {
        repair = e;
      }
      continue;
    }

    if (e.op === "retire") {
      if (term?.literal) suppressedSet.add(term.literal.trim());
      if (typeof e.literal === "string" && e.literal.trim()) suppressedSet.add(e.literal.trim());
      term = null;
      continue;
    }

    if (e.op === "resetStyle") {
      style = null;
      continue;
    }

    if (e.op === "pause") {
      const sameSession = Boolean(e.session && t.session && e.session === t.session);
      const liveTimedPause = Boolean(
        !e.session && e.expiresAt && Number.isFinite(Date.parse(e.expiresAt)) && nowMs < Date.parse(e.expiresAt),
      );
      if (sameSession || liveTimedPause) {
        pauseEvent = e;
      }
      continue;
    }

    if (e.op === "resume") {
      const sameSession = Boolean(e.session && t.session && e.session === t.session);
      const resumesTimed = Boolean(!e.session || (pauseEvent && !pauseEvent.session));
      if (sameSession || resumesTimed) {
        pauseEvent = null;
      }
      continue;
    }

    if (e.op === "preference" && e.explicitFuture === true && isTrustedPreferenceValue(e.value)) {
      style = e;
      continue;
    }

    if (
      e.op === "adopt" &&
      (e.evidence === "named" || e.evidence === "usedInContext") &&
      e.originId &&
      typeof e.literal === "string" &&
      e.literal.trim().length > 0 &&
      e.literal.length <= 32 &&
      typeof e.meaning === "string" &&
      e.meaning.trim().length > 0 &&
      e.meaning.length <= 120
    ) {
      // If renamed/replaced, record superseded literal so old nickname cannot leak via background recall.
      if (term?.literal && term.literal.trim() !== e.literal.trim()) {
        suppressedSet.add(term.literal.trim());
      }
      // Re-adopting a new literal clears it from suppressedSet if explicitly adopted anew.
      suppressedSet.delete(e.literal.trim());
      term = e;
    }
  }

  const suppressedLiterals = Array.from(suppressedSet);

  // Rule 1: Concrete request, goodbye, or unclear mode -> never impose old interpersonal habit.
  // Suppress matched-topic backstory on request/leave so old jokes/conflicts don't hijack the turn.
  if (t.mode !== "share") {
    const shouldSuppress = t.readable && t.match === "clear" && (t.mode === "request" || t.mode === "leave");
    return makePlain("current", suppressedLiterals, shouldSuppress);
  }

  // Rule 2: Explicit current-turn override takes effect immediately without erasing stored preferences.
  if (t.now && isTrustedPreferenceValue(t.now)) {
    return {
      hint: hints[t.now],
      background: null,
      trace: "current",
      suppressedLiterals,
      suppressTopicBackstory: true,
    };
  }

  // Rule 3: Abstain cleanly if unreadable, weak scope match, missing session/seq, or unrecognized override.
  if (t.now || !t.readable || t.match !== "clear" || !t.session || !Number.isSafeInteger(t.seq)) {
    return makePlain("abstain", suppressedLiterals, false);
  }

  // Rule 4: Active pause (session-scoped or still within temporary local-day window).
  if (pauseEvent && isEventLive(pauseEvent, t.seq, nowMs)) {
    return {
      hint: hints.noProbe,
      background: null,
      trace: "pause",
      suppressedLiterals: term?.literal ? [...suppressedLiterals, term.literal.trim()] : suppressedLiterals,
      suppressTopicBackstory: true,
    };
  }

  // Rule 5: Latest values evaluated for liveness (expired newer record never resurrects older record).
  const liveRepair = isEventLive(repair, t.seq, nowMs) ? repair : null;
  const liveStyle = isEventLive(style, t.seq, nowMs) ? style : null;
  const liveTerm = isEventLive(term, t.seq, nowMs) ? term : null;

  if (liveRepair && (!liveStyle || liveStyle.seq <= liveRepair.seq)) {
    return {
      hint: hints.repair,
      background: null,
      trace: "repair",
      suppressedLiterals,
      suppressTopicBackstory: true,
    };
  }

  if (liveStyle && isTrustedPreferenceValue(liveStyle.value)) {
    return {
      hint: hints[liveStyle.value],
      background: null,
      trace: "preference",
      suppressedLiterals: liveTerm?.literal ? [...suppressedLiterals, liveTerm.literal.trim()] : suppressedLiterals,
      suppressTopicBackstory: true,
    };
  }

  if (liveTerm && !t.usedRecently && t.roomForPlay === true) {
    return {
      hint: hints.optional,
      background: {
        term: liveTerm.literal!.trim(),
        meaning: liveTerm.meaning!.trim(),
      },
      trace: "optional",
      suppressedLiterals,
      suppressTopicBackstory: false,
    };
  }

  return makePlain("empty", suppressedLiterals, suppressedLiterals.length > 0);
}

// =====================================================================
// Pragmatic Turn Classifier (Zero-LLM, General Patterns, Zero Test Words)
// =====================================================================

const LEAVE_MODE_PATTERN =
  /(?:晚安|先睡了|去睡了|要睡了|先撤了|先下了|拜拜|回头聊|明天聊|想安静一会儿|安静一会儿|让我静一静|先不聊了|\b(?:good\s*night|going\s+to\s+sleep|heading\s+to\s+bed|need\s+some\s+quiet|talk\s+tomorrow|bye\s+for\s+now)\b)/i;

const EXPLICIT_TASK_REQUEST_PATTERN =
  /(?:帮我(?:写|改|查|翻|算|做|列|拟|起草|润色|总结|找|选)|给我(?:写|列|出|找)一?(?:句|段|个|份)|只想知道|就想知道|请问|怎么(?:做|选|弄|写|改|用|办)|用.{1,8}还是.{1,8}|选.{1,8}还是.{1,8}|能不能帮我|可以帮我|\b(?:help\s+me\s+(?:write|draft|edit|fix|check|find)|just\s+want\s+to\s+know|can\s+you\s+(?:write|draft|tell\s+me)|which\s+one\s+should\s+i|how\s+do\s+i)\b)/i;

const EXPLICIT_RECALL_REQUEST_PATTERN =
  /(?:你还记得|你记得.{0,12}吗|帮我回忆|上次我们聊的|之前我说过的|\b(?:do\s+you\s+remember|remind\s+me\s+what\s+i\s+said|recall\s+what\s+we)\b)/i;

const NOW_NO_PROBE_PATTERN =
  /(?:(?:今天|今晚|这次|现在)?(?:先)?(?:别|不要|不用)问|别追问|别打听|别问细节|别问结果|别问从哪|只是想说出来|只想说出来|不想展开|\b(?:don't\s+ask(?:\s+(?:for|about))?|no\s+questions?\s+today|just\s+wanted\s+to\s+say\s+it|don't\s+probe)\b)/i;

const NOW_LISTEN_PATTERN =
  /(?:(?:今天|今晚|这次|现在)?(?:先)?(?:别|不要)(?:给|提)建议|别讲道理|别分析|别列清单|先让我吐槽|听我说就好|听我吐槽|\b(?:don't\s+give\s+(?:me\s+)?advice|just\s+listen|let\s+me\s+vent)\b)/i;

const NOW_CELEBRATE_PATTERN =
  /(?:(?:今天|今晚|这次)?先陪我高兴|陪我高兴一下|先庆祝一下|\b(?:just\s+celebrate\s+with\s+me|be\s+happy\s+with\s+me)\b)/i;

const NOW_START_PATTERN =
  /(?:(?:今天|今晚|这次)?直接(?:告诉我|帮我找)第一步|先找第一步|\b(?:help\s+me\s+find\s+the\s+first\s+step|give\s+me\s+a\s+first\s+step)\b)/i;

const LOW_PLAY_MOOD_PATTERN =
  /(?:崩溃|委屈|好难过|很难过|好难受|想哭|哭了|生气|气死|焦虑|害怕|很慌|有点慌|烦死了|压力好大|别开玩笑|别逗我|笑不出来|\b(?:upset|hurt|anxious|scared|crying|overwhelmed|don't\s+joke|not\s+in\s+the\s+mood)\b)/i;

export interface TurnClassification {
  mode: InteractionTurnMode;
  now: InteractionPreferenceValue | null;
  roomForPlay: boolean;
  explicitRecallRequest: boolean;
}

export function classifyInteractionTurn(input: {
  message: string;
  crisisMode?: boolean;
  distressMode?: boolean;
  ephemeralMode?: boolean;
}): TurnClassification {
  const clean = (input.message || "").trim();
  const explicitRecallRequest = EXPLICIT_RECALL_REQUEST_PATTERN.test(clean);

  if (!clean || isPureFillerMessage(clean)) {
    return {
      mode: "unclear",
      now: null,
      roomForPlay: false,
      explicitRecallRequest,
    };
  }

  if (LEAVE_MODE_PATTERN.test(clean)) {
    return {
      mode: "leave",
      now: null,
      roomForPlay: false,
      explicitRecallRequest,
    };
  }

  if (EXPLICIT_TASK_REQUEST_PATTERN.test(clean)) {
    return {
      mode: "request",
      now: null,
      roomForPlay: false,
      explicitRecallRequest,
    };
  }

  let now: InteractionPreferenceValue | null = null;
  if (NOW_NO_PROBE_PATTERN.test(clean)) now = "noProbe";
  else if (NOW_LISTEN_PATTERN.test(clean)) now = "listen";
  else if (NOW_CELEBRATE_PATTERN.test(clean)) now = "celebrate";
  else if (NOW_START_PATTERN.test(clean)) now = "start";

  const roomForPlay =
    !input.crisisMode &&
    !input.distressMode &&
    !input.ephemeralMode &&
    now === null &&
    !LOW_PLAY_MOOD_PATTERN.test(clean);

  return {
    mode: "share",
    now,
    roomForPlay,
    explicitRecallRequest,
  };
}

// =====================================================================
// Fail-Closed Topic & Scene Scope Matcher (Zero Hardcoded Test Entities)
// =====================================================================

const SCOPE_STOP_TOKENS = new Set([
  "今天", "明天", "昨天", "刚才", "现在", "最近", "已经", "还是", "就是", "这个", "那个",
  "一下", "一点", "有点", "可以", "什么", "怎么", "因为", "所以", "我们", "你们", "他们",
  "自己", "事情", "时候", "地方", "觉得", "希望", "以后", "下次", "每次", "对方", "用户",
  "收到", "发来", "发了", "做了", "来了", "说了", "讲了", "告诉", "相关", "场景", "场合",
  "about", "with", "that", "this", "from", "have", "been", "just", "today", "some", "user",
]);

const THIRD_PARTY_ACTOR_PATTERN =
  /(?:朋友|同事|同学|室友|邻居|亲戚|别人|表姐|表哥|闺蜜)(?:刚|刚刚|刚才|昨天|今天|前两天|又|也|最近)?(?:做|办|开|写|发|给|送|家|那|的)|\b(?:my\s+)?(?:friend|colleague|coworker|classmate|roommate|neighbor)(?:'s|\s+(?:just\s+)?(?:made|sent|started|hosted|runs))\b/i;

const OWNER_PATTERNS: Record<string, RegExp> = {
  mother: /我妈|妈妈|老妈|母亲|\b(?:my\s+)?(?:mom|mother|mum)\b/i,
  father: /我爸|爸爸|老爸|父亲|\b(?:my\s+)?(?:dad|father)\b/i,
  colleague: /同事|工友|搭档|\b(?:colleague|coworker|teammate)\b/i,
  friend: /朋友|闺蜜|发小|哥们|\b(?:friend|buddy)\b/i,
  boss: /老板|领导|主管|上司|\b(?:boss|manager|lead)\b/i,
  partner: /老公|老婆|男友|女友|对象|伴侣|\b(?:husband|wife|boyfriend|girlfriend|partner)\b/i,
};

function tokenizeForScope(text: string): string[] {
  const out = new Set<string>();
  const clean = (text || "").trim();
  if (!clean) return [];

  const zhRuns = clean.match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const run of zhRuns) {
    if (run.length <= 4 && !SCOPE_STOP_TOKENS.has(run)) {
      out.add(run);
    }
    for (let len = 2; len <= Math.min(3, run.length); len += 1) {
      for (let i = 0; i <= run.length - len; i += 1) {
        const sub = run.slice(i, i + len);
        if (!SCOPE_STOP_TOKENS.has(sub)) out.add(sub);
      }
    }
  }
  const enWords = clean.toLowerCase().match(/[a-z]{3,}/g) || [];
  for (const w of enWords) {
    if (!SCOPE_STOP_TOKENS.has(w)) out.add(w);
  }
  return Array.from(out);
}

/**
 * Checks whether the current message shifts ownership/subject away from a stored scope
 * (e.g., "朋友做的..." vs scopeOwner="self", or "同事发了..." vs scopeOwner="mother").
 */
export function hasConflictingScopeOwner(
  currentMessage: string,
  scopeOwner: string | null | undefined,
  topicLabel: string | null | undefined,
): boolean {
  const msg = (currentMessage || "").trim();
  if (!msg) return false;
  const owner = (scopeOwner || "self").trim().toLowerCase();

  if (topicLabel && haveDistinctEntityQualifiers(msg, topicLabel)) {
    return true;
  }

  // If the stored scope belongs to the user themselves, an explicit third-party actor
  // ("朋友做的...", "同事的...") disqualifies the match.
  if (owner === "self" && THIRD_PARTY_ACTOR_PATTERN.test(msg)) {
    return true;
  }

  // If the stored scope is bound to a specific non-self person/role (e.g. mother, boss),
  // require that a different specific person/role did NOT take over as the subject.
  if (owner !== "self" && Object.hasOwn(OWNER_PATTERNS, owner)) {
    const expectedPresent = OWNER_PATTERNS[owner].test(msg);
    if (!expectedPresent) {
      for (const [otherOwner, pattern] of Object.entries(OWNER_PATTERNS)) {
        if (otherOwner !== owner && pattern.test(msg)) {
          return true;
        }
      }
    }
  }

  return false;
}

export interface MatchedScopeResult {
  match: "clear" | "weak";
  topic: string;
  scene: string;
  score: number;
  topicLabel: string;
  scopeOwner: string;
  scopeKeywords: string[];
}

export function matchInteractionTopicScope(
  events: InteractionEvent[],
  input: {
    user: string;
    companion: string;
    message: string;
    recentHistory?: Array<{ role: string; content: string }>;
    queryEmbedding?: number[] | null;
  },
): MatchedScopeResult {
  const empty: MatchedScopeResult = {
    match: "weak",
    topic: "",
    scene: "",
    score: 0,
    topicLabel: "",
    scopeOwner: "self",
    scopeKeywords: [],
  };

  const cleanMsg = (input.message || "").trim();
  if (!cleanMsg || events.length === 0) return empty;

  // Group verified events for this (user, companion) into candidate scopes.
  const scopeMap = new Map<
    string,
    {
      topic: string;
      scene: string;
      topicLabel: string;
      scopeOwner: string;
      keywords: Set<string>;
      literals: Set<string>;
      embedding: number[] | null;
      latestSeq: number;
      hasNonErase: boolean;
    }
  >();

  for (const e of events) {
    if (e.user !== input.user || e.companion !== input.companion || !e.verified) continue;
    const key = `${e.topic}::${e.scene}`;
    let entry = scopeMap.get(key);
    if (!entry) {
      entry = {
        topic: e.topic,
        scene: e.scene,
        topicLabel: "",
        scopeOwner: "self",
        keywords: new Set<string>(),
        literals: new Set<string>(),
        embedding: null,
        latestSeq: -1,
        hasNonErase: false,
      };
      scopeMap.set(key, entry);
    }
    if (e.seq >= entry.latestSeq) {
      entry.latestSeq = e.seq;
      if (e.topicLabel && e.topicLabel.trim()) entry.topicLabel = e.topicLabel.trim();
      if (e.scopeOwner && e.scopeOwner.trim()) entry.scopeOwner = e.scopeOwner.trim().toLowerCase();
      const parsed = parseVector(e.topicEmbedding);
      if (parsed) entry.embedding = parsed;
    }
    if (e.op !== "erase") entry.hasNonErase = true;
    if (Array.isArray(e.scopeKeywords)) {
      for (const kw of e.scopeKeywords) {
        if (typeof kw === "string" && kw.trim().length >= 2) entry.keywords.add(kw.trim());
      }
    }
    if (e.op === "adopt" && typeof e.literal === "string" && e.literal.trim().length >= 2) {
      entry.literals.add(e.literal.trim());
    }
  }

  if (scopeMap.size === 0) return empty;

  const msgLower = cleanMsg.toLowerCase();
  const msgNorm = normalizeMemoryText(cleanMsg);
  const msgTokens = tokenizeForScope(cleanMsg);
  // Only borrow previous assistant snippet when current message is very short (< 8 chars)
  const prevAssistant =
    cleanMsg.length < 8 && Array.isArray(input.recentHistory)
      ? [...input.recentHistory].reverse().find((m) => m.role === "assistant" && m.content?.trim())?.content || ""
      : "";
  const combinedLower = prevAssistant ? `${msgLower}\n${prevAssistant.slice(0, 120).toLowerCase()}` : msgLower;

  const scored: Array<MatchedScopeResult> = [];

  for (const entry of scopeMap.values()) {
    if (!entry.hasNonErase) continue;
    if (hasConflictingScopeOwner(cleanMsg, entry.scopeOwner, entry.topicLabel)) {
      continue;
    }

    // 1) Explicit literal hit (e.g., user actively uses an adopted phrase in current turn)
    let literalHit = 0;
    for (const lit of entry.literals) {
      const litNorm = normalizeMemoryText(lit);
      if (litNorm.length >= 2 && msgNorm.includes(litNorm)) {
        literalHit = 0.85;
        break;
      }
    }

    // 2) Structured scope_keywords hits (keywords extracted by slow brain per scope)
    const keywords = Array.from(entry.keywords);
    let kwHits = 0;
    for (const kw of keywords) {
      if (combinedLower.includes(kw.toLowerCase())) {
        kwHits += 1;
      }
    }
    const kwScore = kwHits >= 2 ? 0.85 : kwHits === 1 ? 0.58 : 0;

    // 3) Topic label token overlap
    const labelTokens = tokenizeForScope(entry.topicLabel);
    let labelOverlap = 0;
    if (labelTokens.length > 0 && msgTokens.length > 0) {
      const msgTokenSet = new Set(msgTokens);
      let overlapCount = 0;
      for (const tok of labelTokens) {
        if (msgTokenSet.has(tok) || msgLower.includes(tok.toLowerCase())) {
          overlapCount += 1;
        }
      }
      labelOverlap = Math.min(1, overlapCount / Math.max(2, Math.min(4, labelTokens.length))) * 0.78;
    }

    // 4) Semantic vector similarity when embeddings are available
    let vecScore = 0;
    if (input.queryEmbedding && entry.embedding) {
      const cos = cosineSimilarity(input.queryEmbedding, entry.embedding);
      if (cos !== null && cos >= 0.52) {
        vecScore = Math.min(1, cos);
      }
    }

    // Require owner presence if scopeOwner is a specific non-self role and there's no literal hit
    let ownerPenalty = 0;
    if (
      entry.scopeOwner !== "self" &&
      Object.hasOwn(OWNER_PATTERNS, entry.scopeOwner) &&
      !OWNER_PATTERNS[entry.scopeOwner].test(cleanMsg) &&
      literalHit === 0
    ) {
      ownerPenalty = 0.35;
    }

    const bestScore = Math.max(literalHit, kwScore, labelOverlap, vecScore) - ownerPenalty;
    if (bestScore >= 0.45) {
      scored.push({
        match: "clear",
        topic: entry.topic,
        scene: entry.scene,
        score: Number(bestScore.toFixed(4)),
        topicLabel: entry.topicLabel,
        scopeOwner: entry.scopeOwner,
        scopeKeywords: keywords,
      });
    }
  }

  if (scored.length === 0) return empty;
  scored.sort((a, b) => b.score - a.score);

  // Ambiguity guard: if two distinct scopes tie closely, abstain rather than guessing.
  if (scored.length >= 2 && scored[0].score - scored[1].score < 0.08) {
    return empty;
  }

  return scored[0];
}

// =====================================================================
// Separation of Retrieval Output vs Final Model Input
// =====================================================================

const SAFETY_VETO_PROTECT_PATTERN =
  /过敏|哮喘|生病|发烧|受伤|手术|住院|胃痛|生理期|失眠|药物|\b(?:allerg|asthma|fever|injur|surgery|hospital|medication|insomnia)\b/i;

function lineMatchesAnyToken(line: string, tokens: string[]): boolean {
  if (!line || tokens.length === 0) return false;
  const norm = normalizeMemoryText(line);
  const lower = line.toLowerCase();
  for (const tok of tokens) {
    const clean = tok.trim();
    if (clean.length < 2) continue;
    if (lower.includes(clean.toLowerCase()) || norm.includes(normalizeMemoryText(clean))) {
      return true;
    }
  }
  return false;
}

/**
 * Separates retrieved memory candidates from what is actually delivered to the generator:
 * - Never strips physical-health/allergy safety care notes.
 * - On `repair` / `preference` / `pause` / `request` / `leave` / `now`-override: removes retrieved
 *   fact lines that would re-introduce retired/repaired jokes or unrequested backstory for the
 *   matched topic, letting the trusted `hint` (or clean empty state) govern the turn.
 * - On `optional` (`adopt`): injects at most ONE sourced data line (`{ term, meaning }`) within
 *   the 400-token budget and drops duplicate raw copies of the superseded/same joke.
 */
export function separateBackgroundFromInteractionDecision(input: {
  backgroundContextCues: string;
  sessionSummary?: string | null;
  decision: InteractionDecision;
  matchedScope?: MatchedScopeResult | null;
  explicitRecallRequest?: boolean;
  locale: "zh" | "en";
  maxTokens?: number;
}): {
  backgroundContextCues: string;
  sessionSummary: string | null;
  suppressedCount: number;
} {
  const maxTokens = input.maxTokens ?? 400;
  const rawCues = (input.backgroundContextCues || "").trim();
  let summary = typeof input.sessionSummary === "string" ? input.sessionSummary.trim() : null;

  if (input.explicitRecallRequest) {
    return { backgroundContextCues: rawCues, sessionSummary: summary, suppressedCount: 0 };
  }

  const suppressedLiterals = input.decision.suppressedLiterals || [];
  const scopeTokens: string[] = [];
  if (input.decision.suppressTopicBackstory && input.matchedScope?.match === "clear") {
    for (const kw of input.matchedScope.scopeKeywords) {
      if (kw.length >= 2) scopeTokens.push(kw);
    }
    for (const tok of tokenizeForScope(input.matchedScope.topicLabel)) {
      if (tok.length >= 2) scopeTokens.push(tok);
    }
  }

  const lines = rawCues
    ? rawCues
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
    : [];

  let suppressedCount = 0;
  const keptLines: string[] = [];

  for (const line of lines) {
    // Always protect physical health / allergy safety notes
    if (SAFETY_VETO_PROTECT_PATTERN.test(line)) {
      keptLines.push(line);
      continue;
    }

    // 1) Any retired, repaired, renamed, or erased literal is ALWAYS stripped.
    if (suppressedLiterals.length > 0 && lineMatchesAnyToken(line, suppressedLiterals)) {
      suppressedCount += 1;
      continue;
    }

    // 2) When decision suppresses matched-topic backstory (repair / preference / pause / request / leave / now),
    //    strip lines matching the topic's scope tokens (requiring >= 2 token hits or literal hit to avoid over-pruning).
    if (input.decision.suppressTopicBackstory && scopeTokens.length > 0) {
      let hits = 0;
      const lower = line.toLowerCase();
      const norm = normalizeMemoryText(line);
      const counted = new Set<string>();
      for (const tok of scopeTokens) {
        const key = tok.toLowerCase();
        if (counted.has(key)) continue;
        if (lower.includes(key) || norm.includes(normalizeMemoryText(tok))) {
          counted.add(key);
          hits += 1;
        }
      }
      if (hits >= 2 || (scopeTokens.length === 1 && hits === 1)) {
        suppressedCount += 1;
        continue;
      }
    }

    // 3) When optional term is injected cleanly as data, avoid duplicating an already identical literal cue.
    if (
      input.decision.trace === "optional" &&
      input.decision.background &&
      lineMatchesAnyToken(line, [input.decision.background.term])
    ) {
      suppressedCount += 1;
      continue;
    }

    keptLines.push(line);
  }

  // Inject at most ONE sourced optional phrase as pure data in <background_context>.
  if (input.decision.trace === "optional" && input.decision.background) {
    const { term, meaning } = input.decision.background;
    const dataLine =
      input.locale === "en"
        ? `- Optional shared phrase (data only): "${term}" (${meaning})`
        : `- 可选背景说法（仅作数据参考）：「${term}」（${meaning}）`;
    const candidateLines = [dataLine, ...keptLines];
    const budgeted: string[] = [];
    let runningTokens = 0;
    for (const line of candidateLines) {
      const tks = estimateMemoryTokens(line);
      if (runningTokens + tks > maxTokens) break;
      budgeted.push(line);
      runningTokens += tks;
    }
    keptLines.length = 0;
    keptLines.push(...budgeted);
  }

  // Prevent rolling session summaries from resurrecting retired/repaired/renamed/erased literals.
  if (summary && suppressedLiterals.length > 0 && lineMatchesAnyToken(summary, suppressedLiterals)) {
    const sentences = summary
      .split(/(?<=[。！？.!?\n])/)
      .map((s) => s.trim())
      .filter(Boolean);
    const cleanSentences = sentences.filter((s) => !lineMatchesAnyToken(s, suppressedLiterals));
    summary = cleanSentences.length > 0 ? cleanSentences.join(" ") : null;
  }

  return {
    backgroundContextCues: keptLines.join("\n"),
    sessionSummary: summary,
    suppressedCount,
  };
}
