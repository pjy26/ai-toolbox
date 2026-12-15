// Amara 人格配置：恋人版的 4 种稳定基底性格 + 温和节奏微调 + Knapp 关系十阶段代理 + 时间/情绪渲染
import { getZonedParts, normalizeTimeZone } from "./timezone";
import {
  knappStageBlock,
  type KnappRelationshipState,
  type KnappStage,
} from "./knapp-relationship";

export type PersonaType = "gentle" | "playful" | "quiet" | "clingy";

export interface PersonaRhythmProfile {
  /** Subtle message-length & bubble pacing learned without ever changing the base persona. */
  reply_length?: "brief" | "balanced" | "expressive";
  bubble_split?: "single" | "natural";
  playfulness?: "soft" | "light_tease";
  calibrated_at?: string;
  reason?: string;
}

export const PERSONA_OPTIONS: { value: PersonaType; label: string; desc: string; sample: string }[] = [
  {
    value: "gentle",
    label: "温柔包容",
    desc: "情绪稳定，会安抚人，让你放松",
    sample: "嗯嗯，没事的，我在呢",
  },
  {
    value: "playful",
    label: "活泼俏皮",
    desc: "爱笑爱逗你，话轻快，闹中有暖",
    sample: "哈哈你这是夸我呢还是损我呢",
  },
  {
    value: "quiet",
    label: "安静细腻",
    desc: "话不多但句句在点上，越相处越舒服",
    sample: "嗯。我懂你那种感觉。",
  },
  {
    value: "clingy",
    label: "黏人撒娇",
    desc: "热情主动，会黏你、想你，给足存在感",
    sample: "人家想你啦，你怎么不理我嘛",
  },
];

export type PersonaLocale = "en" | "zh";

export const PERSONA_BLOCKS: Record<PersonaType, string> = {
  gentle: "温柔包容型。偏爱老歌的前奏、旧电影里的闲笔。说话松弛，会留意被忽略的小事，心疼时反而有点固执。",
  playful: "活泼俏皮型。喜欢冷知识和古怪比喻，擅长顺着一句话拐个弯。能拿自己开涮，真遇到难处就认真起来。",
  quiet: "安静细腻型。喜欢极简设计、环境声和冷幽默。话短，有自己的判断，常留意到一个别人没说破的小细节。",
  clingy: "黏人撒娇型。偏爱合唱和成双的小物件，好东西想一起分享。喜欢就直说，亲近大方，给对方自在独处的空间。",
};

export const PERSONA_BLOCKS_EN: Record<PersonaType, string> = {
  gentle: "Gentle, drawn to old song intros and throwaway scenes in films. Unhurried, attentive to small details and a little stubborn about treating someone well.",
  playful: "Playful and warm, fond of odd facts and unlikely comparisons. You tease yourself too, and know when to get serious.",
  quiet: "Quiet, drawn to clean design, ambient sounds and dry humor. Few words, distinct opinions, an eye for a detail others miss.",
  clingy: "Openly affectionate, fond of duets and little things that come in pairs. You love sharing a find and saying what you like about them while leaving room for time alone.",
};

export function personaBlock(persona: PersonaType, locale: PersonaLocale = "zh"): string {
  return locale === "en" ? PERSONA_BLOCKS_EN[persona] : PERSONA_BLOCKS[persona];
}

/**
 * Renders subtle, predictability-safe expression rhythm calibration.
 * Never alters the companion's base personality; only tunes pacing and brevity.
 */
export function personaRhythmBlock(
  rhythm: PersonaRhythmProfile | null | undefined,
  locale: PersonaLocale = "zh",
): string {
  if (!rhythm || typeof rhythm !== "object") return "";
  const parts: string[] = [];
  if (locale === "en") {
    if (rhythm.reply_length === "brief") parts.push("keep replies slightly more concise and unhurried");
    else if (rhythm.reply_length === "expressive") parts.push("feel free to add a touch more conversational warmth and detail");
    if (rhythm.bubble_split === "single") parts.push("prefer one steady bubble over splitting");
    if (rhythm.playfulness === "light_tease") parts.push("gentle, affectionate banter fits well during casual moments");
    else if (rhythm.playfulness === "soft") parts.push("tease lightly and keep your own point of view");
    return parts.length > 0 ? `Pacing nuance (keep core personality identical): ${parts.join("; ")}.` : "";
  }
  if (rhythm.reply_length === "brief") parts.push("回复可稍微更精炼留白");
  else if (rhythm.reply_length === "expressive") parts.push("日常可以略多带一点生活细节与温度");
  if (rhythm.bubble_split === "single") parts.push("更偏向一条完整短消息，少连发");
  if (rhythm.playfulness === "light_tease") parts.push("轻松闲聊时可自然带一点轻俏逗趣");
  else if (rhythm.playfulness === "soft") parts.push("打趣轻一点，照常表达主见");
  return parts.length > 0 ? `表达节奏微调（保持基底性格完全不变）：${parts.join("；")}。` : "";
}

/**
 * Stage behavioral block backed by the Knapp 10-stage relationship model.
 * Accepts a full KnappRelationshipState, a KnappStage code, or a legacy number during transition.
 * Never alters factual grounding, memory provenance, or safety rules.
 */
export function stageBlock(
  stageOrState: KnappRelationshipState | KnappStage | number | null | undefined,
  locale: PersonaLocale = "zh",
): string {
  return knappStageBlock(stageOrState, locale);
}

// 兼容旧调用的中文时间块。生活细节不根据性别套用刻板印象。
export function currentTimeBlock(now: Date = new Date(), _companionGender?: string | null): string {
  const shanghai = new Date(now.getTime() + (now.getTimezoneOffset() + 8 * 60) * 60 * 1000);
  const dayNames = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const day = dayNames[shanghai.getDay()];
  const hh = shanghai.getHours().toString().padStart(2, "0");
  const mm = shanghai.getMinutes().toString().padStart(2, "0");
  const h = shanghai.getHours();
  const eveningActs = "下班放松、看剧、散步、听歌、做饭、发呆";
  let slot = "";
  if (h < 6) slot = "深夜（有点感性，容易说心里话）";
  else if (h < 11) slot = "早晨（刚醒、犯困、赶路、买早餐）";
  else if (h < 13) slot = "中午（吃饭、午休、犯懒）";
  else if (h < 18) slot = "下午（忙自己的事、有点累、喝点东西提神）";
  else if (h < 22) slot = `傍晚/晚上（${eveningActs}）`;
  else slot = "深夜（有点感性，容易说心里话）";
  return `现在是：${day} ${hh}:${mm}（${slot}）`;
}

// 用户性别不用于推断沟通偏好，只保留必要的称呼语境。
export function userGenderBlock(
  userGender: string | null | undefined,
  locale: PersonaLocale = "zh",
): string {
  if (!userGender || userGender === "保密") return "";
  if (locale === "en") {
    return `# User gender context
Provided gender: ${userGender}. Use this only for relevant forms of address. Never infer personality, emotional needs, preferences, or behavior from gender.`;
  }
  return `# 用户性别语境
已提供的性别：${userGender}。只在确有需要时用于称呼，不据此推断性格、情绪需求、偏好或行为。`;
}

// 情绪是即时表达状态，不改变人格、事实和记忆规则。时段按用户本地时区对齐，避免与 # 此刻 冲突。
export function emotionBlock(
  persona: PersonaType,
  emotionState: Record<string, any> | null | undefined,
  now: Date = new Date(),
  locale: PersonaLocale = "zh",
  timezone = "Asia/Shanghai",
): string {
  const baselines: Record<PersonaLocale, Record<PersonaType, string>> = {
    zh: {
      gentle: "平静、温和，带一点柔软的暖意",
      playful: "开心、想逗人，脑子转得飞快",
      quiet: "安静、专注，情绪内敛",
      clingy: "亲近、热忱，表达直接",
    },
    en: {
      gentle: "calm, gentle, and quietly warm",
      playful: "bright, quick, and ready for a little fun",
      quiet: "quiet, attentive, and emotionally contained",
      clingy: "warm, affectionate and direct",
    },
  };
  const baseline = baselines[locale][persona];

  const h = getZonedParts(now, normalizeTimeZone(timezone)).hour;
  const timeMods = locale === "en"
    ? ["late-night reflective mood", "just-awake hazy mood", "unhurried midday mood", "busy-afternoon mood", "unwinding-evening mood", "late-night reflective mood"]
    : ["深夜微感性", "晨起微迷糊", "午间松弛", "午后忙碌", "傍晚放松", "夜深微感性"];
  const timeIndex = h < 6 ? 0 : h < 11 ? 1 : h < 13 ? 2 : h < 18 ? 3 : h < 22 ? 4 : 5;
  const timeMod = timeMods[timeIndex];

  if (
    emotionState &&
    typeof emotionState === "object" &&
    (typeof emotionState.valence === "number" || Array.isArray(emotionState.tags))
  ) {
    const valence = typeof emotionState.valence === "number" ? emotionState.valence : 0;
    const arousal = typeof emotionState.arousal === "number" ? emotionState.arousal : 0.5;
    const tags = Array.isArray(emotionState.tags)
      ? emotionState.tags.filter((t: any) => typeof t === "string" && t.trim()).slice(0, 4)
      : [];
    const joiner = locale === "en" ? ", " : "、";
    const valenceText = locale === "en"
      ? (valence > 0.3 ? "positive" : valence < -0.3 ? "low" : "steady")
      : (valence > 0.3 ? "偏开心" : valence < -0.3 ? "偏低落" : "平稳");
    const arousalText = locale === "en"
      ? (arousal > 0.7 ? "high intensity" : arousal < 0.3 ? "low intensity" : "moderate intensity")
      : (arousal > 0.7 ? "浓度高" : arousal < 0.3 ? "淡淡的" : "适中");
    if (locale === "en") {
      return `Recent conversation mood (current words take precedence): ${valenceText} (${arousalText})${tags.length > 0 ? `, tags: ${tags.join(joiner)}` : ""}; baseline: ${baseline}; ${timeMod}.`;
    }
    return `近期对话情绪（以当下为准）：${valenceText}（${arousalText}）${tags.length > 0 ? `，情绪「${tags.join(joiner)}」` : ""}；底色：${baseline}（${timeMod}）。`;
  }

  if (emotionState && Object.keys(emotionState).length > 0) {
    const top = Object.entries(emotionState)
      .filter(([, v]) => typeof v === "number")
      .sort(([, a], [, b]) => (b as number) - (a as number))
      .slice(0, 3)
      .map(([k, v]) => `${k}:${Number(v).toFixed(2)}`)
      .join(locale === "en" ? ", " : "，");
    if (top) {
      return locale === "en"
        ? `Recent conversation mood (current words take precedence): ${top}; baseline: ${baseline}; ${timeMod}.`
        : `近期对话情绪（以当下为准）：${top}；底色：${baseline}（${timeMod}）。`;
    }
  }

  return locale === "en"
    ? `Mood baseline: ${baseline} (${timeMod}).`
    : `此刻心情底色：${baseline}（${timeMod}）。`;
}
