import type { PersonaLocale } from "@/lib/amara-persona";
import type { Locale } from "@/lib/i18n";
import {
  comingTogetherRank,
  legacyStageToKnappStage,
  shouldSuppressProactiveOutreach,
  type KnappComingTogetherStage,
  type KnappRelationshipState,
} from "@/lib/knapp-relationship";

export type LetterMilestoneConfig = {
  key: string;
  minimumStage: number;
  minimumKnappStage: KnappComingTogetherStage;
  minimumUserMessages: number;
  minimumSubstantiveUserMessages: number;
  minimumContextRecords: number;
  minimumDaysTogether?: number;
};

/**
 * Conservative internal defaults, not a sending schedule. Product can tune these
 * later without changing table or API contracts. Only one new milestone is
 * considered per automatic candidate run.
 */
export const LETTER_MILESTONE_COOLDOWN_MS = 3 * 24 * 60 * 60 * 1000;

export const LETTER_MILESTONES: readonly LetterMilestoneConfig[] = [
  { key: "getting-acquainted", minimumStage: 12, minimumKnappStage: "initiating", minimumUserMessages: 4, minimumSubstantiveUserMessages: 2, minimumContextRecords: 0 },
  { key: "growing-familiar", minimumStage: 30, minimumKnappStage: "experimenting", minimumUserMessages: 10, minimumSubstantiveUserMessages: 4, minimumContextRecords: 1 },
  { key: "shared-story", minimumStage: 55, minimumKnappStage: "intensifying", minimumUserMessages: 18, minimumSubstantiveUserMessages: 8, minimumContextRecords: 2 },
  { key: "deepening-bond", minimumStage: 80, minimumKnappStage: "integrating", minimumUserMessages: 30, minimumSubstantiveUserMessages: 12, minimumContextRecords: 3 },
] as const;

export const ANNIVERSARY_MILESTONES: readonly LetterMilestoneConfig[] = [
  { key: "anniversary-days-30", minimumStage: 15, minimumKnappStage: "experimenting", minimumUserMessages: 10, minimumSubstantiveUserMessages: 4, minimumContextRecords: 2, minimumDaysTogether: 30 },
  { key: "anniversary-days-100", minimumStage: 35, minimumKnappStage: "intensifying", minimumUserMessages: 24, minimumSubstantiveUserMessages: 10, minimumContextRecords: 4, minimumDaysTogether: 100 },
] as const;

export const OPEN_WHEN_PRESETS: Record<Locale, readonly string[]> = {
  zh: [
    "在我熬夜崩溃时拆开",
    "在我感到孤独的凌晨拆开",
    "在面试或重要考验前拆开",
    "在我自我怀疑、觉得不够好时拆开",
  ],
  en: [
    "Open when I’m overwhelmed late at night",
    "Open when I feel lonely at 2 AM",
    "Open before a big interview or milestone",
    "Open when I start doubting myself",
  ],
};

export type LetterMaterial = {
  userMessageCount: number;
  substantiveUserMessageCount: number;
  contextRecordCount: number;
};

export type LetterMaterialGate =
  | { eligible: true }
  | {
      eligible: false;
      reason:
        | "insufficient_stage"
        | "insufficient_user_messages"
        | "insufficient_substantive_material"
        | "insufficient_context"
        | "insufficient_days";
    };

export function getLetterMilestone(key: string): LetterMilestoneConfig | undefined {
  return [...LETTER_MILESTONES, ...ANNIVERSARY_MILESTONES].find((milestone) => milestone.key === key);
}

export function isSubstantiveUserMessage(content: string): boolean {
  const text = content.trim();
  if (!/[A-Za-z0-9\u3400-\u9fff]/.test(text)) return false;
  return Array.from(text).length >= 8;
}

export function summarizeLetterMaterial(
  messages: Array<{ role: string; content: string }>,
  memoryCount: number,
  eventCount: number,
): LetterMaterial {
  const userMessages = messages.filter((message) => message.role === "user" && message.content.trim());
  return {
    userMessageCount: userMessages.length,
    substantiveUserMessageCount: userMessages.filter((message) => isSubstantiveUserMessage(message.content)).length,
    contextRecordCount: Math.max(0, memoryCount) + Math.max(0, eventCount),
  };
}

/**
 * In v3 chat (`allow_memory = false`), `companions.relationship_stage` remains at its
 * initial default (5) and `relationship_state` is null because legacy per-turn stage
 * scoring is retired. Derive an effective stage from verified user chat engagement
 * (message count, substantive messages >= 8 chars, and distinct chat days) without
 * overriding an explicit higher legacy score or an active Knapp state.
 */
export function deriveEffectiveLetterStage({
  storedStage,
  relationshipState,
  userMessages,
}: {
  storedStage: number | null | undefined;
  relationshipState?: KnappRelationshipState | null;
  userMessages: Array<{ content: string; created_at?: string | null }>;
}): number {
  const base = typeof storedStage === "number" && Number.isFinite(storedStage) ? storedStage : 5;
  if (relationshipState) return base;

  let total = 0;
  let substantive = 0;
  const days = new Set<string>();
  for (const msg of userMessages) {
    if (typeof msg.content !== "string" || !msg.content.trim()) continue;
    total += 1;
    if (isSubstantiveUserMessage(msg.content)) substantive += 1;
    if (typeof msg.created_at === "string" && msg.created_at.length >= 10) {
      days.add(msg.created_at.slice(0, 10));
    }
  }
  const activeDays = Math.max(days.size, total > 0 ? 1 : 0);

  let derived = 5;
  if (total >= 30 && substantive >= 12 && activeDays >= 7) derived = 85;
  else if (total >= 18 && substantive >= 8 && activeDays >= 4) derived = 60;
  else if (total >= 10 && substantive >= 4 && activeDays >= 2) derived = 35;
  else if (total >= 4 && substantive >= 2) derived = 15;

  return Math.min(100, Math.max(base, derived));
}

export function evaluateLetterMaterial(
  milestone: LetterMilestoneConfig,
  relationshipStage: number,
  material: LetterMaterial,
  daysTogether?: number,
  relationshipState?: KnappRelationshipState | null,
): LetterMaterialGate {
  if (milestone.minimumDaysTogether !== undefined && (daysTogether ?? 0) < milestone.minimumDaysTogether) {
    return { eligible: false, reason: "insufficient_days" };
  }
  if (relationshipState) {
    if (shouldSuppressProactiveOutreach(relationshipState)) {
      return { eligible: false, reason: "insufficient_stage" };
    }
    if (comingTogetherRank(relationshipState.peak_stage) < comingTogetherRank(milestone.minimumKnappStage)) {
      return { eligible: false, reason: "insufficient_stage" };
    }
  } else if (relationshipStage < milestone.minimumStage) {
    return { eligible: false, reason: "insufficient_stage" };
  }
  if (material.userMessageCount < milestone.minimumUserMessages) return { eligible: false, reason: "insufficient_user_messages" };
  if (material.substantiveUserMessageCount < milestone.minimumSubstantiveUserMessages) {
    return { eligible: false, reason: "insufficient_substantive_material" };
  }
  if (material.contextRecordCount < milestone.minimumContextRecords) {
    return { eligible: false, reason: "insufficient_context" };
  }
  return { eligible: true };
}

/** Existing keys include deleted rows, because soft deletion never reopens a milestone. */
export function selectNextLetterMilestone(
  relationshipStage: number,
  material: LetterMaterial,
  existingMilestoneKeys: ReadonlySet<string>,
  daysTogether?: number,
  relationshipState?: KnappRelationshipState | null,
): LetterMilestoneConfig | null {
  for (const milestone of LETTER_MILESTONES) {
    if (existingMilestoneKeys.has(milestone.key)) continue;
    return evaluateLetterMaterial(milestone, relationshipStage, material, daysTogether, relationshipState).eligible ? milestone : null;
  }
  if (daysTogether !== undefined) {
    for (const milestone of ANNIVERSARY_MILESTONES) {
      if (existingMilestoneKeys.has(milestone.key)) continue;
      if (evaluateLetterMaterial(milestone, relationshipStage, material, daysTogether, relationshipState).eligible) {
        return milestone;
      }
    }
  }
  return null;
}

export type UrgentCareReason = "overnight_distress" | "quiet_absence";

export function evaluateUrgentCareEligibility({
  relationshipStage,
  relationshipState,
  emotionState,
  lastActiveAt,
  lastAnyLetterAt,
  lastUrgentCareAt,
  substantiveUserMessageCount,
  now = new Date(),
}: {
  relationshipStage: number;
  relationshipState?: KnappRelationshipState | null;
  emotionState: Record<string, any> | null | undefined;
  lastActiveAt: string | null | undefined;
  lastAnyLetterAt: string | null | undefined;
  lastUrgentCareAt: string | null | undefined;
  substantiveUserMessageCount: number;
  now?: Date;
}): { eligible: true; reason: UrgentCareReason } | { eligible: false } {
  const nowMs = now.getTime();
  if (substantiveUserMessageCount < 4) return { eligible: false };

  // Never send unsolicited letters when the user explicitly chose Terminating or Avoiding space.
  if (relationshipState && (relationshipState.stage === "terminating" || relationshipState.stage === "avoiding")) {
    return { eligible: false };
  }

  // Strict anti-spam cooldowns: at least 14 days between urgent-care letters, 3 days since any letter.
  if (lastUrgentCareAt && Number.isFinite(Date.parse(lastUrgentCareAt))) {
    if (nowMs - Date.parse(lastUrgentCareAt) < 14 * 86_400_000) return { eligible: false };
  }
  if (lastAnyLetterAt && Number.isFinite(Date.parse(lastAnyLetterAt))) {
    if (nowMs - Date.parse(lastAnyLetterAt) < 3 * 86_400_000) return { eligible: false };
  }

  // Trigger 1: High-intensity distress within the past 24 hours.
  if (emotionState && typeof emotionState === "object") {
    const valence = typeof emotionState.valence === "number" ? emotionState.valence : null;
    const arousal = typeof emotionState.arousal === "number" ? emotionState.arousal : null;
    const updatedAt = typeof emotionState.updated_at === "string" ? Date.parse(emotionState.updated_at) : NaN;
    if (
      valence !== null &&
      arousal !== null &&
      Number.isFinite(updatedAt) &&
      nowMs - updatedAt <= 24 * 3_600_000 &&
      valence <= -0.45 &&
      arousal >= 0.55
    ) {
      return { eligible: true, reason: "overnight_distress" };
    }
  }

  // Trigger 2: Established relationship with 5–14 days of quiet absence (gentle check-in, zero guilt).
  const established = relationshipState
    ? !shouldSuppressProactiveOutreach(relationshipState) && comingTogetherRank(relationshipState.peak_stage) >= comingTogetherRank("experimenting")
    : relationshipStage >= 15 || comingTogetherRank(legacyStageToKnappStage(relationshipStage)) >= 1;
  if (established && lastActiveAt && Number.isFinite(Date.parse(lastActiveAt))) {
    const daysSilent = (nowMs - Date.parse(lastActiveAt)) / 86_400_000;
    if (daysSilent >= 5 && daysSilent <= 14) {
      return { eligible: true, reason: "quiet_absence" };
    }
  }

  return { eligible: false };
}

export interface MemoryCallbackCandidate {
  id: string;
  text: string;
  updated_at?: string | null;
  created_at?: string | null;
  importance?: number | null;
}

/**
 * Cross-timeline callback selector: deliberately separates older memories (>= 7 days,
 * preferring 14–120 days old) from recent ones so paid letters evoke deep "you remembered
 * where I came from" resonance rather than just recapping yesterday.
 */
export function selectLongTermCallbackMemories(
  candidates: MemoryCallbackCandidate[],
  now = new Date(),
): {
  longTermCallbacks: Array<{ id: string; text: string; ageDays: number }>;
  recentMemories: Array<{ id: string; text: string; ageDays: number }>;
} {
  const nowMs = now.getTime();
  const older: Array<{ id: string; text: string; ageDays: number; importance: number }> = [];
  const recent: Array<{ id: string; text: string; ageDays: number; importance: number }> = [];

  for (const item of candidates) {
    const clean = item.text.trim();
    if (!clean) continue;
    const ts = Date.parse(item.updated_at || item.created_at || "");
    const ageDays = Number.isFinite(ts) ? Math.max(0, Math.round((nowMs - ts) / 86_400_000)) : 0;
    const importance = Number(item.importance) || 3;
    if (ageDays >= 7) {
      older.push({ id: item.id, text: clean, ageDays, importance });
    } else {
      recent.push({ id: item.id, text: clean, ageDays, importance });
    }
  }

  // Prefer memories in the 14–120 day sweet spot, ranked by importance.
  older.sort((a, b) => {
    const aSweet = a.ageDays >= 14 && a.ageDays <= 120 ? 1 : 0;
    const bSweet = b.ageDays >= 14 && b.ageDays <= 120 ? 1 : 0;
    if (aSweet !== bSweet) return bSweet - aSweet;
    return b.importance - a.importance || b.ageDays - a.ageDays;
  });

  recent.sort((a, b) => b.importance - a.importance);

  return {
    longTermCallbacks: older.slice(0, 4).map(({ id, text, ageDays }) => ({ id, text, ageDays })),
    recentMemories: recent.slice(0, 4).map(({ id, text, ageDays }) => ({ id, text, ageDays })),
  };
}

export function normalizeLetterLocale(locale: string | null | undefined): PersonaLocale {
  return locale?.toLowerCase().startsWith("zh") ? "zh" : "en";
}

export function hasActiveMembership(profile: {
  membership_type?: string | null;
  membership_expires_at?: string | null;
  manual_membership_type?: string | null;
  manual_membership_expires_at?: string | null;
} | null, now: Date): boolean {
  if (!profile) return false;
  const paidExpiry = profile.membership_expires_at ? Date.parse(profile.membership_expires_at) : Number.NaN;
  const manualExpiry = profile.manual_membership_expires_at ? Date.parse(profile.manual_membership_expires_at) : Number.NaN;
  const paidActive = Boolean(profile.membership_type && profile.membership_type !== "free" && paidExpiry > now.getTime());
  const manualActive = Boolean(profile.manual_membership_type && manualExpiry > now.getTime());
  return paidActive || manualActive;
}
