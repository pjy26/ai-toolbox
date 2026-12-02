import { getLocalDate, isValidTimeZone, normalizeTimeZone } from "@/lib/timezone";

export function getPreviousLocalDate(localDate: string): string {
  const date = new Date(`${localDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

export function resolveHomeTimeZone(
  settingsTimezone: string | null | undefined,
  requestedTimezone: string | null | undefined,
): string {
  const saved = typeof settingsTimezone === "string" && isValidTimeZone(settingsTimezone)
    ? settingsTimezone
    : null;
  if (saved && saved !== "UTC") return saved;
  if (typeof requestedTimezone === "string" && isValidTimeZone(requestedTimezone)) {
    return requestedTimezone;
  }
  return normalizeTimeZone(saved);
}

export function localDateOfTimestamp(
  timestamp: string | null | undefined,
  timezone: string,
): string | null {
  if (!timestamp) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(timestamp)) return timestamp;
  const parsed = Date.parse(timestamp);
  if (!Number.isFinite(parsed)) return null;
  return getLocalDate(new Date(parsed), timezone);
}

export function isTimestampOnLocalDate(
  timestamp: string | null | undefined,
  targetLocalDate: string,
  timezone: string,
): boolean {
  const local = localDateOfTimestamp(timestamp, timezone);
  return local !== null && local === targetLocalDate;
}

export interface DreamDateLike {
  local_date?: string | null;
  generated_at?: string | null;
  created_at?: string | null;
}

/**
 * On "Today", only last night's dream (yesterday's local_date) or tonight's
 * dream (today's local_date) belongs here. Older dreams live in Dream Vault.
 */
export function isDreamForToday(
  dream: DreamDateLike | null | undefined,
  todayLocalDate: string,
  timezone: string,
): boolean {
  if (!dream) return false;
  const dreamDate =
    (dream.local_date && /^\d{4}-\d{2}-\d{2}$/.test(dream.local_date) ? dream.local_date : null) ||
    localDateOfTimestamp(dream.generated_at || dream.created_at, timezone);
  if (!dreamDate) return false;
  const yesterdayLocalDate = getPreviousLocalDate(todayLocalDate);
  return dreamDate === todayLocalDate || dreamDate === yesterdayLocalDate;
}

export interface LiveStateLike {
  current_activity?: string | null;
  text?: string | null;
  description?: string | null;
  activity?: string | null;
  status?: string | null;
  last_topic?: string | null;
  updated_at?: string | null;
  updatedAt?: string | null;
}

export function extractTodayConversationState(
  liveState: unknown,
  lastActiveAt: string | null | undefined,
  todayLocalDate: string,
  timezone: string,
): {
  chattedToday: boolean;
  todayThread: string | null;
  todayThreadAt: string | null;
  todayLiveState: Record<string, unknown> | null;
} {
  const state = liveState && typeof liveState === "object" && !Array.isArray(liveState)
    ? (liveState as LiveStateLike)
    : null;
  const stateUpdatedAt =
    (typeof state?.updated_at === "string" && state.updated_at) ||
    (typeof state?.updatedAt === "string" && state.updatedAt) ||
    null;

  const stateIsToday = stateUpdatedAt
    ? isTimestampOnLocalDate(stateUpdatedAt, todayLocalDate, timezone)
    : false;
  const activeIsToday = isTimestampOnLocalDate(lastActiveAt, todayLocalDate, timezone);
  const chattedToday = stateIsToday || activeIsToday;

  const rawTopic = typeof state?.last_topic === "string" ? state.last_topic.trim() : "";
  const topicBelongsToToday = Boolean(rawTopic) && (stateUpdatedAt ? stateIsToday : activeIsToday);

  return {
    chattedToday,
    todayThread: topicBelongsToToday ? rawTopic : null,
    todayThreadAt: topicBelongsToToday ? stateUpdatedAt || lastActiveAt || null : null,
    todayLiveState: state && (stateUpdatedAt ? stateIsToday : activeIsToday)
      ? (state as Record<string, unknown>)
      : null,
  };
}

export function selectTodayHomePayload<
  TDream extends DreamDateLike,
  TMemory extends { updated_at?: string | null; created_at?: string | null },
  TEvent extends { occurred_at?: string | null; created_at?: string | null },
>({
  liveState,
  lastActiveAt,
  dreams,
  memories,
  events,
  timezone,
  now = new Date(),
}: {
  liveState: unknown;
  lastActiveAt: string | null | undefined;
  dreams: TDream[];
  memories: TMemory[];
  events: TEvent[];
  timezone: string;
  now?: Date;
}) {
  const tz = normalizeTimeZone(timezone);
  const todayDate = getLocalDate(now, tz);
  const yesterdayDate = getPreviousLocalDate(todayDate);

  const conversation = extractTodayConversationState(liveState, lastActiveAt, todayDate, tz);
  const todayDream = dreams.find((dream) => isDreamForToday(dream, todayDate, tz)) || null;
  const hasEarlierDreams = dreams.some((dream) => !isDreamForToday(dream, todayDate, tz));

  const todayMemories = memories.filter((memory) =>
    isTimestampOnLocalDate(memory.updated_at || memory.created_at, todayDate, tz),
  );
  const todayMoments = events.filter((event) =>
    isTimestampOnLocalDate(event.occurred_at || event.created_at, todayDate, tz),
  );

  return {
    timezone: tz,
    todayDate,
    yesterdayDate,
    ...conversation,
    todayDream,
    hasEarlierDreams,
    todayMemories,
    todayMoments,
  };
}
