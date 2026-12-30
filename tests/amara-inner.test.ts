import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type OpenAI from "openai";
import { createLab } from "../scripts/amara-lab";
import test from "node:test";
import { advanceClock, innerState, startInnerClock, TICK_MS } from "../lib/amara-inner";
import { agenda, type Activity } from "../lib/amara-agency";
import { firstProfile, newLab, prepareLabTurn, prepareVoiceTurn, type Entry } from "../lib/amara-lab";
import { listeningMode, listeningReply } from "../lib/amara-listening";
import { POST } from "../app/api/jobs/inner/route";

const now = Date.UTC(2026,11,21,6);
const entry: Entry = { id:"main", kind:"plan", topic:"剧本", quote:"我还想再写一段剧本。" };
const memory: Entry = { id:"shared", kind:"shared", speaker:"user", topic:"毕业展", quote:"上周我很期待毕业展。" };
const other: Entry = { id:"also", kind:"shared", speaker:"user", topic:"美术馆", quote:"我很喜欢去美术馆。" };
const history = (...texts:string[]) => texts.map((content,i) => ({
  role:"user" as const, content, created_at:new Date(now - (texts.length-i)*30000).toISOString(),
}));
const fake = (user:string, prior:string[] = [], paused = false) => prepareVoiceTurn({
  user, locale:"zh", now:new Date(now), history:history(...prior), seed:"case",
  memory:paused ? null : { entries:[entry, memory, other], focus:[entry.id], invited:[],
    semanticScores:{ main:1, shared:1, also:1 }, previous:{ move:"create", strand:"story", ref:"main", at:new Date(now).toISOString() } },
});

test("Autonomous state changes at rest, stays bounded and replays across cold starts", () => {
  const a = innerState(now);
  const out = Array.from({length:96*7}, (_,i)=>innerState(now+i*TICK_MS));
  for (const field of ["creativity","expression","curiosity","mood"] as const) {
    const series = out.map(v=>v[field]);
    assert.ok(Math.max(...series)<=100 && Math.min(...series)>=0);
    assert.ok(new Set(series).size>25);
    assert.ok(series.every((v,i)=>!i || Math.abs(v-series[i-1])<=8));
  }
  assert.equal(new Set(out.map(s=>s.tone)).size,3);
  assert.deepEqual(innerState(now+TICK_MS-1),a);
  advanceClock(now+200*86400000);
  assert.deepEqual(innerState(now),a);
  advanceClock(now);
  assert.deepEqual(innerState(now),a);
});

test("A real independent timer advances and shuts down without messages, model or storage", async () => {
  let logical = now;
  const calls:number[] = [];
  const stop = startInnerClock(t=>calls.push(t),()=>logical,5);
  try {
    logical += 3*TICK_MS;
    await new Promise(r=>setTimeout(r,55));
    assert.deepEqual(calls,[now/TICK_MS,now/TICK_MS+3]);
  } finally { stop(); }
  logical += TICK_MS;
  await new Promise(r=>setTimeout(r,20));
  assert.equal(calls.length,2);
});

test("Scheduled ticks reject unauthenticated calls and are repeatable without user data",async()=>{
  const old = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "offline-test-only";
  try {
    const request = (allowed:boolean)=>new Request("https://test.invalid/api/jobs/inner",{
      method:"POST", headers:allowed?{ authorization:"Bearer offline-test-only" }:{},
    });
    assert.equal((await POST(request(false))).status,401);
    const res=await POST(request(true));
    assert.equal(res.status,200);
    const snapshot=await res.json();
    assert.deepEqual(snapshot,innerState(snapshot.tick*TICK_MS));
    assert.equal(res.headers.get("cache-control"),"no-store");
  } finally {
    if (old === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET=old;
  }
});

test("Short term effects fade and cannot cross into an independent conversation", () => {
  const base = innerState(now);
  const e:Activity[] = [{move:"create",offered:true,at:new Date(now).toISOString()}];
  const involved = innerState(now,e);
  assert.ok(involved.expression<base.expression && involved.creativity<base.creativity && involved.mood>base.mood);
  assert.deepEqual(innerState(now),base);
  assert.deepEqual(innerState(now+86400000*3,e), innerState(now+86400000*3));
  const options = {now,interests:firstProfile.interests,seed:"select",invited:[],events:[],requested:true,
    entries:[entry,{...entry,id:"open",kind:"interest" as const}]};
  let artistic=0, curious=0;
  for(let i=0;i<200;i++){
    const opts={...options,seed:String(i)};
    if (agenda({...opts,inner:{...base,creativity:95,curiosity:10}})?.ref === entry.id) artistic++;
    if (agenda({...opts,inner:{...base,creativity:10,curiosity:95}})?.ref === entry.id) curious++;
  }
  assert.ok(artistic>curious+50);
});

test("Happy, vulnerable, fragmented and very talkative users keep the floor", () => {
  for (const text of ["今天我有好多事情想跟你分享","我想跟你说个事","我有好多话想说",
      "跟你分享一个好消息","我超级开心，刚刚发生了一件大事！","我想跟你分享毕业展的事",
      "我到了美术馆，后来遇见一个朋友，然后她讲了她的故事。","我想吐槽一下，今天真的好累",
      "I need to tell you something about my day", "我跟你说，他居然说“你怎么看？”"]) {
    const {turn,messages,used}=fake(text);
    assert.equal(turn.listening,"sharing",text);
    assert.equal(turn.decision?.action.move,"listen");
    assert.ok(!turn.decision?.action.offered);
    assert.ok(used.length<=1 && used.every(e=>e.speaker==="user"));
    assert.doesNotMatch(messages[0].content,/此刻的创作素材|想再写一段剧本/);
  }
  assert.equal(fake("然后她就来了",["我到了美术馆"]).turn.listening,"sharing");
  assert.equal(fake("我简直不敢相信",["我下班了","我收到了录取通知"]).turn.listening,"sharing");
  assert.equal(fake("我跟你讲毕业展在美术馆开幕了！").used.length,1);
  assert.deepEqual(fake("我想分享其他事情").used,[]);
});

test("Unfinished stories survive fragments, then release on request, completion or timeout",()=>{
  const first="我还没讲完，先别打断我";
  for (const text of [first,"你先听我慢慢说","等我说完再给建议","我分几段发","Let me finish"]) {
    assert.equal(fake(text).turn.listening,"holding",text);
  }
  const previous=[first,"先是爸爸来了","灯全关掉了","阿姨也来了"];
  assert.equal(fake("后来我才明白",previous).turn.listening,"holding");
  assert.deepEqual(fake("我跟你讲毕业展的事情",previous).used,[]);
  for(const release of ["好了，我说完了","现在你怎么看？","帮我分析一下","你来挑个话题吧","我说完了，你来挑话题吧","这件事先不聊了"]) {
    assert.equal(fake(release,previous).turn.listening,undefined,release);
  }
  assert.equal(listeningMode("送到了",history(first),now+2*3600000),undefined);
  assert.equal(fake("你好",previous).turn.listening,undefined);
  assert.equal(fake("我还没讲完",previous,true).turn.listening,"holding");
  assert.equal(fake("我还没讲完",previous,true).turn.mode,"paused");
  const urgent=fake("我还没说完，我不能保证安全");
  assert.equal(urgent.turn.mode,"safety");
  assert.equal(urgent.turn.listening,undefined);
  assert.equal(urgent.turn.inner,undefined);
});

test("Reply guard keeps a concrete reaction and removes pitches, interrogation and unsolicited advice",()=>{
  assert.equal(listeningReply("好棒！画就挂在一进门最显眼的位置。后来呢？","holding","zh"),"画就挂在一进门最显眼的位置。");
  assert.equal(listeningReply("他特意给你留了第一排，然后呢？","sharing","zh"),"他特意给你留了第一排。");
  assert.equal(listeningReply("你等了三年的毕业展终于开了！我最近想写个剧本。来看看吗？","sharing","zh"),"你等了三年的毕业展终于开了！");
  assert.equal(listeningReply("嗯。你刚才说他居然也来了。那一刻应该很意外吧。","holding","zh"),"你刚才说他居然也来了。");
  assert.equal(listeningReply("听到录取的消息，换我也得愣两秒。你可以先去庆祝。","sharing","zh"),"听到录取的消息，换我也得愣两秒。");
  assert.equal(listeningReply("It landed on your birthday. What happened next?","sharing","en"),"It landed on your birthday.");
  assert.doesNotMatch(listeningReply("嗯，那后来呢？你应该先休息。","holding","zh"),/[?？]|你应该/);
  assert.equal(listeningReply("你怎么看？",undefined,"zh"),"你怎么看？");
  assert.equal(listeningReply("", "holding","zh"),"");
});

test("No advice, quoted speech and an explicit handover have different outcomes",()=>{
  const prior=["我想跟你分享毕业展的事情"];
  assert.equal(fake("我就是想讲讲，不需要你给我建议",prior).turn.listening,"holding");
  assert.equal(fake("她突然问我“你怎么看？”",prior).turn.listening,"sharing");
  assert.equal(fake("那你呢",prior).turn.listening,undefined);
  assert.equal(fake("你帮我写一段邀请函",prior).turn.listening,undefined);
});

test("Every time of day honors a sharing override even under high expression and a pending plan",()=>{
  const state = newLab();
  const saved = prepareLabTurn(state,"剧本呢").turn;
  state.turns.push({...saved,reply:entry.quote,changes:[entry]});
  state.session++;
  let highest=0;
  for(let i=0;i<192;i++){
    const {turn,used}=prepareLabTurn(state,"我有好多话想说",undefined,{main:1},{now:new Date(now+i*TICK_MS)});
    assert.equal(turn.decision?.action.move,"listen");
    assert.deepEqual(used,[]);
    highest=Math.max(highest,turn.inner!.expression);
  }
  assert.ok(highest>65);
});

test("A multi-turn trial preserves Pro expression verbatim without post-hoc truncation, while tracking listening state",async t=>{
  const dir = mkdtempSync(join(tmpdir(),"amara-turns-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,"trial.json");
  const outputChecks:string[]=[];
  let reply="";
  const client=()=>({chat:{completions:{create:(req:any)=>{
    if(req.stream) return (async function*(){
      yield {choices:[{delta:{content:reply},finish_reason:"stop"}]};
    })();
    const request = req.messages[1].content;
    const isCue = req.response_format && req.messages[0]?.content?.includes("括号微反应");
    if(request.startsWith("Stage: output")) outputChecks.push(request.split("Text:\n")[1]);
    return {choices:[{finish_reason:"stop",message:{content:isCue?'{"cue":""}':req.response_format?'{"items":[]}':"ALLOW"}}]};
  }}}} as unknown as OpenAI);
  const run=createLab(file,"local",client,"offline");
  const post=async (input:object):Promise<any>=>run(input,new AbortController().signal);
  let lab=await post({action:"read"});
  for (const [message,generated] of [
    ["我想跟你分享毕业展的事情","毕业展终于开幕了！听起来你等这一天很久了。"],
    ["我还没说完，爸爸居然来了。","嗯，我在听，你继续说。"],
    ["他把我的画挂在门口。","他特意挑了进门就能看到的位置。"],
    ["我说完了，你怎么看？","我在想，如果他不是真的为你骄傲，大概不会把画挂在进门第一眼的地方吧？"],
  ]){
    reply=generated;
    lab=await post({action:"send",message,revision:lab.revision});
    assert.equal(outputChecks.at(-1),generated);
    assert.equal(lab.turns.at(-1).reply,generated);
  }
  const data=readFileSync(file,"utf8");
  assert.deepEqual(JSON.parse(data).turns.map((x:any)=>x.listening),["sharing","holding","holding",undefined]);
  assert.ok(JSON.parse(data).turns.every((x:any)=>x.thinking && Array.isArray(x.thinking.modules)));
});
