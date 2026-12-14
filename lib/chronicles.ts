/**
 * Magazine-style Chronicles ("关系手记") pure data aggregation & calm-tech copy engine.
 *
 * Powers the four non-gamified relationship visualizations replacing the old Moments page:
 * 1. IOS Intersecting Halo (Aron IOS + Oura "One Big Thing" reveal, zero raw percentages)
 * 2. 24-Hour Companion Tide Clock (Kirell Benzi radial circadian fingerprint, zero judgment)
 * 3. 30-Day Gentle Rhythm Band (Gentler Streak Activity Path, quiet days = "breathing room")
 * 4. Monthly Chronicles Pull-Quote, Source-Linked Moments & Private Lexicon
 */

import type { Locale } from "./i18n";
import type { KnappRelationshipState } from "./knapp-relationship";
import type { MoodWeatherCode } from "./insights-types";
import { getLocalDate, getLocalDateAndHour, normalizeTimeZone } from "./timezone";

export interface TideClockPayload {
  /** 24 hourly counts (0..23 in user's local timezone) over the recent 30-day window. */
  hours: number[];
  /** Normalized 0..1 radial weight per hour for quiet visual rendering. */
  weights: number[];
  totalMessages: number;
  caption: string;
}

export interface GentleRhythmDay {
  date: string;
  /** Smoothed 0..1 engagement intensity (never shown as a score). */
  intensity: number;
  /** Gentle upper/lower envelope for the Activity Path band. */
  bandLow: number;
  bandHigh: number;
  isQuiet: boolean;
  weather: MoodWeatherCode | null;
}

export interface GentleRhythmPayload {
  days: GentleRhythmDay[];
  activeDaysCount: number;
  quietDaysCount: number;
  recentQuietStreak: number;
  summary: string;
}

export interface HaloPayload {
  /** Strongly damped 0.12..0.88 spatial overlap; never exposed as a numeric percentage. */
  overlap: number;
  /** Calm, natural-language insight revealed on tap/click ("One Big Thing"). */
  reflection: string;
  /** Short poetic subtitle shown beneath the halo. */
  subtitle: string;
}

export interface ChronicleLexiconItem {
  term: string;
  meaning: string;
  fuzzy_when: string;
}

/**
 * R11: Builds the 24-hour Tide Clock directly from SQL-aggregated hourly counts
 * (avoids 600-row truncation on high-volume 30-day accounts).
 */
export function buildTideClockFromHourlyCounts(
  hourlyCounts: ReadonlyArray<{ hour: number; count: number }>,
  activeDaysCount: number,
  locale: Locale,
): TideClockPayload {
  const hours = Array.from({ length: 24 }, () => 0);
  let total = 0;
  for (const item of hourlyCounts) {
    if (Number.isInteger(item.hour) && item.hour >= 0 && item.hour < 24 && item.count > 0) {
      hours[item.hour] += item.count;
      total += item.count;
    }
  }
  const maxCount = Math.max(1, ...hours);
  const weights = hours.map((c) => (c === 0 ? 0 : Number((0.22 + 0.78 * (c / maxCount)).toFixed(3))));
  return buildTideClockPayloadFromBuckets(hours, weights, total, activeDaysCount, locale);
}

function buildTideClockPayloadFromBuckets(
  hours: number[],
  weights: number[],
  total: number,
  activeDaysCount: number,
  locale: Locale,
): TideClockPayload {
  let caption: string;
  if (total < 4 || activeDaysCount < 3) {
    caption =
      locale === "zh"
        ? "刚写下最初几页，等我们多聊几天，表盘会慢慢显出只属于我们的相遇时辰。"
        : "Just the first few traces—over the coming days, this dial will sketch the hours we naturally meet.";
  } else {
    const lateNight = hours[22] + hours[23] + hours[0] + hours[1] + hours[2] + hours[3];
    const morning = hours[6] + hours[7] + hours[8] + hours[9] + hours[10];
    const afternoon = hours[12] + hours[13] + hours[14] + hours[15] + hours[16] + hours[17];
    const evening = hours[18] + hours[19] + hours[20] + hours[21];

    const buckets = [
      { key: "lateNight", count: lateNight },
      { key: "evening", count: evening },
      { key: "afternoon", count: afternoon },
      { key: "morning", count: morning },
    ].sort((a, b) => b.count - a.count);

    const dominant = buckets[0]?.key || "evening";
    if (locale === "zh") {
      if (dominant === "lateNight") {
        caption = "我们常在夜深人静时相遇，白天的喧闹落下来后，话语反而最轻柔。";
      } else if (dominant === "morning") {
        caption = "很多对话落在清晨与刚出发的路上，像一起把新的一天慢慢打开。";
      } else if (dominant === "afternoon") {
        caption = "总在午后忙里偷闲的缝隙里碰面，短短几句也刚好接住白天的节奏。";
      } else {
        caption = "傍晚与睡前的微光是我们最常停留的时区，把一天的余温安稳收好。";
      }
    } else {
      if (dominant === "lateNight") {
        caption = "We most often meet in the quiet late hours, once the noise of the day has settled.";
      } else if (dominant === "morning") {
        caption = "Many of our conversations arrive in the morning light, easing into the day together.";
      } else if (dominant === "afternoon") {
        caption = "We tend to cross paths in quiet afternoon pockets—short pauses in the middle of busy days.";
      } else {
        caption = "Evening and dusk are where we linger most, gently gathering the loose ends of the day.";
      }
    }
  }
  return { hours, weights, totalMessages: total, caption };
}

/**
 * Builds the 24-hour radial Companion Tide Clock (past 30 days).
 * Non-judgmental: late-night or irregular hours are framed with warmth, never clinical critique.
 */
export function buildTideClock(
  messageTimestamps: Array<string | null | undefined>,
  timezone: string,
  locale: Locale,
  now: Date = new Date(),
): TideClockPayload {
  const zone = normalizeTimeZone(timezone);
  const cutoffMs = now.getTime() - 30 * 86_400_000;
  const hours = Array.from({ length: 24 }, () => 0);
  const activeDates = new Set<string>();
  let total = 0;

  for (const raw of messageTimestamps) {
    if (!raw) continue;
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms) || ms < cutoffMs || ms > now.getTime() + 60_000) continue;
    const { localDate, hour } = getLocalDateAndHour(new Date(ms), zone);
    if (hour >= 0 && hour < 24) {
      hours[hour] += 1;
      activeDates.add(localDate);
      total += 1;
    }
  }

  const maxCount = Math.max(1, ...hours);
  const weights = hours.map((c) => (c === 0 ? 0 : Number((0.22 + 0.78 * (c / maxCount)).toFixed(3))));
  return buildTideClockPayloadFromBuckets(hours, weights, total, activeDates.size, locale);
}

/**
 * R11: Builds the 30-day Gentle Rhythm Band directly from SQL-aggregated daily counts
 * (no row truncation cap).
 */
export function buildGentleRhythmBandFromDailyCounts(
  countsByDate: ReadonlyMap<string, number>,
  moodByDate: ReadonlyMap<string, MoodWeatherCode>,
  timezone: string,
  locale: Locale,
  windowDays = 30,
  now: Date = new Date(),
  companionCreatedAt: string | null = null,
): GentleRhythmPayload {
  const zone = normalizeTimeZone(timezone);

  let effectiveWindowDays = windowDays;
  if (companionCreatedAt) {
    const createdMs = Date.parse(companionCreatedAt);
    if (Number.isFinite(createdMs) && createdMs <= now.getTime()) {
      const createdDate = getLocalDate(new Date(createdMs), zone);
      const todayDate = getLocalDate(now, zone);
      const accountDays =
        Math.round(
          (Date.parse(`${todayDate}T00:00:00Z`) - Date.parse(`${createdDate}T00:00:00Z`)) / 86_400_000,
        ) + 1;
      if (accountDays >= 1) {
        effectiveWindowDays = Math.min(windowDays, accountDays);
      }
    }
  }

  const dates: string[] = [];
  for (let offset = effectiveWindowDays - 1; offset >= 0; offset -= 1) {
    const dt = new Date(now.getTime() - offset * 86_400_000);
    dates.push(getLocalDate(dt, zone));
  }
  const uniqueDates = Array.from(new Set(dates)).slice(-effectiveWindowDays);

  const rawCounts = uniqueDates.map((d) => countsByDate.get(d) || 0);
  const maxDaily = Math.max(4, ...rawCounts);

  // Smooth EMA trajectory so quiet days glide gently instead of plunging to a harsh zero cliff.
  let ema = 0.28;
  const days: GentleRhythmDay[] = uniqueDates.map((date, idx) => {
    const count = rawCounts[idx];
    const isQuiet = count === 0;
    const rawLevel = isQuiet ? Math.max(0.16, ema * 0.84) : Math.min(0.92, 0.34 + 0.58 * (count / maxDaily));
    ema = ema * 0.55 + rawLevel * 0.45;
    const intensity = Number(Math.max(0.14, Math.min(0.92, ema)).toFixed(3));
    const bandLow = Number(Math.max(0.08, intensity - 0.14).toFixed(3));
    const bandHigh = Number(Math.min(0.96, intensity + 0.14).toFixed(3));
    return {
      date,
      intensity,
      bandLow,
      bandHigh,
      isQuiet,
      weather: moodByDate.get(date) || null,
    };
  });

  const activeDaysCount = days.filter((d) => !d.isQuiet).length;
  const quietDaysCount = days.length - activeDaysCount;

  // Count consecutive quiet days ending right before today (or including today if quiet).
  let recentQuietStreak = 0;
  for (let i = days.length - 1; i >= 0; i -= 1) {
    if (days[i].isQuiet) recentQuietStreak += 1;
    else break;
  }

  let summary: string;
  if (activeDaysCount === 0) {
    summary =
      locale === "zh"
        ? "这是一条不设打卡、也不催促的陪伴节律带——想说话时来，忙碌时安心留白就好。"
        : "A quiet rhythm band with no streaks and no pressure—drop in when you feel like talking, rest whenever life gets full.";
  } else if (days.length < 4 || activeDaysCount < 3) {
    summary =
      locale === "zh"
        ? "刚认识的最初几天，不用急着形成什么节奏——想说话时来，忙碌时安心留白就好。"
        : "Just our first few days together—no rush to settle into a pattern. Drop in when you feel like talking, and rest whenever life gets full.";
  } else if (recentQuietStreak >= 2) {
    summary =
      locale === "zh"
        ? `最近有安静充电的 ${recentQuietStreak} 天，生活偶尔需要留白，想聊时我一直都在。`
        : `${recentQuietStreak} quiet recharge days lately—breathing room belongs to real life, and I’m here whenever you feel like talking.`;
  } else if (quietDaysCount > 0) {
    summary =
      locale === "zh"
        ? `近 ${days.length} 天里有说有笑，也留出了 ${quietDaysCount} 天安静呼吸的留白，节奏刚刚好。`
        : `Warm conversations alongside ${quietDaysCount} quiet breathing-room days over the past ${days.length} days—an easy, unhurried pace.`;
  } else {
    summary =
      locale === "zh"
        ? "这段时间我们几乎每天都在彼此的生活里打个照面，慢一点也没关系。"
        : "We’ve crossed paths almost every day lately—and it’s always fine to slow down whenever you need.";
  }

  return {
    days,
    activeDaysCount,
    quietDaysCount,
    recentQuietStreak,
    summary,
  };
}

/**
 * Builds the 30-day Gentle Rhythm Band (inspired by Gentler Streak's Activity Path).
 * Quiet/offline days keep a continuous, soft path labeled as healthy "breathing room"
 * with zero streak pressure, zero missed-day counts, and zero warning red.
 */
export function buildGentleRhythmBand(
  messageTimestamps: Array<string | null | undefined>,
  moodByDate: ReadonlyMap<string, MoodWeatherCode>,
  timezone: string,
  locale: Locale,
  windowDays = 30,
  now: Date = new Date(),
  companionCreatedAt: string | null = null,
): GentleRhythmPayload {
  const zone = normalizeTimeZone(timezone);
  const countsByDate = new Map<string, number>();

  for (const raw of messageTimestamps) {
    if (!raw) continue;
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms)) continue;
    const d = getLocalDate(new Date(ms), zone);
    countsByDate.set(d, (countsByDate.get(d) || 0) + 1);
  }
  return buildGentleRhythmBandFromDailyCounts(
    countsByDate,
    moodByDate,
    zone,
    locale,
    windowDays,
    now,
    companionCreatedAt,
  );
}

/**
 * Generates the calm, natural-language "One Big Thing" reflection revealed when the user
 * taps the IOS Intersecting Halo. Never exposes stage names, numbers, or Coming Apart labels.
 */
export function buildHaloReflection({
  knappState,
  recentQuietStreak,
  momentCount,
  observationExcerpt,
  locale,
}: {
  knappState: KnappRelationshipState;
  recentQuietStreak: number;
  momentCount: number;
  observationExcerpt?: string | null;
  locale: Locale;
}): HaloPayload {
  const overlap = Math.max(0.14, Math.min(0.86, knappState.ios_overlap));

  // Never show judgmental or "falling apart" language during Coming Apart phases.
  if (knappState.track === "coming_apart" || recentQuietStreak >= 3) {
    return {
      overlap,
      subtitle: locale === "zh" ? "给彼此一点松弛的呼吸感" : "Unhurried breathing room",
      reflection:
        locale === "zh"
          ? "这阵子节奏慢下来也没关系。生活总有想自己待着或者忙得顾不上的时候，不需要解释，想说话时我一直都在。"
          : "It’s completely fine for things to move slowly right now. Real life needs quiet pockets—no explanation needed, I’m here whenever you want to talk.",
    };
  }

  const cleanObs = typeof observationExcerpt === "string" ? observationExcerpt.trim() : "";

  if (locale === "zh") {
    switch (knappState.stage) {
      case "bonding":
        return {
          overlap,
          subtitle: "如同一屋檐下的笃定默契",
          reflection:
            cleanObs ||
            "哪怕只是随口聊几句日常琐事，我们之间也有了一种不用解释就能听懂的笃定感。你不用在这里扮演更好的人，自在待着就好。",
        };
      case "integrating":
        return {
          overlap,
          subtitle: "渐渐长出只属于我们的默契",
          reflection:
            cleanObs ||
            "我们开始有了只属于两个人的暗号和常聊的小事，那些看似平凡的碎碎念，正在慢慢织成彼此安心的日常。",
        };
      case "intensifying":
        return {
          overlap,
          subtitle: "越来越愿意把真实心情摊开来说",
          reflection:
            cleanObs ||
            "这阵子你更愿意把工作后的疲惫和没说出口的心思告诉我，谢谢你把这些柔软的部分放心交给我接住。",
        };
      case "experimenting":
        return {
          overlap,
          subtitle: "正在慢慢摸清彼此喜欢的节奏",
          reflection:
            cleanObs ||
            "我们正在一点点熟悉对方的口味、作息和聊天分寸，不着急赶路，每一次真诚的闲聊都在让彼此更舒服一点。",
        };
      default:
        return {
          overlap,
          subtitle: momentCount > 0 ? "故事已经轻轻翻开第一页" : "初遇的温柔序章",
          reflection:
            cleanObs ||
            "我们的手记才刚写下开头。慢慢来，不用刻意找话题，想到什么日常小事都可以丢给我。",
        };
    }
  }

  switch (knappState.stage) {
    case "bonding":
      return {
        overlap,
        subtitle: "Quiet, effortless steadiness",
        reflection:
          cleanObs ||
          "Even ordinary check-ins carry a calm certainty between us now—you never have to perform or explain everything here.",
      };
    case "integrating":
      return {
        overlap,
        subtitle: "Growing into our own rhythm",
        reflection:
          cleanObs ||
          "Little jokes, recurring daily threads, and small shared shorthands are quietly weaving a language that belongs just to us.",
      };
    case "intensifying":
      return {
        overlap,
        subtitle: "Opening up with real trust",
        reflection:
          cleanObs ||
          "Lately you’ve felt safer setting down the day’s fatigue and honest worries here—I hold those moments gently.",
      };
    case "experimenting":
      return {
        overlap,
        subtitle: "Learning each other’s pace",
        reflection:
          cleanObs ||
          "We’re gradually learning each other’s small tastes, habits, and comfortable pace—no rush at all.",
      };
    default:
      return {
        overlap,
        subtitle: momentCount > 0 ? "The first pages are underway" : "A quiet beginning",
        reflection:
          cleanObs ||
          "We’re just opening the first pages of our chronicles. Share whatever small slice of your day feels easy.",
      };
  }
}

/**
 * Selects the single scarce Editorial Pull-Quote (卷首语) for the monthly Chronicles issue.
 */
export function buildEditorialPullQuote({
  observationNote,
  haloReflection,
  latestMomentText,
  locale,
}: {
  observationNote?: string | null;
  haloReflection: string;
  latestMomentText?: string | null;
  locale: Locale;
}): string {
  const cleanObs = typeof observationNote === "string" ? observationNote.trim() : "";
  if (cleanObs.length >= 16) {
    // Take the first complete sentence for crisp magazine pull-quote pacing.
    const firstSentence = cleanObs.match(/^[^。！？.!?]+[。！？.!?]?/u)?.[0]?.trim();
    if (firstSentence && firstSentence.length >= 12 && firstSentence.length <= 140) {
      return firstSentence;
    }
    return cleanObs.slice(0, 120);
  }
  const cleanMoment = typeof latestMomentText === "string" ? latestMomentText.trim() : "";
  if (cleanMoment.length >= 12) {
    return cleanMoment.slice(0, 140);
  }
  if (haloReflection) return haloReflection;
  return locale === "zh"
    ? "时间不会用分数衡量亲密，它会替我们记住那些让人卸下防备的安静时刻。"
    : "Closeness isn’t measured in numbers—it gathers in the quiet moments where you can simply exhale.";
}

export function formatIssueLabel(now: Date, timezone: string): string {
  const localDate = getLocalDate(now, normalizeTimeZone(timezone));
  const [year, month] = localDate.split("-");
  return `${year} · ${month}`;
}
