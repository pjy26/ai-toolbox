import { getLocalDate, getZonedParts, normalizeTimeZone } from "@/lib/timezone";

export type ConversationLocale = "en" | "zh";

export function normalizeConversationLocale(value: unknown): ConversationLocale {
  return typeof value === "string" && value.toLowerCase().startsWith("zh") ? "zh" : "en";
}

/** Calendar-day distance in the user's timezone, rather than a rolling 24-hour floor. */
export function daysSinceLastChat(
  lastActiveAt: string | null | undefined,
  now = new Date(),
  timezone = "UTC",
): number {
  if (!lastActiveAt) return -1;
  const lastActive = new Date(lastActiveAt);
  const lastActiveMs = lastActive.getTime();
  const nowMs = now.getTime();
  // 无效或来自未来的时间戳不能伪装成“今天刚聊过”；交给调用方走无可靠记录文案。
  if (!Number.isFinite(lastActiveMs) || !Number.isFinite(nowMs) || lastActiveMs > nowMs) return -1;
  const zone = normalizeTimeZone(timezone);
  const today = getLocalDate(now, zone);
  const lastDay = getLocalDate(lastActive, zone);
  const distance = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${lastDay}T00:00:00Z`)) / 86_400_000);
  return Math.max(0, distance);
}

function shiftIsoCalendarDate(localDate: string, deltaDays: number): { date: string; weekday: number } {
  const anchor = new Date(`${localDate}T12:00:00Z`);
  anchor.setUTCDate(anchor.getUTCDate() + deltaDays);
  return {
    date: anchor.toISOString().slice(0, 10),
    weekday: anchor.getUTCDay(),
  };
}

export function conversationTimeBlock(
  now: Date,
  timezone: string,
  locale: ConversationLocale,
): string {
  const zone = normalizeTimeZone(timezone);
  const parts = getZonedParts(now, zone);
  const date = getLocalDate(now, zone);
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  const prev = shiftIsoCalendarDate(date, -1);
  const next = shiftIsoCalendarDate(date, 1);
  const hh = String(parts.hour).padStart(2, "0");
  const mm = String(parts.minute).padStart(2, "0");
  if (locale === "zh") {
    const days = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
    return `现在的完整日期和时间是：${date} ${days[weekday]} ${hh}:${mm}（用户本地时区 ${zone}）。日历锚点：昨天是 ${days[prev.weekday]}（${prev.date}），今天是 ${days[weekday]}（${date}），明天是 ${days[next.weekday]}（${next.date}）。提到星期几或判断事件是已发生、今天还是未来时，必须严格以这个日历为准。`;
  }
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  return `Current local date and time: ${date}, ${days[weekday]}, ${hh}:${mm} (user timezone: ${zone}). Calendar anchor: yesterday was ${days[prev.weekday]} (${prev.date}); today is ${days[weekday]} (${date}); tomorrow is ${days[next.weekday]} (${next.date}). Always use this exact calendar when naming weekdays or judging whether an event is past, today, or upcoming.`;
}

/** Formats a memory/record timestamp with local weekday + relative day age for unambiguous temporal grounding. */
export function formatMemoryDateTag(
  timestamp: string | null | undefined,
  locale: ConversationLocale,
  timezone = "UTC",
  now: Date = new Date(),
): string {
  if (!timestamp) return "";
  const ms = Date.parse(timestamp);
  if (!Number.isFinite(ms)) return "";
  const zone = normalizeTimeZone(timezone);
  const recordDate = getLocalDate(new Date(ms), zone);
  const todayDate = getLocalDate(now, zone);
  const diffDays = Math.round(
    (Date.parse(`${todayDate}T00:00:00Z`) - Date.parse(`${recordDate}T00:00:00Z`)) / 86_400_000,
  );
  const weekdayIdx = new Date(`${recordDate}T12:00:00Z`).getUTCDay();
  const shortDate = new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${recordDate}T12:00:00Z`));
  if (locale === "zh") {
    const days = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
    const rel =
      diffDays <= 0
        ? "今天"
        : diffDays === 1
          ? "昨天"
          : `${diffDays}天前`;
    return `[${days[weekdayIdx]} ${shortDate}·${rel}] `;
  }
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const rel =
    diffDays <= 0
      ? "today"
      : diffDays === 1
        ? "yesterday"
        : `${diffDays}d ago`;
  return `[${days[weekdayIdx]} ${shortDate} · ${rel}] `;
}

const HAN_SCRIPT = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

/** Model instructions are probabilistic; reject wrong-language output before persistence. */
export function matchesConversationLocale(text: string, locale: ConversationLocale): boolean {
  const normalized = text.trim();
  if (!normalized) return false;
  return locale === "zh" ? HAN_SCRIPT.test(normalized) : !HAN_SCRIPT.test(normalized);
}
