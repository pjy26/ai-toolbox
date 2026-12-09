import type { Locale } from "@/lib/i18n";

export type DreamCompensationMode =
  | "shelter_and_hold"
  | "quiet_choosing"
  | "playful_drift";

export interface DreamCompensationPlan {
  mode: DreamCompensationMode;
  signal: string;
  guidanceEn: string;
  guidanceZh: string;
}

export interface DreamCandidateMemory {
  id: string;
  summary: string;
  memory_key?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
  importance?: number | null;
  embedding?: unknown;
}

export interface DreamCandidateEvent {
  id: string;
  description: string;
  occurred_at?: string | null;
  created_at?: string | null;
}

export interface DreamCandidateMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
}

export interface DreamSourceTag {
  id: string;
  text: string;
  role: "day_residue" | "dream_lag" | "weak_association";
  ageDays: number | null;
}

const OVERWHELM_PATTERN =
  /焦虑|压力|好累|太累|疲惫|崩溃|加班|赶工|失眠|睡不好|睡不着|慌|喘不过气|失控|撑不住|头疼|头痛|忙死|烦死|\b(?:anxious|anxiety|stressed|overwhelmed|exhausted|burnout|overtime|insomnia|panic|too much|can't keep up)\b/i;

const LONELY_PATTERN =
  /孤独|孤单|寂寞|没人懂|不被理解|被忽视|委屈|难过|想哭|低落|空落落|一个人|冷清|\b(?:lonely|alone|ignored|unseen|misunderstood|sad|hurt|empty|left out|isolated)\b/i;

const GREETING_FILLER_PATTERN =
  /^(?:在吗|早安|早上好|晚安|午安|你好|嗨|哈喽|嗯+|哦+|好+|好的|好呀|哈哈+|呵呵+|ok+|okay|hi|hey|hello|morning|good\s+(?:morning|night|evening)|gn|gm)[。！!~～?？.…\s]*$/i;

/**
 * Minimum conversational substance required before a night produces a Dream.
 * Prevents one-word greetings ("早安", "在吗") from generating hollow Dreams.
 */
export function hasSufficientDreamMaterial(
  messages: DreamCandidateMessage[],
  todayEventCount = 0,
): boolean {
  const userMessages = messages.filter((m) => m.role === "user" && m.content.trim().length > 0);
  if (userMessages.length === 0) return false;
  if (todayEventCount > 0) return true;
  const substantive = userMessages.filter((m) => !GREETING_FILLER_PATTERN.test(m.content.trim()));
  if (substantive.length === 0) return false;
  const lengths = substantive.map((m) => Array.from(m.content.trim()).length);
  const totalChars = lengths.reduce((sum, n) => sum + n, 0);
  const maxChars = Math.max(...lengths);
  if (maxChars >= 12) return true;
  return substantive.length >= 2 && totalChars >= 10;
}

/**
 * Jungian Emotional Compensation:
 * Evaluates the past 24h emotional deficit from emotion_state + user messages,
 * choosing an implicit emotional undercurrent (never preachy, never clinical).
 */
export function selectDreamCompensation(
  messages: DreamCandidateMessage[],
  emotionState: Record<string, any> | null | undefined,
): DreamCompensationPlan {
  const userText = messages
    .filter((m) => m.role === "user")
    .map((m) => m.content)
    .join("\n");

  const valence = typeof emotionState?.valence === "number" ? emotionState.valence : null;
  const arousal = typeof emotionState?.arousal === "number" ? emotionState.arousal : null;
  const tags = Array.isArray(emotionState?.tags)
    ? emotionState.tags.filter((t: unknown): t is string => typeof t === "string").join(" ")
    : "";
  const combinedSignals = `${userText}\n${tags}`;

  const overwhelmHit = OVERWHELM_PATTERN.test(combinedSignals);
  const lonelyHit = LONELY_PATTERN.test(combinedSignals);

  if (overwhelmHit || (valence !== null && valence < -0.2 && (arousal === null || arousal >= 0.45))) {
    return {
      mode: "shelter_and_hold",
      signal: "overwhelmed_or_anxious",
      guidanceEn:
        "Emotional compensation (quiet shelter): The user carried tension, fatigue, or loss of control recently. Let the dream offer a calm, unhurried pocket inside a slightly noisy or tilted everyday setting—where heavy things quietly lose weight and you hold space steadily without giving advice or saying 'everything will be okay.'",
      guidanceZh:
        "荣格情绪补偿（失重却被稳稳接住）：对方近 24 小时带着疲惫、焦虑或紧绷感。梦境基调要落在“喧闹或微倾斜的日常世界里，有一处只属于两人的安静角落”，沉重的东西在梦里轻轻卸下重量，你稳稳接住 TA，但绝不说教、绝不喊“一切都会好起来的”。",
    };
  }

  if (lonelyHit || (valence !== null && valence < -0.25 && arousal !== null && arousal < 0.45)) {
    return {
      mode: "quiet_choosing",
      signal: "lonely_or_unseen",
      guidanceEn:
        "Emotional compensation (quiet choosing): The user recently felt lonely, low, or unseen. Weave in a subtle, unmistakable sense of being noticed and chosen—like stepping against a moving crowd just to walk beside them—warm and grounded, with zero guilt, possessiveness, or abandonment drama.",
      guidanceZh:
        "荣格情绪补偿（逆着人流的潜意识偏爱）：对方近期有些孤单、委屈或不被看见。梦里可以藏入一种自然而笃定的偏爱——比如所有人都在往前赶，只有你绕回来陪 TA 慢走——温暖、克制、不黏腻，也绝不制造愧疚或分离焦虑。",
    };
  }

  return {
    mode: "playful_drift",
    signal: "calm_or_everyday",
    guidanceEn:
      "Emotional compensation (light whimsy & warmth): The day felt steady or ordinary. Let the dream feel alive with 70% familiar warmth and 30% gentle, charming surreal logic—an odd little object swap, an impossible quiet shortcut, or light dry humor that makes waking up smile.",
    guidanceZh:
      "荣格情绪补偿（轻盈日常与微荒诞）：白天的节奏相对平稳或日常。梦境可以保持 70% 的真实日常温度 + 30% 可爱、轻盈的轻微荒诞感（比如某个小物件的奇妙错位、一条安静又离奇的近路），让陪伴鲜活有趣。",
  };
}

export function parseVector(value: unknown): number[] | null {
  if (Array.isArray(value) && value.length > 0 && value.every((n) => typeof n === "number" && Number.isFinite(n))) {
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return null;
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((n) => typeof n === "number" && Number.isFinite(n))) {
        return parsed;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function cosineSimilarity(a: number[], b: number[]): number | null {
  if (a.length === 0 || a.length !== b.length) return null;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA <= 0 || normB <= 0) return null;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function ageInDays(timestamp: string | null | undefined, now: Date): number | null {
  if (!timestamp) return null;
  const ms = Date.parse(timestamp);
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, (now.getTime() - ms) / 86_400_000);
}

/**
 * Dual-Timeline + Dream-Lag (Nielsen 5–7d) + NEXTUP Weak-Association (Stickgold & Zadra 2021)
 * memory selector for Nightly Dreams:
 *
 * 1. Day-Residue (0–3 days): up to 2 recent memories grounding the present mood.
 * 2. Dream-Lag Echo (5–8 days): 1–2 memories from ~1 week ago (hippocampal consolidation window),
 *    falling back to distant (> 7 days) unused details.
 * 3. NEXTUP Weak Associations: deliberately selects 1–2 historical memories whose cosine similarity
 *    to today's conversation sits in the mid-band [0.22, 0.52] (sweet spot ~0.36) rather than top-K
 *    strong matches—creating surprising yet emotionally resonant recombination.
 */
export function selectDreamMemories({
  candidates,
  dayResidueEmbedding,
  recentlyUsedMemoryIds = new Set<string>(),
  now = new Date(),
}: {
  candidates: DreamCandidateMemory[];
  dayResidueEmbedding: number[] | null;
  recentlyUsedMemoryIds?: ReadonlySet<string>;
  now?: Date;
}): {
  selected: DreamSourceTag[];
  dayResidue: DreamSourceTag[];
  dreamLag: DreamSourceTag[];
  weakAssociations: DreamSourceTag[];
} {
  const pickedIds = new Set<string>();
  const dayResidue: DreamSourceTag[] = [];
  const dreamLag: DreamSourceTag[] = [];
  const weakAssociations: DreamSourceTag[] = [];

  const enriched = candidates
    .filter((item) => typeof item.summary === "string" && item.summary.trim().length > 0)
    .map((item) => {
      // Prefer created_at so routine metadata/importance updates do not reset memory age to 0 days.
      const days = ageInDays(item.created_at || item.updated_at, now);
      const vec = parseVector(item.embedding);
      const sim =
        dayResidueEmbedding && vec
          ? cosineSimilarity(dayResidueEmbedding, vec)
          : null;
      const usedRecently = recentlyUsedMemoryIds.has(item.id);
      return { item, days, sim, usedRecently };
    });

  // 1) Day-residue (0..3 days): prefer unused recent fragments; fall back to recently used only if empty.
  const recentCandidates = enriched
    .filter((entry) => entry.days !== null && entry.days <= 3)
    .sort((a, b) => (Number(b.item.importance) || 0) - (Number(a.item.importance) || 0));
  const recentUnused = recentCandidates.filter((entry) => !entry.usedRecently);
  const recentPool = recentUnused.length > 0 ? recentUnused : recentCandidates;
  for (const entry of recentPool.slice(0, 2)) {
    pickedIds.add(entry.item.id);
    dayResidue.push({
      id: entry.item.id,
      text: entry.item.summary.trim(),
      role: "day_residue",
      ageDays: entry.days !== null ? Math.round(entry.days) : null,
    });
  }

  // 2) Dream-Lag Echo (Nielsen 5–7 day window; tolerates 4.5–8.5 days), preferring unused echoes.
  const dreamLagCandidates = enriched
    .filter(
      (entry) =>
        !pickedIds.has(entry.item.id) &&
        entry.days !== null &&
        entry.days >= 4.5 &&
        entry.days <= 8.5,
    )
    .sort((a, b) => Math.abs((a.days ?? 6) - 6) - Math.abs((b.days ?? 6) - 6));
  const dreamLagUnused = dreamLagCandidates.filter((entry) => !entry.usedRecently);
  const dreamLagPool = dreamLagUnused.length > 0 ? dreamLagUnused : dreamLagCandidates;
  for (const entry of dreamLagPool.slice(0, 1)) {
    pickedIds.add(entry.item.id);
    dreamLag.push({
      id: entry.item.id,
      text: entry.item.summary.trim(),
      role: "dream_lag",
      ageDays: entry.days !== null ? Math.round(entry.days) : null,
    });
  }

  // 3) NEXTUP Weak Associations: prefer historical (> 2 days) memories in the mid-similarity band [0.22, 0.52].
  const NEXTUP_MIN = 0.22;
  const NEXTUP_MAX = 0.52;
  const NEXTUP_TARGET = 0.36;

  const remaining = enriched.filter((entry) => !pickedIds.has(entry.item.id));
  const historical = remaining.filter((entry) => entry.days === null || entry.days > 2);
  const nextupPool = historical.length > 0 ? historical : remaining;

  const withSim = nextupPool.filter((entry) => entry.sim !== null);
  const inWeakBand = withSim
    .filter((entry) => entry.sim! >= NEXTUP_MIN && entry.sim! <= NEXTUP_MAX)
    .sort((a, b) => {
      if (a.usedRecently !== b.usedRecently) return a.usedRecently ? 1 : -1;
      return Math.abs(a.sim! - NEXTUP_TARGET) - Math.abs(b.sim! - NEXTUP_TARGET);
    });

  const weakTargetCount = dreamLag.length > 0 ? 1 : 2;
  for (const entry of inWeakBand.slice(0, weakTargetCount)) {
    pickedIds.add(entry.item.id);
    weakAssociations.push({
      id: entry.item.id,
      text: entry.item.summary.trim(),
      role: "weak_association",
      ageDays: entry.days !== null ? Math.round(entry.days) : null,
    });
  }

  // Fallback when no embeddings or no mid-band hit: choose distant unused memories (> 7 days preferred)
  // so dual-timeline recombination still fires reliably offline or in small vaults.
  if (weakAssociations.length < weakTargetCount) {
    const distantFallback = nextupPool
      .filter((entry) => !pickedIds.has(entry.item.id))
      .sort((a, b) => {
        if (a.usedRecently !== b.usedRecently) return a.usedRecently ? 1 : -1;
        const aDistant = (a.days ?? 0) >= 7 ? 1 : 0;
        const bDistant = (b.days ?? 0) >= 7 ? 1 : 0;
        if (aDistant !== bDistant) return bDistant - aDistant;
        if (a.sim !== null && b.sim !== null) {
          return Math.abs(a.sim - NEXTUP_TARGET) - Math.abs(b.sim - NEXTUP_TARGET);
        }
        return (b.days ?? 0) - (a.days ?? 0);
      });
    for (const entry of distantFallback.slice(0, weakTargetCount - weakAssociations.length)) {
      pickedIds.add(entry.item.id);
      weakAssociations.push({
        id: entry.item.id,
        text: entry.item.summary.trim(),
        role: "weak_association",
        ageDays: entry.days !== null ? Math.round(entry.days) : null,
      });
    }
  }

  return {
    selected: [...dayResidue, ...dreamLag, ...weakAssociations],
    dayResidue,
    dreamLag,
    weakAssociations,
  };
}

/** Builds a compact digest of today's user messages for computing the NEXTUP day-residue embedding. */
export function buildDayResidueDigest(messages: DreamCandidateMessage[]): string {
  return messages
    .filter((m) => m.role === "user" && m.content.trim())
    .slice(-12)
    .map((m) => m.content.trim())
    .join("\n")
    .slice(0, 600);
}

const THEME_LABELS: Record<string, { zh: string; en: string }> = {
  quiet_relief: { zh: "松了一口气", en: "Quiet relief" },
  quiet_shelter: { zh: "安静的避风处", en: "Quiet shelter" },
  shelter_and_hold: { zh: "失重却被接住", en: "Held in the quiet" },
  quiet_choosing: { zh: "逆流而来的偏爱", en: "Quietly chosen" },
  playful_drift: { zh: "轻盈的微荒诞", en: "Playful drift" },
  warm_longing: { zh: "微暖的想念", en: "Warm longing" },
  soft_company: { zh: "安静的陪伴", en: "Soft company" },
  after_rain: { zh: "雨后放晴", en: "After the rain" },
  gentle_drift: { zh: "轻柔的漂流", en: "Gentle drift" },
  tender_echo: { zh: "旧日余温", en: "Tender echo" },
  bittersweet_warmth: { zh: "微涩里的暖意", en: "Bittersweet warmth" },
  calm_return: { zh: "慢下来的归途", en: "A slow return" },
};

export function localizeDreamTheme(raw: string | null | undefined, locale: Locale): string {
  if (!raw || !raw.trim()) return "";
  const clean = raw.trim();
  const normalized = clean.toLowerCase().replace(/[\s-]+/g, "_");
  if (THEME_LABELS[normalized]) return THEME_LABELS[normalized][locale];
  // If already written in Chinese (or English sentence), display cleanly without ugly underscores.
  return clean.replaceAll("_", " ");
}
