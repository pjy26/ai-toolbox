import test from "node:test";
import assert from "node:assert/strict";
import {
  appendUniqueMessage,
  buildChatTimeline,
  isNearChatBottom,
  prependUniqueMessages,
  scrollTopAfterPrepend,
  type ChatTimelineMessage,
} from "../lib/chat-timeline";

function message(
  localId: string,
  created_at: string,
  content = localId,
): ChatTimelineMessage {
  return { localId, id: `server-${localId}`, role: "assistant", content, created_at };
}

test("Chinese date separators cover yesterday, today, this year and earlier years", () => {
  const entries = buildChatTimeline([
    message("old-year", "2025-12-30T16:00:00.000Z"),
    message("this-year", "2026-11-30T16:00:00.000Z"),
    message("yesterday", "2026-12-05T01:00:00.000Z"),
    message("today", "2026-12-06T01:00:00.000Z"),
  ], { locale: "zh", timeZone: "Asia/Shanghai", now: new Date("2026-12-06T08:00:00.000Z") });

  assert.deepEqual(
    entries.filter((entry) => entry.type === "date").map((entry) => entry.label),
    ["2025年12月31日", "12月1日", "昨天", "今天"],
  );
});

test("English labels omit only the current year and tolerate invalid timestamps", () => {
  const entries = buildChatTimeline([
    message("invalid", "not-a-date"),
    message("old", "2024-12-31T12:00:00.000Z"),
    message("current", "2026-01-02T12:00:00.000Z"),
  ], { locale: "en", timeZone: "UTC", now: new Date("2026-12-06T08:00:00.000Z") });

  assert.deepEqual(
    entries.filter((entry) => entry.type === "date").map((entry) => entry.label),
    ["Dec 31, 2024", "Jan 2"],
  );
  assert.equal(entries[0].type, "message");
  assert.equal(entries.length, 5);
});

test("DST changes do not split one browser-local day", () => {
  for (const created of [
    ["2026-03-08T06:30:00.000Z", "2026-03-08T07:30:00.000Z", "Mar 8"],
    ["2026-11-01T05:30:00.000Z", "2026-11-01T06:30:00.000Z", "Nov 1"],
  ] as const) {
    const entries = buildChatTimeline([
      message("first", created[0]),
      message("second", created[1]),
    ], { locale: "en", timeZone: "America/New_York", now: new Date("2026-12-06T08:00:00.000Z") });
    const dates = entries.filter((entry) => entry.type === "date");
    assert.equal(dates.length, 1);
    assert.equal(dates[0].label, created[2]);
  }
});

test("yesterday uses calendar arithmetic across a 25-hour day", () => {
  const entries = buildChatTimeline([
    message("fallback-day", "2026-11-01T12:00:00.000Z"),
  ], { locale: "en", timeZone: "America/New_York", now: new Date("2026-11-02T12:00:00.000Z") });
  assert.equal(entries[0].type, "date");
  assert.equal(entries[0].label, "Yesterday");
});

test("prepended pages deduplicate IDs and do not repeat a seam separator", () => {
  const current = [message("two", "2026-12-06T02:00:00.000Z")];
  const older = [
    message("one", "2026-12-06T01:00:00.000Z"),
    message("two", "2026-12-06T02:00:00.000Z", "stale duplicate"),
    message("one", "2026-12-06T01:00:00.000Z"),
  ];
  const merged = prependUniqueMessages(current, older);
  assert.deepEqual(merged.map((item) => item.localId), ["one", "two"]);
  assert.equal(merged[1].content, "two");

  const entries = buildChatTimeline(merged, {
    locale: "zh",
    timeZone: "Asia/Shanghai",
    now: new Date("2026-12-06T08:00:00.000Z"),
  });
  assert.equal(entries.filter((entry) => entry.type === "date" && entry.dateKey === "2026-12-06").length, 1);
  assert.equal(appendUniqueMessage(merged, older[0]), merged);
});

test("prepend compensation preserves the viewport and bottom proximity is bounded", () => {
  assert.equal(scrollTopAfterPrepend({ scrollHeight: 1000, scrollTop: 600 }, 1400), 1000);
  assert.equal(scrollTopAfterPrepend({ scrollHeight: 1000, scrollTop: 0 }, 1400), 400);
  assert.equal(scrollTopAfterPrepend({ scrollHeight: 1000, scrollTop: 100 }, 900), 0);
  assert.equal(isNearChatBottom({ scrollHeight: 1000, scrollTop: 500, clientHeight: 400 }), true);
  assert.equal(isNearChatBottom({ scrollHeight: 1000, scrollTop: 300, clientHeight: 400 }), false);
});
