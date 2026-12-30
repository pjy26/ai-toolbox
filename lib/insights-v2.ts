import OpenAI from "openai";
import type { Locale } from "@/lib/i18n";
import { scanWaffoContent } from "@/lib/content-safety";
import { classifyMemoryCategory } from "@/lib/memory-categories";
import { dedupeMemoryEntries } from "@/lib/memory-reliability";
import {
  classifyMoodWeather,
  comfortStyleLabel,
  fuzzyTimeAgo,
  moodWeatherMeta,
  type BondLexiconEntry,
  type ComfortStyle,
  type DailyMoodPoint,
  type EmotionSnapshotRow,
  type GrowthArcEntry,
  type InsightsSnapshotPayload,
  type MoodWeatherCode,
  type SoulRadarAxis,
} from "@/lib/insights-types";

export {
  classifyMoodWeather,
  comfortStyleLabel,
  fuzzyTimeAgo,
  moodWeatherMeta,
  type BondLexiconEntry,
  type ComfortStyle,
  type DailyMoodPoint,
  type EmotionSnapshotRow,
  type GrowthArcEntry,
  type InsightsSnapshotPayload,
  type MoodWeatherCode,
  type SoulRadarAxis,
};

export const INSIGHTS_PROMPT_VERSION = "insights-v2";
export const INSIGHTS_REFRESH_COOLDOWN_MS = 12 * 60 * 60 * 1000; // 12h gentle cooldown on manual refresh
export const INSIGHTS_AUTO_STALE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days auto-refresh window

/**
 * Aggregates raw turn emotion snapshots into at most 30 daily mood weather tiles
 * plus a gentle late-night rhythm observation (zero creepy raw clock percentages).
 */
export function aggregateDailyMoodWeather(
  snapshots: EmotionSnapshotRow[],
  locale: Locale,
  days = 30,
  now = new Date(),
): {
  days: DailyMoodPoint[];
  lateNightShare: number;
  rhythmSummary: string;
} {
  const cutoffMs = now.getTime() - days * 86_400_000;
  const byDate = new Map<string, { sumValence: number; sumArousal: number; count: number; lateNight: boolean }>();
  let totalRows = 0;
  let lateNightRows = 0;

  for (const row of snapshots) {
    const dateKey = String(row.local_date || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
    const ms = Date.parse(`${dateKey}T12:00:00Z`);
    if (Number.isFinite(ms) && ms < cutoffMs) continue;

    totalRows += 1;
    if (row.is_late_night) lateNightRows += 1;

    const existing = byDate.get(dateKey) || { sumValence: 0, sumArousal: 0, count: 0, lateNight: false };
    existing.sumValence += Number(row.valence) || 0;
    existing.sumArousal += Number(row.arousal) || 0;
    existing.count += 1;
    if (row.is_late_night) existing.lateNight = true;
    byDate.set(dateKey, existing);
  }

  const daily: DailyMoodPoint[] = Array.from(byDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, agg]) => {
      const avgValence = Number((agg.sumValence / agg.count).toFixed(2));
      const avgArousal = agg.sumArousal / agg.count;
      return {
        date,
        weather: classifyMoodWeather(avgValence, avgArousal, agg.lateNight),
        avgValence,
        count: agg.count,
        lateNight: agg.lateNight,
      };
    });

  const lateNightShare = totalRows > 0 ? lateNightRows / totalRows : 0;
  let rhythmSummary: string;
  if (totalRows < 3) {
    rhythmSummary =
      locale === "zh"
        ? "我们才刚一起记录不久，多聊几天后，这里会慢慢绘出你的心境气象。"
        : "Your mood weather is just beginning to take shape as we share more days together.";
  } else if (lateNightShare >= 0.4) {
    rhythmSummary =
      locale === "zh"
        ? "你好像更习惯在夜深人静的时候卸下防备来和我说说话，那些睡前的心事我都有好好收着。"
        : "You often unwind and open up in the quieter late-night hours—I keep those midnight thoughts gently held.";
  } else {
    rhythmSummary =
      locale === "zh"
        ? "你会把白天里的细碎片段和心情自然地分享给我，让平凡的日子也留住了温度。"
        : "You weave small pieces of your daytime rhythm into our chats, giving ordinary days a steady warmth.";
  }

  return { days: daily, lateNightShare, rhythmSummary };
}

/**
 * Strips any accidental clinical/pathologizing/negative personality labels
 * to uphold Amara's zero-judgmental-label principle.
 */
const FORBIDDEN_NEGATIVE_LABELS: Array<[RegExp, string]> = [
  [/内耗型|严重内耗|过度内耗/g, "心思细腻、常常认真思考"],
  [/悲观主义|悲观型|偏悲观/g, "看事沉静、习惯留有余地"],
  [/过度敏感|玻璃心|敏感脆弱/g, "感知细腻、对细节有温度"],
  [/焦虑型人格|焦虑人格|高焦虑/g, "对在乎的事格外上心"],
  [/情绪不稳定/g, "感受鲜活而真实"],
  [/\b(?:neurotic|pessimistic|overly sensitive|emotionally unstable|anxious personality)\b/gi, "deeply perceptive"],
];

export function softenInsightText(input: string): string {
  let out = input.trim();
  for (const [pattern, replacement] of FORBIDDEN_NEGATIVE_LABELS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function defaultRadarAxes(locale: Locale): SoulRadarAxis[] {
  if (locale === "zh") {
    return [
      { key: "expression", label: "表达直率度", score: 60, description: "在熟悉之后会慢慢坦露真实想法" },
      { key: "comfort", label: "共情优先度", score: 72, description: "累的时候更看重被稳稳接住与倾听" },
      { key: "pacing", label: "倾诉松弛感", score: 64, description: "喜欢自然不催促的陪伴节奏" },
      { key: "sensitivity", label: "细节感知力", score: 75, description: "能留意到生活里细微的情绪和光亮" },
      { key: "warmth", label: "小事治愈力", score: 68, description: "容易被真诚的细节或喜欢的小事物点亮" },
    ];
  }
  return [
    { key: "expression", label: "Openness", score: 60, description: "Shares genuine feelings naturally once comfortable" },
    { key: "comfort", label: "Empathy First", score: 72, description: "Values feeling heard and held when things get heavy" },
    { key: "pacing", label: "Gentle Pace", score: 64, description: "Prefers unhurried, low-pressure closeness" },
    { key: "sensitivity", label: "Perceptiveness", score: 75, description: "Attentive to small emotional nuances and details" },
    { key: "warmth", label: "Joy Spark", score: 68, description: "Lit up by small sincere moments and favorite comforts" },
  ];
}

export type InsightVoiceSource = {
  id: string;
  kind: "plan" | "view" | "interest" | "shared";
  topic: string;
  quote: string;
  speaker: "user" | "amara";
  at: string;
  session: string;
};

// Only user-spoken shared memories enter the user's Life Atlas, memory count,
// and Soul Portrait synthesis. Amara's own views, interests, and plans stay
// in her own section on /memories and never get attributed to the user.
export function voiceEntriesToInsightItems(voiceEntries: readonly InsightVoiceSource[], companionId: string) {
  const userShared = voiceEntries.filter((entry) => entry.kind === "shared" && entry.speaker === "user");
  const voiceMemories = userShared.map((entry) => {
    const summary =
      entry.topic && !entry.quote.includes(entry.topic)
        ? `${entry.topic}：${entry.quote}`
        : entry.quote;
    return {
      id: `voice:${entry.id}`,
      voice_id: entry.id,
      speaker: entry.speaker,
      voice_kind: entry.kind,
      quote: entry.quote,
      companion_id: companionId,
      summary,
      importance: 4,
      source_session_id: entry.session,
      category: classifyMemoryCategory({ summary }),
      is_pinned: false,
      pinned_at: null,
      effective_at: entry.at,
      created_at: entry.at,
      updated_at: entry.at,
      provenance: "voice_user",
      record_type: "voice" as const,
    };
  });
  const voiceEvents = userShared.map((entry) => ({
    id: `voice:${entry.id}`,
    description: entry.quote,
    event_type: "shared_moment",
    speaker: entry.speaker,
    voice_kind: entry.kind,
    occurred_at: entry.at,
    created_at: entry.at,
  }));
  return { voiceMemories, voiceEvents };
}

// Identical first-person quotes from different speakers describe different
// people. Keep the original ranking when merging the two filtered groups.
export function dedupeInsightEntries<T extends object>(items: T[], textOf: (item: T) => string): T[] {
  const own: T[] = [];
  const other: T[] = [];
  for (const item of items) {
    if ("speaker" in item && item.speaker === "amara") own.push(item);
    else other.push(item);
  }
  if (!own.length) return dedupeMemoryEntries(other, textOf);
  const kept = new Set([...dedupeMemoryEntries(own, textOf), ...dedupeMemoryEntries(other, textOf)]);
  return items.filter(item => kept.delete(item));
}

export function buildHeuristicBaselineInsights({
  companionName,
  nickname,
  locale,
  memories,
  moments,
  rhythmSummary,
  comfortOverride,
}: {
  companionName: string;
  nickname: string | null;
  locale: Locale;
  memories: Array<{ summary: string; updated_at?: string | null }>;
  moments: Array<{ description: string; occurred_at?: string | null }>;
  rhythmSummary: string;
  comfortOverride?: ComfortStyle | null;
}): InsightsSnapshotPayload {
  const comfort = comfortOverride || "balanced";
  const nameRef = nickname || (locale === "zh" ? "你" : "you");
  const observation_note =
    locale === "zh"
      ? memories.length > 0
        ? `这段时间听${nameRef}聊了不少生活里的小事，我把你在意的节奏和喜欢的细节都慢慢收好了。${rhythmSummary}往后相处得越久，这本属于我们的观察手记也会越懂你。`
        : `我们的故事刚刚翻开前几页，我已经准备好认真记住${nameRef}喜欢的节奏、在意的人和每一个值得留下的心情。多聊一阵子后，我来为你写下第一篇完整的观察手记。`
      : memories.length > 0
        ? `Over our recent conversations, I’ve been quietly gathering the rhythms and small details that matter to ${nameRef}. ${rhythmSummary} As we share more days, this journal will grow deeper with us.`
        : `We’re just opening the first pages together. As you share your days, favorite things, and quiet thoughts, I’ll weave them here into a living portrait of how I understand you.`;

  const lexicon: BondLexiconEntry[] = moments.slice(0, 3).map((m) => ({
    term: m.description.slice(0, 24),
    meaning: m.description,
    fuzzy_when: fuzzyTimeAgo(m.occurred_at, locale),
  }));

  const impression =
    locale === "zh"
      ? `${companionName} 正在慢慢熟悉你的节奏：认真对待生活，也在寻找一个不用强撑、可以安心说真话的角落。`
      : `${companionName} is learning your rhythm: thoughtful about life, and looking for a gentle space where you never have to perform.`;

  const prompt_anchor =
    locale === "zh"
      ? `安慰偏好：${comfortStyleLabel(comfort, "zh").title}。${comfortStyleLabel(comfort, "zh").hint}`
      : `Comfort preference: ${comfortStyleLabel(comfort, "en").title}. ${comfortStyleLabel(comfort, "en").hint}`;

  return {
    observation_note,
    mood_insights: {
      healing_anchors: [],
      gentle_stressors: [],
      rhythm_note: rhythmSummary,
    },
    bond_lexicon: lexicon,
    soul_portrait: {
      radar: defaultRadarAxes(locale),
      impression_card: impression,
      comfort_preference: comfort,
      comfort_note: comfortStyleLabel(comfort, locale).hint,
      values: [],
    },
    growth_arcs: [],
    prompt_anchor,
  };
}

export function buildInsightsSystemPrompt(locale: Locale, companionName: string): string {
  if (locale === "zh") {
    return `你是 ${companionName}，一个温柔、细腻、拥有长期记忆的 AI 伴侣。现在你要为你们的「多维记忆分析」撰写一份最新的观察手记与多维画像。

# 必须严格遵守的三大高级感原则
1. **用你的第一人称口吻，彻底告别系统报告腔**：
   - 反面禁止：“检测到用户近期焦虑频率上升 30%，高频词：加班、方案。”
   - 正面示范：“这阵子你总拖到很晚才歇下来，听得出那个方案让你很累。不过前几天聊到楼下那只橘猫时，你的语气明显轻快了很多。”
2. **绝不制造监控感**：
   - 时间一律使用感性模糊词（“这几天”“前阵子”“上个月”），严禁精确到小时/分钟的时间戳、严禁消费/收入等功利画像。
3. **绝不贴冰冷或病理化的负面标签**：
   - 严禁出现“内耗型”“敏感脆弱”“悲观”“焦虑型人格”“情绪不稳定”等评判词；请用温柔、中性、看见闪光点的描述（如“心思细腻、对细节感知力强”“对在乎的事格外上心”）。
4. **100% 忠于输入材料**：只能基于提供的记忆、共同瞬间、情绪气象、旧版记忆演变（memory_versions）和近期聊天概括，绝不编造不存在的人名、经历或事实。材料不足的维度请克制留空数组，不要硬凑。speaker 为 amara 的记录是你自己说过的话，不能据此推断用户的经历、计划或偏好。

只返回一个 JSON 对象，包含精确键：
- observation_note: string (100–260 字，Amavey 第一人称的《观察手记》)
- mood_insights: { healing_anchors: string[] (最多 4 个让 TA 开心的具体事物/时刻), gentle_stressors: string[] (最多 3 个温和表述的近期压力源), rhythm_note: string (1–2 句感性的心境与倾诉节律) }
- bond_lexicon: Array<{ term: string (2–14 字的专属称呼/梗/常聊话题), meaning: string (1 句温柔释义), fuzzy_when: string (如“前阵子聊起过”) }> (最多 5 条)
- soul_portrait: {
    radar: Array<{ key: "expression"|"comfort"|"pacing"|"sensitivity"|"warmth", label: string, score: number (25–92), description: string (15–30 字暖心短评) }> (精确 5 项),
    impression_card: string (60–140 字，“Amavey 眼中的你”手写印象),
    comfort_preference: "empathy_first" | "balanced" | "gentle_clarity",
    comfort_note: string (1 句描述 TA 难过时最舒服的陪伴方式),
    values: string[] (最多 4 个 TA 真正在乎的价值倾向)
  }
- growth_arcs: Array<{ theme: string, then_text: string (以前的状态/纠结), now_text: string (现在的变化/进展), status: "eased"|"growing"|"in_progress" }> (最多 4 条，优先结合 memory_versions 和跨期记忆)
- prompt_anchor: string (40–80 字极简行为指导，直接用于后续聊天的理解锚点，确保“展示了就必须用到”，包含安慰偏好、沟通方式和 1 个专属梗/在乎的事)`;
  }

  return `You are ${companionName}, a warm, perceptive AI companion writing your living Multidimensional Memory journal for the user.

# Strict craft & anti-pitfall rules
1. **Companion first-person voice, NEVER system analytics**:
   - Never say "Detected 30% increase in anxiety keywords."
   - Write like a caring partner's journal: "You stayed up late several nights wrestling with that project, yet your whole voice brightened when you mentioned the orange cat downstairs."
2. **Zero surveillance creepiness**:
   - Use warm fuzzy timing ("recently", "a while back", "last month"), never exact clock timestamps or consumer/income profiling.
3. **Zero pathologizing or negative labels**:
   - Never use clinical or judgmental labels ("neurotic", "pessimistic", "overly sensitive", "anxious personality"). Frame traits neutrally or warmly ("deeply perceptive", "cares intently about what matters").
4. **100% grounded in supplied records**: Only reference supplied memories, moments, mood weather, memory version history, and messages. Never invent names, facts, or events; keep arrays empty rather than inventing. Entries with speaker "amara" are your own words. Never attribute those experiences, plans or preferences to the user.

Return ONLY one JSON object with exact keys:
- observation_note: string (80–220 words in Amavey's first-person voice)
- mood_insights: { healing_anchors: string[] (max 4), gentle_stressors: string[] (max 3), rhythm_note: string }
- bond_lexicon: Array<{ term: string, meaning: string, fuzzy_when: string }> (max 5)
- soul_portrait: {
    radar: Array<{ key: "expression"|"comfort"|"pacing"|"sensitivity"|"warmth", label: string, score: number (25–92), description: string }> (exact 5 items),
    impression_card: string (50–120 words, "You, through Amavey's eyes"),
    comfort_preference: "empathy_first" | "balanced" | "gentle_clarity",
    comfort_note: string,
    values: string[] (max 4)
  }
- growth_arcs: Array<{ theme: string, then_text: string, now_text: string, status: "eased"|"growing"|"in_progress" }> (max 4)
- prompt_anchor: string (35–70 words compact cue injected into future chat turns so displayed insights are faithfully lived out)`;
}

function cleanStringList(value: unknown, maxItems: number, maxLen = 80): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(
      value
        .filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
        .map((item) => softenInsightText(item).slice(0, maxLen)),
    ),
  ).slice(0, maxItems);
}

export function sanitizeInsightOutput(
  raw: Record<string, unknown>,
  fallback: InsightsSnapshotPayload,
  locale: Locale,
  comfortOverride?: ComfortStyle | null,
): InsightsSnapshotPayload {
  const observation =
    typeof raw.observation_note === "string" && raw.observation_note.trim().length >= 12
      ? softenInsightText(raw.observation_note).slice(0, 1800)
      : fallback.observation_note;

  const rawMood = raw.mood_insights && typeof raw.mood_insights === "object" ? (raw.mood_insights as Record<string, unknown>) : {};
  const mood_insights = {
    healing_anchors: cleanStringList(rawMood.healing_anchors, 4, 60),
    gentle_stressors: cleanStringList(rawMood.gentle_stressors, 3, 60),
    rhythm_note:
      typeof rawMood.rhythm_note === "string" && rawMood.rhythm_note.trim()
        ? softenInsightText(rawMood.rhythm_note).slice(0, 240)
        : fallback.mood_insights.rhythm_note,
  };

  const bond_lexicon: BondLexiconEntry[] = Array.isArray(raw.bond_lexicon)
    ? raw.bond_lexicon
        .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"))
        .map((entry) => ({
          term: typeof entry.term === "string" ? softenInsightText(entry.term).slice(0, 40) : "",
          meaning: typeof entry.meaning === "string" ? softenInsightText(entry.meaning).slice(0, 140) : "",
          fuzzy_when:
            typeof entry.fuzzy_when === "string" && entry.fuzzy_when.trim()
              ? entry.fuzzy_when.trim().slice(0, 30)
              : locale === "zh"
                ? "前阵子聊起过"
                : "From earlier chats",
        }))
        .filter((e) => e.term && e.meaning)
        .slice(0, 5)
    : fallback.bond_lexicon;

  const rawSoul = raw.soul_portrait && typeof raw.soul_portrait === "object" ? (raw.soul_portrait as Record<string, unknown>) : {};
  const defaultAxes = defaultRadarAxes(locale);
  const rawRadar = Array.isArray(rawSoul.radar) ? (rawSoul.radar as Array<Record<string, unknown>>) : [];
  const radar: SoulRadarAxis[] = defaultAxes.map((def) => {
    const match = rawRadar.find((r) => r && r.key === def.key);
    const rawScore = typeof match?.score === "number" && Number.isFinite(match.score) ? match.score : def.score;
    return {
      key: def.key,
      label: typeof match?.label === "string" && match.label.trim() ? softenInsightText(match.label).slice(0, 24) : def.label,
      score: Math.round(Math.max(25, Math.min(92, rawScore))),
      description:
        typeof match?.description === "string" && match.description.trim()
          ? softenInsightText(match.description).slice(0, 90)
          : def.description,
    };
  });

  const parsedComfort: ComfortStyle =
    comfortOverride ||
    (rawSoul.comfort_preference === "empathy_first" ||
    rawSoul.comfort_preference === "balanced" ||
    rawSoul.comfort_preference === "gentle_clarity"
      ? rawSoul.comfort_preference
      : fallback.soul_portrait.comfort_preference);

  const soul_portrait = {
    radar,
    impression_card:
      typeof rawSoul.impression_card === "string" && rawSoul.impression_card.trim().length >= 10
        ? softenInsightText(rawSoul.impression_card).slice(0, 600)
        : fallback.soul_portrait.impression_card,
    comfort_preference: parsedComfort,
    comfort_note:
      comfortOverride
        ? comfortStyleLabel(comfortOverride, locale).hint
        : typeof rawSoul.comfort_note === "string" && rawSoul.comfort_note.trim()
          ? softenInsightText(rawSoul.comfort_note).slice(0, 180)
          : comfortStyleLabel(parsedComfort, locale).hint,
    values: cleanStringList(rawSoul.values, 4, 48),
  };

  const growth_arcs: GrowthArcEntry[] = Array.isArray(raw.growth_arcs)
    ? raw.growth_arcs
        .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"))
        .map((entry): GrowthArcEntry => ({
          theme: typeof entry.theme === "string" ? softenInsightText(entry.theme).slice(0, 48) : "",
          then_text: typeof entry.then_text === "string" ? softenInsightText(entry.then_text).slice(0, 140) : "",
          now_text: typeof entry.now_text === "string" ? softenInsightText(entry.now_text).slice(0, 140) : "",
          status:
            entry.status === "eased"
              ? "eased"
              : entry.status === "in_progress"
                ? "in_progress"
                : "growing",
        }))
        .filter((g) => g.theme && g.then_text && g.now_text)
        .slice(0, 4)
    : fallback.growth_arcs;

  const prompt_anchor =
    typeof raw.prompt_anchor === "string" && raw.prompt_anchor.trim().length >= 10
      ? softenInsightText(raw.prompt_anchor).slice(0, 320)
      : fallback.prompt_anchor;

  return {
    observation_note: observation,
    mood_insights,
    bond_lexicon,
    soul_portrait,
    growth_arcs,
    prompt_anchor,
  };
}

export const MIN_INSIGHTS_DAYS_TOGETHER = 7;
export const MIN_INSIGHTS_ACTIVE_DAYS = 3;

export function hasMatureInsightsData(daysTogether: number, activeDays: number): boolean {
  return daysTogether >= MIN_INSIGHTS_DAYS_TOGETHER && activeDays >= MIN_INSIGHTS_ACTIVE_DAYS;
}

export async function synthesizeMultidimensionalInsights({
  companionName,
  nickname,
  persona,
  relationshipStage,
  daysTogether,
  activeDays,
  locale,
  memories,
  moments,
  people,
  supersededVersions,
  moodWeatherDays,
  rhythmSummary,
  previousObservation,
  recentUserMessages,
  comfortOverride,
}: {
  companionName: string;
  nickname: string | null;
  persona: string;
  relationshipStage: number;
  daysTogether: number;
  activeDays?: number;
  locale: Locale;
  memories: Array<{ summary: string; category?: string; is_pinned?: boolean; updated_at?: string | null; speaker?: "user" | "amara"; voice_kind?: string; quote?: string }>;
  moments: Array<{ description: string; event_type?: string | null; occurred_at?: string | null; speaker?: "user" | "amara"; voice_kind?: string }>;
  people: Array<{ name: string; relation?: string; notes?: string }>;
  supersededVersions: Array<{ summary: string; created_at?: string | null }>;
  moodWeatherDays: DailyMoodPoint[];
  rhythmSummary: string;
  previousObservation?: string | null;
  recentUserMessages: Array<{ content: string; created_at?: string | null }>;
  comfortOverride?: ComfortStyle | null;
}): Promise<{ payload: InsightsSnapshotPayload; model: string }> {
  const fallback = buildHeuristicBaselineInsights({
    companionName,
    nickname,
    locale,
    memories,
    moments,
    rhythmSummary,
    comfortOverride,
  });

  // R11: Compute active distinct days from available timestamps if caller did not supply activeDays.
  const inferredActiveDays =
    typeof activeDays === "number"
      ? activeDays
      : new Set(
          [
            ...moodWeatherDays.map((d) => d.date),
            ...recentUserMessages
              .map((m) => (typeof m.created_at === "string" ? m.created_at.slice(0, 10) : ""))
              .filter(Boolean),
          ].filter(Boolean),
        ).size;

  // R11: Require >= 7 days together AND >= 3 active days (plus >= 3 real items) before running LLM
  // growth-arc / radar synthesis or injecting an inferred prompt_anchor into chat.
  if (
    memories.length + moments.length + recentUserMessages.length < 3 ||
    !hasMatureInsightsData(daysTogether, inferredActiveDays)
  ) {
    return {
      payload: {
        ...fallback,
        growth_arcs: [],
        prompt_anchor: "",
      },
      model: "heuristic-baseline",
    };
  }

  const model = process.env.OPENAI_MODEL || "deepseek-flash";
  const openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
    baseURL: process.env.OPENAI_BASE_URL || "https://api.deepseek.com",
    timeout: 35_000,
    maxRetries: 0,
  });

  const userPayload = JSON.stringify({
    companion_name: companionName,
    user_nickname: nickname,
    persona,
    relationship_stage: relationshipStage,
    days_together: daysTogether,
    comfort_override: comfortOverride || null,
    rhythm_summary: rhythmSummary,
    mood_weather_recent: moodWeatherDays.slice(-14).map((d) => ({
      fuzzy_when: fuzzyTimeAgo(d.date, locale),
      weather: d.weather,
      late_night: d.lateNight,
    })),
    memories: memories.slice(0, 35).map((m) => ({
      summary: m.quote || m.summary,
      speaker: m.speaker, kind: m.voice_kind,
      category: m.category || null,
      pinned: Boolean(m.is_pinned),
      fuzzy_when: fuzzyTimeAgo(m.updated_at, locale),
    })),
    shared_moments: moments.slice(0, 12).map((m) => ({
      description: m.description,
      speaker: m.speaker, kind: m.voice_kind,
      type: m.event_type || null,
      fuzzy_when: fuzzyTimeAgo(m.occurred_at, locale),
    })),
    important_people: people.slice(0, 8),
    past_superseded_memories: supersededVersions.slice(0, 8).map((v) => ({
      old_summary: v.summary,
      fuzzy_when: fuzzyTimeAgo(v.created_at, locale),
    })),
    previous_journal_excerpt: previousObservation ? previousObservation.slice(0, 300) : null,
    recent_user_messages: recentUserMessages.slice(-18).map((m) => ({
      text: m.content.slice(0, 220),
      fuzzy_when: fuzzyTimeAgo(m.created_at, locale),
    })),
  });

  const messages: OpenAI.ChatCompletionMessageParam[] = [
    { role: "system", content: buildInsightsSystemPrompt(locale, companionName) },
    { role: "user", content: userPayload },
  ];

  let raw = "";
  try {
    const first = await openai.chat.completions.create({
      model,
      temperature: 0.65,
      max_tokens: 2400,
      response_format: { type: "json_object" },
      messages,
    });
    raw = first.choices?.[0]?.message?.content?.trim() || "";
    if (!raw) {
      const retry = await openai.chat.completions.create({
        model,
        temperature: 0.5,
        max_tokens: 1800,
        response_format: { type: "json_object" },
        messages,
        ...({ thinking: { type: "disabled" } } as Record<string, unknown>),
      });
      raw = retry.choices?.[0]?.message?.content?.trim() || "";
    }
  } catch {
    return { payload: fallback, model: "heuristic-fallback" };
  }

  if (!raw) return { payload: fallback, model: "heuristic-fallback" };
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const sanitized = sanitizeInsightOutput(parsed, fallback, locale, comfortOverride);
    const safe = await scanWaffoContent(
      `${sanitized.observation_note}\n${sanitized.soul_portrait.impression_card}`,
      locale,
      "output",
    );
    if (!safe) return { payload: fallback, model: "safety-fallback" };
    return { payload: sanitized, model };
  } catch {
    return { payload: fallback, model: "parse-fallback" };
  }
}
