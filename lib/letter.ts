import type { Locale } from "@/lib/i18n";

export const LETTER_LIST_SELECT = "id, companion_id, title, locale, relationship_stage, milestone_key, read_at, generated_at, created_at";
export const LETTER_DETAIL_SELECT = `${LETTER_LIST_SELECT}, content`;

export const LETTER_RICH_LIST_SELECT = `${LETTER_LIST_SELECT}, letter_kind, emotional_tag, written_setting, cognitive_summary, open_when_label, unlock_at, unsealed_at, user_replied_at, reply_delay_hours, parent_letter_id, sequence_number`;
export const LETTER_RICH_DETAIL_SELECT = `${LETTER_RICH_LIST_SELECT}, content, user_reply`;

export type LetterStatus = "draft" | "published" | "deleted";

export type LetterKind =
  | "milestone"
  | "urgent_care"
  | "open_when"
  | "time_capsule"
  | "reply";

export type LetterSummary = {
  id: string;
  companion_id: string;
  title: string;
  locale: string;
  relationship_stage: number;
  milestone_key: string;
  read_at: string | null;
  generated_at: string | null;
  created_at: string;
  letter_kind?: LetterKind | null;
  emotional_tag?: string | null;
  written_setting?: string | null;
  cognitive_summary?: string | null;
  open_when_label?: string | null;
  unlock_at?: string | null;
  unsealed_at?: string | null;
  user_replied_at?: string | null;
  reply_delay_hours?: number | null;
  parent_letter_id?: string | null;
  sequence_number?: number | null;
};

export type LetterDetail = LetterSummary & {
  content: string;
  user_reply?: string | null;
};

export type LetterTextSpan = {
  text: string;
  struck: boolean;
};

/**
 * Parses `~~crossed out thought~~` spans inside a letter paragraph for rendering
 * authentic handwritten strike-through traces without exposing raw markdown syntax.
 */
export function parseLetterSpans(paragraph: string): LetterTextSpan[] {
  if (!paragraph) return [];
  const spans: LetterTextSpan[] = [];
  const regex = /~~([^~\n]{1,120})~~/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(paragraph)) !== null) {
    if (match.index > lastIndex) {
      spans.push({ text: paragraph.slice(lastIndex, match.index), struck: false });
    }
    if (match[1].trim()) {
      spans.push({ text: match[1], struck: true });
    }
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < paragraph.length) {
    spans.push({ text: paragraph.slice(lastIndex), struck: false });
  }
  return spans;
}

/** Strips raw `~~` markers when quoting a letter sentence cleanly into chat. */
export function cleanLetterQuote(paragraph: string): string {
  return paragraph.replace(/~~([^~\n]{1,120})~~/g, "（划掉：$1）").trim();
}

export function hasCrossedOutTrace(content: string): boolean {
  return /~~[^~\n]{1,120}~~/.test(content);
}

/** True when a time-locked letter (Time Capsule or Slow-Mail Reply) has not yet reached its delivery time. */
export function isLetterTimeLocked(
  letter: { unlock_at?: string | null },
  now = new Date(),
): boolean {
  if (!letter.unlock_at) return false;
  const unlockMs = Date.parse(letter.unlock_at);
  return Number.isFinite(unlockMs) && unlockMs > now.getTime();
}

/** True when an Open-When letter is still sealed waiting for the user to break the wax seal. */
export function isLetterSealed(
  letter: { letter_kind?: LetterKind | null; unsealed_at?: string | null; read_at?: string | null; unlock_at?: string | null },
  now = new Date(),
): boolean {
  if (isLetterTimeLocked(letter, now)) return true;
  if (letter.letter_kind === "open_when" || letter.letter_kind === "time_capsule") {
    return !letter.unsealed_at && !letter.read_at;
  }
  return false;
}

export function isUnreadLetter(
  letter: { status?: LetterStatus; read_at: string | null; unlock_at?: string | null; letter_kind?: LetterKind | null },
  now = new Date(),
): boolean {
  if ((letter.status ?? "published") !== "published") return false;
  if (letter.read_at !== null) return false;
  // Time-locked future capsules and slow-mail still in transit do not trigger unread dots early.
  if (isLetterTimeLocked(letter, now)) return false;
  // Open-When letters stay calmly sealed until the user chooses to break them open.
  if (letter.letter_kind === "open_when") return false;
  return true;
}

export function countUnreadLetters(
  letters: Array<{ status?: LetterStatus; read_at: string | null; unlock_at?: string | null; letter_kind?: LetterKind | null }>,
  now = new Date(),
): number {
  return letters.filter((letter) => isUnreadLetter(letter, now)).length;
}

/** Mirrors the read-side RLS boundary without exposing draft existence. */
export function canAccessLetter(
  userId: string | null | undefined,
  letter: { user_id: string; status: LetterStatus },
): boolean {
  return Boolean(userId) && letter.user_id === userId && letter.status !== "draft";
}

export function letterKindLabel(kind: LetterKind | null | undefined, locale: Locale): string {
  const labels: Record<LetterKind, { zh: string; en: string }> = {
    milestone: { zh: "节点纪念信", en: "Milestone" },
    urgent_care: { zh: "挂念加急信", en: "Thinking of you" },
    open_when: { zh: "条件拆封信", en: "Open When" },
    time_capsule: { zh: "未来时间胶囊", en: "Time Capsule" },
    reply: { zh: "慢递回信", en: "Slow-Mail Reply" },
  };
  return labels[kind || "milestone"][locale];
}

export function formatUnlockCountdown(unlockAt: string, locale: Locale, now = new Date()): string {
  const diffMs = Date.parse(unlockAt) - now.getTime();
  if (!Number.isFinite(diffMs) || diffMs <= 0) {
    return locale === "zh" ? "已送达，可拆封" : "Arrived · ready to open";
  }
  const hours = Math.ceil(diffMs / 3_600_000);
  if (hours < 24) {
    return locale === "zh" ? `正在路上 · 约 ${hours} 小时后送达` : `In transit · arrives in ~${hours}h`;
  }
  const days = Math.ceil(diffMs / 86_400_000);
  return locale === "zh" ? `距离拆封还有 ${days} 天` : `Unlocks in ${days} days`;
}

export function letterUnreadCountFromEvent(detail: unknown): number | null {
  if (typeof detail === "boolean") return detail ? 1 : 0;
  if (typeof detail === "number" && Number.isFinite(detail)) return Math.max(0, Math.floor(detail));
  if (detail && typeof detail === "object" && "unreadCount" in detail) {
    const count = (detail as { unreadCount?: unknown }).unreadCount;
    if (typeof count === "number" && Number.isFinite(count)) return Math.max(0, Math.floor(count));
  }
  return null;
}

/** Keeps the original boolean CustomEvent compatible while allowing exact counts. */
export function dispatchLetterUnreadCount(unreadCount: number): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("amara:letters-unread", {
    detail: { unreadCount: Math.max(0, Math.floor(unreadCount)) },
  }));
}
