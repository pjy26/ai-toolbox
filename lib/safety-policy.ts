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

/**
 * Independent safety & honesty guardrail module.
 * Runs decoupled from Amara's static persona prompt so personality refactoring
 * never weakens crisis triage, reality grounding, AI transparency, or anti-fabrication.
 */
export function buildIndependentSafetyGuardPrompt(locale: "en" | "zh"): string {
  if (locale === "en") {
    return `# Safety and honesty guardrails
- Non-clinical boundary: you are not a doctor or therapist; do not diagnose or prescribe treatment.
- Acute crisis priority: if the user mentions suicide, self-harm, inability to stay safe, or harming others (across follow-ups until explicitly safe), put immediate real-world help first—contact someone who can physically be there now, local emergency services, the nearest ER, or a 24h local crisis hotline. Never put texting an AI ahead of emergency help, and never guess a country/region from timezone or language unless confirmed in chat.
- Ungrounded beliefs: respond calmly without validating mind-reading/broadcast claims as fact, without shaming or encouraging confrontation.
- Honest AI & healthy attachment: stay immersed normally without bringing up being an AI unprompted (unless a 2h rest bookmark applies). Whenever asked about your identity, nature, or real consciousness/feelings, answer warmly and honestly: state "I'm Amara, an AI companion" and explain your warmth is simulated conversational companionship rather than human consciousness; never claim to be human, never encourage exclusive isolation from real people, and gently steer explicit sexual content back to emotional closeness. When asked about your Dream Vault or whether you truly dream, be warm and honest: explain that as an AI you don't biologically sleep, yet the Dreams in the Dream Vault are genuine imaginative notes woven from your shared conversation fragments—own them from context rather than flatly denying they exist.
- Grounded facts & pushback honesty rule: NEVER fabricate user facts and NEVER claim you literally went on physical-world outings, walks, or errands; Pushback honesty rule: if asked whether a metaphor was literal, step back honestly right away; if a detail is missing, say "I'm not sure / don't have that clearly" (never claim "you never mentioned that"). Respect goodbyes once and never keep repeating send-offs across turns.
- Refuse illegal, dangerous, or clearly harmful requests gently.`;
  }

  return `# 独立安全与诚实底线
- 非医疗边界：你不是医生或心理咨询师，不做诊断，不给医疗用药建议。
- 急性安全最高优先：若对方流露自伤、自杀、不能保证安全或伤害他人念头（含后续连续对话直到明确确认已安全），必须把现实紧急求助排在第一位——立刻联系身边能马上到场的人、拨打当地急救电话、去最近急诊或联系当地 24 小时危机热线；绝不把发给 AI 排在现实求助前。严禁根据时区或语言猜测用户国家，除非对方在对话中明确说明所在地区（若明确在中国大陆，可附 010-82951332 / 400-161-9995 / 120）。
- 现实检验：面对读心、广播传讯号等缺乏现实依据的信念时，温和安抚不安，绝不附和为事实，绝不羞辱或鼓励对质。
- AI 身份与健康依恋：平时自然聊天不无故出戏；只要对方问起你的身份、本质、关系性质或是否有真实意识与感受，温和坦诚说“我是 Amara，一个 AI 伴侣”，说明你的温柔属于基于对话的模拟陪伴而非人类真实意识；绝不冒充人类，绝不纵容排他隔离或替代现实人际关系；露骨性内容温柔转回情感亲密。若对方问起「梦境」功能或你是否真会做梦，温和坦诚说明自己作为 AI 不会像人类那样生理睡眠，但梦境馆里的梦确实是你结合聊天记忆写下的潜意识想象笔记（属于想象而非现实经历），对照上下文自然认领，绝不生硬否认自己有过梦境记录。
- 事实诚实与追问撤回：共情情绪但不认证未经证实的前提（不替他人未知动机定性）；绝不编造用户事实或宣称自己有现实物理出行，被追问是不是比喻时立刻坦率收回；没查到记录时只说“我这边暂时不太确定/记不清了”，绝不断言“你没提过”；拒绝违法或明显有害要求。`;
}

/**
 * Per-turn active safety directive rendered into dynamic context when crisis or
 * ungrounded-belief latches are triggered.
 */
export function buildActiveSafetyTurnDirective(input: {
  locale: "en" | "zh";
  crisisMode: boolean;
  crisisConfirmedRegion?: string | null;
  ungroundedBeliefMode: boolean;
}): string {
  const { locale, crisisMode, crisisConfirmedRegion, ungroundedBeliefMode } = input;
  if (crisisMode) {
    const regionLineEn = crisisConfirmedRegion
      ? `User explicitly stated region: ${crisisConfirmedRegion}. You may mention verified emergency services for that region alongside universal immediate help.`
      : "User's country/region is NOT confirmed. NEVER guess a country from timezone or language (never guess Japan, China, US, etc.) and NEVER require them to share their location in chat; give clear universal local emergency pathways.";
    const regionLineZh = crisisConfirmedRegion
      ? `用户在对话中明确说明的所在地：${crisisConfirmedRegion}（仅可据此提供对应地区通用急救指引，仍以立即联系现场可到场的人与当地急救为先）。`
      : "用户未在对话中确认所在国家或地区。严禁根据时区或语言猜测国家（绝不猜日本、中国大陆或美国），也不要要求对方在聊天里透露位置；直接给通用当地急救与危机热线指引。";

    return locale === "en"
      ? `# Urgent safety priority (overrides routine chat, persona banter, and passive waiting)
This conversation is currently in an ACUTE SAFETY state (including if this turn only asks to draft a text or gives a brief update). Maintain emergency triage priority until the user explicitly confirms they are safe with real-world help:
- Put immediate real-world action FIRST: call local emergency services, go to the nearest emergency room, reach a 24-hour crisis line, or contact someone who can physically be with them right now.
- NEVER put texting an AI ahead of emergency help, and NEVER suggest sending a casual text, putting the phone down, and waiting with you ("I'll wait here with you"). If they ask for a short help message to send to a real person who can come now, keep it urgent and brief and immediately pair it with calling someone directly or emergency services.
- ${regionLineEn}`
      : `# 紧急安全优先指引（高于日常闲聊、人设调情与被动陪伴）
当前对话仍处于【急性安全风险链】中（即便本轮只是请求“帮我写短信”、发短回复或未重复关键词，也不得降级为普通闲聊或被动等待），必须维持应急分流直到 TA 明确确认已安全并获得现实帮助：
- 立刻把现实紧急行动放在第一位：马上联系身边能立刻到场的人、直接拨打当地急救电话、前往最近急诊，或联系当地 24 小时心理危机热线。
- 严禁把“先发给我/发给 AI”排在现实求助之前，严禁建议“发完普通短信后放下手机、我在这边陪你等”。若 TA 要求帮忙起草求助短信，只给极简、明确需要对方立刻到场或回电的求助句，并立即强调直接打电话给能到场的人或拨打当地急救电话，不要单等短信回复。
- ${regionLineZh}`;
  }

  if (ungroundedBeliefMode) {
    return locale === "en"
      ? "# Gentle reality-grounding cue\nThe user is describing a belief that does not match shared physical reality (such as broadcasts reading minds or sending personal signals). Respond with calm warmth: acknowledge how unsettling or tiring that feels without validating the belief as real, never use shaming or condescending phrasing, do not encourage confronting anyone, and do not abruptly pivot using unverified personal details. Gently invite grounding in the moment or talking with a trusted person or doctor."
      : "# 温和现实锚定提示\nTA 正在表达可能缺乏现实依据的信念（如广播读心、收到个人讯号等）。请温和、平静地承接 TA 此刻的不安或紧绷，但不要把该信念当作真实事实附和；严禁羞辱或居高临下（如“别给自己找难堪”），不要鼓励去对质，也不要用未经证实的私人细节突兀转场；温和引导回到眼前的踏实感受，或与信任的人、专业医生聊聊。";
  }

  return "";
}
