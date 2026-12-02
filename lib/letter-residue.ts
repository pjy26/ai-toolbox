import { isLetterTimeLocked, type LetterKind } from "@/lib/letter";

export const LETTER_CHAT_RESIDUE_TTL_MS = 24 * 60 * 60 * 1000;

export interface LetterResidueRow {
  id: string;
  title: string;
  letter_kind?: LetterKind | null;
  emotional_tag?: string | null;
  cognitive_summary?: string | null;
  read_at: string | null;
  unlock_at?: string | null;
  user_replied_at?: string | null;
}

export interface LetterResidueSelection {
  id: string;
  title: string;
  emotionalTag: string | null;
  cognitiveSummary: string;
  userReplied: boolean;
}

/**
 * Pure 24h read-letter awareness selector:
 * Picks at most ONE unlocked published letter the user opened in the past 24 hours
 * so Amara naturally remembers having written it (~30–50 tokens, never full prose).
 */
export function selectRecentReadLetterResidue(
  letters: LetterResidueRow[],
  {
    excludeLetterId = null,
    now = new Date(),
  }: {
    excludeLetterId?: string | null;
    now?: Date;
  } = {},
): LetterResidueSelection | null {
  const nowMs = now.getTime();
  const candidates = letters
    .filter((letter) => {
      if (excludeLetterId && letter.id === excludeLetterId) return false;
      if (!letter.read_at) return false;
      if (isLetterTimeLocked(letter, now)) return false;
      const readMs = Date.parse(letter.read_at);
      if (!Number.isFinite(readMs)) return false;
      const ageMs = nowMs - readMs;
      return ageMs >= 0 && ageMs <= LETTER_CHAT_RESIDUE_TTL_MS;
    })
    .sort((a, b) => Date.parse(b.read_at || "") - Date.parse(a.read_at || ""));

  const latest = candidates[0];
  if (!latest) return null;

  const summary = typeof latest.cognitive_summary === "string" ? latest.cognitive_summary.trim() : "";
  if (!summary && !latest.title?.trim()) return null;

  return {
    id: latest.id,
    title: latest.title.trim(),
    emotionalTag: typeof latest.emotional_tag === "string" && latest.emotional_tag.trim()
      ? latest.emotional_tag.trim()
      : null,
    cognitiveSummary: summary || latest.title.trim(),
    userReplied: Boolean(latest.user_replied_at),
  };
}

/** Compact ~30–50 token formatting for XML-isolated <letter_memory> prompt injection. */
export function formatLetterResidueContent(
  selection: LetterResidueSelection | null,
  locale: "en" | "zh",
): string {
  if (!selection) return "";
  if (locale === "zh") {
    const tag = selection.emotionalTag ? `（${selection.emotionalTag}）` : "";
    const replied = selection.userReplied ? "，对方还给你写了回信" : "";
    return `过去 24 小时内，对方拆看了你写给 TA 的信《${selection.title}》${tag}${replied}。核心心意：${selection.cognitiveSummary}`;
  }
  const tag = selection.emotionalTag ? ` (${selection.emotionalTag})` : "";
  const replied = selection.userReplied ? ", and sent you a reply" : "";
  return `Within the past 24 hours, the user read your letter "${selection.title}"${tag}${replied}. Core sentiment: ${selection.cognitiveSummary}`;
}

/**
 * Loads at most one recently-read unlocked letter's compact cognitive summary for chat awareness.
 * Silently degrades to "" if v2 columns are not yet migrated.
 */
export async function loadLetterResidueForChat({
  supabase,
  companionId,
  locale,
  excludeLetterId = null,
  now = new Date(),
}: {
  supabase: any;
  companionId: string;
  locale: "en" | "zh";
  excludeLetterId?: string | null;
  now?: Date;
}): Promise<string> {
  const cutoffIso = new Date(now.getTime() - LETTER_CHAT_RESIDUE_TTL_MS).toISOString();
  const { data, error } = await supabase
    .from("letters")
    .select("id, title, letter_kind, emotional_tag, cognitive_summary, read_at, unlock_at, user_replied_at")
    .eq("companion_id", companionId)
    .eq("status", "published")
    .gte("read_at", cutoffIso)
    .order("read_at", { ascending: false })
    .limit(3);

  if (error || !Array.isArray(data) || data.length === 0) {
    return "";
  }

  const selection = selectRecentReadLetterResidue(data as LetterResidueRow[], {
    excludeLetterId,
    now,
  });
  return formatLetterResidueContent(selection, locale);
}
