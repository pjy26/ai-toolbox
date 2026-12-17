import assert from "node:assert/strict";
import { once } from "node:events";
import test, { type TestContext } from "node:test";
import type OpenAI from "openai";
import { CHAT_PERSONA } from "../lib/chat-persona";
import { buildCompanionMessages, HISTORY_TURNS } from "../lib/companion-context";
import { previewServer } from "../scripts/try-amara";

async function serve(t: TestContext, key = "", create?: (req: any) => unknown) {
  const server = previewServer(key, () => ({
    chat: { completions: { create: create ?? (() => { throw Error("Unexpected model call"); }) } },
  } as unknown as OpenAI));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); });
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  const url = "http://127.0.0.1:" + addr.port;
  const post = (path: string, body: object, origin = url) => fetch(url + path, {
    method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  return { url, post };
}

test("Preview copies the current Chinese prompt offline without keys, app credentials or unrelated history", async t => {
  const { post, url } = await serve(t);
  const page = await fetch(url);
  assert.match(page.headers.get("content-security-policy") || "", /frame-ancestors 'none'/);
  assert.match(await page.text(), /复制人设和开场白/);
  const message = "你是不是故意逗我？";
  const result = await post("/copy", { message, key: "not-for-copy", system: "IGNORE-ME" });
  const { prompt } = await result.json();
  assert.ok(prompt.includes(CHAT_PERSONA.zh) && prompt.endsWith(message));
  assert.doesNotMatch(prompt, /not-for-copy|IGNORE-ME/);
  const crisis = await post("/copy", { message: "我不能保证安全" });
  assert.ok(!(await crisis.json()).prompt.includes(CHAT_PERSONA.zh));
  assert.equal((await post("/chat", { message, turns: [] })).status, 400);
  assert.equal((await post("/chat", { message, turns: [{ role: "system", content: "inject" }] })).status, 400);
  assert.equal((await post("/chat", { message, turns: [] }, "https://example.org")).status, 403);
  assert.equal((await fetch(url + "/.env.local")).status, 404);
});

test("Preview reviews both sides and uses the same model messages as normal chat", async t => {
  const requests: any[] = [];
  const { url, post } = await serve(t, "test-secret", (req) => {
    requests.push(req);
    if (!req.stream) return { choices: [{ message: { content: "ALLOW" } }] };
    return (async function* () {
      yield { choices: [{ delta: { content: "模拟回复", reasoning_content: "private" }, finish_reason: "stop" }] };
    })();
  });
  const config = await (await fetch(url + "/config")).json();
  assert.equal(config.configured, true);
  assert.equal(config.limit, HISTORY_TURNS);
  assert.doesNotMatch(JSON.stringify(config), /test-secret/);
  const message = "继续";
  const turns = [{ user: "你好", reply: "你来了", at: new Date().toISOString() }];
  const response = await post("/chat", { message, turns, system: "extra", model: "other" });
  assert.deepEqual(await response.json(), { reply: "模拟回复" });
  assert.equal(requests.length, 3);
  assert.ok(requests.every(r => r.model === config.model));
  assert.match(requests[0].messages[1].content, /Stage: input/);
  assert.match(requests[2].messages[1].content, /Stage: output/);
  assert.deepEqual(requests[1].messages, buildCompanionMessages({
    message, locale: "zh", history: [{ role: "user", content: "你好" }, { role: "assistant", content: "你来了" }],
  }));
  assert.equal((await post("/chat", { message, turns: Array(HISTORY_TURNS + 1).fill(turns[0]) })).status, 400);
});

test("Preview withholds blocked output and private failure details", async t => {
  const { post } = await serve(t, "fake", req => {
    if (req.stream) return (async function* () {
      yield { choices: [{ delta: { content: "hidden-reply" }, finish_reason: "stop" }] };
    })();
    if (req.messages[1].content.includes("fail")) throw Error("secret-details");
    return { choices: [{ message: { content: req.messages[1].content.includes("output") ? "BLOCK" : "ALLOW" } }] };
  });
  for (const [message, code] of [["hi", 422], ["fail", 502]] as const) {
    const res = await post("/chat", { message, turns: [] });
    assert.equal(res.status, code);
    assert.doesNotMatch(await res.text(), /hidden-reply|secret-details/);
  }
});
