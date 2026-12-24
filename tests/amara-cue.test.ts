import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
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
