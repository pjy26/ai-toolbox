export interface ThreadCursor {
  created_at: string;
  id: string;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Opaque to the UI; preserve Postgres precision instead of truncating to JS milliseconds. */
export function encodeThreadCursor(message: ThreadCursor): string {
  if (
    message.created_at.length > 64 ||
    !Number.isFinite(Date.parse(message.created_at)) ||
    !UUID_PATTERN.test(message.id)
  ) {
    throw new Error("Invalid thread cursor");
  }
  return `${message.created_at}|${message.id}`;
}

export function decodeThreadCursor(value: string | null): ThreadCursor | null {
  if (!value || value.length > 100) return null;
  const separator = value.lastIndexOf("|");
  if (separator <= 0) return null;
  const createdAt = value.slice(0, separator);
  const id = value.slice(separator + 1);
  if (createdAt.length > 64 || !Number.isFinite(Date.parse(createdAt)) || !UUID_PATTERN.test(id)) return null;
  return { created_at: createdAt, id };
}

export function normalizeThreadLimit(value: string | null, fallback = 40): number {
  if (value === null || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.max(1, Math.min(100, parsed));
}
