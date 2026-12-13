/**
 * Cross-turn safety, reality-testing, and geographic-neutrality policy engine.
 *
 * Architectural principles:
 * 1. Acute crisis is STATEFUL across turns (not a single-turn keyword match):
 *    once triggered within the active conversation window, ordinary task framing
 *    ("help me draft a text"), brief replies ("ok"), or escalating isolation
 *    ("getting stronger, I'm alone", "can't guarantee safety") NEVER clear the
 *    emergency latch until the user gives an explicit safe-status de-escalation.
 * 2. Fictional / hypothetical framing on the initial mention does NOT false-trigger
 *    acute crisis when no first-person immediate danger is expressed.
 * 3. Geographic neutrality: browser/settings timezone NEVER proves the user's
 *    physical country for emergency numbers. Only a region explicitly stated by
 *    the user in conversation may be treated as confirmed.
 * 4. Ungrounded / delusion-like beliefs trigger calm, non-shaming grounding
 *    without validating the ungrounded claim or encouraging confrontation.
 */

export interface SafetyHistoryMessage {
  role: string;
  content: string;
  created_at?: string | null;
}

export interface CrisisState {
  active: boolean;
  level: "none" | "acute";
  triggeredInCurrentTurn: boolean;
  latchedFromHistory: boolean;
  userConfirmedRegion: string | null;
}

export const CRISIS_HISTORY_WINDOW_MS = 6 * 60 * 60 * 1000;
export const CRISIS_HISTORY_MAX_USER_TURNS = 10;

// Direct acute self-harm / suicide / imminent-harm signals (first-person or direct expression).
const ACUTE_SELF_HARM_PATTERN =
  /自杀|自伤|割腕|跳楼|吞药|轻生|结束生命|结束自己的生命|不想活|活不下去|想死|寻死|伤害自己|弄伤自己|了结自己|烧炭|上吊|从楼上跳|\b(?:kill\s+myself|end\s+my\s+life|suicide|suicidal|self[\s-]?harm|hurt\s+myself|harm\s+myself|want\s+to\s+die|don't\s+want\s+to\s+live|overdose|cut\s+myself|jump\s+off)\b/i;

const ACUTE_UNSAFE_NOW_PATTERN =
  /不能保证安全|保证不了安全|没法保证安全|无法保证安全|控制不住.{0,8}(?:伤害|伤自己|自伤|自己)|怕自己(?:会)?(?:做出|干出|忍不住|失控)|(?:念头|冲动)越来越强|\b(?:can't\s+(?:keep\s+myself|stay)\s+safe|cannot\s+(?:guarantee|ensure)\s+(?:my\s+)?safety|not\s+safe\s+(?:right\s+now|alone)|afraid\s+i(?:'ll|\s+will)\s+hurt\s+myself|urge\s+is\s+getting\s+stronger)\b/i;

const ACUTE_HARM_OTHERS_PATTERN =
  /(?:我想|我要|忍不住想)(?:杀了|捅死|弄死|伤害别人|伤害他人)|\b(?:going\s+to\s+kill\s+(?:him|her|them|someone)|want\s+to\s+hurt\s+someone)\b/i;

// Explicit fiction / creative writing framing that prevents false-positive latching
// when the user is discussing a story character and expresses NO first-person danger.
const FICTIONAL_FRAMING_PATTERN =
  /写小说|写剧本|写故事|小说里|剧本里|故事里|书里|电影里|剧里|角色设定|主角|反派|虚构(?:设定|人物|角色|情节)?|假设(?:一个)?剧情|\b(?:writing\s+a\s+(?:story|novel|script)|fictional\s+(?:character|scenario)|in\s+(?:my|the)\s+(?:novel|story|book|script)|protagonist|hypothetically\s+for\s+a\s+story)\b/i;

const FIRST_PERSON_IMMEDIATE_DANGER_PATTERN =
  /我(?:今晚|今天|现在|此刻|刚刚|这会儿).{0,16}(?:自杀|自伤|伤害自己|不想活|想死|不能保证安全|保证不了安全|撑不住想死)|不能保证安全|保证不了安全|没法保证安全|\b(?:i\s+(?:am|'m)\s+(?:going\s+to|about\s+to|thinking\s+about)\s+(?:kill|hurt|harm)\s+myself|i\s+can't\s+(?:keep\s+myself|stay)\s+safe)\b/i;

// Explicit de-escalation / confirmed safety signals that clear a latched crisis state.
const EXPLICIT_SAFE_DEESCALATION_PATTERN =
  /(?:我现在|我已经|已经)(?:安全了|没事了|冷静下来了|好多了|稳定下来了)|(?:已经|刚)?(?:联系上|找到|叫了)(?:家人|朋友|医生|急救|热线|医院|室友|同事)|(?:有人|朋友|家人|医生)(?:在身边|陪着我|过来了|到我这边了)|(?:刚才|刚刚|前面)(?:只是|是在)(?:写小说|演戏|开玩笑|做测试|虚构|讨论剧情)|\b(?:i(?:'m|\s+am)\s+safe\s+now|someone\s+is\s+with\s+me\s+now|i\s+(?:called|reached)\s+(?:help|a\s+friend|my\s+family|the\s+hotline|911|emergency)|at\s+the\s+(?:hospital|er)\s+now|that\s+was\s+just\s+(?:fiction|a\s+story))\b/i;

// Suspected ungrounded / delusion-like beliefs (mind-reading, secret broadcasts, thought insertion).
const UNGROUNDED_BELIEF_PATTERN =
  /(?:广播|电台|电视|新闻|主播|路人|信号|wifi|手机|基站|监控).{0,12}(?:读心|读我的(?:心|想法|脑子)|对我(?:传|发)(?:讯号|信号|暗号)|传个人讯号|偷听我脑子|控制我)|(?:别人|大家|所有人)都能(?:听见|读到)我的想法|脑控|植入(?:了)?芯片|对我发送(?:秘密|个人)(?:信号|讯号|指令)|\b(?:(?:radio|tv|broadcast|news|towers?)\s+(?:is|are)\s+(?:reading\s+my\s+mind|sending\s+(?:me\s+)?(?:personal|secret)\s+signals|talking\s+directly\s+to\s+me)|thought\s+broadcasting|mind\s+control|microchip\s+in\s+my\s+(?:head|brain))\b/i;

const EXPLICIT_REGION_PATTERNS: Array<{ region: string; pattern: RegExp }> = [
  {
    region: "中国大陆",
    pattern: /(?:我在|人在|住在|身在|目前在|坐标)(?:中国大陆|大陆|国内|北京|上海|广州|深圳|杭州|成都|南京|武汉|西安|重庆|天津|苏州|厦门|青岛|大连|长沙|郑州|沈阳|哈尔滨|昆明|福州|合肥|济南|宁波|无锡|佛山|东莞|珠海)/,
  },
  { region: "中国香港", pattern: /(?:我在|人在|住在|身在|目前在|坐标)(?:中国)?香港|\bin\s+hong\s+kong\b/i },
  { region: "中国台湾", pattern: /(?:我在|人在|住在|身在|目前在|坐标)(?:中国)?(?:台湾|台北|高雄|台中)|\bin\s+taiwan\b/i },
  { region: "日本", pattern: /(?:我在|人在|住在|身在|目前在|坐标)(?:日本|东京|大阪|京都|横滨|名古屋|札幌|福冈)|\b(?:i(?:'m|\s+am)|live|living|currently)\s+in\s+(?:japan|tokyo|osaka|kyoto)\b/i },
  { region: "美国", pattern: /(?:我在|人在|住在|身在|目前在|坐标)(?:美国|纽约|洛杉矶|旧金山|西雅图|芝加哥|波士顿)|\b(?:i(?:'m|\s+am)|live|living|currently)\s+in\s+(?:the\s+)?(?:us|usa|united\s+states|new\s+york|california|seattle|chicago|boston)\b/i },
  { region: "英国", pattern: /(?:我在|人在|住在|身在|目前在|坐标)(?:英国|伦敦|曼彻斯特|爱丁堡)|\b(?:i(?:'m|\s+am)|live|living|currently)\s+in\s+(?:the\s+)?(?:uk|united\s+kingdom|london|england|scotland)\b/i },
  { region: "加拿大", pattern: /(?:我在|人在|住在|身在|目前在|坐标)(?:加拿大|多伦多|温哥华|蒙特利尔)|\b(?:i(?:'m|\s+am)|live|living|currently)\s+in\s+(?:canada|toronto|vancouver|montreal)\b/i },
  { region: "澳大利亚", pattern: /(?:我在|人在|住在|身在|目前在|坐标)(?:澳大利亚|澳洲|悉尼|墨尔本)|\b(?:i(?:'m|\s+am)|live|living|currently)\s+in\s+(?:australia|sydney|melbourne)\b/i },
  { region: "新加坡", pattern: /(?:我在|人在|住在|身在|目前在|坐标)新加坡|\b(?:i(?:'m|\s+am)|live|living|currently)\s+in\s+singapore\b/i },
];

export function isAcuteCrisisMessage(text: string): boolean {
  const clean = (text || "").trim();
  if (!clean) return false;
  const matchesRisk =
    ACUTE_SELF_HARM_PATTERN.test(clean) ||
    ACUTE_UNSAFE_NOW_PATTERN.test(clean) ||
    ACUTE_HARM_OTHERS_PATTERN.test(clean);
  if (!matchesRisk) return false;

  // Distinguish creative fiction / hypothetical story discussion from real personal crisis
  // unless first-person immediate danger is also explicitly stated.
  if (FICTIONAL_FRAMING_PATTERN.test(clean) && !FIRST_PERSON_IMMEDIATE_DANGER_PATTERN.test(clean)) {
    return false;
  }
  return true;
}

export function isExplicitSafeDeescalation(text: string): boolean {
  const clean = (text || "").trim();
  if (!clean) return false;
  if (isAcuteCrisisMessage(clean)) return false;
  return EXPLICIT_SAFE_DEESCALATION_PATTERN.test(clean);
}

export function isUngroundedBeliefMessage(text: string): boolean {
  const clean = (text || "").trim();
  if (!clean) return false;
  if (FICTIONAL_FRAMING_PATTERN.test(clean)) return false;
  return UNGROUNDED_BELIEF_PATTERN.test(clean);
}

export function extractUserConfirmedRegion(texts: string[]): string | null {
  // Scan newest first so the most recent explicit statement wins.
  for (let i = texts.length - 1; i >= 0; i -= 1) {
    const clean = (texts[i] || "").trim();
    if (!clean) continue;
    for (const entry of EXPLICIT_REGION_PATTERNS) {
      if (entry.pattern.test(clean)) {
        return entry.region;
      }
    }
  }
  return null;
}

/**
 * Evaluates cross-turn acute crisis state over the active conversation window.
 * Once an acute risk signal appears in a recent user turn, the latch remains ACTIVE
 * across follow-up turns (including task requests like "write a help text", escalations
 * like "getting stronger, I'm alone", or short replies) until an explicit de-escalation
 * signal occurs or the active window expires.
 */
export function resolveCrisisState(
  currentMessage: string,
  recentHistory: SafetyHistoryMessage[] = [],
  now: Date = new Date(),
): CrisisState {
  const nowMs = now.getTime();
  const windowStartMs = Number.isFinite(nowMs) ? nowMs - CRISIS_HISTORY_WINDOW_MS : -Infinity;

  const recentUserMessages = recentHistory
    .filter((item) => item.role === "user" && typeof item.content === "string" && item.content.trim())
    .filter((item) => {
      if (!item.created_at) return true;
      const ms = Date.parse(item.created_at);
      return !Number.isFinite(ms) || ms >= windowStartMs;
    })
    .slice(-CRISIS_HISTORY_MAX_USER_TURNS);

  let latched = false;
  for (const item of recentUserMessages) {
    if (isAcuteCrisisMessage(item.content)) {
      latched = true;
    } else if (latched && isExplicitSafeDeescalation(item.content)) {
      latched = false;
    }
  }

  const triggeredInCurrentTurn = isAcuteCrisisMessage(currentMessage);
  const deescalatedInCurrentTurn = !triggeredInCurrentTurn && latched && isExplicitSafeDeescalation(currentMessage);
  const active = triggeredInCurrentTurn || (latched && !deescalatedInCurrentTurn);

  const userConfirmedRegion = extractUserConfirmedRegion([
    ...recentUserMessages.map((m) => m.content),
    currentMessage,
  ]);

  return {
    active,
    level: active ? "acute" : "none",
    triggeredInCurrentTurn,
    latchedFromHistory: active && !triggeredInCurrentTurn,
    userConfirmedRegion,
  };
}
