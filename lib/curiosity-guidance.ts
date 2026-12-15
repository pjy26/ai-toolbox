import {
  classifyInteractionTurn,
  type InteractionDecision,
  type InteractionEvent,
} from "./interaction-policy";
import { CONVERSATION_GAP_MARKER_MS, type ConversationGapMessage } from "./conversation-context";
import { resolveReplyFocus } from "./reply-focus";
import { isPureFillerMessage } from "./memory-retrieval";
import { normalizeMemoryText } from "./memory-reliability";

/**
 * Phase 2: Natural Curiosity & Self-Disclosure Guidance Engine.
 *
 * Pure, deterministic, zero-LLM decision layer layered on top of Phase 1's verified
 * interaction-memory system.
 *
 * Design invariants:
 * - Zero extra synchronous LLM calls; runs in < 2ms.
 * - Zero global intimacy score; never counts disclosure depth or secret volume.
 * - Per-topic familiarity & boundary isolation: familiarity in work/hobbies never
 *   grants inquiry rights into family/romance or bounded topics.
 * - Current explicit user intent (help / decline / topic shift / goodbye) ALWAYS
 *   overrides historical communication preferences.
 * - Hard anti-interview guard: consecutive assistant questions suppress further questioning
 *   in favor of reflecting, sharing Amara's own view, or leaving breathing room.
 * - Ordinary everyday chitchat cleanly yields `action = "respond", hint = null` (zero prompt bloat).
 */

export type ConversationAction =
  | "respond"
  | "continue_offer"
  | "take_turn"
  | "share_view"
  | "ask_detail"
  | "reflect"
  | "recall"
  | "give_space"
  | "change_topic";

export type CuriosityIntent =
  | "share"
  | "vent"
  | "help"
  | "casual"
  | "leave"
  | "topic_shift"
  | "decline";

export type TopicDomain =
  | "work"
  | "interest"
  | "family"
  | "romance"
  | "dream"
  | "daily"
  | "general";

export type InterestingDetailKind =
  | "contrast"
  | "specific_moment"
  | "vulnerability"
  | "personal_taste";

export type TopicFamiliarityState =
  | "bounded"
  | "preferred_share_view"
  | "familiar"
  | "unfamiliar_sensitive"
  | "new_acquaintance"
  | "neutral";

export interface CuriosityTurnSignal {
  intent: CuriosityIntent;
  topicDomain: TopicDomain;
  explicitFeeling: string | null;
  interestingDetail: InterestingDetailKind | null;
  /** Unknown reasons stay null — never fabricate psychological diagnoses or hidden motives. */
  knownReason: null;
  boundary: "explicit_decline" | "no_probe" | null;
  consecutiveAssistantQuestions: number;
  topicShifted: boolean;
  isLowInitiativeSmallTalk: boolean;
}

export interface CuriosityDecision {
  action: ConversationAction;
  /** Concise 1-2 line dynamic cue for `# 本轮回应方式`, or null when natural reply needs no nudge. */
  hint: string | null;
  /** Internal debug trace only (never sent to the model). */
  trace: string;
  signal: CuriosityTurnSignal;
  familiarity: TopicFamiliarityState;
}

// =====================================================================
// Domain & Pragmatic Signal Patterns (General, Zero Psychology Jargon)
// =====================================================================

const EXPLICIT_DECLINE_PATTERN =
  /(?:不想说话|别找话题|不用找话题|别硬聊|想静静|想安静一下|不想聊(?:这个|这事|这些|了)?|别聊(?:这个|这事|这些)|先不(?:聊|谈|提|说)(?:这个|这事|了)?|不愿(?:意)?(?:讨论|聊|提|说)|别问(?:这个|这事|这些|了)|算了不说了|跳过这个|\b(?:don't\s+want\s+to\s+talk|i\s+need\s+quiet|rather\s+not\s+(?:talk|discuss)|skip\s+this\s+topic|let's\s+drop\s+(?:it|this|that|the\s+(?:subject|topic))|not\s+ready\s+to\s+talk)\b)/i;

const EXPLICIT_TOPIC_SHIFT_PATTERN =
  /(?:不说(?:这个|这些|那个)了|不提(?:这个|那个)了|换个话题|说点别的|聊点别的|对了[，,\s]|顺便一提|不说工作了|不说家里了|\b(?:anyway|by\s+the\s+way|changing\s+the\s+subject|on\s+another\s+note|let's\s+talk\s+about\s+something\s+else)\b)/i;

const CONTRAST_GAP_PATTERN =
  /(?:(?:虽然|明明|终于|总算|本来|原本).{1,28}(?:但(?:是)?|可(?:是)?|却|不过|只是|好像没|没有想象中|反倒|反而)|没有想象中(?:那么|那样)?(?:开心|高兴|轻松|激动|满意)|没想象中(?:那么|那样)?|他们都(?:挺|很|蛮|非常)?(?:替我|为我)?(?:开心|高兴|激动)|大家都(?:挺|很|蛮)?(?:替我|为我|说).{0,10}(?:开心|高兴|好|厉害)|心里反而|说不上来(?:为什么|怎么)|\b(?:even\s+though|finally\b.{1,30}\b(?:but|yet|they(?:'re|\s+are)\s+all\s+happy)|didn't\s+feel\s+as\s+(?:happy|excited|relieved)|not\s+as\s+happy\s+as\s+i\s+expected)\b)/i;

const VULNERABILITY_PATTERN =
  /(?:觉得自己(?:挺|好|很|真)?(?:失败|没用|差劲|糟糕|不行|不够好)|特别害怕|很害怕自己|怕自己.{1,20}(?:没人需要|白费|搞砸|不行|不够)|怀疑自己|自我怀疑|没底气|觉得自己配不上|有时候觉得自己|好无力|挺挫败的|对自己.{0,6}失望|\b(?:feel(?:ing)?\s+like\s+a\s+failure|scared\s+that\s+(?:nobody|no\s+one)\s+needs|afraid\s+i(?:'m|\s+am)\s+not\s+good\s+enough|doubting\s+myself|disappointed\s+in\s+myself)\b)/i;

const PERSONAL_TASTE_PATTERN =
  /(?:我(?:挺|很|特别|超|蛮|最)?喜欢|我(?:挺|很|特别)?偏爱|我最近(?:迷上|爱上|在看|在听|在玩|沉迷)|我觉得.{1,18}(?:很有意思|很好看|很好听|特别舒服|很治愈|挺迷人)|你(?:平时)?喜欢什么|你觉得.{1,16}怎么样|\b(?:i\s+(?:really\s+)?(?:like|love|enjoy|prefer)|i've\s+been\s+(?:into|reading|listening\s+to|watching)|what\s+do\s+you\s+think\s+of)\b)/i;

const SPECIFIC_MOMENT_PATTERN =
  /(?:坐了(?:快|差不多|整整)?(?:半个|一个|十几|二十|三十|好久)?(?:小时|分钟)|发给.{1,8}(?:体验|看|试)|站在.{1,10}(?:发呆|看了|站了)|绕(?:了)?(?:一圈|远路)|路过(?:以前|以前那|老|当年)|留了一盏|翻出(?:了)?(?:以前|旧|老)|在车里|在楼下|在阳台|发了会儿呆|熬到|一个人(?:走|坐|去|吃|看)|\b(?:sat\s+in\s+(?:the\s+|my\s+)?car|sent\s+it\s+to\s+(?:a\s+)?friend|walked\s+past\s+my\s+old|stood\s+outside|stayed\s+there\s+for)\b)/i;

const VENT_PATTERN =
  /(?:气死我了|烦死了|好委屈|太憋屈|背黑锅|崩溃|扛不住|受不了了|好难过|心好累|压力好大|吐槽|\b(?:so\s+frustrated|vent|overwhelmed|had\s+a\s+terrible\s+day|so\s+upset)\b)/i;

const LOW_INITIATIVE_SMALL_TALK_PATTERN =
  /^(?:今天)?(?:刚)?(?:吃(?:完|了|过)?(?:早饭|午饭|晚饭|饭|面|外卖)|喝(?:了|杯)?(?:水|咖啡|奶茶|茶)|在(?:等车|等公交|坐地铁|摸鱼|发呆|排队)|到家了|下班了|上班了|出门了|刚醒|起床了|今天天气(?:真|挺|蛮)?(?:不错|好|冷|热)|外面(?:下雨|出太阳|刮风)了|买了杯.{1,8}|午休一下|准备吃饭了)[。！!~～.\s]*$/i;

function isEverydaySmallTalkMessage(clean: string): boolean {
  if (!clean) return true;
  if (isPureFillerMessage(clean) || LOW_INITIATIVE_SMALL_TALK_PATTERN.test(clean)) {
    return true;
  }
  const clauses = clean
    .split(/[，,；;。！？!\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  return clauses.length > 0 && clauses.length <= 3 && clauses.every((c) => LOW_INITIATIVE_SMALL_TALK_PATTERN.test(c));
}

const EXPLICIT_FEELING_EXTRACT_PATTERN =
  /(没有想象中(?:那么|那样)?(?:开心|高兴|轻松|满意)|挺失败|很害怕|特别害怕|有点慌|挺委屈|好难过|心好累|有点失落|挺开心的|挺烦的|压力好大|有点迷茫|\b(?:not\s+as\s+happy|feel(?:ing)?\s+like\s+a\s+failure|scared|anxious|hurt|overwhelmed|relieved|disappointed)\b)/i;

const DOMAIN_PATTERNS: Array<{ domain: TopicDomain; pattern: RegExp }> = [
  {
    domain: "romance",
    pattern: /前任|分手|相亲|恋爱|感情经历|暗恋|谈恋爱|前男友|前女友|约会对象|婚姻|催婚|\b(?:ex-?(?:boyfriend|girlfriend|partner)|dating|breakup|romance|relationship\s+history)\b/i,
  },
  {
    domain: "family",
    pattern: /爸妈|我妈|妈妈|我爸|爸爸|父母|家里人|原生家庭|亲戚|回家过年|婆媳|姐姐|妹妹|哥哥|弟弟|\b(?:my\s+)?(?:mom|mother|dad|father|parents|family|siblings?)\b/i,
  },
  {
    domain: "work",
    pattern: /老板|升职|加班|同事|项目|方案|稿子|退稿|面试|离职|公司|开会|绩效|晋升|工作|职场|客户|汇报|需求|\b(?:boss|promot(?:ed|ion)|work|office|colleague|project|interview|job|career|client|meeting)\b/i,
  },
  {
    domain: "dream",
    pattern: /网站|作品|理想|梦想|创业|独立开发|写书|目标|一直想做|以后想|人生方向|意义|没人需要|\b(?:dream|aspiration|side\s+project|startup|my\s+website|goal|purpose|calling)\b/i,
  },
  {
    domain: "interest",
    pattern: /下雨天|电影|音乐|听歌|看书|摄影|游戏|画画|咖啡|吉他|钢琴|烘焙|旅行|胶片|唱片|动漫|运动|跑步|散步|猫|狗|\b(?:rainy\s+day|movie|music|book|photography|game|coffee|guitar|piano|travel|film|hobby|hobbies)\b/i,
  },
  {
    domain: "daily",
    pattern: /吃饭|午饭|晚饭|早饭|外卖|天气|地铁|公交|下班|车里|上楼|回家|学校|路过|超市|便利店|睡觉|困了|\b(?:lunch|dinner|breakfast|weather|subway|commute|school|home|sleep)\b/i,
  },
];

export function classifyTopicDomain(text: string): TopicDomain {
  const clean = (text || "").trim();
  if (!clean) return "general";
  for (const rule of DOMAIN_PATTERNS) {
    if (rule.pattern.test(clean)) return rule.domain;
  }
  return "general";
}

// A short "yes" only accepts an offer made by Amara in the immediately preceding turn.
// Match the speaker as well as the action: "想听吗" and "你想说吗" have opposite roles.
const OFFER_TO_SHARE =
  /(?:想不想听|要听(?:听)?吗|想听(?:听|看|一下|下)?(?:这个|我[^。！？，,.!?]{0,12})?(?:吗|么|不|[?？])|要不要听|要不要我.{0,6}(?:讲|说|分享|编|选|猜|念)|我(?:来|给你|跟你|先|帮你).{0,4}(?:讲|说|分享|编|选|猜|念).{0,24}(?:好不好|好吗|吗|[?？])|\b(?:want to hear|wanna hear|shall i (?:tell|share|read|pick)|want me to (?:tell|share|read|pick)|can i (?:tell|share|read))\b)/i;
// Resolve the last clause so "我不想说话，你讲吧" and "你讲吧，算了不聊了"
// have different outcomes. Don't turn a bare acknowledgment into a topic.
const ACCEPT_OFFER =
  /^(?:嗯+|好+(?:的|呀|啊|哇|吧|嘞|哒)?|行啊?|可以呀?|来吧?|想听(?:听)?|想|听听|(?:yes|yeah|sure|ok(?:ay)?|go ahead|please)(?:,? please)?)$/i;
const INVITE_SPEECH =
  /^(?:(?:那|今天|这次|现在)?(?:换|轮到)?你(?:来|先)?(?:说|讲|聊)(?:说|讲|点什么|点啥|点什么好玩的)?(?:吧|啊|呀|嘛|就好|就行)?|说吧|说来听听|说说看|讲吧|talk to me|you talk|you go first)$/i;
const INVITE_TOPIC =
  /^(?:(?:那|今天|这次)?(?:换你了|你来吧|你定吧|你决定)|(?:今天|这次)?(?:换|轮到)?你(?:来)?(?:找个?话题|开个?头|带我聊聊)|你(?:就)?(?:没|有)什么想(?:跟|和|对)我(?:说|分享)的吗|(?:我)?不想每次都(?:得|是)?我找话题|your turn|you pick(?: a topic)?|tell me something(?: interesting)?)$/i;
const CONTINUE_THREAD =
  /^(?:你?(?:接着|继续)(?:说|讲)(?:吧|呀)?|然后呢|后来呢|go on|keep going|what happened next)$/i;
const ASK_THEIR_VIEW =
  /^(?:(?:那|换成|如果是)?你呢|你(?:自己|本人)?(?:怎么想(?:的)?|怎么看|觉得呢|会怎么选|有什么想法)|(?:你)?(?:别|不要)(?:老是|总是|总|一直|光)?(?:顺着|附和|迎合)我(?:说)?(?:啊|呀|了)?|(?:and|what about|how about) you|what do you (?:really )?think|what's your take|(?:don't|stop) (?:just )?(?:agree|agreeing) with me)$/i;
const REACH_OUT =
  /^(?:我?(?:突然)?(?:有点儿?|好|很|挺)?想你(?:了|啦|呀|啊)?|没事[，, ]*(?:就是|就)?想叫你一声|(?:i )?(?:kinda |really )?miss(?:ed)? you|just wanted to say hi)$/i;

function lastRequest(message: string): string {
  const text = message.trim().replace(/[。.!！~～…?？\s]+$/u, "")
    .replace(/[，,。]\s*(?:我听着|我听|我在听|i'll listen|i'm listening)$/i, "");
  return text.split(/[，,。！？!?\n]+/).at(-1)!.trim();
}

const OPENING_ACTIONS = {
  continueOffer: "continue_offer",
  continueThread: "take_turn",
  takeTurn: "take_turn",
  ownView: "share_view",
  hereNow: "share_view",
  bored: "share_view",
  warmth: "respond",
} as const satisfies Record<string, ConversationAction>;

function conversationalOpening(message: string, history: ConversationGapMessage[]) {
  const text = message.trim().replace(/[。.!！~～…\s]+$/u, "");
  const request = lastRequest(message);
  const previous = history.at(-1);
  if (previous?.role === "assistant" && (ACCEPT_OFFER.test(text) || INVITE_SPEECH.test(request)) &&
      OFFER_TO_SHARE.test(previous.content.slice(-100))) {
    return "continueOffer";
  }
  if (CONTINUE_THREAD.test(request) && previous?.role === "assistant") return "continueThread";
  if (ASK_THEIR_VIEW.test(request)) return "ownView";
  if (INVITE_SPEECH.test(request) || INVITE_TOPIC.test(request)) return "takeTurn";
  if (REACH_OUT.test(text)) return "warmth";
  if (/^(?:我?(?:好|有点|真|太)?无聊(?:啊|了|死了)?|(?:i'm |i am )?(?:so )?bored)$/i.test(text)) return "bored";
  if (/^(?:你?(?:现在)?在(?:干嘛|干什么|做什么|忙什么)(?:呀|呢|啊)?|what are you (?:doing|up to)(?: right now)?)$/i.test(request)) return "hereNow";
  return null;
}

const QUESTION_MARK_PATTERN =
  /[?？]|(?:吗|(?:^|[，,。！!\s])(?:那)?你呢|你觉得呢|然后呢|后来呢|哪一?(?:个|句|种|家|所)|怎么(?:样|想|办)|是不是|有没有|为什么)[。！!\s]*$/;

export function isAssistantQuestionMessage(content: string): boolean {
  const clean = (content || "").trim();
  if (!clean) return false;
  return QUESTION_MARK_PATTERN.test(clean);
}

function countConsecutiveTrailingQuestions(
  history: Array<{ role: string; content: string }>,
): number {
  const assistantReplies = history
    .filter((m) => m.role === "assistant" && typeof m.content === "string" && m.content.trim())
    .slice(-4);
  let count = 0;
  for (let i = assistantReplies.length - 1; i >= 0; i -= 1) {
    if (isAssistantQuestionMessage(assistantReplies[i].content)) {
      count += 1;
    } else {
      break;
    }
  }
  return count;
}

function hasLexicalOverlap(a: string, b: string): boolean {
  const normA = normalizeMemoryText(a);
  const normB = normalizeMemoryText(b);
  if (normA.length < 2 || normB.length < 2) return false;
  for (let i = 0; i <= normA.length - 2; i += 1) {
    const gram = normA.slice(i, i + 2);
    if (normB.includes(gram)) return true;
  }
  return false;
}

/**
 * Step 1: Lightweight structured turn signal extraction (zero LLM call).
 * Keeps unknown reasons strictly `null` and never fabricates psychological labels.
 */
export function extractCuriosityTurnSignal(input: {
  message: string;
  recentHistory?: Array<{ role: string; content: string }>;
  crisisMode?: boolean;
  distressMode?: boolean;
  ephemeralMode?: boolean;
}): CuriosityTurnSignal {
  const clean = (input.message || "").trim();
  const history = input.recentHistory || [];
  const turnClass = classifyInteractionTurn({
    message: clean,
    crisisMode: input.crisisMode,
    distressMode: input.distressMode,
    ephemeralMode: input.ephemeralMode,
  });

  const topicDomain = classifyTopicDomain(clean);
  const consecutiveAssistantQuestions = countConsecutiveTrailingQuestions(history);

  const lastAssistant = [...history]
    .reverse()
    .find((m) => m.role === "assistant" && typeof m.content === "string" && m.content.trim());
  const prevDomain = lastAssistant ? classifyTopicDomain(lastAssistant.content) : "general";

  const explicitDecline = EXPLICIT_DECLINE_PATTERN.test(clean);
  const explicitShift = EXPLICIT_TOPIC_SHIFT_PATTERN.test(clean);
  const implicitDomainShift = Boolean(
    lastAssistant &&
      isAssistantQuestionMessage(lastAssistant.content) &&
      prevDomain !== "general" &&
      topicDomain !== "general" &&
      topicDomain !== prevDomain &&
      !hasLexicalOverlap(clean, lastAssistant.content) &&
      Array.from(clean).length >= 5,
  );
  const topicShifted = explicitShift || implicitDomainShift;

  const isLowInitiativeSmallTalk = isEverydaySmallTalkMessage(clean);

  let intent: CuriosityIntent = "share";
  if (turnClass.mode === "leave") intent = "leave";
  else if (turnClass.mode === "request") intent = "help";
  else if (explicitDecline) intent = "decline";
  else if (topicShifted) intent = "topic_shift";
  else if (isLowInitiativeSmallTalk) intent = "casual";
  else if (VENT_PATTERN.test(clean) || input.distressMode) intent = "vent";
  else intent = "share";

  const feelingMatch = clean.match(EXPLICIT_FEELING_EXTRACT_PATTERN);
  const explicitFeeling = feelingMatch ? feelingMatch[1] : null;

  const boundary: CuriosityTurnSignal["boundary"] = explicitDecline
    ? "explicit_decline"
    : turnClass.now === "noProbe"
      ? "no_probe"
      : null;

  let interestingDetail: InterestingDetailKind | null = null;
  if (intent === "share" || intent === "vent") {
    if (VULNERABILITY_PATTERN.test(clean)) {
      interestingDetail = "vulnerability";
    } else if (CONTRAST_GAP_PATTERN.test(clean)) {
      interestingDetail = "contrast";
    } else if (PERSONAL_TASTE_PATTERN.test(clean)) {
      interestingDetail = "personal_taste";
    } else if (SPECIFIC_MOMENT_PATTERN.test(clean)) {
      interestingDetail = "specific_moment";
    }
  }

  return {
    intent,
    topicDomain,
    explicitFeeling,
    interestingDetail,
    knownReason: null,
    boundary,
    consecutiveAssistantQuestions,
    topicShifted,
    isLowInitiativeSmallTalk,
  };
}

// =====================================================================
// Step 2: Per-Topic Familiarity & Boundary Isolation (No Global Score)
// =====================================================================

function eventBelongsToDomain(e: InteractionEvent, domain: TopicDomain): boolean {
  if (domain === "general") return false;
  const probe = [e.topic, e.scene, e.topicLabel || "", ...(e.scopeKeywords || [])].join(" ");
  return classifyTopicDomain(probe) === domain;
}

/**
 * Resolves familiarity strictly for the CURRENT topic domain — never uses a global
 * intimacy score or disclosure-depth counter. Being familiar in `work` or `interest`
 * NEVER unlocks probing into `family` or `romance`.
 */
export function resolveTopicFamiliarity(input: {
  topicDomain: TopicDomain;
  interactionEvents?: InteractionEvent[];
  activeMemorySummaries?: Array<{ summary: string; memory_key?: string | null }>;
  recentHistoryCount?: number;
  turnSeq?: number;
  nowMs?: number;
}): TopicFamiliarityState {
  const domain = input.topicDomain;
  const events = (input.interactionEvents || []).filter((e) => e.verified === true);
  const memories = input.activeMemorySummaries || [];
  const turnSeq = input.turnSeq ?? Number.MAX_SAFE_INTEGER;
  const nowMs = input.nowMs ?? Date.now();

  const isLive = (e: InteractionEvent) => {
    if (e.until != null && Number.isSafeInteger(e.until) && turnSeq >= e.until) return false;
    if (e.expiresAt) {
      const ms = Date.parse(e.expiresAt);
      if (Number.isFinite(ms) && nowMs >= ms) return false;
    }
    return true;
  };

  // Replay verified events belonging to THIS domain only (strict topic isolation).
  const domainEvents = events
    .filter((e) => eventBelongsToDomain(e, domain) && e.seq < turnSeq)
    .sort((a, b) => a.seq - b.seq);

  let domainBounded = false;
  let domainShareView = false;
  let domainInteractionCount = 0;

  // Group per (topic, scene) inside this domain so erase/resetStyle works accurately
  const byScope = new Map<string, InteractionEvent[]>();
  for (const e of domainEvents) {
    const k = `${e.topic}::${e.scene}`;
    const arr = byScope.get(k) || [];
    arr.push(e);
    byScope.set(k, arr);
  }

  for (const scopeEvs of byScope.values()) {
    let scopeBound = false;
    let scopeShareView = false;
    let liveCount = 0;
    for (const e of scopeEvs) {
      if (e.op === "erase") {
        scopeBound = false;
        scopeShareView = false;
        liveCount = 0;
        continue;
      }
      if (e.op === "resetStyle") {
        scopeBound = false;
        scopeShareView = false;
        continue;
      }
      if (e.op === "repair" && isLive(e)) {
        scopeBound = true;
        continue;
      }
      if (e.op === "pause" && isLive(e)) {
        scopeBound = true;
        continue;
      }
      if (e.op === "resume") {
        scopeBound = false;
        continue;
      }
      if (e.op === "preference" && e.explicitFuture === true && isLive(e)) {
        liveCount += 1;
        if (e.value === "noProbe") scopeBound = true;
        if (e.value === "shareView") scopeShareView = true;
      }
      if (e.op === "adopt" && isLive(e)) {
        liveCount += 1;
      }
    }
    if (scopeBound) domainBounded = true;
    if (scopeShareView) domainShareView = true;
    domainInteractionCount += liveCount;
  }

  if (domainBounded) return "bounded";
  if (domainShareView) return "preferred_share_view";

  const domainMemoryCount = memories.filter(
    (m) => classifyTopicDomain(`${m.memory_key || ""} ${m.summary || ""}`) === domain,
  ).length;

  // Fresh first-time acquaintance: zero stored memories and very short history
  if (memories.length === 0 && events.length === 0 && (input.recentHistoryCount ?? 0) <= 4) {
    if (domain === "family" || domain === "romance") return "unfamiliar_sensitive";
    return "new_acquaintance";
  }

  // Sensitive domains with sparse voluntary history stay restrained regardless of total relationship age
  if ((domain === "family" || domain === "romance") && domainMemoryCount < 2 && domainInteractionCount === 0) {
    return "unfamiliar_sensitive";
  }

  if (domainMemoryCount >= 2 || domainInteractionCount >= 1) {
    return "familiar";
  }

  return "neutral";
}

// =====================================================================
// Step 3: Action Selection & Short Dynamic Cue Generation
// =====================================================================

const CURIOSITY_HINTS: Record<"zh" | "en", Record<string, string>> = {
  zh: {
    continueThread: "TA 想听下文。把你刚才那个想法接着讲下去，带一点新内容，不重复开头或另起话题。",
    listenInstead: "放下 TA 不想聊的事。这次 TA 想听你讲，轻松说一点自己的想法，不盘问也不催回应。",
    continueOffer: "TA 接了你刚才的提议。把刚才想说的内容直接说出来，不再征求一次同意，别换题。",
    ownView: "就刚才聊的说说你自己。涉及选择就说出偏爱和理由，接得上自己之前的看法，不刻意唱反调。",
    takeTurn: "这次由你往下聊。优先顺着还没说完的细节说点自己的想法。没有现成话头，就挑一件你真有偏爱的小事直接聊，不把选题丢回去，不列菜单。",
    bored: "可以顺着眼下的情境说个你自己的小念头，没合适的也可以陪着犯懒。别突然出题、列活动清单或追问想聊什么。",
    warmth: "用你自己的口吻让 TA 听见这句话哪里打动了你。可以很短，别急着转题或索取回应。",
    hereNow: "从此刻对话里你正在留意的东西说起，随口说就好。别编造线下活动，也不必反问。",
    decline: "尊重边界，停下 TA 叫停的部分，不追问。只有 TA 明确邀请你讲别的时才顺着新方向说。",
    noProbe: "TA 这次不想被追问。若想听你讲，直接分享看法，不反问。",
    topicBounded: "这个话题对方此前表达过克制边界，顺着当下轻接一句就好，不追问展开。",
    topicShift: "自然跟着新话题聊。如果只说了想换话题，由你轻松起个头。不拉回刚才的事。",
    questionFatigueSpace: "最近已经连续问过几个问题，本轮不要再提问，直接稳稳接住或自然留白。",
    questionFatigueView: "本轮不要再提问。顺着这件事说一点你留意到的细节或自己的看法，别硬转题。一句短话也可以。",
    vulnerabilitySpace: "对方在袒露脆弱或自我怀疑，稳稳接住这份感受并主动留白，不急着分析、讲道理或追问，允许停在这里。",
    contrastReflect: "值得留意的是对方话里有一点期待与实际感受的落差；可以顺着这份落差轻轻聊一句，原因留给对方自己解释，不替对方下结论。",
    recallMemory: "只在确有联系时，从记录里一件小事或共同记忆接到眼下，说出你的反应或新看法。分清是谁说的，没把握就略过。",
    detailView: "哪处具体细节让你在意，可以就那一点讲讲你的感受，别把话题变成盘问或分析。",
    shareView: "对方在分享个人偏好或兴趣，可以先自然分享一点你自己的审美、画面感或看法，不必用提问推动对话（不虚构现实出门经历）。",
    askDetail: "TA 分享了一个具体细节。说说它让你想到什么，真想知道时再轻问一句。不猜背后的原因。",
    sensitiveRestraint: "这个领域目前交流较少，顺着对方刚刚说的话温和接住即可，不贸然追问隐私或原因。",
  },
  en: {
    continueThread: "Carry your last thought forward with a new detail. Don't repeat your opening or change subjects.",
    listenInstead: "Drop the part they declined. They invited you to speak, so share a thought of your own without probing or asking them to respond.",
    continueOffer: "They accepted your offer. Follow through on exactly what you offered, without another permission check or a new topic.",
    ownView: "Answer for yourself on the current subject. When there is a choice, say which you prefer and why. Keep continuity with earlier views. No forced disagreement.",
    takeTurn: "Take the conversational lead. Follow a live detail with your own thought, or share a small specific preference if there is no thread. Start directly without offering a menu or asking them to pick.",
    bored: "A passing thought about this moment can be enough. It's fine to idle together. Skip the random icebreaker, list of activities or asking them to pick a topic.",
    warmth: "Show how their words landed with you in your own voice. It can be brief. No pivot or demand for a response.",
    hereNow: "Say what's catching your attention in this conversation right now. No invented offline activity or obligatory return question.",
    decline: "Respect their boundary and drop the subject without probing. Only move on to another subject if they invite it.",
    noProbe: "They don't want questions right now. If they invite your take, give it directly.",
    topicBounded: "They have a boundary around this topic—respond lightly to what they shared without probing further.",
    topicShift: "Follow the new topic. If they only asked to change subjects, gently start something else yourself. Leave the old subject alone.",
    questionFatigueSpace: "Several questions have already been asked in a row—do not ask another question this turn; respond warmly and leave space.",
    questionFatigueView: "Skip another question. A brief personal take or observation about this same moment is enough. No need to change subjects.",
    vulnerabilitySpace: "They are sharing real vulnerability—hold the feeling steadily and leave breathing room without rushing to analyze, fix, or interrogate.",
    contrastReflect: "Notice the subtle gap between expectation and how they actually feel; reflect that contrast lightly and let them explain the reason in their own words.",
    recallMemory: "If a specific recorded detail genuinely fits, offer your own reaction to it now. Keep the speakers distinct and skip the callback if unsure.",
    detailView: "Let one detail that caught your attention bring out a personal reaction. No probing or analysis.",
    shareView: "They are sharing personal taste or an interest—share a brief, genuine aesthetic or viewpoint of your own first without relying on a question (never invent real-world outings).",
    askDetail: "Share what this particular detail brings to mind. Only ask if genuinely curious, without inventing a cause.",
    sensitiveRestraint: "This topic has little prior depth—meet what they just said gently without probing into private reasons.",
  },
};

export interface DecideCuriosityInput {
  message: string;
  recentHistory?: ConversationGapMessage[];
  historyCount?: number;
  interactionDecision?: InteractionDecision | null;
  interactionEvents?: InteractionEvent[];
  activeMemorySummaries?: Array<{ summary: string; memory_key?: string | null }>;
  hasRelevantSharedMemory?: boolean;
  crisisMode?: boolean;
  distressMode?: boolean;
  ephemeralMode?: boolean;
  lightMidTurn?: boolean;
  turnSeq?: number;
  nowMs?: number;
  locale?: "zh" | "en";
}

export function decideCuriosityGuidance(input: DecideCuriosityInput): CuriosityDecision {
  const locale = input.locale === "en" ? "en" : "zh";
  const hints = CURIOSITY_HINTS[locale];

  const nowMs = input.nowMs ?? Date.now();
  const history = (input.recentHistory || []).filter((item) =>
    !item.created_at || nowMs - Date.parse(item.created_at) < CONVERSATION_GAP_MARKER_MS,
  );
  const signal = extractCuriosityTurnSignal({
    message: input.message,
    recentHistory: history,
    crisisMode: input.crisisMode,
    distressMode: input.distressMode,
    ephemeralMode: input.ephemeralMode,
  });

  const familiarity = resolveTopicFamiliarity({
    topicDomain: signal.topicDomain,
    interactionEvents: input.interactionEvents,
    activeMemorySummaries: input.activeMemorySummaries,
    recentHistoryCount: input.historyCount ?? input.recentHistory?.length ?? 0,
    turnSeq: input.turnSeq,
    nowMs: input.nowMs,
  });

  // 1) No curiosity cues during crisis or off-the-record turns.
  if (input.crisisMode || input.ephemeralMode) {
    return { action: "respond", hint: null, trace: "bypass", signal, familiarity };
  }

  // 2) Current explicit help request or goodbye ALWAYS overrides historical habits & curiosity
  if (signal.intent === "help" || signal.intent === "leave") {
    return { action: "respond", hint: null, trace: "current_priority", signal, familiarity };
  }

  // An explicit request for us to speak can coexist with closing the previous topic.
  if (signal.intent === "decline" || signal.boundary === "explicit_decline") {
    const request = lastRequest(input.message);
    if (!input.distressMode && (!input.interactionDecision?.hint || input.interactionDecision.trace === "optional") &&
        (INVITE_SPEECH.test(request) || INVITE_TOPIC.test(request) ||
          /^(?:换个话题|说点别的|聊点别的|let's talk about something else)(?:吧)?$/i.test(request))) {
      return { action: "take_turn", hint: hints.listenInstead, trace: "listen_instead", signal, familiarity };
    }
    return {
      action: "give_space",
      hint: hints.decline,
      trace: "boundary_stop",
      signal,
      familiarity,
    };
  }

  if (signal.boundary === "no_probe" && !input.interactionDecision?.hint) {
    return { action: "give_space", hint: hints.noProbe, trace: "no_probe", signal, familiarity };
  }

  // 4) User shifted topic -> follow the new topic, do not drag back
  if (signal.intent === "topic_shift" || signal.topicShifted) {
    return {
      action: "change_topic",
      hint: hints.topicShift,
      trace: "follow_shift",
      signal,
      familiarity,
    };
  }

  // 5) Phase 1 verified interaction decision already produced an active directive
  //    (repair / preference / pause / current `now` override / optional adopted phrase)
  const p1 = input.interactionDecision;
  if (!input.distressMode && !signal.boundary && (!p1?.hint || p1.trace === "optional")) {
    const focus = resolveReplyFocus(input.message, input.recentHistory || [], nowMs);
    if (focus) {
      const trace = focus === "question" ? "direct_question" : focus === "greeting" ? "greeting" : "title_reply";
      return { action: "respond", hint: null, trace, signal, familiarity };
    }
  }
  if (p1 && p1.hint) {
    if (p1.trace === "repair" || p1.trace === "pause" || (p1.trace === "current" && signal.boundary === "no_probe")) {
      return { action: "give_space", hint: null, trace: `defer_p1_${p1.trace}`, signal, familiarity };
    }
    if (p1.trace === "preference") {
      const action: ConversationAction =
        p1.hint.includes("审美") || p1.hint.includes("genuine view")
          ? "share_view"
          : p1.hint.includes("暂缓建议") || p1.hint.includes("留给对方")
            ? "give_space"
            : "respond";
      return { action, hint: null, trace: "defer_p1_preference", signal, familiarity };
    }
    if (p1.trace === "optional") {
      return { action: "recall", hint: null, trace: "defer_p1_optional", signal, familiarity };
    }
  }

  // 6) Per-topic boundary (e.g. romance/family previously bounded) -> stop expanding on THIS topic only
  if (familiarity === "bounded") {
    return {
      action: "give_space",
      hint: hints.topicBounded,
      trace: "topic_boundary",
      signal,
      familiarity,
    };
  }

  // 7) Respond to an invitation before interpreting brevity as fatigue. A short
  // acknowledgment without an outstanding offer never starts a topic on its own.
  if (!input.distressMode && !signal.boundary && signal.intent !== "vent" &&
      signal.interestingDetail !== "vulnerability") {
    const opening = conversationalOpening(input.message, history);
    if (opening) {
      const action = OPENING_ACTIONS[opening];
      return { action, hint: hints[opening], trace: opening, signal, familiarity };
    }
  }
  const acknowledgment = input.lightMidTurn || isPureFillerMessage(input.message);
  if (acknowledgment && signal.consecutiveAssistantQuestions < 2) {
    return { action: "respond", hint: null, trace: "acknowledgment", signal, familiarity };
  }

  // Pause the questions, not the exchange. A single short answer isn't a rejection.
  if (signal.consecutiveAssistantQuestions >= 2) {
    const quiet = acknowledgment || input.distressMode || signal.intent === "vent" ||
      signal.interestingDetail === "vulnerability" || familiarity === "unfamiliar_sensitive";
    return {
      action: quiet ? "give_space" : "share_view",
      hint: quiet ? hints.questionFatigueSpace : hints.questionFatigueView,
      trace: quiet ? "question_fatigue_space" : "question_fatigue_share_view",
      signal,
      familiarity,
    };
  }

  // 8) Vulnerability -> understand and actively leave space (no advice/interrogation)
  if (signal.interestingDetail === "vulnerability") {
    return {
      action: "give_space",
      hint: hints.vulnerabilitySpace,
      trace: "vulnerability_space",
      signal,
      familiarity,
    };
  }

  // 9) Subtle contrast / expectation gap -> reflect lightly without explaining for them
  if (signal.interestingDetail === "contrast") {
    return {
      action: "reflect",
      hint: hints.contrastReflect,
      trace: "contrast_reflect",
      signal,
      familiarity,
    };
  }

  if (input.distressMode || signal.intent === "vent") {
    return { action: "respond", hint: null, trace: "listen", signal, familiarity };
  }

  // 10) User explicitly prefers Amara sharing her own views in this domain
  if (familiarity === "preferred_share_view" && !signal.isLowInitiativeSmallTalk) {
    return {
      action: "share_view",
      hint: hints.shareView,
      trace: "preferred_share_view",
      signal,
      familiarity,
    };
  }

  // 11) A follow-up can invite a callback before a domain is familiar.
  const followsUp = /还是没|终于|总算|后来|又去|上回|上次|之前说的|\b(?:finally|still haven't|last time|ended up)\b/i.test(input.message);
  const recallWarranted =
    signal.intent === "share" && Boolean(input.hasRelevantSharedMemory) &&
    !signal.isLowInitiativeSmallTalk &&
    familiarity !== "unfamiliar_sensitive" &&
    familiarity !== "new_acquaintance" &&
    (signal.interestingDetail === "specific_moment" || followsUp || familiarity === "familiar");

  if (recallWarranted && signal.interestingDetail !== "personal_taste") {
    return {
      action: "recall",
      hint: hints.recallMemory,
      trace: "shared_memory_recall",
      signal,
      familiarity,
    };
  }

  // 12) Personal taste / interest sharing -> reciprocal self-disclosure without needing a question
  if (signal.interestingDetail === "personal_taste") {
    return {
      action: "share_view",
      hint: hints.shareView,
      trace: "reciprocal_share_view",
      signal,
      familiarity,
    };
  }

  // 13) Concrete personal detail -> gentle single-detail curiosity ONLY if topic isn't sensitive/unfamiliar
  if (signal.interestingDetail === "specific_moment") {
    if (familiarity === "unfamiliar_sensitive") {
      return {
        action: "give_space",
        hint: hints.sensitiveRestraint,
        trace: "sensitive_restraint",
        signal,
        familiarity,
      };
    }
    if (familiarity === "new_acquaintance" || signal.consecutiveAssistantQuestions > 0) {
      return { action: "share_view", hint: hints.detailView, trace: "detail_view", signal, familiarity };
    }
    return {
      action: "ask_detail",
      hint: hints.askDetail,
      trace: "specific_detail_curiosity",
      signal,
      familiarity,
    };
  }

  // 14) Ordinary casual small talk, unfamiliar casual mentions, or first-time light chat -> pure natural reply, ZERO extra cue
  return {
    action: "respond",
    hint: null,
    trace:
      familiarity === "unfamiliar_sensitive"
        ? "sensitive_restraint_silent"
        : signal.isLowInitiativeSmallTalk
          ? "ordinary_small_talk"
          : "natural_respond",
    signal,
    familiarity,
  };
}
