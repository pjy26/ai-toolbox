import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { type OutreachCandidate, deliverOutreach, outreachIdea, outreachPrompt, validOutreach } from "../lib/chat-outreach";
import { latestOutreach, requestOutreachOff, subscribeOutreach } from "../lib/chat-outreach-store";
import { innerState } from "../lib/amara-inner";
import { webChatSessionId } from "../lib/chat-session";
import { qqOutreachKey, sendQQWakeup } from "../lib/qq-bot";
import { POST } from "../app/api/jobs/outreach/route";
import { advanceShelf } from "../lib/amara-projects";

const now = new Date("2026-12-30T07:00:00Z");
const job: OutreachCandidate = {
  source:"turn", user_id:"u", companion_id:"c", channel:"web", recipient_key:null,
  session_id:webChatSessionId("u","c"), locale:"zh", zone:"Asia/Shanghai",
  user_at:"2026-12-29T04:00:00Z", last_at:"2026-12-29T04:01:00Z", user_text:"我明天有一场面试。",
};
const note = "今天那场面试，给你留一份好运。";
const allow = async () => ({ status:"allowed" as const, verdict: {} as any });
const write = async () => note;
function stub(accepted=true) {
  const actions:string[]=[];
  const db = { rpc:async (name:string, args:any) => {
    assert.equal(name,"commit_chat_outreach");
    assert.equal(args.p_source,job.source);
    actions.push(args.p_action);
    return { data:accepted };
  }};
  return { actions,db };
}

test("Daytime only, bounded by actual elapsed hours and by the user's local event date", () => {
  const event = outreachIdea(job,now)!;
  assert.equal(event.material,"面试");
  assert.equal(event.kind,"wish");
  assert.ok(!outreachPrompt(event,"zh").includes(job.user_text));
  for (const user_text of ["我明天没有面试","我朋友明天有面试","“我明天面试”","如果我明天面试呢"]) {
    assert.notEqual(outreachIdea({...job,user_text},now)?.kind,"wish");
  }
  assert.notEqual(outreachIdea({...job,user_at:"2026-12-28T04:00:00Z"},now)?.kind,"wish");
  for (const zone of ["bad zone","America/New_York"]) assert.equal(outreachIdea({...job,zone},now),undefined);
  assert.equal(outreachIdea(job,new Date("2026-12-30T13:00:00Z")),undefined);
  assert.equal(outreachIdea({...job,last_at:"2026-12-29T07:00:01Z"},now),undefined);
  assert.equal(outreachIdea({...job,last_at:"2026-12-27T07:00:00Z"},now),undefined);
  for (const user_text of ["我明天面试，别再问了","别打扰我","先不聊了","我好累","我还没说完","我不能保证安全","don't contact me"]) {
    assert.equal(outreachIdea({...job,user_text},now),undefined,user_text);
  }
});

test("Original writing can be shared without forwarding private text to the model", () => {
  const user_text="我喜欢写作，私人细节不外传";
  const shelf=advanceShelf(undefined,now.getTime());
  const sample = Array.from({length:6},(_,i)=>outreachIdea({...job,user_text},new Date(now.getTime()+i*3600000),shelf))
    .find(idea=>idea?.kind==="writing");
  assert.ok(sample);
  assert.ok(!outreachPrompt(sample,"zh").includes("私人细节"));
  assert.equal(sample.material,shelf.current.pages.at(-1)?.draft);
  for (const bad of ["你怎么还没有回来？","等你回复我。","你想好了吗","在吗","http://example.com","[sticker:hello]","SKIP","Don't leave me waiting."]) {
    assert.equal(validOutreach(bad,"zh"),false,bad);
  }
  assert.equal(validOutreach(note,"zh"),true);
  assert.equal(validOutreach("Wishing you a little extra luck today.","en"),true);
  assert.equal(validOutreach("Why haven't I heard from you?","en"),false);
  assert.equal(requestOutreachOff("以后别再主动找我了。"),true);
  assert.equal(requestOutreachOff("不要主动给我发消息"),true);
  assert.equal(requestOutreachOff("Don't text me first."),true);
  assert.equal(requestOutreachOff("别主动找我朋友"),false);
  assert.equal(requestOutreachOff("“不要主动找我”是她写的"),false);
});

test("Direct requests to stop contact unsubscribe, temporary requests only suppress the next outreach", async () => {
  const stop = ["别再给我发消息了", "不要再给我发消息了", "别给我发信息了", "别再联系我了", "请不要再来找我了。", "Don't message me."];
  const pause = ["今天别给我发消息", "这几天不要再联系我了", "先别给我发消息了", "Don't message me at night."];
  for (const user_text of [...stop, ...pause]) {
    const { db, actions } = stub();
    assert.equal(requestOutreachOff(user_text), stop.includes(user_text), user_text);
    const writer = async (): Promise<string> => assert.fail("should not draft");
    assert.equal(await deliverOutreach(db, {...job,user_text}, now, undefined, writer, allow), "skipped", user_text);
    assert.deepEqual(actions, ["skip"]);
  }
  for (const text of ["她说别给我发消息了", "“不要再联系我了”这句话怎么翻译", "请别再联系我的朋友", "别给我发消息了吗？"]) {
    assert.equal(requestOutreachOff(text), false, text);
  }
});

test("Opt-out deletes only this session and propagates storage errors", async () => {
  let fail = false;
  const db = createClient("https://offline.invalid", "offline", {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      assert.equal(init?.method, "DELETE");
      const url = new URL(String(input));
      assert.equal(url.pathname, "/rest/v1/chat_outreach_subscriptions");
      assert.equal(url.searchParams.get("session_id"), "eq.this-session");
      return fail ? Response.json({message:"write failed"}, {status:403}) : new Response(null, {status:204});
    } },
  });
  await subscribeOutreach(db, "this-session", false);
  fail = true;
  await assert.rejects(subscribeOutreach(db, "this-session", false), /Outreach settings unavailable/);
});

test("Web dispatch requires a reviewed draft, matching session and final storage approval",async()=>{
  const {db,actions}=stub();
  const noSend=async()=>assert.fail("no contact outside web");
  assert.equal(await deliverOutreach(db,job,now,undefined,write,allow,noSend),"sent");
  assert.equal(await deliverOutreach(db,{...job,session_id:"another"},now,undefined,write,allow,noSend),"skipped");
  assert.equal(await deliverOutreach(db,job,now,undefined,async()=>"SKIP",allow,noSend),"skipped");
  assert.equal(await deliverOutreach(db,job,now,undefined,write,async()=>({status:"unavailable",verdict:null}),noSend),"skipped");
  assert.equal(await deliverOutreach(stub(false).db,job,now,undefined,write,allow,noSend),"stale");
  assert.deepEqual(actions,["send","skip","skip","skip"]);
  assert.equal((await POST(new Request("https://test.invalid/api/jobs/outreach",{method:"POST"}))).status,401);

  // Writer errors clean up the drafting state via skip instead of leaving an orphan row.
  const errStub = stub();
  assert.equal(
    await deliverOutreach(errStub.db, job, now, undefined, async () => { throw Error("upstream timeout"); }, allow, noSend),
    "failed",
  );
  assert.deepEqual(errStub.actions, ["skip"]);

  // Global inner-clock rest tick defers non-wish outreach instead of burning it permanently.
  let restTime: Date | null = null;
  for (let h = 0; h < 24 * 14; h++) {
    const candidate = new Date(Date.UTC(2026, 11, 1, 15, 0) + h * 3_600_000);
    const s = innerState(candidate.getTime());
    if (s.focus === "rest" || s.expression < 30) { restTime = candidate; break; }
  }
  assert.ok(restTime, "expected at least one rest tick within 14 days");
  const restJob: OutreachCandidate = {
    ...job,
    zone: "UTC",
    user_text: "今天天气不错",
    user_at: new Date(restTime.getTime() - 30 * 3_600_000).toISOString(),
    last_at: new Date(restTime.getTime() - 30 * 3_600_000).toISOString(),
  };
  // Ensure restTime is within 10..20 UTC so only the inner-clock rest gate fires.
  const utcDayRest = new Date(restTime);
  if (utcDayRest.getUTCHours() < 10 || utcDayRest.getUTCHours() >= 21) {
    // Shift zone to an IANA timezone whose local hour is 14 at restTime.
    const offset = 14 - restTime.getUTCHours();
    const etcSign = offset >= 0 ? "-" : "+";
    restJob.zone = `Etc/GMT${etcSign}${Math.abs(((offset % 24) + 24) % 24 > 12 ? ((offset % 24) + 24) % 24 - 24 : ((offset % 24) + 24) % 24)}`;
  }
  const deferStub = stub();
  assert.equal(
    await deliverOutreach(deferStub.db, restJob, restTime, undefined, async () => assert.fail("should not call writer while resting"), allow, noSend),
    "deferred",
  );
  assert.deepEqual(deferStub.actions, ["defer"]);
});

test("QQ subscribeOutreach refreshes recipient_key when bot app identity rotates", async () => {
  const ops: Array<{ method: string; url: string; body: any }> = [];
  const db = createClient("https://offline.invalid", "offline", {
    auth: { persistSession: false },
    global: {
      fetch: async (input, init) => {
        ops.push({ method: String(init?.method || "GET"), url: String(input), body: init?.body ? JSON.parse(String(init.body)) : null });
        return new Response(null, { status: 204 });
      },
    },
  });
  await subscribeOutreach(db, "sess-1", true, "b".repeat(64));
  assert.equal(ops.length, 2);
  assert.equal(ops[0].method, "POST");
  assert.equal(ops[1].method, "PATCH");
  assert.ok(ops[1].url.includes("recipient_key=neq." + "b".repeat(64)));
  assert.equal(ops[1].body.recipient_key, "b".repeat(64));
});

test("QQ uses only a matching allowed private recipient and is_wakeup, without a stale msg_id",async t=>{
  const env={ QQ_AMARA_USER_ID:"u", QQ_AMARA_COMPANION_ID:"c", QQ_BOT_APP_ID:"test", QQ_ALLOWED_OPENIDS:"kid-1,allowed-2" };
  for(const [key,value] of Object.entries(env)) {
    const old=process.env[key];
    process.env[key]=value;
    t.after(()=>{ if(old===undefined) delete process.env[key]; else process.env[key]=old; });
  }
  const qq:OutreachCandidate={...job,channel:"qq",recipient_key:qqOutreachKey("allowed-2"),session_id:"qq-id"};
  const {db,actions}=stub();
  let calls=0;
  const send=async (id:string,text:string)=>sendQQWakeup(id,text,{token:"mock",fetchImpl:async (url,init)=>{
    assert.equal(String(url),"https://api.bot.qq.com/v2/users/allowed-2/messages");
    assert.deepEqual(JSON.parse(String(init?.body)),{msg_type:0,content:note,is_wakeup:true});
    assert.equal(actions.at(-1),"send");
    calls++;
    return Response.json({id:"sent"});
  }});
  assert.equal(await deliverOutreach(db,qq,now,undefined,write,allow,send),"sent");
  assert.equal(await deliverOutreach(db,{...qq,recipient_key:qqOutreachKey("removed")},now,undefined,write,allow,send),"skipped");
  assert.equal(await deliverOutreach(db,{...qq,user_id:"other"},now,undefined,write,allow,send),"skipped");
  assert.equal(await deliverOutreach(stub(false).db,qq,now,undefined,write,allow,send),"stale");
  assert.equal(calls,1);
  assert.equal(await deliverOutreach(db,qq,now,undefined,write,allow,async()=>{throw Error("timeout");}),"failed");
  assert.deepEqual(actions,["send","confirm","skip","skip","send","failed"]);
  await assert.rejects(sendQQWakeup("allowed-2",note,{ token:"mock",fetchImpl:async()=>Response.json({code:40034102}) }));
  await assert.rejects(sendQQWakeup("not-allowed",note,{ token:"mock",fetchImpl:async()=>assert.fail() }));
});

test("Only confirmed non-private messages from the same user, companion and session can re-enter chat",async()=>{
  const scope={ userId:"u",companionId:"c",sessionId:"s" };
  let wrong=false;
  const db=createClient("https://offline.invalid","offline",{auth:{persistSession:false},global:{fetch:async (input)=>{
    const q=new URL(String(input)).searchParams;
    assert.equal(q.get("state"),"eq.sent");
    assert.equal(q.get("user_id"),"eq.u");
    assert.equal(q.get("companion_id"),"eq.c");
    assert.equal(q.get("session_id"),"eq.s");
    assert.equal(q.get("source_turn.is_ephemeral"),"eq.false");
    assert.equal(q.get("source_turn.excluded"),"eq.false");
    assert.equal(q.get("message.created_at"),"lt."+now.toISOString());
    return Response.json([{message:{id:"n",session_id:wrong?"qq":"s",content:note,created_at:job.last_at,role:"assistant"},
      source_turn:{is_ephemeral:false,excluded:false}}]);
  }}});
  assert.equal((await latestOutreach(db,scope,now.toISOString()))?.content,note);
  wrong=true;
  assert.equal(await latestOutreach(db,scope,now.toISOString()),null);
});
