import test from "node:test";
import assert from "node:assert/strict";
import {
  getPreviousLocalDate,
  isDreamForToday,
  resolveHomeTimeZone,
  selectTodayHomePayload,
} from "../lib/today-scope";

test("Today strictly excludes dreams older than yesterday while keeping last night and today", () => {
  const tz = "Asia/Shanghai";
  assert.equal(getPreviousLocalDate("2026-11-26"), "2026-11-25");
  assert.equal(getPreviousLocalDate("2026-03-01"), "2026-02-28");

  assert.equal(isDreamForToday({ local_date: "2026-11-26" }, "2026-11-26", tz), true);
  assert.equal(isDreamForToday({ local_date: "2026-11-25" }, "2026-11-26", tz), true);
  assert.equal(isDreamForToday({ local_date: "2026-11-24" }, "2026-11-26", tz), false);
  assert.equal(isDreamForToday({ local_date: "2026-11-10" }, "2026-11-26", tz), false);
});

test("selectTodayHomePayload filters out stale topics, stale dreams, and non-today items", () => {
  // 2026-11-26 10:00 Asia/Shanghai == 2026-11-26T02:00:00Z
  const now = new Date("2026-11-26T02:00:00.000Z");
  const result = selectTodayHomePayload({
    liveState: {
      current_activity: "散步回来",
      last_topic: "三天前聊的搬家话题",
      updated_at: "2026-11-23T12:00:00.000Z",
    },
    lastActiveAt: "2026-11-23T12:00:00.000Z",
    dreams: [
      { id: "d-old", local_date: "2026-11-20", created_at: "2026-11-20T15:00:00.000Z" },
    ],
    memories: [
      { id: "m-old", updated_at: "2026-11-25T15:59:00.000Z", created_at: "2026-11-25T15:59:00.000Z" }, // 23:59 Shanghai yesterday
      { id: "m-today", updated_at: "2026-11-25T16:05:00.000Z", created_at: "2026-11-25T16:05:00.000Z" }, // 00:05 Shanghai today!
    ],
    events: [
      { id: "e-old", occurred_at: "2026-11-24T08:00:00.000Z", created_at: "2026-11-24T08:00:00.000Z" },
      { id: "e-today", occurred_at: "2026-11-26T01:30:00.000Z", created_at: "2026-11-26T01:30:00.000Z" },
    ],
    timezone: "Asia/Shanghai",
    now,
  });

  assert.equal(result.todayDate, "2026-11-26");
  assert.equal(result.yesterdayDate, "2026-11-25");
  assert.equal(result.chattedToday, false);
  assert.equal(result.todayThread, null);
  assert.equal(result.todayLiveState, null);
  assert.equal(result.todayDream, null);
  assert.equal(result.hasEarlierDreams, true);
  assert.deepEqual(result.todayMemories.map((m) => m.id), ["m-today"]);
  assert.deepEqual(result.todayMoments.map((e) => e.id), ["e-today"]);
});

test("selectTodayHomePayload includes today's thread and last night's dream", () => {
  const now = new Date("2026-11-26T08:00:00.000Z"); // 16:00 Shanghai
  const result = selectTodayHomePayload({
    liveState: {
      current_activity: "刚泡了茶",
      last_topic: "今天下午的项目汇报",
      updated_at: "2026-11-26T06:30:00.000Z",
    },
    lastActiveAt: "2026-11-26T06:30:00.000Z",
    dreams: [
      { id: "d-last-night", local_date: "2026-11-25", created_at: "2026-11-25T14:30:00.000Z" },
      { id: "d-older", local_date: "2026-11-18", created_at: "2026-11-18T14:30:00.000Z" },
    ],
    memories: [],
    events: [],
    timezone: "Asia/Shanghai",
    now,
  });

  assert.equal(result.chattedToday, true);
  assert.equal(result.todayThread, "今天下午的项目汇报");
  assert.equal(result.todayDream?.id, "d-last-night");
  assert.equal(result.hasEarlierDreams, true);
});

test("resolveHomeTimeZone prefers explicit user timezone and falls back to client timezone when saved is UTC", () => {
  assert.equal(resolveHomeTimeZone("America/Los_Angeles", "Asia/Shanghai"), "America/Los_Angeles");
  assert.equal(resolveHomeTimeZone("UTC", "Asia/Shanghai"), "Asia/Shanghai");
  assert.equal(resolveHomeTimeZone(null, "Asia/Tokyo"), "Asia/Tokyo");
  assert.equal(resolveHomeTimeZone(null, "Invalid/Zone"), "UTC");
});
