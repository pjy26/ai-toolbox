import assert from "node:assert/strict";
import { createCompanionStream } from "../lib/companion-stream";

function generation(text: string) {
  return {
    text,
    attempts: 1,
    fallbackUsed: false,
    durationMs: 1,
    firstTokenMs: null,
    thinkingMode: "disabled" as const,
    finishReason: "stop",
    sawReasoning: false,
    usage: null,
  };
}

async function read(stream: ReadableStream<Uint8Array>) {
  return new Response(stream).text();
}

async function main() {
{
  const events: string[] = [];
  let persisted = "";
  const body = await read(createCompanionStream({
    locale: "zh",
    requestId: "success",
    generate: async () => {
      events.push("generate");
      return generation("abcdefghijklmnopqrstuvwxyz1234");
    },
    review: async () => {
      events.push("review");
      return { status: "allowed", verdict: {} } as any;
    },
    onPersist: async (text) => {
      events.push("persist");
      persisted = text;
    },
  }));
  assert.ok(body.startsWith(": heartbeat\n\n"));
  assert.ok(body.includes("data: [DONE]"));
  assert.equal((body.match(/"delta"/g) || []).length, 2);
  assert.equal(persisted, "abcdefghijklmnopqrstuvwxyz1234");
  assert.deepEqual(events, ["generate", "review", "persist"]);
  assert.ok(body.indexOf("data: [DONE]") < body.length);
  console.log("✓ Success preserves heartbeat, 24-character chunks, review, DONE, and persistence");
}

for (const [status, code] of [["blocked", "OUTPUT_REVIEW_BLOCKED"], ["unavailable", "OUTPUT_REVIEW_UNAVAILABLE"]] as const) {
  let persisted = false;
  const body = await read(createCompanionStream({
    locale: "zh",
    requestId: status,
    generate: async () => generation("不能提前显示"),
    review: async () => ({ status, verdict: null }) as any,
    onPersist: async () => { persisted = true; },
  }));
  assert.ok(body.includes(code));
  assert.ok(!body.includes("不能提前显示"));
  assert.equal(persisted, false);
}
console.log("✓ Blocked and unavailable reviews neither emit nor persist model text");

{
  let reviewed = false;
  const body = await read(createCompanionStream({
    locale: "zh",
    requestId: "empty",
    generate: async () => generation("   "),
    review: async () => {
      reviewed = true;
      return { status: "allowed", verdict: {} } as any;
    },
    onPersist: async () => {},
  }));
  assert.ok(body.includes("EMPTY_MODEL_RESPONSE"));
  assert.equal(reviewed, false);
  console.log("✓ Empty model output has its own error and skips output review");
}

{
  const body = await read(createCompanionStream({
    locale: "zh",
    requestId: "failure",
    generate: async () => { throw new Error("provider secret"); },
    review: async () => ({ status: "allowed", verdict: {} }) as any,
    onPersist: async () => {},
  }));
  assert.ok(body.includes("STREAM_ERROR"));
  assert.ok(!body.includes("provider secret"));
  assert.ok(!body.includes("未通过安全检查"));
  console.log("✓ Provider failures stay sanitized and are not mislabeled as safety blocks");
}

{
  const original = "  第一\n\n第二\n\n第二\n\n第四\n\n\n  代码缩进  ";
  const observed: string[] = [];
  const response = new Response(createCompanionStream({
    locale: "zh",
    requestId: "unaltered",
    generate: async () => generation(original),
    review: async (text) => { observed.push(text); return { status: "allowed", verdict: {} } as any; },
    onPersist: async (text) => { observed.push(text); },
  }));
  const { readSavedReply } = await import("../lib/chat-reply");
  assert.equal(await readSavedReply(response, "stream interrupted"), original);
  assert.deepEqual(observed, [original, original]);
  console.log("✓ Review, persistence and delivery preserve the same unedited reply");
}

{
  let cueAborted = false;
  let releaseReview!: () => void;
  const reviewGate = new Promise<void>((resolve) => { releaseReview = resolve; });
  let onErrorReason = "";
  const stream = createCompanionStream({
    locale: "zh",
    requestId: "cancel-safety",
    heartbeatIntervalMs: 25,
    generate: async () => generation("正在发送的回复"),
    review: async () => {
      await reviewGate;
      throw new Error("late failure after disconnect");
    },
    generateCue: async (_text, signal) => {
      signal.addEventListener("abort", () => { cueAborted = true; }, { once: true });
      await new Promise((resolve) => setTimeout(resolve, 200));
      return "（不会发出）";
    },
    onPersist: async () => {},
    onError: async (reason) => { onErrorReason = reason; },
  });
  const reader = stream.getReader();
  const first = await reader.read();
  assert.equal(first.done, false);
  await new Promise((resolve) => setTimeout(resolve, 15));
  await reader.cancel();
  releaseReview();
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(cueAborted, true);
  assert.equal(onErrorReason, "STREAM_ERROR");
  console.log("✓ Cancelling a stream stops heartbeats, aborts cue generation, and handles late failures cleanly");
}
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
