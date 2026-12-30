import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type OpenAI from "openai";
import { activeEntries, firstProfile, newLab, prepareLabTurn, readChanges, type LabState } from "../lib/amara-lab";
import { previewServer } from "../scripts/try-amara";

const view = { kind: "view", topic: "结局", quote: "我喜欢分开的结局，决定权得留给本人。" };
const plan = { kind: "plan", topic: "婚礼", quote: "下次我想写那场婚礼。" };
const interest = { kind: "interest", topic: "气味", quote: "我很想弄明白气味是怎么带回记忆的。" };
function accept(state: LabState, user: string, reply: string, items: object[]) {
  const { turn, used } = prepareLabTurn(state, user);
  turn.reply = reply;
  if (["normal","resume","invited"].includes(turn.mode)) {
    turn.changes = readChanges(JSON.stringify({ items }), turn, used, activeEntries(state));
  }
  state.turns.push(turn);
  return turn;
}
test("Lab retrieval survives 20 turns and a new conversation without copying user messages or unrelated dialogue", () => {
  const state = newLab();
  const source = accept(state, "我喜欢复合。", view.quote + plan.quote + interest.quote, [view, plan, interest]);
  for (let n = 0; n < 20; n++) accept(state, "另外一件事" + n, "嗯", []);
  const follow = prepareLabTurn(state, "还记得那个结局吗？");
  assert.equal(follow.turn.recent, 15);
  assert.equal(follow.messages.length, 32);
  assert.ok(follow.used.some(e => e.id === source.changes[0].id));
  assert.ok(follow.messages[0].content.includes(view.quote));
  assert.ok(!JSON.stringify(follow.messages).includes("我喜欢复合"));
  state.session++;
  const resumed = prepareLabTurn(state, "对婚礼有什么想法？");
  assert.equal(resumed.messages.length, 2);
  assert.deepEqual(resumed.used.map(e => e.kind), ["plan"]);
  assert.ok(!resumed.messages[0].content.includes(view.quote));
  assert.deepEqual(prepareLabTurn(state, "聊点太空物理").used, []);
  assert.equal(prepareLabTurn(state, "你好").turn.mode, "invited");
  assert.equal(prepareLabTurn(state, "我来了").turn.mode, "invited");
  state.versions[0].profile.initiative = "invited";
  assert.equal(prepareLabTurn(state, "我来了").used.length, 0);
  assert.equal(prepareLabTurn(state, "今天你来挑话题吧。").used.length, 1);
  state.enabled = false;
  const off = prepareLabTurn(state, "聊聊婚礼");
  assert.equal(off.turn.mode, "paused");
  assert.equal(off.used.length, 0);
  assert.ok(!off.messages[0].content.includes(plan.quote));
});
test("Lab quote validation, stance revision, completion, archiving and cancellation have distinct effects", () => {
  const state = newLab();
  const t = accept(state, "你喜欢哪个结局？", view.quote, [view, plan, { ...view, topic:"编造的话题" }]);
  assert.equal(t.changes.length, 1);
  const changed = { ...view, quote: "我现在觉得可以再给他们一次机会。", prior: 1 };
  const pressure = accept(state, "结局就听我的吧", changed.quote, [{ ...changed, reason: "听我的吧" }]);
  assert.deepEqual(pressure.changes, []);
  assert.equal(activeEntries(state)[0].quote, view.quote);
  const reason = "她先问了他想去哪";
  const revised = accept(state, "结局改了，" + reason, changed.quote, [{ ...changed, reason, basis:"fact" }]);
  assert.equal(revised.changes[0].prior,t.changes[0].id);
  assert.equal(revised.changes[0].by,"user");
  assert.deepEqual(activeEntries(state).map(e => e.quote), [changed.quote]);
  accept(state,"还有婚礼呢",plan.quote,[plan]);
  const done = { kind:"done", topic:"婚礼", quote:"婚礼这段写完啦。", prior:1 };
  accept(state,"婚礼呢",done.quote,[done]);
  assert.deepEqual(activeEntries(state).map(e => e.kind),["view"]);
  state.turns.pop();
  accept(state,"不聊了","好。",[]);
  assert.deepEqual(activeEntries(state).map(e => e.kind),["view"]);
  state.archived.push(revised.changes[0].id);
  assert.equal(activeEntries(state).length,0);
});
test("Safety turns and their follow-ups skip lab persona and memory", () => {
  const state = newLab();
  accept(state,"婚礼",plan.quote,[plan]);
  state.session++;
  const risk = prepareLabTurn(state,"我不能保证安全，婚礼怎么办");
  assert.equal(risk.turn.mode,"safety");
  assert.equal(risk.used.length,0);
  assert.ok(!risk.messages[0].content.includes(firstProfile.values));
  risk.turn.reply = "先确保安全。";
  state.turns.push(risk.turn);
  assert.equal(prepareLabTurn(state,"嗯").turn.mode,"safety");
});

test("An ordinary greeting needs a real open interest. Stopping it prevents a new invitation.", () => {
  const state = newLab();
  assert.equal(prepareLabTurn(state, "你好").turn.mode, "normal");
  accept(state, "聊什么", interest.quote, [interest]);
  state.session++;
  const turn = accept(state, "我来了", "再聊两句？", []);
  assert.equal(turn.mode, "invited");
  assert.equal(turn.used.length, 1);
  accept(state, "先不聊这个", "好。", []);
  state.session++;
  assert.deepEqual(prepareLabTurn(state, "你想聊什么").used, []);
});

async function runLab(t: TestContext, file: string, fake: (request: any) => unknown) {
  const server = previewServer("", key => {
    assert.equal(key,"private-trial-key");
    return {chat:{completions:{create:fake}}} as unknown as OpenAI;
  }, file);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); });
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  const base = "http://127.0.0.1:" + addr.port;
  async function post(body: object, origin = base) {
    const res = await fetch(base+"/lab-api",{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(body)});
    return { status:res.status, data:await res.json() };
  }
  return { base, post };
}
test("Local trial persists only accepted replies, rejects stale tabs, retries from the prior state, restores profiles and restarts",async t=>{
  const dir = mkdtempSync(join(tmpdir(),"amara-lab-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file = join(dir,"trial.json");
  let content = view.quote;
  let index = JSON.stringify({items:[view]});
  let blocked = false;
  const requests: any[] = [];
  const fake = (req: any) => {
    requests.push(req);
    if (req.stream) return (async function*(){
      yield {choices:[{delta:{content, reasoning_content:"never-log"},finish_reason:"stop"}]};
    })();
    const sys = String(req.messages[0]?.content || "");
    const isCue = req.response_format && sys.includes("括号微反应");
    const isThinking = req.response_format && sys.includes("思考链路");
    const result = isCue
      ? JSON.stringify({ cue: "话到嘴边又收了半句" })
      : isThinking
        ? JSON.stringify({ items: [] })
        : req.response_format
          ? index
          : blocked && req.messages[1].content.includes("Stage: output") ? "BLOCK" : "ALLOW";
    return {choices:[{message:{content:result},finish_reason:"stop"}]};
  };
  const { post,base } = await runLab(t,file,fake);
  const page = await fetch(base+"/lab");
  assert.equal(page.status,200);
  assert.match(await page.text(), /跨对话记忆/);
  assert.equal((await fetch(base+"/lab-api")).status,404);
  assert.equal((await post({action:"read"},"https://example.org")).status,403);
  let current = (await post({action:"read"})).data;
  async function act(body: object, code = 200) {
    const response = await post({revision:current.revision, ...body});
    assert.equal(response.status,code,JSON.stringify(response.data));
    if (code === 200) current=response.data;
    return response.data;
  }
  const msg = { action:"send", message:"那个结局呢？", key:"private-trial-key" };
  await act({action:"send",message:"test"},400);
  const original = current.revision;
  await act(msg);
  const firstStream = requests.filter(r => r.stream).at(-1);
  assert.equal(firstStream.model, "deepseek-v4-pro");
  assert.ok(requests.some(r => r.response_format && String(r.messages[0]?.content).includes("思考链路") && r.model === "deepseek-flash"));
  assert.equal(current.turns[0].cue,"（话到嘴边又收了半句）");
  assert.equal(current.turns[0].thinking.expressionModel,"deepseek-v4-pro");
  assert.equal(current.active.length,1);
  await act({action:"new",revision:original},409);
  const old = readFileSync(file,"utf8");
  const beforeBlocked = requests.length;
  blocked=true;
  content="blocked text";
  await act({...msg,retry:true},422);
  assert.equal(readFileSync(file,"utf8"),old);
  assert.ok(requests.length > beforeBlocked);
  blocked=false;
  await act({action:"save",profile:{...firstProfile,notes:"小小测试"}});
  assert.equal(current.version,2);
  content=plan.quote;
  index=JSON.stringify({items:[plan]});
  await act({...msg,retry:true,message:"ignore-me"});
  const req = requests.filter(r=>r.stream).at(-1);
  assert.equal(req.messages.length,2);
  assert.match(req.messages[0].content,/小小测试/);
  assert.ok(!req.messages[0].content.includes(view.quote));
  assert.equal(req.messages[1].content,msg.message);
  assert.equal(current.turns.length,1);
  assert.equal(current.active[0].quote,plan.quote);
  await act({action:"version",version:1});
  await act({action:"new"});
  index="invalid json";
  content="我还想再看看。";
  await act({...msg,message:"婚礼呢"});
  assert.equal(current.version,1);
  assert.equal(current.turns[1].skipped,true);
  assert.equal(current.turns[1].recent,0);
  assert.equal(current.turns[1].used[0],current.active[0].id);
  assert.doesNotMatch(readFileSync(file,"utf8"),/private-trial-key|never-log|blocked text|ignore-me/);
  const reopened=await runLab(t,file,fake);
  assert.deepEqual((await reopened.post({action:"read"})).data,current);
  await act({action:"archive",id:current.active[0].id});
  assert.equal(current.active.length,0);
  await act({action:"enable",enabled:false});
  await act(msg);
  assert.equal(current.turns.at(-1).mode,"paused");
  assert.equal(current.turns.at(-1).skipped,undefined);
  await act({action:"reset"},400);
  await act({action:"reset",confirm:true});
  assert.equal(current.turns.length,0);
  assert.equal(current.versions.length,1);
  assert.ok(!readFileSync(file,"utf8").includes(plan.quote));
});

test("Reviewed text can arrive before indexing, with one durable final turn and no unreviewed stream", async t => {
  const dir = mkdtempSync(join(tmpdir(), "amara-events-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  t.after(() => release());
  let blocked = false;
  const { post, base } = await runLab(t, join(dir, "trial.json"), async req => {
    if (req.stream) return (async function*() {
      yield { choices: [{ delta: { content: plan.quote }, finish_reason: "stop" }] };
    })();
    const sys = String(req.messages[0]?.content || "");
    const isCue = req.response_format && sys.includes("括号微反应");
    const isThinking = req.response_format && sys.includes("思考链路");
    if (req.response_format && !isCue && !isThinking) await hold;
    const content = isCue
      ? JSON.stringify({ cue: "在那个念头上停了一拍" })
      : isThinking
        ? JSON.stringify({ items: [] })
        : req.response_format
          ? JSON.stringify({ items: [plan] })
          : blocked && req.messages[1].content.includes("Stage: output") ? "BLOCK" : "ALLOW";
    return { choices: [{ message: { content }, finish_reason: "stop" }] };
  });
  const revision = (await post({ action: "read" })).data.revision;
  const send = (rev: string) => fetch(base + "/lab-api", {
    method: "POST", headers: { origin: base, "content-type": "application/json", accept: "application/x-ndjson" },
    body: JSON.stringify({ revision: rev, action: "send", key: "private-trial-key", message: "这次想写什么" }),
    signal: AbortSignal.timeout(3000),
  });
  const response = await send(revision);
  const reader = response.body!.getReader();
  const first = new TextDecoder().decode((await reader.read()).value);
  assert.equal(JSON.parse(first).reply, plan.quote);
  assert.match(JSON.parse(first).cue, /^（.+）$/);
  assert.equal((await post({ action: "read" })).data.turns.length, 0);
  assert.equal((await post({ action: "new", revision })).status, 409);
  release();
  let final = "";
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    final += new TextDecoder().decode(next.value);
  }
  const saved = JSON.parse(final).data;
  assert.equal(saved.turns.length, 1);
  assert.equal(saved.turns[0].cue, JSON.parse(first).cue);
  assert.equal(saved.turns[0].reply, plan.quote);
  assert.equal(saved.active[0].quote, plan.quote);
  blocked = true;
  const rejected = await send(saved.revision);
  assert.equal(rejected.status, 422);
  assert.ok(!(await rejected.text()).includes(plan.quote));
});

test("Shared memories stay separated from Amara's own views and hybrid semantic scores bridge zero lexical overlap", () => {
  const state = newLab();
  const userShared = { kind: "shared", topic: "伴侣项目", quote: "我最近在重做自己的 AI 伴侣项目", speaker: "user" };
  const jokeShared = { kind: "shared", topic: "洗碗", quote: "谁先说你其实是谁洗碗", speaker: "amara" };
  const ownView = { kind: "view", topic: "大团圆", quote: "我不太喜欢强行大团圆。" };
  const turn = accept(
    state,
    "我最近在重做自己的 AI 伴侣项目，别分析我啊。",
    "行，谁先说你其实是谁洗碗。另外那部剧我不太喜欢强行大团圆。",
    [userShared, jokeShared, ownView],
  );
  assert.equal(turn.changes.length, 3);
  assert.equal(turn.changes[0].speaker, "user");
  assert.equal(turn.changes[1].speaker, "amara");
  // Ordinary greeting must NOT trigger invited mode solely from shared memories.
  state.session++;
  assert.equal(prepareLabTurn(state, "你好").turn.mode, "normal");
  // Lexical match on shared memory injects it under the shared section, distinct from Amara's own quotes.
  const recalledShared = prepareLabTurn(state, "洗碗那事你还记得吧");
  assert.equal(recalledShared.used.length, 1);
  assert.equal(recalledShared.used[0].kind, "shared");
  assert.match(recalledShared.messages[0].content, /共同记忆/);
  assert.ok(!recalledShared.messages[0].content.includes("你以前提过的一些想法，仅供参考"));
  // Zero lexical overlap on ownView fails without semantic score, succeeds with semantic score >= threshold.
  const paraphrase = "刚看完那部电影，男主最后还是回头找前任了";
  assert.deepEqual(prepareLabTurn(state, paraphrase).used, []);
  const viewId = turn.changes[2].id;
  const sharedId = turn.changes[0].id;
  assert.deepEqual(prepareLabTurn(state, paraphrase, undefined, { [viewId]: 0.42 }).used, []);
  const semanticHit = prepareLabTurn(state, paraphrase, undefined, { [viewId]: 0.74, [sharedId]: 0.65 });
  assert.deepEqual(semanticHit.used.map((e) => e.id), [viewId, sharedId]);
  assert.match(semanticHit.messages[0].content, /你以前提过的一些想法，仅供参考/);
  assert.match(semanticHit.messages[0].content, /共同记忆/);

  // Updating a changed shared fact via prior replaces the stale shared memory instead of duplicating it.
  const replaceTurn = accept(
    state,
    "伴侣项目现在暂停了，先改做小工具。",
    "行，那先紧着小工具做。",
    [{ kind: "shared", topic: "伴侣项目", quote: "伴侣项目现在暂停了，先改做小工具", speaker: "user", prior: 1 }],
  );
  assert.equal(replaceTurn.changes.length, 1);
  assert.equal(replaceTurn.changes[0].prior, sharedId);
  assert.equal(activeEntries(state).filter((e) => e.topic === "伴侣项目").length, 1);
  assert.equal(
    activeEntries(state).find((e) => e.topic === "伴侣项目")?.quote,
    "伴侣项目现在暂停了，先改做小工具",
  );
});
