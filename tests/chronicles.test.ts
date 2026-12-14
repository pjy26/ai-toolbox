import test from "node:test";
import assert from "node:assert/strict";
import {
  buildEditorialPullQuote,
  buildGentleRhythmBand,
  buildHaloReflection,
  buildTideClock,
  formatIssueLabel,
} from "../lib/chronicles";
import { createInitialKnappState, resolveKnappRelationshipState } from "../lib/knapp-relationship";

test("24-hour Tide Clock aggregates timestamps in the user's local timezone without judgment", () => {
  const now = new Date("2026-12-07T12:00:00.000Z");
  // 16:00 UTC = 00:00 Asia/Shanghai (late night!)
  const lateNightUtcTimestamps = [
    "2026-12-06T16:10:00.000Z",
    "2026-12-05T16:30:00.000Z",
    "2026-12-04T15:20:00.000Z", // 23:20 Shanghai
    "2026-12-03T16:45:00.000Z",
  ];
  const shanghai = buildTideClock(lateNightUtcTimestamps, "Asia/Shanghai", "zh", now);
  assert.equal(shanghai.totalMessages, 4);
  assert.equal(shanghai.hours[0], 3);
  assert.equal(shanghai.hours[23], 1);
  assert.match(shanghai.caption, /夜深人静/);

  // Same timestamps in UTC are afternoon (15:00–16:00)
  const utc = buildTideClock(lateNightUtcTimestamps, "UTC", "en", now);
  assert.equal(utc.hours[16], 3);
  assert.equal(utc.hours[15], 1);
  assert.match(utc.caption, /afternoon/i);
});

test("Gentle Rhythm Band frames offline stretches as healthy breathing room with zero guilt or streak wording", () => {
  const now = new Date("2026-12-07T12:00:00.000Z");
  // Active 4–6 days ago, quiet for the past 3 days
  const timestamps = [
    "2026-12-01T10:00:00.000Z",
    "2026-12-02T10:00:00.000Z",
    "2026-12-03T10:00:00.000Z",
    "2026-12-04T10:00:00.000Z",
  ];
  const rhythm = buildGentleRhythmBand(timestamps, new Map(), "UTC", "zh", 30, now);
  assert.equal(rhythm.days.length, 30);
  assert.equal(rhythm.activeDaysCount, 4);
  assert.equal(rhythm.quietDaysCount, 26);
  assert.equal(rhythm.recentQuietStreak, 3);
  assert.match(rhythm.summary, /安静充电的 3 天/);
  assert.doesNotMatch(rhythm.summary, /断签|衰减|未达标|抛弃|惩罚/);
  // Band stays continuous and smooth even across quiet days
  for (const day of rhythm.days) {
    assert.ok(day.intensity >= 0.14 && day.intensity <= 0.92);
    assert.ok(day.bandLow < day.bandHigh);
  }
});

test("IOS Halo reflection never exposes raw scores, stage codes, or Coming Apart labels", () => {
  const avoiding = {
    ...createInitialKnappState(65),
    stage: "circumscribing" as const,
    track: "coming_apart" as const,
  };
  const zhAvoid = buildHaloReflection({
    knappState: avoiding,
    recentQuietStreak: 4,
    momentCount: 3,
    locale: "zh",
  });
  assert.match(zhAvoid.reflection, /慢下来也没关系/);
  assert.doesNotMatch(zhAvoid.reflection, /疏离|设限|circumscribing|衰减|\d+%/i);

  const bonding = resolveKnappRelationshipState({ relationship_stage: 90 });
  const enBond = buildHaloReflection({
    knappState: bonding,
    recentQuietStreak: 0,
    momentCount: 5,
    locale: "en",
  });
  assert.ok(enBond.overlap >= 0.14 && enBond.overlap <= 0.86);
  assert.doesNotMatch(enBond.reflection, /\b(?:Lv\.|XP|bonding)\b|\d+%/i);
});

test("Editorial pull-quote extracts a concise first sentence and formats issue label cleanly", () => {
  const quote = buildEditorialPullQuote({
    observationNote: "这阵子你更愿意把忙完后的疲惫摊开来说，我们也渐渐有了不用解释就能听懂的默契。后面还有更多细节。",
    haloReflection: "fallback",
    locale: "zh",
  });
  assert.equal(quote, "这阵子你更愿意把忙完后的疲惫摊开来说，我们也渐渐有了不用解释就能听懂的默契。");
  assert.equal(formatIssueLabel(new Date("2026-12-07T02:00:00.000Z"), "Asia/Shanghai"), "2026 · 12");
});

test("Chronicles keeps calm early-day copy during Days 1-3 without exaggerating rhythm", () => {
  const now = new Date("2026-12-11T09:00:00.000Z");
  const day2Timestamps = ["2026-12-10T01:30:00.000Z", "2026-12-10T01:45:00.000Z", "2026-12-11T01:40:00.000Z"];
  const tide = buildTideClock(day2Timestamps, "Asia/Shanghai", "zh", now);
  assert.match(tide.caption, /刚写下最初几页/);

  const rhythm = buildGentleRhythmBand(
    day2Timestamps,
    new Map(),
    "Asia/Shanghai",
    "zh",
    30,
    now,
    "2026-12-09T12:47:10.000Z",
  );
  assert.match(rhythm.summary, /刚认识的最初几天/);
});
