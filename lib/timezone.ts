export const DEFAULT_TIMEZONE = "UTC";

export function isValidTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim() || value.length > 64) return false;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

export function normalizeTimeZone(value: unknown): string {
  return isValidTimeZone(value) ? value : DEFAULT_TIMEZONE;
}

/**
 * R10: Single canonical timezone resolver shared across Chat, Greeting, Today, Chronicles,
 * Thread, and Suggestions. Prefers an explicit non-UTC saved timezone; falls back to the
 * browser/client timezone when saved is unset or still default 'UTC'.
 */
export function resolveEffectiveTimeZone(
  savedTimezone: string | null | undefined,
  requestedTimezone: string | null | undefined,
): string {
  const saved = typeof savedTimezone === "string" && isValidTimeZone(savedTimezone)
    ? savedTimezone
    : null;
  if (saved && saved !== DEFAULT_TIMEZONE) return saved;
  if (typeof requestedTimezone === "string" && isValidTimeZone(requestedTimezone)) {
    return requestedTimezone;
  }
  return normalizeTimeZone(saved);
}

type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

export function getZonedParts(date: Date, timezone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: normalizeTimeZone(timezone),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const values: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== "literal") values[part.type] = Number(part.value);
  }
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
  };
}

export function getLocalDate(date: Date, timezone: string): string {
  const { year, month, day } = getZonedParts(date, timezone);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function getLocalDateAndHour(date: Date, timezone: string): { localDate: string; hour: number } {
  const { year, month, day, hour } = getZonedParts(date, timezone);
  return {
    localDate: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    hour,
  };
}

function timezoneOffsetMs(date: Date, timezone: string): number {
  const parts = getZonedParts(date, timezone);
  const representedAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
  );
  // The scheduler only needs minute precision; dropping seconds avoids floating errors.
  return representedAsUtc - Math.floor(date.getTime() / 60_000) * 60_000;
}

/** Convert a local calendar date/time to UTC, including a second DST-offset check. */
export function zonedDateTimeToUtc(
  localDate: string,
  timezone: string,
  hour = 0,
  minute = 0,
): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(localDate)) throw new Error("Invalid local date");
  const [year, month, day] = localDate.split("-").map(Number);
  const desiredUtcMs = Date.UTC(year, month - 1, day, hour, minute);
  const guess = new Date(desiredUtcMs);
  let result = new Date(desiredUtcMs - timezoneOffsetMs(guess, timezone));
  const correctedOffset = timezoneOffsetMs(result, timezone);
  result = new Date(desiredUtcMs - correctedOffset);
  return result;
}

export function getLocalDateRange(localDate: string, timezone: string) {
  const start = zonedDateTimeToUtc(localDate, timezone);
  const nextLocalDate = new Date(`${localDate}T00:00:00.000Z`);
  nextLocalDate.setUTCDate(nextLocalDate.getUTCDate() + 1);
  const nextDate = nextLocalDate.toISOString().slice(0, 10);
  const end = zonedDateTimeToUtc(nextDate, timezone);
  return { start, end };
}

/**
 * Sleep-consolidation Dream window: 01:00–05:59 local time.
 * Captures the previous day's conversations PLUS late-night talks up to 01:00 AM,
 * so night-owl chats aren't missed and the Dream is ready upon waking up.
 */
export function isLocalNightlyWindow(date: Date, timezone: string): boolean {
  const { hour } = getZonedParts(date, timezone);
  return hour >= 1 && hour < 6;
}

/**
 * Returns the local calendar date and UTC message range settled during the 01:00–05:59
 * sleep window: settles yesterday's `localDate` with range `[yesterday 01:00, today 01:00)`.
 */
export function getDreamConsolidationWindow(date: Date, timezone: string) {
  const tz = normalizeTimeZone(timezone);
  const todayLocalDate = getLocalDate(date, tz);
  const prev = new Date(`${todayLocalDate}T00:00:00.000Z`);
  prev.setUTCDate(prev.getUTCDate() - 1);
  const targetLocalDate = prev.toISOString().slice(0, 10);
  const start = zonedDateTimeToUtc(targetLocalDate, tz, 1, 0);
  const end = zonedDateTimeToUtc(todayLocalDate, tz, 1, 0);
  return { localDate: targetLocalDate, start, end };
}
