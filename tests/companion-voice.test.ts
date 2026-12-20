import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import type OpenAI from "openai";
import { firstProfile, prepareLabTurn, newLab } from "../lib/amara-lab";
import { prepareCompanionVoice, saveCompanionVoice } from "../lib/companion-voice";
import { loadSessionHistory, type ChatMessage } from "../lib/companion-context";

const scope = { userId:"account", companionId:"amara", sessionId:"web", turnId:"turn-1", messageId:"msg-1" };
const user = "给这部剧写个结局";
const quote = "我投分开，因为她想替他决定。";
const plan = "我还想写那场婚礼。";
const reply = quote + plan;
const options = { history: [] as ChatMessage[], message:user, enabled:true, ephemeral:false, locale:"zh" as const, liveState:{} };
const row = (id:string, mid:string, question:string, answer:string) => ({
  id, user_message_id:mid, created_at:"2026-12-17T05:00:00.000Z",
  question:{role:"user", content:question, session_id:"web"},
  answer:{role:"assistant", content:answer, session_id:"web"},
});
function mockDb() {
  const state = {
    enabled:true, exclude:false, busy:false, unavailable:false, patches:0, reads:0,
    live:{last_topic:"untouched"} as any, revision:1,
    source:row(scope.turnId,scope.messageId,user,reply),
  };
  const db = createClient("https://test.invalid", "offline", {global:{fetch:async(resource,init)=>{
    const url=new URL(String(resource));
    const q=url.searchParams;
    state.reads++;
    assert.equal(q.get("user_id"),"eq.account");
    if (url.pathname.endsWith("/user_settings")) return Response.json([{memory_enabled:state.enabled}]);
    if (url.pathname.endsWith("/chat_turns")) {
      assert.equal(q.get("excluded"),"eq.false");
      assert.equal(q.get("companion_id"),"eq.amara");
      assert.equal(q.get("session_id"),"eq.web");
      assert.equal(q.get("is_ephemeral"),"eq.false");
      assert.equal(q.get("allow_memory"),"eq.false");
      assert.equal(q.get("assistant_message_id"),"not.is.null");
      if (state.unavailable) return Response.json({message:"offline"},{status:503});
      if (q.get("id")?.startsWith("in.")) return Response.json(state.exclude ? [] : [state.source]);
      assert.equal(q.get("id"),"eq."+state.source.id);
      return Response.json(state.exclude ? [] : [state.source]);
    }
    assert.equal(url.pathname,"/rest/v1/companions");
    assert.equal(q.get("id"),"eq.amara");
    if (init?.method==="PATCH") {
      state.patches++;
      assert.equal(q.get("updated_at"),"eq."+state.revision);
      state.revision++;
      if (state.busy) {
        state.busy=false;
        state.live = {...state.live, other:"concurrent"};
        return Response.json([]);
      }
      state.live=JSON.parse(String(init.body)).live_state;
      return Response.json([{id:"amara"}]);
    }
    return Response.json({live_state:state.live,updated_at:state.revision});
  }}});
  return {db,state};
}
function makeClient() {
  return {chat:{completions:{create:async()=>({choices:[{finish_reason:"stop",message:{content:JSON.stringify({items:[
    {kind:"view",quote,topic:"结局"},{kind:"plan",quote:plan,topic:"婚礼"},
    {kind:"view",quote:"用户从来没说过",topic:"剧本"},
  ]})}}]})}}} as unknown as OpenAI;
}
test("Production uses v1 from the trial. Store references only, resolve eligible quotes after 20 turns and survive write races", async()=>{
  const {state,db}=mockDb();
  const initial=await prepareCompanionVoice(db,scope,options);
  assert.deepEqual(initial.messages,prepareLabTurn(newLab(),user).messages);
  state.busy=true;
  await saveCompanionVoice(db,scope,initial,reply,undefined,makeClient);
  assert.equal(state.patches,2);
  assert.equal(state.live.other,"concurrent");
  assert.equal(state.live.last_topic,"untouched");
  assert.equal(state.live.amara_v1.refs.length,2);
  assert.doesNotMatch(JSON.stringify(state.live),/结局|投分开|婚礼|写个/);
  await saveCompanionVoice(db,scope,initial,reply,undefined,makeClient);
  assert.equal(state.patches,2);
  const history = Array.from({length:20},(_,i)=>[
    {role:"user" as const,content:"不相关"+i},{role:"assistant" as const,content:"嗯"+i},
  ]).flat();
  const resumed={...options,liveState:state.live,message:"上次的结局呢",history};
  const follow=await prepareCompanionVoice(db,scope,resumed);
  assert.equal(follow.messages.length,32);
  assert.equal(follow.used.length,1);
  assert.ok(follow.messages[0].content.includes(quote));
  assert.ok(!follow.messages[0].content.includes(user));
  const qq=await prepareCompanionVoice(db,{...scope,sessionId:"qq1"},resumed);
  assert.equal(qq.used.length,0);
  state.exclude=true;
  assert.deepEqual((await prepareCompanionVoice(db,scope,resumed)).used,[]);
  state.exclude=false;
  state.source.answer.session_id="other-room";
  assert.deepEqual((await prepareCompanionVoice(db,scope,resumed)).used,[]);
  state.unavailable=true;
  const degraded = await prepareCompanionVoice(db,scope,resumed);
  assert.equal(degraded.memory,null);
  assert.ok(degraded.messages[0].content.includes(firstProfile.values));
});
test("Private, disabled, urgent, excluded and revoked turns cannot update the voice index",async()=>{
  const {db,state}=mockDb();
  const data={...options,liveState:{amara_v1:{refs:[{session:"web",source:"other"}]}}};
  for (const input of [{...data,enabled:false},{...data,ephemeral:true},{...data,message:"我不能保证安全"}]) {
    const disabled=await prepareCompanionVoice(db,scope,input);
    assert.equal(disabled.memory,null);
    await saveCompanionVoice(db,scope,disabled,reply);
    assert.equal(state.reads,0);
    assert.equal(disabled.messages[0].content.includes(firstProfile.values),input.message===user);
  }
  const normal=await prepareCompanionVoice(db,scope,options);
  await saveCompanionVoice(db,scope,normal,"");
  assert.equal(state.reads,0);
  state.exclude=true;
  await saveCompanionVoice(db,scope,normal,reply);
  state.exclude=false;
  state.enabled=false;
  await saveCompanionVoice(db,scope,normal,reply);
  state.enabled=true;
  await saveCompanionVoice(db,scope,normal,reply,async()=>{
    state.enabled=false;
    return [{id:"old",kind:"view",quote,topic:"结局"}];
  },makeClient);
  assert.equal(state.patches,0);
  await assert.rejects(loadSessionHistory(db,{...scope,lease:"current",ephemeral:true,legacy:true}),/private mode/);
});
test("Production stops unfinished plans only in the correct conversation, with no extra generation",async()=>{
  const {db,state}=mockDb();
  const first=await prepareCompanionVoice(db,scope,options);
  await saveCompanionVoice(db,scope,first,reply,undefined,makeClient);
  const history:ChatMessage[]=[{role:"user",content:user,id:"msg-1"},{role:"assistant",content:reply}];
  const next={...scope,turnId:"turn-2",messageId:"msg-2"};
  const stopping=await prepareCompanionVoice(db,next,{...options,message:"先不聊这个",history,liveState:state.live});
  assert.equal(stopping.turn.mode,"stop");
  assert.equal(stopping.turn.changes.length,1);
  state.source=row("turn-2","msg-2","先不聊这个","好。");
  await saveCompanionVoice(db,next,stopping,"好。");
  assert.deepEqual(state.live.amara_v1.refs.map((r:any)=>r.kind),["view"]);
});
