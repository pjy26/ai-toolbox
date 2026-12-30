import type { Locale } from "@/lib/i18n";

export type MomentEventType =
  | "milestone"
  | "support"
  | "achievement"
  | "conflict_together"
  | "deep_feeling";

export const MOMENT_EVENT_TYPES: readonly MomentEventType[] = [
  "deep_feeling",
  "support",
  "milestone",
  "achievement",
  "conflict_together",
] as const;

const MOMENT_TYPE_LABELS: Record<MomentEventType, { zh: string; en: string }> = {
  deep_feeling: { zh: "走心瞬间", en: "Heartfelt" },
  support: { zh: "被接住的时刻", en: "Held & supported" },
  milestone: { zh: "关系里程碑", en: "Milestone" },
  achievement: { zh: "值得庆祝", en: "Celebrated" },
  conflict_together: { zh: "一起跨过", en: "Worked through" },
};

export function normalizeMomentType(value: string | null | undefined): MomentEventType | null {
  if (!value) return null;
  const clean = value.trim().toLowerCase();
  return (MOMENT_EVENT_TYPES as readonly string[]).includes(clean)
    ? (clean as MomentEventType)
    : null;
}

export function momentTypeLabel(value: string | null | undefined, locale: Locale): string {
  const normalized = normalizeMomentType(value);
  if (normalized) return MOMENT_TYPE_LABELS[normalized][locale];
  return locale === "zh" ? "共同瞬间" : "Shared moment";
}

/**
 * New events are stored as complete first-person monologues. This adapter only
 * repairs legacy third-person summaries; it never adds a new fact or feeling.
 */
export function amaraMomentText(value: string | null | undefined, nickname: string, locale: Locale): string {
  let text = (value || "").trim().replace(/^[“\"]+|[”\"]+$/g, "");
  if (!text) return "";
  const name = nickname.trim() || (locale === "zh" ? "你" : "you");

  if (locale === "zh") {
    text = text
      .replace(/陪伴角色|AI伴侣|AI 伴侣|assistant|Amara|Amavey/gi, "我")
      .replace(/这位用户|该用户|用户|TA/g, name)
      .replaceAll(`${name}提到`, `${name}告诉我`)
      .replaceAll(`${name}主动说`, `${name}主动对我说`)
      .replace(/我\s*记得[，,]?\s*我记得/g, "我记得");
  } else {
    // Legacy role-reversed English moments sometimes put "Amara" as the subject of user actions
    // alongside third-person "she/her/he/his" ("Amara completed her morning loop...").
    // Repair those as second-person ("You completed your morning loop...") before converting self-references.
    const roleReversedUserAction =
      /\b(?:Amara|Amavey)\b.*\b(?:her|hers|she|his|him|he)\b/i.test(text) ||
      /^\s*(?:Amara|Amavey)\s+(?:did|completed|went|walked|tried|finished|skipped|cooked|ran|slept|worked|rehearsed|practiced|texted|left)\b/i.test(text);
    if (roleReversedUserAction) {
      text = text
        .replace(/\b(?:Amara|Amavey)\b/g, "You")
        .replace(/\b(?:her|his)\b/g, "your")
        .replace(/\b(?:hers)\b/g, "yours")
        .replace(/\b(?:she|he)\b/g, "you")
        .replace(/\b(?:him)\b/g, "you");
    } else {
      text = text.replace(/\b(the companion|companion character|the assistant|assistant|Amara|Amavey)\b/gi, "I");
    }
    text = text
      .replace(/\b(the user|this user|user|TA)\b/gi, name)
      .replace(/\bI I\b/g, "I");
  }
  return text.trim();
}
