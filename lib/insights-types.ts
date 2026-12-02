import type { Locale } from "@/lib/i18n";

export type MoodWeatherCode = "sunny" | "warm_breeze" | "cloudy" | "rain" | "starry_quiet";
export type ComfortStyle = "empathy_first" | "balanced" | "gentle_clarity";

export interface EmotionSnapshotRow {
  id?: string;
  local_date: string;
  valence: number;
  arousal: number;
  weather_code: MoodWeatherCode;
  hour_of_day?: number | null;
  is_late_night?: boolean;
  created_at?: string;
}

export interface DailyMoodPoint {
  date: string;
  weather: MoodWeatherCode;
  avgValence: number;
  count: number;
  lateNight: boolean;
}

export interface SoulRadarAxis {
  key: "expression" | "comfort" | "pacing" | "sensitivity" | "warmth";
  label: string;
  score: number;
  description: string;
}

export interface BondLexiconEntry {
  term: string;
  meaning: string;
  fuzzy_when: string;
}

export interface GrowthArcEntry {
  theme: string;
  then_text: string;
  now_text: string;
  status: "eased" | "growing" | "in_progress";
}

export interface InsightsSnapshotPayload {
  observation_note: string;
  mood_insights: {
    healing_anchors: string[];
    gentle_stressors: string[];
    rhythm_note: string;
  };
  bond_lexicon: BondLexiconEntry[];
  soul_portrait: {
    radar: SoulRadarAxis[];
    impression_card: string;
    comfort_preference: ComfortStyle;
    comfort_note: string;
    values: string[];
  };
  growth_arcs: GrowthArcEntry[];
  prompt_anchor: string;
}

export function classifyMoodWeather(
  valence: number,
  _arousal: number,
  isLateNight = false,
): MoodWeatherCode {
  if (valence >= 0.35) return "sunny";
  if (valence >= 0.05) return "warm_breeze";
  if (valence <= -0.3) return "rain";
  if (isLateNight) return "starry_quiet";
  return "cloudy";
}

export function moodWeatherMeta(code: MoodWeatherCode, locale: Locale): {
  label: string;
  color: string;
  bg: string;
} {
  const table: Record<MoodWeatherCode, { zh: string; en: string; color: string; bg: string }> = {
    sunny: { zh: "晴朗轻快", en: "Bright & light", color: "#b56b32", bg: "#f7e3c4" },
    warm_breeze: { zh: "微风暖意", en: "Warm breeze", color: "#5e7d54", bg: "#e4efe0" },
    cloudy: { zh: "安静微阴", en: "Soft overcast", color: "#6d747a", bg: "#e5e7e9" },
    rain: { zh: "需要被接住的雨", en: "Gentle rain", color: "#4d6785", bg: "#dde6f0" },
    starry_quiet: { zh: "深夜星光", en: "Quiet late night", color: "#6c567b", bg: "#eae2f0" },
  };
  const item = table[code] || table.warm_breeze;
  return { label: item[locale], color: item.color, bg: item.bg };
}

export function comfortStyleLabel(style: ComfortStyle, locale: Locale): {
  title: string;
  hint: string;
} {
  const map: Record<ComfortStyle, { zh: { title: string; hint: string }; en: { title: string; hint: string } }> = {
    empathy_first: {
      zh: { title: "先安静听我说、抱抱共情", hint: "情绪来的时候，不需要急着给方案，只要先稳稳接住就好。" },
      en: { title: "Empathy & quiet holding first", hint: "When things feel heavy, stay close and listen before offering ideas." },
    },
    balanced: {
      zh: { title: "先听我倾诉，再轻轻一起想办法", hint: "情绪落定后，可以顺手帮我理一理头绪，不催促也不说教。" },
      en: { title: "Listen first, then gently brainstorm", hint: "Validate feelings first, then offer low-pressure clarity when ready." },
    },
    gentle_clarity: {
      zh: { title: "温柔但清晰地帮我理顺思绪", hint: "陪伴之余，很喜欢你帮我拆解卡住的地方，让我看到下一步。" },
      en: { title: "Warm presence with gentle clarity", hint: "Alongside warmth, help untangle knots and see the next small step." },
    },
  };
  return (map[style] || map.balanced)[locale];
}

export function fuzzyTimeAgo(isoDate: string | null | undefined, locale: Locale, now = new Date()): string {
  if (!isoDate) return locale === "zh" ? "前阵子聊起过" : "From an earlier chat";
  const ms = Date.parse(isoDate);
  if (!Number.isFinite(ms)) return locale === "zh" ? "前阵子聊起过" : "From an earlier chat";
  const diffDays = Math.max(0, Math.floor((now.getTime() - ms) / 86_400_000));
  if (locale === "zh") {
    if (diffDays <= 1) return "就在最近";
    if (diffDays <= 6) return "这几天聊起过";
    if (diffDays <= 21) return "前阵子提到过";
    if (diffDays <= 60) return "上个月留下的";
    return "更早以前记下的";
  }
  if (diffDays <= 1) return "Just recently";
  if (diffDays <= 6) return "From the past few days";
  if (diffDays <= 21) return "From a little while ago";
  if (diffDays <= 60) return "From last month";
  return "From earlier in our story";
}
