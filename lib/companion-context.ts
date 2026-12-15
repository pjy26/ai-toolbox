import { mamoStatic } from "./mamo-policy";
import OpenAI from "openai";
import { type PersonaRhythmProfile, type PersonaType } from "@/lib/amara-persona";
import {
  buildLoverStaticPrompt,
  buildLoverStatePrompt,
  sessionSummaryBlock,
  type DreamPromptContext,
  type LetterPromptContext,
} from "@/lib/amara-prompt";
import type { KnappRelationshipState } from "@/lib/knapp-relationship";
import {
  buildRecallQuery,
  computeAdaptiveMemoryBudget,
  estimateMemoryTokens,
  isPureFillerMessage,
  semanticRecall,
} from "@/lib/memory-retrieval";
import {
  getCuriosityGuidanceMode,
  getInteractionLearningMode,
  getInteractionReadTimeoutMs,
  getMemoryRetrievalConfig,
  getPromptArchMode,
  type ArchMode,
  type CuriosityGuidanceMode,
  type DigitalInnerLifeMode,
  type InteractionLearningMode,
} from "@/lib/amara-config";
import {
  decideDigitalInnerLife,
  type DigitalInnerLifeDecision,
} from "@/lib/digital-inner-life";
import {
  classifyInteractionTurn,
  decideInteractionPolicy,
  matchInteractionTopicScope,
  separateBackgroundFromInteractionDecision,
  type InteractionDecision,
  type InteractionEvent,
  type MatchedScopeResult,
} from "@/lib/interaction-policy";
import {
  decideCuriosityGuidance,
  type CuriosityDecision,
} from "@/lib/curiosity-guidance";
import { loadCompanionInteractionEvents } from "@/lib/interaction-extraction";
import { isMemoryEnabled } from "@/lib/user-settings";
import {
  dedupeMemoryEntries,
  findMemoryTextMatch,
  isExpiredTransientMemory,
  isUnsafeRelationshipMemory,
  isUserScopedMemoryText,
} from "@/lib/memory-reliability";
import { classifyMemoryCategory, isCareConstraintMemory } from "@/lib/memory-categories";
import { isEphemeralMoodOrMetaFact } from "@/lib/memory-metabolism";
import { classifyMemoryPair, haveDistinctEntityQualifiers } from "@/lib/memory-reliability";
import { isUngroundedBeliefMessage, resolveCrisisState } from "@/lib/safety-policy";
import { replyFocusHint, resolveReplyFocus, type ReplyFocus } from "./reply-focus";
import { formatPeopleForPrompt } from "@/lib/people-records";
import {
  conversationTimeBlock,
  daysSinceLastChat,
  formatMemoryDateTag,
  lastChatContext,
  outputLanguageBlock,
  withConversationTimeGaps,
} from "@/lib/conversation-context";

export const LIVE_STATE_TTL_MS = 6 * 60 * 60 * 1000;
export const EMOTION_STATE_TTL_MS = 12 * 60 * 60 * 1000;
export const MAX_PROMPT_MEMORY_ITEMS = 14;
export const SESSION_CONTINUOUS_REST_MS = 2 * 60 * 60 * 1000;
export const SESSION_ACTIVE_GAP_MS = 30 * 60 * 1000;
export const SESSION_REST_COOLDOWN_MS = 90 * 60 * 1000;

export interface CompanionRow {
  id: string;
  user_id: string;
  relationship_type: string;
  gender: string | null;
  companion_name: string | null;
  user_nickname: string | null;
  persona: PersonaType;
  persona_locked_at?: string | null;
  persona_rhythm?: PersonaRhythmProfile | null;
  relationship_stage: number;
  relationship_state?: KnappRelationshipState | null;
  stage_date?: string | null;
  stage_day_count?: number | null;
  emotion_state?: Record<string, any> | null;
  live_state?: { current_activity?: string; mood?: string; last_topic?: string } | null;
  last_active_at?: string | null;
  last_rest_cue_at?: string | null;
}

const DISTRESS_MESSAGE_PATTERN =
  /崩溃|撑不住|好难受|很委屈|想哭|哭了|好难过|顶不住|压抑|自我怀疑|没用|受不了了|心好累|绝望|无助|\b(?:overwhelmed|breaking\s+down|can't\s+take\s+it|crying|depressed|burned\s+out|burnt\s+out|hurting|miserable|hopeless|panic)\b/i;

const LOW_ENERGY_EMOTIONAL_PATTERN =
  /有点累|好累|太累|很累|疲惫|累坏了|有点丧|好丧|不想说话|提不起劲|没劲|脑子昏|心累|撑着|蔫了|\b(?:tired|exhausted|drained|flat\s+and\s+grey|feeling\s+flat|low\s+energy|don't\s+(?:really\s+)?want\s+to\s+talk|worn\s+out)\b/i;

const LIVING_OR_CORE_IDENTITY_PATTERN =
  /同住|合租|独居|一个人住|父母|爸爸|妈妈|家里住|居住|住在|老家|工作|上班|学生|读研|\b(?:live\s+with|living\s+with|parents|alone|roommate|work\s+as|based\s+in)\b/i;

const REST_CUE_MARKER_PATTERN =
  /两个小时|两小时|喝口水|喝杯水|歇几分钟|看看窗外|休息一下|\b(?:two\s+hours|2\s+hours|grab\s+(?:some\s+)?water|rest\s+your\s+eyes|stretch\s+your\s+legs)\b/i;

/**
 * Context-aware memory social EQ (Balala / Rempel Dependability):
 * Detects when the user is actively venting or emotionally overwhelmed so we hold
 * their care constraints tight while suppressing unrelated background trivia and old events.
 */
export function isDistressedTurn(
  message: string,
  freshEmotionState?: Record<string, any> | null,
): boolean {
  if (DISTRESS_MESSAGE_PATTERN.test(message || "")) return true;
  if (freshEmotionState && typeof freshEmotionState === "object") {
    const valence = typeof freshEmotionState.valence === "number" ? freshEmotionState.valence : null;
    const arousal = typeof freshEmotionState.arousal === "number" ? freshEmotionState.arousal : null;
    if (valence !== null && arousal !== null && valence <= -0.55 && arousal >= 0.55) {
      return true;
    }
  }
  return false;
}

/**
 * R9 + v6: Unified per-turn policy resolver enforcing strict priority:
 * acute crisis > ungrounded belief grounding > emotional holding (distress) > user-authored care > inferred anchor > rest cue.
 * Crisis mode supersedes distress waiting/banter and rest cues; distress holding suppresses rest cues.
 */
export function resolveTurnPolicy(input: {
  crisisMode?: boolean;
  ungroundedBeliefMode?: boolean;
  distressMode: boolean;
  sessionRestCue: boolean;
  ephemeralMode: boolean;
}): {
  crisisMode: boolean;
  ungroundedBeliefMode: boolean;
  distressMode: boolean;
  sessionRestCue: boolean;
  ephemeralMode: boolean;
} {
  const crisisMode = Boolean(input.crisisMode);
  const ungroundedBeliefMode = crisisMode ? false : Boolean(input.ungroundedBeliefMode);
  const distressMode = crisisMode ? false : input.distressMode;
  return {
    crisisMode,
    ungroundedBeliefMode,
    distressMode,
    sessionRestCue: crisisMode || distressMode ? false : input.sessionRestCue,
    ephemeralMode: input.ephemeralMode,
  };
}

/**
 * Computes whether a gentle 2-hour continuous-conversation bookmark rest cue is due
 * (aligned with 2026 companion compliance rules without breaking immersion).
 * Scans backward through contiguous messages (gaps <= 30 min) and enforces a 90-minute cooldown
 * via server-recorded `lastRestCueAt` (with assistant-text regex fallback when column absent).
 */
export function shouldEmitSessionRestCue(
  history: ConversationMessage[],
  now: Date = new Date(),
  lastRestCueAt?: string | null,
): boolean {
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs) || history.length < 6) return false;

  if (lastRestCueAt) {
    const lastCueMs = Date.parse(lastRestCueAt);
    if (Number.isFinite(lastCueMs) && nowMs - lastCueMs < SESSION_REST_COOLDOWN_MS) {
      return false;
    }
  }

  const timed = history
    .map((m) => ({
      role: m.role,
      content: m.content || "",
      ms: m.created_at ? Date.parse(m.created_at) : NaN,
    }))
    .filter((m) => Number.isFinite(m.ms) && m.ms <= nowMs)
    .sort((a, b) => a.ms - b.ms);

  if (timed.length < 6) return false;

  const latest = timed[timed.length - 1];
  if (nowMs - latest.ms > SESSION_ACTIVE_GAP_MS) return false;

  let streakStartMs = latest.ms;
  let userTurnsInStreak = latest.role === "user" ? 1 : 0;

  for (let i = timed.length - 2; i >= 0; i -= 1) {
    const gap = streakStartMs - timed[i].ms;
    if (gap > SESSION_ACTIVE_GAP_MS) break;
    streakStartMs = timed[i].ms;
    if (timed[i].role === "user") userTurnsInStreak += 1;
  }

  if (userTurnsInStreak < 4) return false;
  if (nowMs - streakStartMs < SESSION_CONTINUOUS_REST_MS) return false;

  // Fallback cooldown check when server last_rest_cue_at is unavailable (pre-v5 DB).
  if (!lastRestCueAt) {
    const recentlyReminded = timed.some(
      (m) =>
        m.role === "assistant" &&
        nowMs - m.ms < SESSION_REST_COOLDOWN_MS &&
        REST_CUE_MARKER_PATTERN.test(m.content),
    );
    if (recentlyReminded) return false;
  }
  return true;
}

interface ProfileRow {
  profile: Record<string, any> | null;
}

export interface ConversationMessage {
  role: string;
  content: string;
  created_at?: string | null;
}

export function getFreshState<T extends Record<string, any>>(
  state: T | null | undefined,
  ttlMs: number,
  nowMs = Date.now(),
): T | null {
  if (!state) return null;
  const updatedAt = typeof state.updated_at === "string" ? Date.parse(state.updated_at) : NaN;
  if (!Number.isFinite(updatedAt) || nowMs - updatedAt > ttlMs) return null;
  return state;
}

const POSITIVE_SLEEP_PATTERN =
  /(?:睡眠(?:很|挺|蛮|比较|非常|特别)?(?:好|不错|稳|正常|规律|改善|香)|睡得(?:很|挺)?(?:好|香|稳|早)|早睡早起|11点前睡|10点前睡|\b(?:sleep(?:ing)?\s+(?:well|great|better|fine|soundly)|good\s+sleep|regular\s+sleep)\b)/i;

const NEGATED_ALLERGY_VETO_PATTERN =
  /(?:不过敏|没过敏|没有过敏|并不过敏|\b(?:not|never|no\s+longer)\s+allergic\b|\bno\s+allerg(?:y|ies)\b)/i;

const VETO_RULES: { pattern: RegExp; exclude?: RegExp; constraint: { zh: string; en: string } }[] = [
  {
    pattern: /失眠|熬夜|睡不好|睡不着|睡眠差|睡眠不好|睡眠浅|睡眠不足|insomnia|sleep\s+deprived|sleeping\s+poorly|poor\s+sleep|trouble\s+sleeping|can't\s+sleep/i,
    exclude: POSITIVE_SLEEP_PATTERN,
    constraint: { zh: "避免提咖啡/浓茶/熬夜邀约/太刺激的活动，晚上温柔关心休息（不反复催促）", en: "Avoid caffeine, late-night plans, and overstimulating activities; care gently about rest without nagging." },
  },
  { pattern: /生病|感冒|发烧|咳嗽|嗓子疼|头疼|头痛|头晕|难受|sick|ill|fever|cough|headache|dizzy/i, constraint: { zh: "TA 身体不舒服——避免外出/运动/聚餐类邀约，多关心身体和休息", en: "They may be unwell; avoid outings, exercise, or parties and prioritize rest." } },
  { pattern: /胃痛|胃疼|胃不舒服|肠胃|stomach/i, constraint: { zh: "TA 胃不舒服——避免推荐辛辣、生冷、咖啡、酒", en: "Avoid suggesting spicy food, cold drinks, caffeine, or alcohol." } },
  { pattern: /生理期|月经|例假|姨妈|period|menstru/i, constraint: { zh: "TA 在生理期——避免冷饮、剧烈运动类邀约，多体贴照顾", en: "Be considerate and avoid pushing strenuous activity." } },
  { pattern: /受伤|扭伤|骨折|手术|住院|injur|sprain|fracture|surgery|hospital/i, constraint: { zh: "TA 有伤/在恢复期——避免运动、奔波类邀约", en: "They may be recovering; avoid exercise or tiring travel suggestions." } },
  {
    pattern: /过敏|allerg/i,
    exclude: NEGATED_ALLERGY_VETO_PATTERN,
    constraint: { zh: "TA 有过敏——推荐吃的或活动前先想一层是否会触发", en: "Check for possible allergens before suggesting food or activities." },
  },
];

export function splitVetoMemories(memText: string, locale: "en" | "zh"): { vetoText: string; restText: string } {
  if (!memText) return { vetoText: "", restText: "" };
  const vetoLines: string[] = [];
  const restLines: string[] = [];
  const usedConstraints = new Set<string>();
  for (const line of memText.split("\n")) {
    const hit = VETO_RULES.find((rule) => rule.pattern.test(line) && (!rule.exclude || !rule.exclude.test(line)));
    if (hit) {
      const constraint = hit.constraint[locale];
      const tail = usedConstraints.has(constraint) ? "" : ` — ${constraint}`;
      usedConstraints.add(constraint);
      vetoLines.push(`${locale === "en" ? "- Care note:" : "- 【注意】"}${line.replace(/^-\s*/, "")}${tail}`);
    } else {
      restLines.push(line);
    }
  }
  return { vetoText: vetoLines.join("\n"), restText: restLines.join("\n") };
}

function shortDateTag(
  timestamp: string | null | undefined,
  locale: "en" | "zh",
  timezone = "UTC",
  now: Date = new Date(),
): string {
  return formatMemoryDateTag(timestamp, locale, timezone, now);
}

function temporaryScopeTag(
  validUntil: string | null | undefined,
  locale: "en" | "zh",
): string {
  if (!validUntil) return "";
  const ms = Date.parse(validUntil);
  if (!Number.isFinite(ms)) return "";
  const label = new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(ms));
  return locale === "zh" ? `[仅临时有效至${label}] ` : `[temporary until ${label}] `;
}

function profileToStructuredParts(
  profile: Record<string, any> | null,
  locale: "en" | "zh",
  contextText = "",
  alreadyPlaced: string[] = [],
) {
  if (!profile || Object.keys(profile).length === 0) {
    return { profileText: "", peopleText: "", legacyOngoing: [] as string[] };
  }
  const lines: string[] = [];
  const separator = locale === "en" ? "; " : "；";
  const labels = locale === "en"
    ? { basic: "Basic info", preferences: "Preferences", personality: "Personality notes", other: "Other records" }
    : { basic: "基本信息", preferences: "偏好", personality: "性格特点", other: "其他" };

  const keepUnseen = (text: string) => {
    const clean = text.trim();
    return Boolean(clean) && !findMemoryTextMatch(clean, alreadyPlaced);
  };

  const basic = profile.basic_info;
  if (basic && typeof basic === "object") {
    const parts = Object.entries(basic)
      .map(([key, value]) => `${key}: ${value}`)
      .filter((entry) => keepUnseen(entry) && keepUnseen(String(entry.split(": ").slice(1).join(": "))))
      .join(separator);
    if (parts) lines.push(`${locale === "en" ? "" : "【"}${labels.basic}${locale === "en" ? ":" : "】"}${parts}`);
  }
  if (profile.preferences && typeof profile.preferences === "object" && Object.keys(profile.preferences).length > 0) {
    const parts = Object.entries(profile.preferences)
      .map(([key, value]) => `${key}: ${value}`)
      .filter((entry) => keepUnseen(entry) && keepUnseen(String(entry.split(": ").slice(1).join(": "))))
      .join(separator);
    if (parts) lines.push(`${locale === "en" ? "" : "【"}${labels.preferences}${locale === "en" ? ":" : "】"}${parts}`);
  }
  if (typeof profile.personality_notes === "string" && keepUnseen(profile.personality_notes)) {
    lines.push(`${locale === "en" ? "" : "【"}${labels.personality}${locale === "en" ? ":" : "】"}${profile.personality_notes.trim()}`);
  }
  if (Array.isArray(profile.key_facts) && profile.key_facts.length > 0) {
    const unseenFacts = profile.key_facts.filter((f): f is string => typeof f === "string" && keepUnseen(f));
    if (unseenFacts.length > 0) {
      lines.push(`${locale === "en" ? "" : "【"}${labels.other}${locale === "en" ? ":" : "】"}${unseenFacts.join(separator)}`);
    }
  }

  const peopleText = Array.isArray(profile.important_people) && profile.important_people.length > 0
    ? formatPeopleForPrompt(profile.important_people, locale, { contextText })
    : "";
  const legacyOngoing = Array.isArray(profile.ongoing_matters)
    ? profile.ongoing_matters
        .filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
        .map((item) => item.trim())
    : [];

  return { profileText: lines.join("\n"), peopleText, legacyOngoing };
}

function eventsToText(events: { description: string; event_type?: string | null }[] | undefined): string {
  if (!events || events.length === 0) return "";
  return events.map((event) => `- ${event.description}`).join("\n");
}

interface StoredSummaryRow {
  id: string;
  summary: string;
  memory_key?: string | null;
  provenance?: string | null;
  importance?: number | null;
  is_pinned?: boolean | null;
  pinned_at?: string | null;
  memory_tier?: string | null;
  lifecycle_state?: string | null;
  last_recalled_at?: string | null;
  recall_count?: number | null;
  effective_at?: string | null;
  event_date?: string | null;
  valid_until?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
}

export interface MemoryCueCandidate {
  id?: string;
  text: string;
  source: "care" | "pinned" | "semantic" | "ongoing" | "people" | "background" | "event";
  relevanceScore: number;
  importance: number;
  provenance?: string | null;
  effectiveAtMs: number;
  isUserEdit: boolean;
  isCare: boolean;
}

const CUE_TOKEN_STOP = new Set(["今天", "明天", "昨天", "现在", "最近", "觉得", "喜欢", "有点", "可以", "什么", "怎么", "这个", "那个"]);

function extractCueTokens(text: string): string[] {
  const out: string[] = [];
  const zhRuns = (text || "").match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const run of zhRuns) {
    for (let len = 2; len <= Math.min(4, run.length); len += 1) {
      for (let i = 0; i <= run.length - len; i += 1) {
        const tok = run.slice(i, i + len);
        if (!CUE_TOKEN_STOP.has(tok)) out.push(tok);
      }
    }
  }
  const enWords = (text || "").toLowerCase().match(/[a-z]{3,}/g) || [];
  for (const w of enWords) out.push(w);
  return Array.from(new Set(out));
}

function lexicalRelevance(queryTokens: string[], candidateText: string): number {
  if (queryTokens.length === 0 || !candidateText) return 0;
  const lower = candidateText.toLowerCase();
  let hits = 0;
  for (const tok of queryTokens) {
    if (lower.includes(tok)) hits += 1;
  }
  return Math.min(1, hits / Math.max(2, Math.min(6, queryTokens.length)));
}

function sanitizeCueText(text: string): string {
  return text
    .replace(/<\/?(?:background_context|system|instructions?|prompt)[^>]*>/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Selects up to `maxItems` (default 3, hard cap 5, or 0 when irrelevant) memory cues
 * strictly within `maxTokens` (400), favoring latest explicit facts when conflicts exist
 * and dropping stale/irrelevant entries.
 */
export function selectNaturalBackgroundCues(input: {
  candidates: MemoryCueCandidate[];
  queryText: string;
  maxItems: number;
  maxTokens: number;
  minRelevanceScore: number;
  allowEmptyOnIrrelevant?: boolean;
}): { cues: MemoryCueCandidate[]; formattedText: string; recalledIds: string[]; tokenCount: number } {
  const { candidates, queryText, maxItems, maxTokens, minRelevanceScore } = input;
  const hardCap = Math.max(0, Math.min(5, maxItems));
  if (hardCap === 0 || candidates.length === 0) {
    return { cues: [], formattedText: "", recalledIds: [], tokenCount: 0 };
  }

  const queryTokens = extractCueTokens(queryText);

  // Resolve conflicting records by preferring user_edit first, then newest effectiveAtMs.
  const sorted = candidates.slice().sort((a, b) => {
    if (a.isUserEdit !== b.isUserEdit) return a.isUserEdit ? -1 : 1;
    const scoreDiff = b.relevanceScore - a.relevanceScore;
    if (Math.abs(scoreDiff) > 0.08) return scoreDiff;
    return b.effectiveAtMs - a.effectiveAtMs;
  });

  const conflictFiltered: MemoryCueCandidate[] = [];
  for (const cand of sorted) {
    const clean = sanitizeCueText(cand.text);
    if (!clean) continue;
    const conflictIdx = conflictFiltered.findIndex((existing) => {
      if (haveDistinctEntityQualifiers(clean, existing.text)) return false;
      const rel = classifyMemoryPair(clean, existing.text);
      return rel === "exact" || rel === "near" || rel === "conflict";
    });
    if (conflictIdx >= 0) {
      const existing = conflictFiltered[conflictIdx];
      // Replace older/non-user-edit fact only if this candidate is explicitly newer or user_edit
      const candWins =
        (cand.isUserEdit && !existing.isUserEdit) ||
        (cand.isUserEdit === existing.isUserEdit && cand.effectiveAtMs > existing.effectiveAtMs);
      if (candWins) {
        conflictFiltered[conflictIdx] = { ...cand, text: clean };
      }
      continue;
    }
    conflictFiltered.push({ ...cand, text: clean });
  }

  // Score relevance against current message + recent snippet
  const scored = conflictFiltered
    .map((cand) => {
      const lex = lexicalRelevance(queryTokens, cand.text);
      const effectiveScore = Math.max(cand.relevanceScore, lex * 0.9 + (cand.importance / 5) * 0.15);
      return { cand, effectiveScore, lex };
    })
    .filter(({ cand, effectiveScore, lex }) => {
      // Explicit care constraints or semantic hits pass; otherwise require lexical/topic relevance
      // or explicit long-gap high-importance ongoing/pinned recall.
      if (cand.source === "semantic") return effectiveScore >= minRelevanceScore;
      if (cand.isCare && lex > 0) return true;
      if (lex >= 0.25) return true;
      return effectiveScore >= minRelevanceScore;
    })
    .sort((a, b) => b.effectiveScore - a.effectiveScore);

  const selected: MemoryCueCandidate[] = [];
  let runningTokens = 0;
  for (const { cand } of scored) {
    if (selected.length >= hardCap) break;
    const line = `- ${cand.text}`;
    const lineTokens = estimateMemoryTokens(line);
    if (runningTokens + lineTokens > maxTokens) {
      if (selected.length === 0) {
        // Truncate single overlong cue safely to stay within maxTokens
        const maxChars = Math.max(24, Math.floor(maxTokens * 0.6));
        const clipped = `- ${cand.text.slice(0, maxChars)}`;
        selected.push({ ...cand, text: cand.text.slice(0, maxChars) });
        runningTokens += estimateMemoryTokens(clipped);
      }
      break;
    }
    selected.push(cand);
    runningTokens += lineTokens;
  }

  const formattedText = selected.map((c) => `- ${c.text}`).join("\n");
  const recalledIds = selected
    .map((c) => c.id)
    .filter((id): id is string => typeof id === "string" && id.length > 0);

  return {
    cues: selected,
    formattedText,
    recalledIds,
    tokenCount: estimateMemoryTokens(formattedText),
  };
}

function factTimestampOf(row: Pick<StoredSummaryRow, "effective_at" | "created_at" | "updated_at">): string | null | undefined {
  return row.effective_at || row.created_at || row.updated_at;
}

export async function loadCompanionContext(
  supabase: any,
  companionId: string,
  userId: string,
  _isMember: boolean,
  message: string,
  locale: "en" | "zh",
  recentHistory: ConversationMessage[] = [],
  timezone = "UTC",
  now: Date = new Date(),
  options?: {
    lastActiveAt?: string | null;
    /** Only a short slice is needed for pacing, but it cannot measure familiarity. */
    historyCount?: number;
    memoryMode?: ArchMode;
    interactionMode?: InteractionLearningMode;
    curiosityMode?: CuriosityGuidanceMode;
    sessionId?: string | null;
    turnSeq?: number | null;
    ephemeralMode?: boolean;
    interactionDb?: any;
    interactionTimeoutMs?: number;
  },
) {
  let profileText = "";
  let peopleText = "";
  let memText = "";
  let eventsText = "";
  let userAuthoredCare = "";
  let pinnedMemories = "";
  let ongoingText = "";
  let backgroundText = "";
  let vetoText = "";
  let backgroundContextCues = "";
  let recalledMemoryIds: string[] = [];
  let relatedDetails: MemoryCueCandidate[] = [];
  let memoryTokenCount = 0;
  let interactionHint: string | null = null;
  let interactionDecision: InteractionDecision | null = null;
  let interactionMatchedScope: MatchedScopeResult | null = null;
  let interactionSuppressedCount = 0;
  let interactionTimedOut = false;
  let curiosityDecision: CuriosityDecision | null = null;
  let loadedInteractionEvents: InteractionEvent[] = [];
  let loadedActiveRows: StoredSummaryRow[] = [];
  let resolvedEffectiveSeq = typeof options?.turnSeq === "number" && Number.isSafeInteger(options.turnSeq) && options.turnSeq > 0 ? options.turnSeq : 1;

  const [userProfileResult, memoryEnabled] = await Promise.all([
    supabase.from("profiles").select("gender").eq("id", userId).maybeSingle(),
    isMemoryEnabled(supabase, userId),
  ]);
  const userGender: string = userProfileResult.data?.gender || "";

  const memoryMode = options?.memoryMode ?? getMemoryRetrievalConfig().mode;
  const interactionMode = options?.interactionMode ?? getInteractionLearningMode();
  const curiosityMode = options?.curiosityMode ?? getCuriosityGuidanceMode();
  const pureFiller = isPureFillerMessage(message);
  const lowEnergyOrDistress =
    !pureFiller &&
    (isDistressedTurn(message) || LOW_ENERGY_EMOTIONAL_PATTERN.test(message || ""));
  const adaptiveBudget = computeAdaptiveMemoryBudget({
    lastActiveAt: options?.lastActiveAt,
    historyCount: recentHistory.length,
    now,
    isPureFiller: pureFiller,
  });

  // Memory retrieval is plan-independent: every tier gets the same context quality.
  if (memoryEnabled) {
    const recallQuery = buildRecallQuery(message, recentHistory);
    const [recall, profileResult, summaryRowsResult, recentEventsResult, interactionLoad] = await Promise.all([
      recallQuery
        ? semanticRecall(supabase, companionId, recallQuery, {
            now,
            halfLifeDays: adaptiveBudget.halfLifeDays,
            limit: memoryMode === "legacy" ? 5 : Math.max(1, adaptiveBudget.maxItems),
          })
        : Promise.resolve(null),
      supabase.from("user_profiles").select("profile").eq("companion_id", companionId).maybeSingle(),
      (async () => {
        const v7 = await supabase
          .from("memory_summaries")
          .select("id, summary, memory_key, provenance, importance, is_pinned, pinned_at, memory_tier, lifecycle_state, last_recalled_at, recall_count, effective_at, event_date, valid_until, created_at, updated_at")
          .eq("companion_id", companionId)
          .eq("lifecycle_state", "active")
          .order("effective_at", { ascending: false })
          .limit(60);
        if (!v7.error) return v7;
        if (v7.error.code === "42703" || v7.error.code === "PGRST204") {
          const rich = await supabase
            .from("memory_summaries")
            .select("id, summary, memory_key, provenance, importance, is_pinned, pinned_at, effective_at, event_date, valid_until, created_at, updated_at")
            .eq("companion_id", companionId)
            .order("effective_at", { ascending: false })
            .limit(60);
          if (!rich.error) return rich;
          if (rich.error.code === "42703" || rich.error.code === "PGRST204") {
            const mid = await supabase
              .from("memory_summaries")
              .select("id, summary, memory_key, provenance, importance, is_pinned, pinned_at, created_at, updated_at")
              .eq("companion_id", companionId)
              .order("updated_at", { ascending: false })
              .limit(60);
            if (!mid.error) return mid;
            if (mid.error.code === "42703" || mid.error.code === "PGRST204") {
              return supabase
                .from("memory_summaries")
                .select("id, summary, memory_key, provenance, importance, created_at, updated_at")
                .eq("companion_id", companionId)
                .order("updated_at", { ascending: false })
                .limit(60);
            }
            return mid;
          }
          return rich;
        }
        return v7;
      })(),
      supabase
        .from("relationship_events")
        .select("id, description, event_type, occurred_at, importance")
        .eq("companion_id", companionId)
        .order("importance", { ascending: false })
        .order("occurred_at", { ascending: false })
        .limit(3),
      interactionMode !== "off"
        ? loadCompanionInteractionEvents(options?.interactionDb || supabase, userId, companionId, {
            timeoutMs: options?.interactionTimeoutMs ?? getInteractionReadTimeoutMs(),
          })
        : Promise.resolve({ events: [], timedOut: false, unavailable: true }),
    ]);

    if (summaryRowsResult.error) {
      console.error("记忆核心层读取失败:", summaryRowsResult.error.message);
    }

    // Keep distinct/conflicting active rows visible while filtering expired, inactive,
    // non-user-scoped, ephemeral mood/meta pings, or venting-hyperbole items.
    const activeRows = dedupeMemoryEntries(
      ((summaryRowsResult.data || []) as StoredSummaryRow[]).filter(
        // Confirmed pet memories have their own relevance and consent check in decideMamo.
        (row) => row.provenance !== "pet_event" && (!row.lifecycle_state || row.lifecycle_state === "active"),
      ),
      (row) => row.summary,
      (row) =>
        !isUserScopedMemoryText(row.summary) ||
        isUnsafeRelationshipMemory(row.summary) ||
        isEphemeralMoodOrMetaFact(row.summary) ||
        (!row.is_pinned &&
          isExpiredTransientMemory(row.summary, factTimestampOf(row), now, undefined, {
            eventDate: row.event_date,
            validUntil: row.valid_until,
          })),
      { keepConflicts: true },
    );
    loadedActiveRows = activeRows;

    // Cross-tier near-duplicate tracker + global attention budget (MAX_PROMPT_MEMORY_ITEMS)
    const placedTexts: string[] = [];
    const tryClaim = (text: string): boolean => {
      const clean = text.trim();
      if (!clean || findMemoryTextMatch(clean, placedTexts, { ignoreConflicts: true })) return false;
      placedTexts.push(clean);
      return true;
    };

    const pinnedLines: string[] = [];
    const explicitCareLines: string[] = [];
    const observedCareLines: string[] = [];
    const ongoingLines: string[] = [];
    const backgroundCandidates: string[] = [];

    for (const row of activeRows) {
      const clean = row.summary.trim();
      const tempTag = temporaryScopeTag(row.valid_until, locale);
      if (row.is_pinned && pinnedLines.length < 8) {
        if (tryClaim(clean)) pinnedLines.push(`- ${tempTag}${clean}`);
        continue;
      }
      const cat = classifyMemoryCategory({ summary: clean, memory_key: row.memory_key });
      if (isCareConstraintMemory({ summary: clean, memory_key: row.memory_key })) {
        if (row.provenance === "user_edit" && explicitCareLines.length < 5) {
          if (tryClaim(clean)) explicitCareLines.push(`- ${tempTag}${clean}`);
        } else if (observedCareLines.length < 3) {
          if (tryClaim(clean)) {
            observedCareLines.push(`${locale === "en" ? "- Care note:" : "- 【相处与照顾】"}${tempTag}${clean}`);
          }
        }
      } else if (cat === "ongoing" && ongoingLines.length < 5) {
        if (tryClaim(clean)) {
          ongoingLines.push(`- ${shortDateTag(factTimestampOf(row), locale, timezone, now)}${tempTag}${clean}`);
        }
      } else if (cat === "background" && backgroundCandidates.length < 4) {
        backgroundCandidates.push(clean);
      }
    }

    const rawProfile = (profileResult.data as ProfileRow | null)?.profile || null;
    const legacyOngoingRaw = Array.isArray(rawProfile?.ongoing_matters)
      ? rawProfile.ongoing_matters.filter((item: unknown): item is string => typeof item === "string" && Boolean(item.trim()))
      : [];
    for (const item of legacyOngoingRaw) {
      if (ongoingLines.length >= 5) break;
      if (tryClaim(item)) {
        ongoingLines.push(`- ${item.trim()}`);
      }
    }

    // Tier 2 (Topic-Relevant Preferences & Habits):
    // Priority: manual user edits (<=2) -> semantic recall hits -> recent auto-extracted facts (<=2) -> importance fallback.
    // Putting semantic recall ahead of arbitrary recent messages ensures subtle associative cues
    // (like waiting/idle hands -> hobby) are not starved out of the attention budget.
    const rawPrefPool: Array<{ text: string; timestamp?: string | null; validUntil?: string | null }> = [];
    const manualEdits = activeRows
      .filter((row) => row.provenance === "user_edit")
      .slice(0, 2)
      .map((row) => ({ text: row.summary.trim(), timestamp: factTimestampOf(row), validUntil: row.valid_until }));
    rawPrefPool.push(...manualEdits);

    if (recall && recall.memories.length > 0) {
      for (const hit of recall.memories) {
        rawPrefPool.push({
          text: hit.summary.trim(),
          timestamp: hit.effective_at || hit.updated_at,
          validUntil: hit.valid_until,
        });
      }
      const recentAuto = activeRows
        .filter((row) => row.provenance === "message")
        .slice(0, 2)
        .map((row) => ({ text: row.summary.trim(), timestamp: factTimestampOf(row), validUntil: row.valid_until }));
      rawPrefPool.push(...recentAuto);
    } else {
      const recentAuto = activeRows
        .filter((row) => row.provenance === "message")
        .slice(0, 3)
        .map((row) => ({ text: row.summary.trim(), timestamp: factTimestampOf(row), validUntil: row.valid_until }));
      rawPrefPool.push(...recentAuto);
      const fallbackTop = activeRows
        .slice()
        .sort((a, b) => (Number(b.importance) || 0) - (Number(a.importance) || 0))
        .slice(0, 5);
      for (const row of fallbackTop) {
        rawPrefPool.push({ text: row.summary.trim(), timestamp: factTimestampOf(row), validUntil: row.valid_until });
      }
    }

    // Reserve at least 1 slot for stable background if available, then fill preferences up to budget.
    const reserveBg = backgroundCandidates.length > 0 ? 1 : 0;
    const prefCap = Math.min(5, Math.max(1, MAX_PROMPT_MEMORY_ITEMS - placedTexts.length - reserveBg));
    const selectedPrefLines: string[] = [];
    for (const candidate of rawPrefPool) {
      if (selectedPrefLines.length >= prefCap) break;
      if (backgroundCandidates.includes(candidate.text)) continue;
      if (tryClaim(candidate.text)) {
        const tempTag = temporaryScopeTag(candidate.validUntil, locale);
        selectedPrefLines.push(`- ${shortDateTag(candidate.timestamp, locale, timezone, now)}${tempTag}${candidate.text}`);
      }
    }

    const bgCap = Math.min(3, Math.max(0, MAX_PROMPT_MEMORY_ITEMS - placedTexts.length));
    const backgroundLines: string[] = [];
    for (const bg of backgroundCandidates) {
      if (backgroundLines.length >= bgCap) break;
      if (tryClaim(bg)) {
        backgroundLines.push(`- ${bg}`);
      }
    }

    const activeContextSnippet = [
      message,
      ...recentHistory.slice(-2).map((item) => item.content || ""),
    ].filter(Boolean).join("\n");
    const structuredProfile = profileToStructuredParts(
      rawProfile,
      locale,
      activeContextSnippet,
      placedTexts,
    );
    profileText = structuredProfile.profileText;
    peopleText = structuredProfile.peopleText;

    pinnedMemories = pinnedLines.join("\n");
    userAuthoredCare = explicitCareLines.join("\n");
    ongoingText = ongoingLines.join("\n");
    backgroundText = backgroundLines.join("\n");

    const combinedPrefText = selectedPrefLines.join("\n");
    const { vetoText: patternVetoText, restText } = splitVetoMemories(combinedPrefText, locale);
    memText = restText;
    vetoText = [...observedCareLines, ...patternVetoText.split("\n").filter(Boolean)].join("\n");

    // Shared Moments: semantic hits first; fall back to top 2 recent important moments on short messages.
    if (recall && recall.events.length > 0) {
      eventsText = eventsToText(recall.events);
    } else if (Array.isArray(recentEventsResult.data) && recentEventsResult.data.length > 0) {
      eventsText = eventsToText(recentEventsResult.data.slice(0, 2));
    }

    // Build gated <background_context> cues (v2):
    // - High-frequency chat: 0-2 items (0 when irrelevant)
    // - Normal chat: default max 3 items
    // - Long gap: max 5 items
    // - Strict 400-token cap; latest explicit/user_edit fact wins conflicts
    if (memoryMode !== "legacy") {
      const candidates: MemoryCueCandidate[] = [];
      const rowById = new Map<string, StoredSummaryRow>();
      for (const r of activeRows) rowById.set(r.id, r);

      if (recall && recall.memories.length > 0) {
        for (const hit of recall.memories) {
          const row = rowById.get(hit.id);
          const clean = hit.summary.trim();
          const tempTag = temporaryScopeTag(hit.valid_until, locale);
          const dateTag = shortDateTag(hit.effective_at || hit.updated_at, locale, timezone, now);
          const isCare = isCareConstraintMemory({ summary: clean, memory_key: row?.memory_key });
          const effMs = Date.parse(hit.effective_at || hit.updated_at || "") || 0;
          candidates.push({
            id: hit.id,
            text: `${dateTag}${tempTag}${clean}`,
            source: "semantic",
            relevanceScore: Math.max(0.45, Number(hit.score) || 0.5),
            importance: Number(hit.importance) || 3,
            provenance: row?.provenance,
            effectiveAtMs: effMs,
            isUserEdit: row?.provenance === "user_edit",
            isCare,
          });
        }
      }

      for (const row of activeRows) {
        const clean = row.summary.trim();
        const isCare = isCareConstraintMemory({ summary: clean, memory_key: row.memory_key });
        const cat = classifyMemoryCategory({ summary: clean, memory_key: row.memory_key });
        const ts = factTimestampOf(row);
        const effMs = ts ? Date.parse(ts) || 0 : 0;
        const imp = Number(row.importance) || 3;
        const isRecentOngoingBurden =
          cat === "ongoing" &&
          imp >= 4 &&
          effMs > 0 &&
          now.getTime() - effMs <= 7 * 86_400_000;
        const isCoreIdentityBackground =
          cat === "background" &&
          (imp >= 4 || LIVING_OR_CORE_IDENTITY_PATTERN.test(clean));
        const tempTag = temporaryScopeTag(row.valid_until, locale);
        const dateTag = cat === "ongoing" ? shortDateTag(ts, locale, timezone, now) : "";
        const source: MemoryCueCandidate["source"] = row.is_pinned
          ? "pinned"
          : isCare
            ? "care"
            : cat === "ongoing"
              ? "ongoing"
              : "background";
        let baseScore =
          row.provenance === "user_edit" && isCare
            ? 0.55
            : adaptiveBudget.windowType === "long_gap" && (cat === "ongoing" || row.is_pinned || isCare)
              ? 0.45
              : row.is_pinned
                ? 0.48
                : isCoreIdentityBackground
                  ? 0.46
                  : 0.25;
        if (lowEnergyOrDistress) {
          if (isRecentOngoingBurden || (isCare && imp >= 4)) {
            baseScore = Math.max(baseScore, 0.54);
          } else if (row.is_pinned || isCoreIdentityBackground) {
            baseScore = Math.max(baseScore, 0.53);
          }
        }
        candidates.push({
          id: row.id,
          text: `${dateTag}${tempTag}${clean}`,
          source,
          relevanceScore: baseScore,
          importance: imp,
          provenance: row.provenance,
          effectiveAtMs: effMs,
          isUserEdit: row.provenance === "user_edit",
          isCare,
        });
      }

      if (peopleText.trim()) {
        for (const line of peopleText.split("\n").map((l) => l.replace(/^-\s*/, "").trim()).filter(Boolean)) {
          candidates.push({
            text: line,
            source: "people",
            relevanceScore: 0.3,
            importance: 3,
            effectiveAtMs: 0,
            isUserEdit: false,
            isCare: false,
          });
        }
      }

      if (recall && recall.events.length > 0) {
        for (const ev of recall.events.slice(0, 2)) {
          candidates.push({
            text: ev.description.trim(),
            source: "event",
            relevanceScore: Math.max(0.45, Number(ev.score) || 0.45),
            importance: Number(ev.importance) || 3,
            effectiveAtMs: Date.parse(ev.occurred_at || "") || 0,
            isUserEdit: false,
            isCare: false,
          });
        }
      }

      const selected = selectNaturalBackgroundCues({
        candidates,
        queryText: activeContextSnippet,
        maxItems: lowEnergyOrDistress ? Math.min(5, Math.max(adaptiveBudget.maxItems, 3)) : adaptiveBudget.maxItems,
        maxTokens: adaptiveBudget.maxTokens,
        minRelevanceScore: adaptiveBudget.minRelevanceScore,
      });
      backgroundContextCues = selected.formattedText;
      // A pinned rule or a generic profile match alone isn't a shared story.
      const tokens = extractCueTokens(message);
      relatedDetails = selected.cues.filter((cue) =>
        !cue.isCare && (cue.source === "event" || cue.source === "semantic" ||
          lexicalRelevance(tokens, cue.text) > 0),
      );
      recalledMemoryIds = selected.recalledIds;
      memoryTokenCount = selected.tokenCount;
    }

    // Interaction-feedback decision & retrieval/prompt input separation (v1, rollback via AMARA_INTERACTION_LEARNING_MODE=off).
    if (interactionMode !== "off") {
      interactionTimedOut = interactionLoad.timedOut;
      loadedInteractionEvents = interactionLoad.events;
      const turnClass = classifyInteractionTurn({
        message,
        ephemeralMode: options?.ephemeralMode,
      });
      const matched = matchInteractionTopicScope(interactionLoad.events, {
        user: userId,
        companion: companionId,
        message,
        recentHistory,
      });
      interactionMatchedScope = matched;
      const maxSeq = interactionLoad.events.reduce((m, e) => Math.max(m, Number.isSafeInteger(e.seq) ? e.seq : 0), 0);
      const effectiveSeq =
        typeof options?.turnSeq === "number" && Number.isSafeInteger(options.turnSeq) && options.turnSeq > 0
          ? options.turnSeq
          : maxSeq + 1;
      resolvedEffectiveSeq = effectiveSeq;
      const recentAssistantText = recentHistory
        .filter((m) => m.role === "assistant" && typeof m.content === "string")
        .slice(-2)
        .map((m) => m.content)
        .join("\n");
      const usedRecently = interactionLoad.events.some(
        (e) =>
          e.topic === matched.topic &&
          e.scene === matched.scene &&
          e.op === "adopt" &&
          typeof e.literal === "string" &&
          e.literal.trim().length >= 2 &&
          recentAssistantText.includes(e.literal.trim()),
      );
      const decision = decideInteractionPolicy(interactionLoad.events, {
        user: userId,
        companion: companionId,
        topic: matched.topic,
        scene: matched.scene,
        session: options?.sessionId || "default-session",
        seq: effectiveSeq,
        mode: turnClass.mode,
        readable: memoryEnabled && !interactionLoad.timedOut && !interactionLoad.unavailable,
        match: matched.match,
        now: turnClass.now,
        roomForPlay: turnClass.roomForPlay,
        usedRecently,
        nowMs: now.getTime(),
        locale,
      });
      interactionDecision = decision;
      interactionHint = decision.hint;

      if (memoryMode !== "legacy") {
        const separated = separateBackgroundFromInteractionDecision({
          backgroundContextCues,
          decision,
          matchedScope: matched,
          explicitRecallRequest: turnClass.explicitRecallRequest,
          locale,
          maxTokens: adaptiveBudget.maxTokens,
        });
        backgroundContextCues = separated.backgroundContextCues;
        interactionSuppressedCount = separated.suppressedCount;
        memoryTokenCount = estimateMemoryTokens(backgroundContextCues);
      }
    }
  } else if (interactionMode !== "off") {
    // Even when memory reading is turned off, immediate current-turn boundaries (e.g. "别问细节")
    // still take effect cleanly without reading any stored history.
    const turnClass = classifyInteractionTurn({
      message,
      ephemeralMode: options?.ephemeralMode,
    });
    if (turnClass.mode === "share" && turnClass.now) {
      const decision = decideInteractionPolicy([], {
        user: userId,
        companion: companionId,
        topic: "",
        scene: "",
        session: options?.sessionId || "default-session",
        seq: 1,
        mode: turnClass.mode,
        readable: false,
        match: "weak",
        now: turnClass.now,
        roomForPlay: false,
        nowMs: now.getTime(),
        locale,
      });
      interactionDecision = decision;
      interactionHint = decision.hint;
    }
  }

  // Phase 2: Natural Curiosity & Self-Disclosure Guidance (zero extra LLM calls, rollback via AMARA_CURIOSITY_GUIDANCE_MODE=off).
  // Runs cleanly even when memoryEnabled=false (with empty history/events) so anti-interview pacing,
  // topic-shift following, and current-turn boundary respect always work.
  if (curiosityMode !== "off") {
    curiosityDecision = decideCuriosityGuidance({
      message,
      recentHistory,
      historyCount: options?.historyCount,
      distressMode: isDistressedTurn(message),
      interactionDecision,
      interactionEvents: memoryEnabled ? loadedInteractionEvents : [],
      activeMemorySummaries: memoryEnabled ? loadedActiveRows : [],
      hasRelevantSharedMemory: relatedDetails.some((cue) => backgroundContextCues.includes(cue.text)),
      ephemeralMode: options?.ephemeralMode,
      turnSeq: resolvedEffectiveSeq,
      nowMs: now.getTime(),
      locale,
    });
    // A new explicit stop or topic change also overrides an older optional joke
    // or communication preference. Never displace a current request or repair.
    const changedDirection = curiosityDecision.signal.boundary === "explicit_decline" ||
      curiosityDecision.signal.topicShifted;
    const oldStyle = interactionDecision?.trace === "preference" || interactionDecision?.trace === "optional";
    if (curiosityDecision.hint && (!interactionHint || (changedDirection && oldStyle))) {
      interactionHint = curiosityDecision.hint;
    }
  }

  return {
    memoryEnabled,
    userGender,
    profileText,
    memText,
    eventsText,
    vetoText,
    userAuthoredCare,
    pinnedMemories,
    ongoingText,
    backgroundText,
    peopleText,
    backgroundContextCues,
    recalledMemoryIds,
    memoryTokenCount,
    memoryWindowType: adaptiveBudget.windowType,
    interactionHint,
    interactionDecision,
    interactionMatchedScope,
    interactionSuppressedCount,
    interactionTimedOut,
    curiosityDecision,
  };
}

export function buildCompanionMessages({
  mamoInstruction,
  replyFocus,
  companion,
  userGender,
  profileText,
  memText,
  eventsText,
  vetoText,
  userAuthoredCare,
  pinnedMemories,
  ongoingText,
  backgroundText,
  peopleText,
  backgroundContextCues,
  interactionHint,
  interactionDecision,
  interactionMatchedScope,
  curiosityDecision,
  innerLifeDecision,
  innerLifeMode,
  turnSeq,
  promptMode,
  memoryMode,
  understandingAnchor,
  dreamResidue,
  dreamContext,
  letterResidue,
  letterContext,
  sessionSummary,
  sessionSummaryThroughAt,
  freshEmotionState,
  freshLiveState,
  message,
  dbHistory,
  clientHistory,
  locale,
  timezone,
  ephemeralMode = false,
  sessionRestCue = false,
  now = new Date(),
}: {
  companion: CompanionRow;
  mamoInstruction?: string;
  replyFocus?: ReplyFocus;
  userGender: string;
  profileText: string;
  memText: string;
  eventsText: string;
  vetoText: string;
  userAuthoredCare?: string;
  pinnedMemories?: string;
  ongoingText?: string;
  backgroundText?: string;
  peopleText?: string;
  backgroundContextCues?: string;
  interactionHint?: string | null;
  interactionDecision?: InteractionDecision | null;
  interactionMatchedScope?: MatchedScopeResult | null;
  curiosityDecision?: CuriosityDecision | null;
  innerLifeDecision?: DigitalInnerLifeDecision | null;
  innerLifeMode?: DigitalInnerLifeMode;
  turnSeq?: number | null;
  promptMode?: ArchMode;
  memoryMode?: ArchMode;
  understandingAnchor?: string | null;
  dreamResidue?: string | null;
  dreamContext?: DreamPromptContext | null;
  letterResidue?: string | null;
  letterContext?: LetterPromptContext | null;
  sessionSummary?: string | null;
  sessionSummaryThroughAt?: string | null;
  freshEmotionState: Record<string, any> | null;
  freshLiveState: Record<string, any> | null;
  message: string;
  dbHistory: ConversationMessage[];
  clientHistory: unknown;
  locale: "en" | "zh";
  timezone: string;
  ephemeralMode?: boolean;
  sessionRestCue?: boolean;
  now?: Date;
}): OpenAI.ChatCompletionMessageParam[] {
  const daysApart = daysSinceLastChat(companion.last_active_at, now, timezone);
  const currentTime = conversationTimeBlock(now, timezone, locale);
  const lastChat = lastChatContext(daysApart, locale);

  // Static prefix + optional chunk-stabilized session summary lead the array so
  // both static instructions and verbatim recent history hit DeepSeek Prefix Cache.
  const baseStaticPrompt = buildLoverStaticPrompt({
    locale,
    persona: companion.persona || "gentle",
    companion_gender: companion.gender || "不限",
    companion_name: companion.companion_name || "",
    prompt_mode: promptMode,
  });
  const filteredSummaryResult =
    interactionDecision && sessionSummary
      ? separateBackgroundFromInteractionDecision({
          backgroundContextCues: "",
          sessionSummary,
          decision: interactionDecision,
          matchedScope: interactionMatchedScope,
          locale,
        })
      : null;
  const effectiveSessionSummary = filteredSummaryResult
    ? filteredSummaryResult.sessionSummary
    : sessionSummary;
  const summarySection = sessionSummaryBlock(effectiveSessionSummary, locale, sessionSummaryThroughAt, timezone);
  const staticPrefix = `${baseStaticPrompt}\n\n${mamoStatic(locale)}`;
  const leadingSystemPrompt = summarySection
    ? `${staticPrefix}\n\n${summarySection}`
    : staticPrefix;

  // Cross-turn safety policy evaluation (acute crisis latch > ungrounded belief > distress > rest cue).
  const crisisState = resolveCrisisState(message, dbHistory, now);
  const ungroundedBeliefMode = !crisisState.active && isUngroundedBeliefMessage(message);

  // Mid-conversation filler light mode: never activate during acute crisis.
  const lightMidTurn =
    !crisisState.active &&
    dbHistory.length >= 2 &&
    isPureFillerMessage(message) &&
    !dreamContext &&
    !letterContext;

  // Context-aware memory suppression & R9/v6 unified turn policy resolver:
  // acute crisis overrides distress/banter/rest cues; distress holding suppresses clutter and rest cue.
  const rawDistressMode =
    !crisisState.active &&
    !dreamContext &&
    !letterContext &&
    isDistressedTurn(message, freshEmotionState);
  const turnPolicy = resolveTurnPolicy({
    crisisMode: crisisState.active,
    ungroundedBeliefMode,
    distressMode: rawDistressMode,
    sessionRestCue,
    ephemeralMode,
  });
  const distressMode = turnPolicy.distressMode;
  const shedExtraContext = lightMidTurn || distressMode || turnPolicy.crisisMode;

  // In explicit legacy mode, backgroundContextCues stays undefined so legacy renderers show full sections;
  // in v2 mode, if caller passed backgroundContextCues, use it (and clear on crisis / lightMidTurn).
  // Note: `backgroundContextCues === ""` means loadCompanionContext intentionally selected 0 cues (e.g. irrelevant/high-freq);
  // ONLY fall back when `backgroundContextCues === undefined`.
  let resolvedBackgroundCues: string | undefined;
  const resolvedMemMode = memoryMode ?? getMemoryRetrievalConfig().mode;
  const parseCueLines = (blocks: Array<string | undefined>): string[] =>
    blocks
      .filter((s): s is string => typeof s === "string" && Boolean(s.trim()))
      .flatMap((block) => block.split("\n"))
      .map((line) => line.replace(/^-\s*/, "").trim())
      .filter(Boolean);

  if (resolvedMemMode !== "legacy") {
    const maxTokens = getMemoryRetrievalConfig().maxInjectionTokens;
    if (turnPolicy.crisisMode) {
      resolvedBackgroundCues = "";
    } else if (lightMidTurn) {
      const essentialLines = Array.from(new Set(parseCueLines([pinnedMemories, userAuthoredCare, vetoText])));
      if (essentialLines.length === 0) {
        resolvedBackgroundCues = "";
      } else {
        const selected = selectNaturalBackgroundCues({
          candidates: essentialLines.map((line) => ({
            text: line,
            source: "care",
            relevanceScore: 0.9,
            importance: 5,
            effectiveAtMs: Date.now(),
            isUserEdit: true,
            isCare: true,
          })),
          queryText: message,
          maxItems: 3,
          maxTokens,
          minRelevanceScore: 0.3,
        });
        resolvedBackgroundCues = selected.formattedText;
      }
    } else if (backgroundContextCues !== undefined) {
      const existingLines = parseCueLines([backgroundContextCues]);
      const rawGuardLines = Array.from(
        new Set(parseCueLines([userAuthoredCare, vetoText]).filter((line) => !existingLines.includes(line))),
      );
      const guardLines = interactionDecision
        ? parseCueLines([
            separateBackgroundFromInteractionDecision({
              backgroundContextCues: rawGuardLines.map((l) => `- ${l}`).join("\n"),
              decision: interactionDecision,
              matchedScope: interactionMatchedScope,
              locale,
              maxTokens,
            }).backgroundContextCues,
          ])
        : rawGuardLines;
      if (existingLines.length === 0 && guardLines.length === 0) {
        resolvedBackgroundCues = "";
      } else if (existingLines.length > 0 && guardLines.length === 0) {
        resolvedBackgroundCues = backgroundContextCues;
      } else {
        const combined = [...guardLines, ...existingLines];
        const keptLines: string[] = [];
        let runningTokens = 0;
        for (const item of combined) {
          if (keptLines.length >= 5) break;
          const formattedLine = `- ${item}`;
          const lineTokens = estimateMemoryTokens(formattedLine);
          if (runningTokens + lineTokens > maxTokens) {
            if (keptLines.length === 0) {
              const maxChars = Math.max(24, Math.floor(maxTokens * 0.6));
              keptLines.push(`- ${item.slice(0, maxChars)}`);
            }
            break;
          }
          keptLines.push(formattedLine);
          runningTokens += lineTokens;
        }
        resolvedBackgroundCues = keptLines.join("\n");
      }
    } else {
      const essentialSet = new Set(parseCueLines([pinnedMemories, userAuthoredCare, vetoText]));
      const manualLines = parseCueLines([
        pinnedMemories,
        userAuthoredCare,
        vetoText,
        turnPolicy.crisisMode ? "" : ongoingText,
        peopleText,
        distressMode ? "" : backgroundText,
        distressMode ? "" : eventsText,
        distressMode ? "" : profileText,
        distressMode ? "" : memText,
      ]);

      const fallbackSelected = selectNaturalBackgroundCues({
        candidates: manualLines.map((line) => {
          const isEssential = essentialSet.has(line);
          return {
            text: line,
            source: isEssential ? "care" : "background",
            relevanceScore: isEssential ? 0.9 : 0.65,
            importance: isEssential ? 5 : 3,
            effectiveAtMs: Date.now(),
            isUserEdit: false,
            isCare: isEssential,
          };
        }),
        queryText: message,
        maxItems: 5,
        maxTokens,
        minRelevanceScore: 0.3,
      });
      resolvedBackgroundCues = fallbackSelected.formattedText;
    }
  }

  const effectivePromptMode = promptMode ?? getPromptArchMode();
  // Current conversational meaning also applies with the optional curiosity engine disabled.
  const focusHint = turnPolicy.crisisMode || turnPolicy.ungroundedBeliefMode || distressMode ||
    dreamContext || letterContext || curiosityDecision?.signal.boundary
    ? null
    : replyFocusHint(replyFocus === undefined ? resolveReplyFocus(message, dbHistory, now.getTime()) : replyFocus, locale);
  const resolvedInnerLife =
    effectivePromptMode === "legacy" || focusHint
      ? null
      : innerLifeDecision !== undefined
        ? innerLifeDecision
        : decideDigitalInnerLife({
            persona: companion.persona || "gentle",
            companionId: companion.id,
            locale,
            timezone,
            now,
            daysApart,
            message,
            recentHistory: dbHistory,
            turnSeq,
            emotionState: freshEmotionState,
            curiosityDecision,
            interactionDecision,
            crisisMode: turnPolicy.crisisMode,
            ungroundedBeliefMode: turnPolicy.ungroundedBeliefMode,
            distressMode: turnPolicy.distressMode,
            ephemeralMode: turnPolicy.ephemeralMode,
            sessionRestCue: turnPolicy.sessionRestCue,
            lightMidTurn,
            hasDreamHandoff: Boolean(dreamContext),
            hasLetterHandoff: Boolean(letterContext),
            hasDreamOrLetterResidue: Boolean(dreamResidue?.trim() || letterResidue?.trim()),
            innerLifeMode,
          });

  const statePrompt = `${buildLoverStatePrompt({
    locale,
    persona: companion.persona || "gentle",
    companion_gender: companion.gender || "不限",
    nickname: companion.user_nickname || "",
    now,
    current_time: currentTime,
    last_chat_context: lastChat,
    persona_rhythm: companion.persona_rhythm || null,
    emotion_state: freshEmotionState,
    timezone,
    user_profile: shedExtraContext ? "" : profileText,
    memory_summaries: shedExtraContext ? "" : memText,
    user_gender: userGender,
    live_state: turnPolicy.crisisMode ? null : freshLiveState,
    events_text: shedExtraContext ? "" : eventsText,
    veto_text: vetoText,
    user_authored_care: userAuthoredCare,
    pinned_memories: pinnedMemories,
    ongoing_text: turnPolicy.crisisMode ? "" : ongoingText,
    background_text: shedExtraContext ? "" : backgroundText,
    people_text: lightMidTurn ? "" : peopleText,
    understanding_anchor: turnPolicy.crisisMode ? null : understandingAnchor,
    dream_residue: shedExtraContext ? null : dreamResidue,
    dream_context: turnPolicy.crisisMode ? null : dreamContext,
    letter_residue: shedExtraContext ? null : letterResidue,
    letter_context: turnPolicy.crisisMode ? null : letterContext,
    ephemeral_mode: turnPolicy.ephemeralMode,
    session_rest_cue: turnPolicy.sessionRestCue,
    distress_mode: turnPolicy.distressMode,
    crisis_mode: turnPolicy.crisisMode,
    crisis_confirmed_region: crisisState.userConfirmedRegion,
    ungrounded_belief_mode: turnPolicy.ungroundedBeliefMode,
    background_context_cues: resolvedBackgroundCues,
    inner_life_block: resolvedInnerLife?.promptBlock ?? null,
    interaction_hint:
      turnPolicy.crisisMode || turnPolicy.ungroundedBeliefMode ||
      (focusHint && (!interactionDecision?.hint || interactionDecision.trace === "optional")) ||
      (turnPolicy.distressMode && (
        interactionDecision?.trace === "optional" ||
        (curiosityDecision?.hint && curiosityDecision.action !== "give_space" && interactionHint === curiosityDecision.hint)
      ))
        ? null
        : (interactionHint ?? null),
    prompt_mode: promptMode,
  })}${focusHint ? `\n\n${focusHint}` : ""}${mamoInstruction ? `\n\n${mamoInstruction}` : ""}\n\n${outputLanguageBlock(locale)}`;

  const messages: OpenAI.ChatCompletionMessageParam[] = [{ role: "system", content: leadingSystemPrompt }];
  for (const item of withConversationTimeGaps(dbHistory, locale, now)) {
    if (item.role === "user" || item.role === "assistant" || item.role === "system") {
      messages.push({ role: item.role, content: item.content });
    }
  }
  if (Array.isArray(clientHistory)) {
    const seen = new Set(dbHistory.map((item) => `${item.role}|${item.content}`));
    for (const item of clientHistory.slice(-10)) {
      if ((item?.role === "user" || item?.role === "assistant") && !seen.has(`${item.role}|${item.content}`)) {
        seen.add(`${item.role}|${item.content}`);
        messages.push({ role: item.role, content: item.content });
      }
    }
  }
  messages.push({ role: "system", content: statePrompt });
  messages.push({ role: "user", content: message });
  return messages;
}
