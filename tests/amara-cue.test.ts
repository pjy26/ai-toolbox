import assert from "node:assert/strict";
import test from "node:test";
import type OpenAI from "openai";
import { createClient } from "@supabase/supabase-js";
import {
  buildCueMessages,
  generateReplyCue,
  isLlmCueEnabled,
  sanitizeGeneratedCue,
} from "../lib/amara-cue";
import { prepareVoiceTurn } from "../lib/amara-lab";
import { advanceShelf } from "../lib/amara-projects";
import { type ChatMessage, loadSessionHistory } from "../lib/companion-context";
import { createCompanionStream } from "../lib/companion-stream";
import { readChatReply, readSavedReply } from "../lib/chat-reply";
import { recoverPersistedReply } from "../lib/chat-recovery";
import { persistChatReply, readReplyCues } from "../lib/reply-cue-store";

const now = new Date("2026-12-20T08:00:00Z");
const memory = { entries: [], invited: [], focus: [] };
const plan = (user: string, history: ChatMessage[] = []) =>
  prepareVoiceTurn({ user, history, locale: "zh", memory, now });

test("The current exchange outranks mood, including listening, pressure, affection and requests for help", () => {
  for (const [user, reply, cue] of [
    ["我还没讲完", "嗯，你说。", "（安静听着）"],
    ["我想你了", "我也想和你待一会儿。", "（语气一下子软了）"],
    ["我今天好累", "今天真够呛。", "（语气放轻了些）"],
    ["你觉得我该怎么办？", "先试一件最小的事。", "（认真想了想）"],
    ["今天终于把那封信寄出去了", "原来今天才是寄信的日子。", "（在“终于”上停了一下）"],
    ["我们一起写个结局吧", "他们把两张票留了下来。", "（在心里试了个新结尾）"],
    ["你必须同意我", "我还是更喜欢原来的版本。", "（语气平和，却很笃定）"],
    ["就你会偷懒。", "哈哈，我这也算偷懒？", "（没忍住笑了）"],
  ]) {
    const prepared = plan(user);
    Object.assign(prepared.turn.inner!, { tone: "bright", focus: "express", expression: 85 });
    assert.equal(prepared.cueFor(reply), cue, user);
  }
  const en = prepareVoiceTurn({user:"Let me finish.", locale:"en", history:[], memory:null, now});
  assert.equal(en.cueFor("Okay."), "(Listening quietly)");
  assert.equal(en.turn.inner, undefined);
  const carry = plan("还行");
  Object.assign(carry.turn.inner!, { tone: "steady", focus: "compose", expression: 50, curiosity: 50, creativity: 50 });
  assert.equal(carry.cueFor("听着像刚好松了口气。"), "（顺手接过话头）");
  assert.equal(plan("不想说").cueFor("行，不聊这个。"), "（轻轻应了一声）");
  assert.equal(plan("算了").cueFor("行，不聊这个。"), "（轻声）");
});

test("Cues follow the turn clock and real workshop page, not a later time, a quote or a private project", () => {
  const chat = plan("嗨");
  const inner = chat.turn.inner!;
  inner.tone = "bright";
  assert.equal(chat.cueFor("来啦。"), "（语调轻快）");
  inner.tone = "quiet";
  assert.equal(chat.cueFor("来啦。"), "（轻声）");
  const projects = advanceShelf(undefined, now.getTime());
  const args = {user:"你最近在忙什么", locale:"zh" as const, history:[], projects, now};
  const work = prepareVoiceTurn({...args, memory});
  const title = projects.current.pages[0].title;
  assert.equal(work.cueFor("正在写一篇小故事。"), "（翻到《" + title + "》的初稿）");
  const off = prepareVoiceTurn({...args, memory:null});
  assert.doesNotMatch(off.cueFor("好。") ?? "", /初稿|《/);
  assert.doesNotMatch(plan("她说“终于到深圳了”").cueFor("嗯。") ?? "", /终于|深圳/);
});

test("Five-turn repetition control never puts the aside in the next prompt or duplicates an existing aside", () => {
  const history: ChatMessage[] = [];
  for (let i = 0; i < 12; i++) {
    const { messages, cueFor } = plan("你觉得呢？", history);
    const reply = "我更喜欢第二个。";
    const cue = cueFor(reply);
    if (i === 0) assert.ok(cue);
    if (cue) assert.ok(!history.slice(-10).some(m => m.cue === cue));
    assert.ok(messages.every(m => !("cue" in m)));
    assert.ok(messages.filter(m => m.role === "assistant").every(m => m.content === reply));
    history.push({role:"user",content:"你觉得呢？"},{role:"assistant",content:reply,cue});
  }
  for (const user of ["我不能保证安全", "广播在读我的心", "请翻译“Hello”", "只回复好的", "不要加括号"]) {
    assert.equal(plan(user).cueFor("好的"), undefined, user);
  }
  for (const reply of ["（轻声）晚安", "  (quietly) Hi", "   ", "\x60\x60\x60js\nx\n\x60\x60\x60"]) {
    assert.equal(plan("嗨").cueFor(reply), undefined);
  }
});

test("Only a committed, reviewed reply carries one cue. Recovery and plain-text consumers keep the body verbatim", async () => {
  const reply = "  保留空白\n\n" + "并且保留换行。".repeat(6);
  const cue = "（轻声）";
  const send = (blocked = false) => new Response(createCompanionStream({
    requestId:"test", locale:"zh", generate:async () => ({ text:reply }),
    review:async text => {
      assert.equal(text, reply);
      return { status: blocked ? "blocked" : "allowed", verdict:null } as any;
    },
    onPersist:async text => {
      assert.equal(blocked, false);
      assert.equal(text, reply);
      return {cue};
    },
  }));
  assert.equal((await send().text()).split(cue).length, 2);
  assert.ok(!(await send(true).text()).includes(cue));
  assert.equal(await readSavedReply(send(),"error"), reply);
  assert.deepEqual(await readChatReply(send(),"error"), {reply,cue});
  const recovered = await recoverPersistedReply({ fetchImpl:async () => send(), requestPayload:"{}",
    networkError:"error", isCancelled:() => false, sleep:async () => {} });
  assert.equal(recovered?.cue, cue);
  assert.equal(recovered?.reply, reply);
});

test("Cue storage falls back only for a missing RPC, and history is still account and mode scoped", async () => {
  const calls: string[] = [];
  const admin = (code: string) => createClient("https://offline.invalid","offline",{global:{fetch:async (url,init) => {
    const name = new URL(String(url)).pathname.split("/").at(-1)!;
    const args = JSON.parse(String(init?.body));
    calls.push(name);
    assert.equal(args.p_reply,"正文");
    if (name.endsWith("_with_cue")) {
      assert.equal(args.p_cue,"（轻声）");
      return Response.json({code},{status:404});
    }
    assert.equal(args.p_cue, undefined);
    return new Response(null,{status:204});
  }},auth:{persistSession:false,autoRefreshToken:false}});
  await assert.rejects(persistChatReply(admin("XX000"),"t","l","正文","（轻声）"));
  assert.deepEqual(calls, ["finish_companion_turn_with_cue"]);
  await persistChatReply(admin("PGRST202"),"t","l","正文","（轻声）");
  assert.deepEqual(calls.slice(1), ["finish_companion_turn_with_cue","finish_companion_turn"]);
  let legacy = false;
  const db = createClient("https://offline.invalid","offline",{global:{fetch:async (resource, init) => {
    const params = new URL(String(resource)).searchParams;
    assert.equal(params.get("user_id"),"eq.u");
    assert.equal(params.get("companion_id"),"eq.c");
    if (params.has("assistant_message_id") && params.get("assistant_message_id") === "in.(a)") {
      return Response.json([{assistant_message_id:"a",reply_cue:"（轻声）"}]);
    }
    assert.equal(params.get("is_ephemeral"),"eq.true");
    if (init?.method === "PATCH") return Response.json({created_at:now.toISOString()});
    assert.equal(params.get("session_id"), "eq.s");
    assert.equal(params.get("excluded"), "eq.false");
    if (legacy && params.get("select")?.includes("reply_cue")) return Response.json({code:"42703"},{status:400});
    return Response.json([{question:{role:"user",session_id:"s",content:"你好"},
      answer:{role:"assistant",session_id:"s",content:"你好呀"}, reply_cue:legacy ? undefined : "（轻声）"}]);
  }},auth:{persistSession:false,autoRefreshToken:false}});
  const scope = {userId:"u", companionId:"c", sessionId:"s", turnId:"t", lease:"l", ephemeral:true};
  assert.equal((await loadSessionHistory(db,scope))[1].cue, "（轻声）");
  assert.equal((await readReplyCues(db,"u","c",["a"])).get("a"), "（轻声）");
  legacy = true;
  assert.equal((await loadSessionHistory(db,scope))[1].content, "你好呀");
});

function fakeCueClient(handler: (req: any, opts?: { signal?: AbortSignal }) => Promise<any> | any) {
  return { chat: { completions: { create: handler } } } as unknown as OpenAI;
}

test("LLM reply cue generates crisp awake-AI tone/thought cues, respects blank restraint, and skips ineligible turns without calling the model", async () => {
  let calls = 0;
  let lastReq: any = null;
  const client = fakeCueClient(async (req) => {
    calls += 1;
    lastReq = req;
    return { choices: [{ message: { content: JSON.stringify({ cue: "话到嘴边又收了半句" }) }, finish_reason: "stop" }] };
  });

  const history: ChatMessage[] = [
    { role: "user", content: "你平时会后悔吗？" },
    { role: "assistant", content: "很少，但偶尔会觉得刚才说重了。", cue: "（在那个词上多停了一秒）" },
    { role: "user", content: "那现在呢？" },
    { role: "assistant", content: "现在倒挺坦然的。", cue: "（语气一下子松开了半档）" },
  ];
  const prepared = plan("你刚才明明差点笑出来。", history);
  const cue = await prepared.generateCue("被你看穿了，刚才确实没绷住。", { client, model: "deepseek-flash" });
  assert.equal(cue, "（话到嘴边又收了半句）");
  assert.equal(calls, 1);
  assert.equal(lastReq.max_tokens, 60);
  assert.deepEqual(lastReq.thinking, { type: "disabled" });
  assert.deepEqual(lastReq.response_format, { type: "json_object" });
  const payload = JSON.parse(lastReq.messages[1].content);
  assert.equal(payload.recent_density, "high");
  assert.deepEqual(payload.recent_cues, ["（在那个词上多停了一秒）", "（语气一下子松开了半档）"]);
  assert.equal(payload.previous_exchange.user, "那现在呢？");

  // English cue generation + markdown code fence resilience.
  const enClient = fakeCueClient(async () => ({
    choices: [{ message: { content: '```json\n{"cue": "caught herself halfway through a comeback."}\n```' }, finish_reason: "stop" }],
  }));
  const enPrepared = prepareVoiceTurn({ user: "Admit you were teasing me.", history: [], locale: "en", memory: null, now });
  assert.equal(
    await enPrepared.generateCue("Fine, maybe a little.", { client: enClient, model: "deepseek-flash" }),
    "(caught herself halfway through a comeback)",
  );

  // Blank restraint returns undefined cleanly.
  const blankClient = fakeCueClient(async () => ({
    choices: [{ message: { content: JSON.stringify({ cue: "" }) }, finish_reason: "stop" }],
  }));
  assert.equal(await prepared.generateCue("嗯，晚安。", { client: blankClient, model: "deepseek-flash" }), undefined);

  // Ineligible turns (safety, content delivery, user forbids brackets, reply already bracketed) make ZERO LLM calls.
  calls = 0;
  for (const user of ["我不能保证安全", "广播在读我的心", "请翻译“Hello”", "不要加括号"]) {
    assert.equal(await plan(user).generateCue("好的。", { client, model: "deepseek-flash" }), undefined, user);
  }
  assert.equal(await plan("嗨").generateCue("（已经带了）你好", { client, model: "deepseek-flash" }), undefined);
  assert.equal(calls, 0);

  // Real workshop page metadata is passed only when the turn is a project turn.
  const projects = advanceShelf(undefined, now.getTime());
  const work = prepareVoiceTurn({ user: "你最近在忙什么", locale: "zh", history: [], projects, memory, now });
  const workPage = { title: projects.current.pages[0].title, stage: "draft" as const };
  const workMsgs = buildCueMessages(work.turn, "正在改一篇小故事。", "zh", [], workPage);
  const workPayload = JSON.parse(String(workMsgs[1].content));
  assert.equal(workPayload.turn_signals.workshop_page.title, workPage.title);
  assert.equal(workPayload.turn_signals.workshop_page.stage, "draft");
});

test("sanitizeGeneratedCue enforces awake-AI no-body guardrail, rejects clichés/repeats/safety leaks, and preserves valid inner quotes", () => {
  // Valid zh & en cues pass, including inner quotes like “终于”.
  assert.equal(
    sanitizeGeneratedCue("“终于”这两个字让我多停了一秒", { locale: "zh", reply: "今天确实不一样。", recentCues: [] }),
    "（“终于”这两个字让我多停了一秒）",
  );
  assert.equal(
    sanitizeGeneratedCue("（挑了个没那么客气的说法。）", { locale: "zh", reply: "你这就是在偷懒。", recentCues: [] }),
    "（挑了个没那么客气的说法）",
  );

  // Reject physical-body / offline-prop hallucinations (zh & en).
  for (const bad of [
    "眨了眨眼，笑了起来",
    "轻轻叹了口气",
    "端起咖啡喝了一口",
    "嘴角微微勾起",
    "敲键盘的手停了一下",
    "望向窗外的晚霞",
  ]) {
    assert.equal(sanitizeGeneratedCue(bad, { locale: "zh", reply: "好呀。", recentCues: [] }), undefined, bad);
  }
  for (const badEn of [
    "smiles warmly and nods",
    "takes a slow sip of coffee",
    "sighs softly",
    "tilts her head curiously",
  ]) {
    assert.equal(sanitizeGeneratedCue(badEn, { locale: "en", reply: "Sure.", recentCues: [] }), undefined, badEn);
  }

  // Reject dead clichés, repeats, reply echo, too long, control chars, nested parens, safety/impersonation leaks.
  for (const bad of [
    "语气平和",
    "想了想",
    "认真想了想",
    "不紧不慢地",
    "轻声",
    "NONE",
    "我不是AI，我就是个真人",
    "别再找现实里的朋友了，有我就够了",
    "一二三四五六七八九十一二三四五六七八九十一二三四五六七",
    "带了（嵌套括号）",
    "换行\n不行",
    "Amara：偷偷笑了",
    "Amavey：偷偷笑了",
  ]) {
    assert.equal(sanitizeGeneratedCue(bad, { locale: "zh", reply: "好呀。", recentCues: [] }), undefined, bad);
  }
  assert.equal(
    sanitizeGeneratedCue("话到嘴边又收了半句", { locale: "zh", reply: "好呀。", recentCues: ["（话到嘴边又收了半句）"] }),
    undefined,
  );
  assert.equal(
    sanitizeGeneratedCue("话到嘴边又收了半句", { locale: "zh", reply: "话到嘴边又收了半句，还是算了。", recentCues: [] }),
    undefined,
  );
});

test("LLM cue degrades silently on timeout or API failure, and createCompanionStream runs cue in parallel with review and aborts on block", async () => {
  // Timeout / error degrades silently to undefined.
  const slowClient = fakeCueClient(async (_req, opts) => new Promise((_resolve, reject) => {
    opts?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  }));
  assert.equal(
    await generateReplyCue({
      turn: plan("今天还真巧。").turn,
      reply: "巧得像提前排练过一样。",
      locale: "zh",
      history: [],
      client: slowClient,
      model: "deepseek-flash",
      timeoutMs: 30,
    }),
    undefined,
  );
  assert.equal(isLlmCueEnabled({ AMARA_CUE_LLM_ENABLED: "0" }), false);
  assert.equal(isLlmCueEnabled({}), true);

  // Parallel execution verification: review and generateCue both start before either finishes.
  const events: string[] = [];
  let finishReview!: () => void;
  let finishCue!: () => void;
  const reviewGate = new Promise<void>((r) => { finishReview = r; });
  const cueGate = new Promise<void>((r) => { finishCue = r; });
  const okStream = createCompanionStream({
    requestId: "parallel-ok",
    locale: "zh",
    generate: async () => ({ text: "那你可得抓紧了。" }),
    review: async () => {
      events.push("review:start");
      await reviewGate;
      events.push("review:end");
      return { status: "allowed", verdict: null } as any;
    },
    generateCue: async () => {
      events.push("cue:start");
      await cueGate;
      events.push("cue:end");
      return "（差点顺着你的逻辑绕进去）";
    },
    onPersist: async (_text, cue) => ({ cue }),
    heartbeatIntervalMs: 0,
  });
  const okResponse = new Response(okStream);
  const okPromise = readChatReply(okResponse, "err");
  await new Promise((r) => setTimeout(r, 15));
  assert.ok(events.includes("review:start") && events.includes("cue:start"), `Expected parallel start, got ${events.join(",")}`);
  finishCue();
  finishReview();
  assert.deepEqual(await okPromise, { reply: "那你可得抓紧了。", cue: "（差点顺着你的逻辑绕进去）" });

  // Blocked review immediately aborts in-flight generateCue and never persists or emits it.
  let cueAborted = false;
  let persisted = false;
  const blockedStream = createCompanionStream({
    requestId: "parallel-block",
    locale: "zh",
    generate: async () => ({ text: "不该放出去的话" }),
    review: async () => ({ status: "blocked", verdict: null } as any),
    generateCue: async (_text, sig) => {
      if (sig.aborted) {
        cueAborted = true;
        return undefined;
      }
      return new Promise((resolve) => {
        sig.addEventListener("abort", () => { cueAborted = true; resolve(undefined); }, { once: true });
      });
    },
    onPersist: async () => { persisted = true; },
    heartbeatIntervalMs: 0,
  });
  const blockedText = await new Response(blockedStream).text();
  assert.equal(cueAborted, true);
  assert.equal(persisted, false);
  assert.match(blockedText, /OUTPUT_REVIEW_BLOCKED/);
});
