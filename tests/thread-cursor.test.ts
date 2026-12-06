import test from "node:test";
import assert from "node:assert/strict";
import { decodeThreadCursor, encodeThreadCursor, normalizeThreadLimit } from "../lib/thread-cursor";

test("thread cursors preserve timestamp and tie-breaking message ID", () => {
  const cursor = encodeThreadCursor({
    created_at: "2026-12-06T08:00:00.123456+00:00",
    id: "123e4567-e89b-42d3-a456-426614174000",
  });
  assert.deepEqual(decodeThreadCursor(cursor), {
    created_at: "2026-12-06T08:00:00.123456+00:00",
    id: "123e4567-e89b-42d3-a456-426614174000",
  });
});

test("malformed cursors are rejected and page sizes are bounded", () => {
  assert.equal(decodeThreadCursor("not-a-cursor"), null);
  assert.equal(decodeThreadCursor("2026-12-06T08:00:00Z|not-a-uuid"), null);
  assert.equal(decodeThreadCursor(null), null);
  assert.equal(normalizeThreadLimit(null), 40);
  assert.equal(normalizeThreadLimit("0"), 1);
  assert.equal(normalizeThreadLimit("1000"), 100);
  assert.equal(normalizeThreadLimit("40.5"), 40);
});
