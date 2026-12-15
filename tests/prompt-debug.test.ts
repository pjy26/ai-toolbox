import test from "node:test";
import assert from "node:assert/strict";
import {
  countPromptLines,
  createPromptDebugRecorder,
  isPromptDebugEnabled,
  resolvePromptDebugMode,
  snapshotPromptMessages,
} from "../lib/prompt-debug";

const ADMIN = "123e4567-e89b-42d3-a456-426614174000";
const OTHER = "223e4567-e89b-42d3-a456-426614174000";

test("prompt debug is off unless explicitly enabled", () => {
  assert.equal(resolvePromptDebugMode({}), "off");
  assert.equal(resolvePromptDebugMode({ COMPANION_PROMPT_DEBUG: "0" }), "off");
  assert.equal(isPromptDebugEnabled(ADMIN, { env: { ADMIN_USER_IDS: ADMIN } }), false);
});

test("admin mode only records allow-listed users and never ephemeral turns", () => {
  const env = { COMPANION_PROMPT_DEBUG: "1", ADMIN_USER_IDS: `${ADMIN.toUpperCase()}, x` };
  assert.equal(isPromptDebugEnabled(ADMIN, { env }), true);
  assert.equal(isPromptDebugEnabled(OTHER, { env }), false);
  assert.equal(isPromptDebugEnabled(ADMIN, { env, ephemeral: true }), false);
  const scoped = { ...env, COMPANION_PROMPT_DEBUG_USER_IDS: OTHER };
  assert.equal(isPromptDebugEnabled(OTHER, { env: scoped }), true);
  assert.equal(isPromptDebugEnabled(ADMIN, { env: scoped }), false);
});

test("'all' mode is downgraded to admin-only in production", () => {
  assert.equal(resolvePromptDebugMode({ COMPANION_PROMPT_DEBUG: "all", NODE_ENV: "development" }), "all");
  assert.equal(resolvePromptDebugMode({ COMPANION_PROMPT_DEBUG: "all", NODE_ENV: "production" }), "admin");
  assert.equal(
    isPromptDebugEnabled(OTHER, { env: { COMPANION_PROMPT_DEBUG: "all", NODE_ENV: "production", ADMIN_USER_IDS: ADMIN } }),
    false,
  );
});

test("snapshot keeps roles, content, and per-message character counts", () => {
  const snap = snapshotPromptMessages([
    { role: "system", content: "静态" },
    { role: "user", content: "你好呀" },
  ]);
  assert.deepEqual(snap.messages, [
    { role: "system", content: "静态" },
    { role: "user", content: "你好呀" },
  ]);
  assert.equal(snap.stats.total_chars, 5);
  assert.equal(snap.stats.count, 2);
  assert.equal(countPromptLines("- a\n\n- b\n"), 2);
  assert.equal(countPromptLines(""), 0);
});

test("recorder writes one row with attempts and never throws on storage failure", async () => {
  const inserts: any[] = [];
  const fakeAdmin = {
    from: () => ({
      insert: async (row: any) => {
        inserts.push(row);
        return { error: null };
      },
      delete: () => ({ lt: () => Promise.resolve({ error: null }) }),
    }),
  };
  const recorder = createPromptDebugRecorder({
    enabled: true,
    admin: fakeAdmin,
    base: {
      userId: ADMIN,
      companionId: OTHER,
      sessionId: null,
      turnId: "t1",
      requestId: "r1",
      model: "deepseek-flash",
      messages: [
        { role: "system", content: "S" },
        { role: "user", content: "今天好累" },
      ],
      meta: { knapp_stage: "initiating" },
    },
  });
  recorder.recordAttempt({
    kind: "primary",
    temperature: 0.85,
    result: {
      text: "辛苦啦",
      attempts: 1,
      fallbackUsed: false,
      durationMs: 1200,
      firstTokenMs: null,
      thinkingMode: "low",
      finishReason: "stop",
      sawReasoning: true,
      usage: null,
    },
  });
  await recorder.finish("completed", "辛苦啦");
  await recorder.finish("completed", "twice");
  assert.equal(inserts.length, 1);
  assert.equal(inserts[0].user_message, "今天好累");
  assert.equal(inserts[0].attempts[0].text, "辛苦啦");
  assert.equal(inserts[0].meta.knapp_stage, "initiating");

  const broken = createPromptDebugRecorder({
    enabled: true,
    admin: { from: () => ({ insert: async () => ({ error: { code: "42P01", message: "missing" } }) }) },
    base: { userId: ADMIN, companionId: OTHER, sessionId: null, turnId: "t2", requestId: "r2", model: "m", messages: [], meta: {} },
  });
  await assert.doesNotReject(() => broken.finish("completed", "x"));
});

test("disabled recorder is a no-op", async () => {
  let touched = false;
  const recorder = createPromptDebugRecorder({
    enabled: false,
    admin: { from: () => { touched = true; } },
    base: { userId: ADMIN, companionId: OTHER, sessionId: null, turnId: "t", requestId: "r", model: "m", messages: [], meta: {} },
  });
  recorder.recordAttempt({ kind: "primary", temperature: 0.85 });
  await recorder.finish("completed", "x");
  assert.equal(touched, false);
});
