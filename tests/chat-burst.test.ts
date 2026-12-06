import test from "node:test";
import assert from "node:assert/strict";
import {
  USER_BURST_DEBOUNCE_MS,
  USER_BURST_MAX_BUBBLES,
  USER_BURST_MAX_WAIT_MS,
  USER_BURST_TYPING_EXTENSION_MS,
  appendToUserBurst,
  joinUserBurst,
  nextUserBurstDelayMs,
} from "../lib/chat-burst";
import { splitChatReply } from "../lib/chat-reply";

test("user bursts combine consecutive short bubbles with blank lines and round-trip through splitChatReply", () => {
  let seq = 0;
  const createLocalId = () => `burst-${++seq}`;
  let draft = appendToUserBurst(null, {
    text: "  刚下班  ",
    nowMs: 1000,
    nowIso: "2026-12-06T12:00:01.000Z",
    createLocalId,
  });
  draft = appendToUserBurst(draft, {
    text: "累死了",
    nowMs: 1900,
    nowIso: "2026-12-06T12:00:01.900Z",
    createLocalId,
  });
  draft = appendToUserBurst(draft, {
    text: "地铁挤爆了",
    nowMs: 2500,
    nowIso: "2026-12-06T12:00:02.500Z",
    createLocalId,
    references: { dream_id: "dream-1" },
  });

  assert.ok(draft);
  assert.equal(draft.localId, "burst-1", "All bubbles in a burst share one stable local message ID");
  assert.equal(draft.createdAt, "2026-12-06T12:00:01.000Z");
  assert.deepEqual(draft.references, { dream_id: "dream-1", letter_id: undefined });

  const payload = joinUserBurst(draft.parts);
  assert.equal(payload, "刚下班\n\n累死了\n\n地铁挤爆了");
  assert.deepEqual(splitChatReply(payload), ["刚下班", "累死了", "地铁挤爆了"]);
});

test("burst debounce waits 2s, extends while actively typing, and flushes immediately on cap or suggestion click", () => {
  const draft = appendToUserBurst(null, {
    text: "第一句",
    nowMs: 10_000,
    nowIso: "2026-12-06T12:00:10.000Z",
    createLocalId: () => "burst-1",
  })!;

  assert.equal(nextUserBurstDelayMs(draft, { nowMs: 10_000 }), USER_BURST_DEBOUNCE_MS);
  assert.equal(nextUserBurstDelayMs(draft, { nowMs: 11_200 }), 800);
  assert.equal(nextUserBurstDelayMs(draft, { nowMs: 12_000 }), 0);

  // Actively typing extends without exceeding the max wait cap.
  assert.equal(
    nextUserBurstDelayMs(draft, { nowMs: 12_000, hasDraftInput: true }),
    USER_BURST_TYPING_EXTENSION_MS,
  );
  assert.equal(
    nextUserBurstDelayMs(draft, { nowMs: 10_000 + USER_BURST_MAX_WAIT_MS - 400, hasDraftInput: true }),
    400,
  );
  assert.equal(
    nextUserBurstDelayMs(draft, { nowMs: 10_000 + USER_BURST_MAX_WAIT_MS, hasDraftInput: true }),
    0,
  );

  // Explicit immediate send (e.g. suggestion pill) flushes at 0ms.
  assert.equal(nextUserBurstDelayMs(draft, { nowMs: 10_000, immediate: true }), 0);

  // Reaching bubble cap flushes immediately.
  let capped = draft;
  for (let i = 1; i < USER_BURST_MAX_BUBBLES; i += 1) {
    capped = appendToUserBurst(capped, {
      text: `第${i + 1}句`,
      nowMs: 10_000 + i * 200,
      nowIso: "2026-12-06T12:00:10.000Z",
      createLocalId: () => "unused",
    })!;
  }
  assert.equal(nextUserBurstDelayMs(capped, { nowMs: 11_000 }), 0);
});
