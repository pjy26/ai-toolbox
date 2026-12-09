import { getLocalDate, getZonedParts, normalizeTimeZone } from "@/lib/timezone";

export type ConversationLocale = "en" | "zh";

export const PROACTIVE_DAILY_LIMIT = 1;
export const PROACTIVE_UNANSWERED_GAP_MS = 3 * 24 * 60 * 60 * 1000;
export const PROACTIVE_RETURN_GAP_MS = 6 * 60 * 60 * 1000;
export const CONVERSATION_GAP_MARKER_MS = 6 * 60 * 60 * 1000;

export interface ProactiveMessageState {
  role: "user" | "assistant";
  created_at: string;
  is_proactive: boolean;
}

export type ProactiveGreetingReason =
  | "first_meeting"
  | "unanswered_return"
  | "dream"
  | "new_day_return"
  | "not_due";

/**
 * Ordered, server-authoritative proactive-message policy. `lastProactiveAt` may
 * be older than the latest message; the local-day cap always wins after the
 * first meeting, including when the user has already replied today.
 */
export function proactiveGreetingDecision({
  now = new Date(),
  timezone = "UTC",
  hasMessages,
  lastMessage,
  lastProactiveAt,
  dreamDue = false,
}: {
  now?: Date;
  timezone?: string;
  hasMessages: boolean;
  lastMessage?: ProactiveMessageState | null;
  lastProactiveAt?: string | null;
  dreamDue?: boolean;
}): { due: boolean; reason: ProactiveGreetingReason } {
  if (!hasMessages) return { due: true, reason: "first_meeting" };

  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)) return { due: false, reason: "not_due" };
  const zone = normalizeTimeZone(timezone);
  const proactiveMs = lastProactiveAt ? Date.parse(lastProactiveAt) : NaN;
  if (
    Number.isFinite(proactiveMs) &&
    proactiveMs <= nowMs &&
    getLocalDate(new Date(proactiveMs), zone) === getLocalDate(now, zone)
  ) {
    return { due: false, reason: "not_due" };
  }

  const lastMessageMs = lastMessage ? Date.parse(lastMessage.created_at) : NaN;
  if (lastMessage?.role === "assistant" && lastMessage.is_proactive) {
    return Number.isFinite(lastMessageMs) && nowMs - lastMessageMs >= PROACTIVE_UNANSWERED_GAP_MS
      ? { due: true, reason: "unanswered_return" }
      : { due: false, reason: "not_due" };
  }

  if (dreamDue) return { due: true, reason: "dream" };

  if (
    Number.isFinite(lastMessageMs) &&
    lastMessageMs <= nowMs &&
    nowMs - lastMessageMs >= PROACTIVE_RETURN_GAP_MS &&
    daysSinceLastChat(lastMessage?.created_at, now, zone) >= 1
  ) {
    return { due: true, reason: "new_day_return" };
  }
  return { due: false, reason: "not_due" };
}

export interface ConversationGapMessage {
  role: string;
  content: string;
  created_at?: string | null;
}

export function conversationGapBlock(gapMs: number, locale: ConversationLocale): string | null {
  if (!Number.isFinite(gapMs) || gapMs < CONVERSATION_GAP_MARKER_MS) return null;
  const hours = Math.floor(gapMs / (60 * 60 * 1000));
  if (hours >= 48) {
    const days = Math.floor(hours / 24);
    return locale === "zh"
      ? `（距离上一条消息已经过去了 ${days} 天）`
      : `(${days} days have passed since the previous message.)`;
  }
  return locale === "zh"
    ? `（距离上一条消息已经过去了 ${hours} 小时）`
    : `(${hours} hours have passed since the previous message.)`;
}

/** Adds model-only temporal markers without changing persisted chat content. */
export function withConversationTimeGaps<T extends ConversationGapMessage>(
  history: T[],
  locale: ConversationLocale,
  currentTime?: Date,
): Array<T | ConversationGapMessage> {
  const result: Array<T | ConversationGapMessage> = [];
  let previousMs: number | null = null;
  const appendGap = (nextMs: number) => {
    if (previousMs !== null) {
      const block = conversationGapBlock(nextMs - previousMs, locale);
      if (block) result.push({ role: "system", content: block, created_at: null });
    }
  };

  for (const item of history) {
    const itemMs = item.created_at ? Date.parse(item.created_at) : NaN;
    if (Number.isFinite(itemMs)) appendGap(itemMs);
    result.push(item);
    if (Number.isFinite(itemMs)) previousMs = itemMs;
  }
  if (currentTime && Number.isFinite(currentTime.getTime())) appendGap(currentTime.getTime());
  return result;
}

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

export function lastChatContext(days: number, locale: ConversationLocale): string {
  if (locale === "zh") {
    if (days < 0) return "这是第一次对话，没有可信的上次聊天记录。";
    if (days === 0) return "上次聊天就是今天。严禁说 TA 好几天没来、好久不见或很久没聊。";
    if (days === 1) return "上次聊天是昨天。可以自然延续昨天的话题，严禁说 TA 好几天没来、好久不见或很久没聊。";
    return `上次聊天距今天正好 ${days} 个本地自然日。只有这里明确大于等于 2 天时，才可以表达几天没见的想念；不要夸大天数。`;
  }
  if (days < 0) return "This is the first conversation; there is no reliable previous chat timestamp.";
  if (days === 0) return "The last conversation was earlier today. Never say that the user has been away for days or that it has been a long time.";
  if (days === 1) return "The last conversation was yesterday. You may continue yesterday’s thread naturally, but never say the user has been away for days or that it has been a long time.";
  return `The last conversation was exactly ${days} local calendar days ago. Only mention missing the user over several days when this value is at least 2, and never exaggerate the gap.`;
}

export function outputLanguageBlock(locale: ConversationLocale): string {
  return locale === "zh"
    ? "# 输出语言（硬约束）\n无论下方提示词、记忆或历史消息使用什么语言，这一轮都必须只用自然、口语化的简体中文回复。"
    : "# Output language (hard requirement)\nRegardless of the language used in these instructions, memories, or earlier messages, respond only in natural, conversational English. Do not switch into Chinese.";
}

const HAN_SCRIPT = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

/** Model instructions are probabilistic; reject wrong-language output before persistence. */
export function matchesConversationLocale(text: string, locale: ConversationLocale): boolean {
  const normalized = text.trim();
  if (!normalized) return false;
  return locale === "zh" ? HAN_SCRIPT.test(normalized) : !HAN_SCRIPT.test(normalized);
}
