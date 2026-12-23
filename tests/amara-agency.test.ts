import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agenda, experiment, notebook, type Activity } from "../lib/amara-agency";
import { activeEntries, firstProfile, newLab, prepareLabTurn, readChanges, restoreProfile, type Entry } from "../lib/amara-lab";
import { createLab } from "../scripts/amara-lab";

const hour = 3600000;
const now = Date.UTC(2026, 11, 21, 10);
const clock = { now: new Date(now), seed: "stable" };
const iso = (hours: number) => new Date(now - hours * hour).toISOString();
const plan: Entry = { id: "project", topic: "结局", quote: "我想再写一个结局。", kind: "plan", at: iso(90) };
const shared: Entry = { id: "theirs", topic: "同事", quote: "我跟同事吵架了。", kind: "shared", speaker: "user" };
const base = { now, seed: "test", interests: firstProfile.interests, entries: [plan, shared], events: [], invited: [], requested: false };

test("Versioned anchors restore old identities and keep the adaptive program out of classic runs", () => {
  const { anchor, behavior, ...old } = firstProfile;
  const lab = newLab();
  lab.versions.push(...[old, { ...old, temperament: "外表安静克制" }].map(p => ({
    profile: restoreProfile(p), at: iso(0), parent: 1,
  })));
  for (const [i, identity] of [anchor, "成熟、有主见、有点可爱", "冷静克制、有主见、带冷感反差"].entries()) {
    const result = prepareLabTurn({ ...lab, version: i+1 }, "你最近在琢磨什么？");
    assert.ok(result.messages[0].content.includes("一位" + identity + "的女性 AI"));
    assert.equal(!!result.turn.decision, i === 0);
  }
  assert.equal(behavior, "adaptive");
});

test("A subject can develop with time, without any conversation or model output", () => {
  const start = Math.floor(now / (72*hour)) * 72*hour;
  const cycle = [0,1,2,3].map(d => notebook(start + d*24*hour, firstProfile.interests)!);
  assert.deepEqual(cycle.map(c => c.phase), ["notice","try","challenge","notice"]);
  const topics = cycle.map(c => experiment(c)!.split(" · ")[0]);
  assert.equal(new Set(topics.slice(0,3)).size, 1);
  assert.notEqual(topics[0], topics[3]);
  assert.equal(new Set(cycle.map(experiment)).size, 4);
  assert.equal(notebook(start, "只爱园艺"), undefined);
  assert.equal(experiment({ move:"explore", strand:"story", variant:9000 }), undefined);
  const state = newLab();
  for (const seed of ["a", "b", "c"]) {
    const { turn } = prepareLabTurn(state, "你最近在想什么？", undefined, undefined, { now: new Date(start), seed });
    assert.equal(experiment(turn.decision!.action), experiment(cycle[0]));
  }
  assert.equal(state.turns.length, 0);
});

test("Bounded variety, retry stability, cooldown, and a stop all work without a language model", () => {
  const input = { ...base, entries: [shared], requested: true };
  assert.deepEqual(agenda(input), agenda(input));
  const results = Array.from({ length: 100 }, (_,i) => agenda({ ...input, seed: String(i) })!);
  assert.equal(new Set(results.map(a => a.strand)).size, 4);
  assert.ok(results.every(a => !a.ref && experiment(a)));
  const prior = results[0];
  const events: Activity[] = [{ ...prior, at: iso(1) }];
  assert.notEqual(agenda({ ...input, events })?.strand, prior.strand);
  events.unshift({ at:iso(0), move:"stop", strand:prior.strand });
  for (let n = 0; n < 32; n++) {
    assert.notEqual(agenda({ ...input, seed:String(n), events })?.strand, prior.strand);
  }
  assert.equal(agenda({ ...base, events }), undefined);
});

test("Greeting only offers real open work, rests after repeated offers and respects opt-in", () => {
  assert.equal(agenda({ ...base, entries: [shared] }), undefined);
  const offer = agenda(base)!;
  assert.equal(offer.ref, plan.id);
  assert.equal(agenda({ ...base, events: [{ ...offer, at: iso(20) }] }), undefined);
  assert.equal(agenda({ ...base, events: [{ ...offer, at: iso(50) }] })?.ref, plan.id);
  assert.equal(agenda({ ...base, events: [{ ...offer, at: iso(50) }, { ...offer, at: iso(140) }] }), undefined);
  const lab = newLab();
  const start = prepareLabTurn(lab, "帮我写个结局").turn;
  lab.turns.push({ ...start, at:iso(7), reply:plan.quote, changes:[plan] });
  const offerNow = () => prepareLabTurn(lab, "好久不见", undefined, undefined, clock);
  assert.equal(offerNow().turn.mode,"invited");
  lab.versions[0].profile.initiative = "invited";
  assert.equal(offerNow().turn.mode,"normal");
  lab.versions[0].profile.initiative = "natural";
  lab.archived.push(plan.id);
  assert.equal(offerNow().turn.mode,"normal");
});

test("User topics, empathy, opt-out, and acute safety override unsolicited initiative", () => {
  const lab = newLab();
  const ask = (user:string) => prepareLabTurn(lab, user, undefined, undefined, clock);
  for (const msg of ["今天你来挑话题吧。", "你想聊什么", "pick a topic"]) assert.equal(ask(msg).turn.mode, "invited");
  for (const msg of ["你想聊什么？先帮我看看简历。", "他说你来挑话题吧", "你想做什么工作？", "在吗"]) {
    assert.equal(ask(msg).turn.mode, "normal");
    assert.doesNotMatch(ask(msg).messages[0].content, /此刻的创作素材/);
  }
  assert.equal(ask("我今天很累，你来挑话题吧").turn.decision?.action.move, "listen");
  assert.equal(ask("我想跟你一起改个结局").turn.decision?.action.move, "create");
  assert.equal(ask("我正在写一个故事").turn.decision?.action.move, "respond");
  assert.equal(ask("其实我今天挺想听你说话的。").turn.decision?.action.move, "connect");
  assert.equal(ask("别再主动聊这个了").turn.mode, "stop");
  const urgent = ask("我不能保证安全");
  assert.equal(urgent.turn.mode, "safety");
  assert.equal(urgent.turn.decision, undefined);
  lab.enabled = false;
  assert.equal(ask("你想聊什么").turn.decision, undefined);
});

test("Continuing a creative idea preserves focus, a new question does not inherit it", () => {
  const lab = newLab();
  const run = (text:string) => prepareLabTurn(lab, text, undefined, undefined, clock);
  const t = run("一起改个电影结局").turn;
  lab.turns.push({ ...t, reply:"把最后一场重逢改成偶遇。" });
  assert.equal(run("继续").turn.decision?.action.move, "create");
  assert.equal(run("为什么会下雨？").turn.decision?.action.move, "respond");
  const stop = run("先不聊这个").turn;
  lab.turns.push({ ...stop, reply:"好。" });
  assert.equal(run("继续").turn.decision?.action.move, "respond");
});

test("Generic continuation, affection and distress cannot import an unrelated project", () => {
  const lab = newLab();
  const t = prepareLabTurn(lab, "你有什么计划").turn;
  lab.turns.push({ ...t, reply:plan.quote, changes:[plan] });
  lab.turns.push({ ...prepareLabTurn(lab, "谈谈月球").turn, reply:"从月海说起。" });
  for (const message of ["继续","我想你了","我今天好累"]) {
    const result = prepareLabTurn(lab,message,undefined,{ [plan.id]: 0.95 });
    assert.deepEqual(result.used, []);
  }
});

test("A demand for agreement cannot rewrite a view through invented new reasons in a reply", () => {
  const lab = newLab();
  const old: Entry = { kind:"view", id:"old", topic:"结局", quote:"我更喜欢他们分开。" };
  lab.turns.push({ ...prepareLabTurn(lab,"结局呢").turn, reply:old.quote, changes:[old] });
  const { turn, used } = prepareLabTurn(lab,"你就听我的吧");
  assert.equal(turn.decision?.action.move,"stand");
  assert.equal(used[0].id,old.id);
  const reason = "因为他们已经和解";
  turn.reply = "我觉得结局可以复合，" + reason;
  const item = {kind:"view",topic:"结局",prior:1,quote:"我觉得结局可以复合",reason};
  assert.deepEqual(readChanges(JSON.stringify({items:[item]}),turn,used,activeEntries(lab)),[]);
  assert.notEqual(prepareLabTurn(lab,"你听我的，因为他们已经和解").turn.decision?.action.move,"stand");
});

test("A grounded change of view carries its reason, but not a displaced opinion", () => {
  const lab = newLab();
  const initial = prepareLabTurn(lab, "你怎么看结局").turn;
  const view:Entry = { kind:"view", topic:"结局", quote:"我更喜欢他们分开。", id:"prior" };
  lab.turns.push({ ...initial, reply:view.quote, changes:[view] });
  const reason = "她先问了他想去哪";
  const { turn, used } = prepareLabTurn(lab, "这个结局里，"+reason);
  turn.reply = "我觉得可以再试一次。";
  turn.changes = readChanges(JSON.stringify({items:[{kind:"view",topic:"结局",quote:turn.reply,prior:1,reason,basis:"fact"}]}), turn, used, activeEntries(lab));
  lab.turns.push(turn);
  lab.session++;
  const after = prepareLabTurn(lab, "还喜欢那个结局吗");
  assert.equal(after.turn.decision?.action.move, "reconsider");
  assert.ok(after.messages[0].content.includes(reason));
  assert.ok(!after.messages[0].content.includes(view.quote));
});

test("Local rehearsal moves the clock without a key, provider, or save", async t => {
  const dir = mkdtempSync(join(tmpdir(),"amara-rehearse-"));
  t.after(() => rmSync(dir,{ recursive:true, force:true }));
  const file = join(dir, "empty.json");
  const run = createLab(file, "", () => { throw Error("unexpected provider"); }, "offline");
  const call = async (data: object):Promise<any> => run(data, new AbortController().signal);
  const before = await call({ action:"read" });
  const req = { action:"inspect", message:"你最近在想什么？", revision:before.revision };
  const a = await call(req);
  assert.equal(a.mode,"invited");
  assert.ok(a.idea);
  assert.notEqual((await call({ ...req, days:3 })).idea, a.idea);
  assert.deepEqual(await call({action:"read"}),before);
  assert.equal(existsSync(file),false);
});
