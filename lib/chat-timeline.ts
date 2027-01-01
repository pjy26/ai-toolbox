export const CHAT_TIME_CLUSTER_MS = 5 * 60 * 1000;

export type ChatTimelineMessage = {
  id?: string;
  turnId?: string;
  localId: string;
  role: "user" | "assistant";
  content: string;
  cue?: string;
  sticker?: string;
  excluded?: boolean;
  ephemeral?: boolean;
  usedMemories?: number;
  created_at?: string;
  animate?: boolean;
  archived?: boolean;
  typing?: boolean;
};

export type ChatTimelineEntry =
  | { type: "archive-end"; key: string }
  | { type: "date"; key: string; dateKey: string; label: string }
  | {
      type: "message";
      key: string;
      message: ChatTimelineMessage;
      showTime: boolean;
      timeLabel: string | null;
      groupedWithPrevious: boolean;
    };

type Locale = "en" | "zh";
type DateParts = { year: number; month: number; day: number };

const datePartFormatters = new Map<string, Intl.DateTimeFormat>();

function datePartsAt(value: Date, timeZone: string): DateParts | null {
  if (Number.isNaN(value.getTime())) return null;
  try {
    let formatter = datePartFormatters.get(timeZone);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
      datePartFormatters.set(timeZone, formatter);
    }
    const parts = formatter.formatToParts(value);
    const year = Number(parts.find((part) => part.type === "year")?.value);
    const month = Number(parts.find((part) => part.type === "month")?.value);
    const day = Number(parts.find((part) => part.type === "day")?.value);
    if (!year || !month || !day) return null;
    return { year, month, day };
  } catch {
    return null;
  }
}

function dateKey(parts: DateParts): string {
  return `${parts.year.toString().padStart(4, "0")}-${parts.month.toString().padStart(2, "0")}-${parts.day.toString().padStart(2, "0")}`;
}

function shiftDate(parts: DateParts, days: number): DateParts {
  const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
}

export function formatChatDateLabel(
  parts: DateParts,
  options: { locale: Locale; timeZone: string; now?: Date },
): string | null {
  const nowParts = datePartsAt(options.now || new Date(), options.timeZone);
  if (!nowParts) return null;
  const key = dateKey(parts);
  if (key === dateKey(nowParts)) return options.locale === "zh" ? "今天" : "Today";
  if (key === dateKey(shiftDate(nowParts, -1))) return options.locale === "zh" ? "昨天" : "Yesterday";

  const utcDate = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  return new Intl.DateTimeFormat(options.locale === "zh" ? "zh-CN" : "en", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    ...(parts.year === nowParts.year ? {} : { year: "numeric" }),
  }).format(utcDate);
}

const timeFormatters = new Map<string, Intl.DateTimeFormat>();

export function formatChatTimeLabel(
  value: string | undefined,
  options: { locale: Locale; timeZone: string },
): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const cacheKey = `${options.locale}:${options.timeZone}`;
  try {
    let formatter = timeFormatters.get(cacheKey);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat(options.locale === "zh" ? "zh-CN" : "en", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: options.timeZone,
      });
      timeFormatters.set(cacheKey, formatter);
    }
    return formatter.format(date);
  } catch {
    return null;
  }
}

export function buildChatTimeline(
  messages: ChatTimelineMessage[],
  options: { locale: Locale; timeZone: string; now?: Date },
): ChatTimelineEntry[] {
  const entries: ChatTimelineEntry[] = [];
  let currentDateKey: string | null = null;
  let previousTimestampMs: number | null = null;
  let previousRole: "user" | "assistant" | null = null;

  let inArchive = false;
  for (const message of messages) {
    if (inArchive && !message.archived) {
      entries.push({ type: "archive-end", key: "archive-end" });
      currentDateKey = null;
      previousTimestampMs = null;
      previousRole = null;
    }
    inArchive = Boolean(message.archived);
    const parsed = message.created_at ? new Date(message.created_at) : null;
    const parsedMs = parsed && !Number.isNaN(parsed.getTime()) ? parsed.getTime() : null;
    const parts = parsed ? datePartsAt(parsed, options.timeZone) : null;
    let startedNewDate = false;
    if (parts) {
      const key = dateKey(parts);
      if (key !== currentDateKey) {
        const label = formatChatDateLabel(parts, { ...options, now: options.now });
        if (label) entries.push({ type: "date", key: `${inArchive ? "archive:" : ""}date:${key}`, dateKey: key, label });
        currentDateKey = key;
        startedNewDate = true;
      }
    }

    const gapExceeded =
      parsedMs !== null &&
      previousTimestampMs !== null &&
      Math.abs(parsedMs - previousTimestampMs) >= CHAT_TIME_CLUSTER_MS;
    const showTime = Boolean(parsedMs !== null && (startedNewDate || previousTimestampMs === null || gapExceeded));
    const timeLabel = showTime ? formatChatTimeLabel(message.created_at, options) : null;
    const groupedWithPrevious = Boolean(
      !startedNewDate &&
      !showTime &&
      previousRole === message.role,
    );

    entries.push({
      type: "message",
      key: message.localId,
      message,
      showTime,
      timeLabel,
      groupedWithPrevious,
    });

    if (parsedMs !== null) previousTimestampMs = parsedMs;
    previousRole = message.role;
  }

  if (inArchive) entries.push({ type: "archive-end", key: "archive-end" });
  return entries;
}

function identity(message: ChatTimelineMessage): string {
  return message.id ? `id:${message.id}` : `local:${message.localId}`;
}

/** Older pages are prepended without replacing messages appended during the request. */
export function prependUniqueMessages(
  current: ChatTimelineMessage[],
  older: ChatTimelineMessage[],
): ChatTimelineMessage[] {
  const currentIdentities = new Set(current.map(identity));
  const seen = new Set<string>();
  const uniqueOlder = older.filter((message) => {
    const key = identity(message);
    if (currentIdentities.has(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return [...uniqueOlder, ...current];
}

export function appendUniqueMessage(
  current: ChatTimelineMessage[],
  incoming: ChatTimelineMessage,
): ChatTimelineMessage[] {
  return current.some((message) => identity(message) === identity(incoming))
    ? current
    : [...current, incoming];
}

export function scrollTopAfterPrepend(
  before: { scrollHeight: number; scrollTop: number },
  newScrollHeight: number,
): number {
  return Math.max(0, before.scrollTop + newScrollHeight - before.scrollHeight);
}

export function isNearChatBottom(
  position: { scrollHeight: number; scrollTop: number; clientHeight: number },
  threshold = 120,
): boolean {
  return position.scrollHeight - position.scrollTop - position.clientHeight <= threshold;
}
