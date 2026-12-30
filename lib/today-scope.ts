import {
  getLocalDate,
  normalizeTimeZone,
  resolveEffectiveTimeZone,
} from "@/lib/timezone";

export function getPreviousLocalDate(localDate: string): string {
  const date = new Date(`${localDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

export function resolveHomeTimeZone(
  settingsTimezone: string | null | undefined,
  requestedTimezone: string | null | undefined,
): string {
  return resolveEffectiveTimeZone(settingsTimezone, requestedTimezone);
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

export interface VoiceEntryForToday {
  id: string;
  kind: "plan" | "view" | "interest" | "shared";
  topic: string;
  quote: string;
  speaker: "user" | "amara";
  at: string;
}

export function voiceEntriesToTodayRecords(
  voiceEntries: readonly VoiceEntryForToday[],
  companionId: string,
) {
  const voiceMemories = voiceEntries.map((entry) => ({
    id: `voice:${entry.id}`,
    companion_id: companionId,
    summary:
      entry.topic && !entry.quote.includes(entry.topic)
        ? `${entry.topic}：${entry.quote}`
        : entry.quote,
    voice_kind: entry.kind,
    voice_speaker: entry.speaker,
    voice_quote: entry.quote,
    created_at: entry.at,
    updated_at: entry.at,
    effective_at: entry.at,
  }));

  const voiceMoments = voiceEntries
    .filter((entry) => entry.kind === "shared")
    .map((entry) => ({
      id: `voice:${entry.id}`,
      companion_id: companionId,
      description: entry.quote,
      voice_speaker: entry.speaker,
      event_type: "shared_moment",
      occurred_at: entry.at,
      created_at: entry.at,
      source_quote: entry.speaker === "user" ? entry.quote : null,
      source_at: entry.at,
    }));

  return { voiceMemories, voiceMoments };
}

export function selectTodayHomePayload<
  TDream extends DreamDateLike,
  TMemory extends { effective_at?: string | null; updated_at?: string | null; created_at?: string | null },
  TEvent extends { occurred_at?: string | null; created_at?: string | null },
>({
  liveState,
  lastActiveAt,
  dreams,
  memories,
  events,
  voiceEntries = [],
  timezone,
  now = new Date(),
}: {
  liveState: unknown;
  lastActiveAt: string | null | undefined;
  dreams: TDream[];
  memories: TMemory[];
  events: TEvent[];
  voiceEntries?: readonly Pick<VoiceEntryForToday, "topic" | "at">[];
  timezone: string;
  now?: Date;
}) {
  const tz = normalizeTimeZone(timezone);
  const todayDate = getLocalDate(now, tz);
  const yesterdayDate = getPreviousLocalDate(todayDate);

  const conversation = extractTodayConversationState(liveState, lastActiveAt, todayDate, tz);
  const latestTodayVoice = !conversation.todayThread
    ? voiceEntries.find(
        (entry) =>
          Boolean(entry.topic?.trim()) &&
          isTimestampOnLocalDate(entry.at, todayDate, tz),
      )
    : undefined;
  const todayThread = conversation.todayThread || latestTodayVoice?.topic.trim() || null;
  const todayThreadAt = conversation.todayThread
    ? conversation.todayThreadAt
    : latestTodayVoice?.at || null;
  const chattedToday = conversation.chattedToday || Boolean(latestTodayVoice);

  const todayDream = dreams.find((dream) => isDreamForToday(dream, todayDate, tz)) || null;
  const hasEarlierDreams = dreams.some((dream) => !isDreamForToday(dream, todayDate, tz));

  const todayMemories = memories.filter((memory) =>
    isTimestampOnLocalDate(memory.effective_at || memory.updated_at || memory.created_at, todayDate, tz),
  );
  const todayMoments = events.filter((event) =>
    isTimestampOnLocalDate(event.occurred_at || event.created_at, todayDate, tz),
  );

  return {
    timezone: tz,
    todayDate,
    yesterdayDate,
    ...conversation,
    chattedToday,
    todayThread,
    todayThreadAt,
    todayDream,
    hasEarlierDreams,
    todayMemories,
    todayMoments,
  };
}
