import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import type OpenAI from "openai";
import { firstProfile, prepareLabTurn, newLab } from "../lib/amara-lab";
import {
  deleteCompanionVoiceEntry,
  listCompanionVoiceEntries,
  prepareCompanionVoice,
  saveCompanionVoice,
} from "../lib/companion-voice";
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
      if (q.has("session_id")) assert.equal(q.get("session_id"),"eq.web");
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
test("Production uses the lab default. Store references only, resolve eligible quotes after 20 turns and survive write races", async()=>{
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

test("Shared user quotes stay pointer-only, support semantic recall, and can be listed and deleted from /memories", async () => {
  const { db, state } = mockDb();
  const userText = "我最近在重做 Amara 的人格架构，晚上总熬夜。";
  const replyText = "熬夜可以，别把脾气熬没了。那部剧我还是投分开。";
  state.source = row(scope.turnId, scope.messageId, userText, replyText);
  const initial = await prepareCompanionVoice(db, scope, { ...options, message: userText });
  const sharedClient = () => ({
    chat: {
      completions: {
        create: async () => ({
          choices: [{
            finish_reason: "stop",
            message: {
              content: JSON.stringify({
                items: [
                  { kind: "shared", topic: "人格架构", quote: "我最近在重做 Amara 的人格架构", speaker: "user" },
                  { kind: "view", topic: "那部剧", quote: "那部剧我还是投分开。" },
                ],
              }),
            },
          }],
        }),
      },
    },
  }) as unknown as OpenAI;
  await saveCompanionVoice(db, scope, initial, replyText, undefined, sharedClient);
  // Strictly pointer-only: neither user nor assistant raw text leaks into live_state.
  assert.doesNotMatch(JSON.stringify(state.live), /人格架构|重做|投分开|熬夜/);
  assert.equal(state.live.amara_v1.refs.length, 2);

  // List resolved voice memories for /memories UI.
  const listed = await listCompanionVoiceEntries(db, { userId: scope.userId, companionId: scope.companionId });
  assert.equal(listed.length, 2);
  const sharedItem = listed.find((i) => i.kind === "shared");
  const viewItem = listed.find((i) => i.kind === "view");
  assert.ok(sharedItem && viewItem);
  assert.equal(sharedItem.speaker, "user");
  assert.equal(sharedItem.quote, "我最近在重做 Amara 的人格架构");
  assert.equal(viewItem.speaker, "amara");

  // Semantic recall bridges zero lexical overlap via batch embeddings.
  const paraphrase = "昨晚又改了一宿代码，脑子快烧干了";
  const recalled = await prepareCompanionVoice(db, scope, {
    ...options,
    message: paraphrase,
    liveState: state.live,
    embedBatch: async (texts) => texts.map((text) =>
      text === paraphrase || text.includes("人格架构") ? [1, 0, 0] : [0, 1, 0],
    ),
  });
  assert.equal(recalled.used.length, 1);
  assert.equal(recalled.used[0].id, sharedItem.id);
  assert.match(recalled.messages[0].content, /共同记忆/);
  assert.ok(recalled.messages[0].content.includes(sharedItem.quote));

  // Deleting from /memories removes the pointer atomically (even across a CAS retry).
  state.busy = true;
  const deleted = await deleteCompanionVoiceEntry(db, {
    userId: scope.userId,
    companionId: scope.companionId,
    entryId: sharedItem.id,
  });
  assert.deepEqual(deleted, { ok: true });
  const missing = await deleteCompanionVoiceEntry(db, {
    userId: scope.userId,
    companionId: scope.companionId,
    entryId: sharedItem.id,
  });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.status, 404);
  const afterList = await listCompanionVoiceEntries(db, { userId: scope.userId, companionId: scope.companionId });
  assert.deepEqual(afterList.map((i) => i.id), [viewItem.id]);
});

test("Approved initiative is replay-safe, session-scoped and only counts visible turn IDs", async () => {
  const {db, state} = mockDb();
  const message = "你最近在琢磨什么？";
  state.source = row(scope.turnId, scope.messageId, message, reply);
  const first = await prepareCompanionVoice(db, scope, {...options, message});
  const action = first.turn.decision!.action;
  assert.ok(action.offered && action.strand);
  assert.equal(state.patches,0);
  await saveCompanionVoice(db,scope,first,reply,async()=>[],makeClient);
  await saveCompanionVoice(db,scope,first,reply,async()=>[],makeClient);
  assert.equal(state.patches,1);
  assert.doesNotMatch(JSON.stringify(state.live), /琢磨|结局|婚礼/);
  const history:ChatMessage[] = [{role:"user", content:message, id:scope.messageId}, {role:"assistant", content:reply}];
  const next = {...options, history, liveState:state.live, message:"继续"};
  const active = await prepareCompanionVoice(db,scope,next);
  assert.equal(active.turn.decision?.cause,"continuation");
  assert.equal(active.turn.decision?.action.strand, action.strand);
  const excluded = await prepareCompanionVoice(db,scope,{...next,history:[]});
  assert.deepEqual(excluded.memory?.events,[]);
  const other = await prepareCompanionVoice(db,{...scope,sessionId:"qq"},next);
  assert.deepEqual(other.memory?.events,[]);
});

test("Reasons for revisions are current-source offsets and disappear with that source", async () => {
  const {db,state} = mockDb();
  const initial = await prepareCompanionVoice(db,scope,options);
  await saveCompanionVoice(db,scope,initial,reply,undefined,makeClient);
  const reason = "这次先征求了她的意见";
  const message = "结局是" + reason;
  const answer = "这个结局我改主意了，可以让他们和好。";
  const second = {...scope,turnId:"turn-2",messageId:"msg-2"};
  const prepared = await prepareCompanionVoice(db,second,{...options, message, liveState:state.live});
  state.source = row(second.turnId,second.messageId,message,answer);
  await saveCompanionVoice(db,second,prepared,answer,async()=>[{
    id:"revised", prior:prepared.used[0].id, kind:"view", topic:"结局", quote:answer, reason, by:"user",
  }],makeClient);
  assert.doesNotMatch(JSON.stringify(state.live), /结局|改主意|征求/);
  const query = {...options,message:"那个结局呢",liveState:state.live};
  const active = await prepareCompanionVoice(db,second,query);
  assert.equal(active.used[0].reason,reason);
  assert.equal(active.turn.decision?.action.move,"reconsider");
  state.exclude = true;
  assert.ok(!(await prepareCompanionVoice(db,second,query)).messages[0].content.includes(reason));
});

test("Web and QQ let a storyteller continue even when the prior topic index is late", async()=>{
  const {db,state}=mockDb();
  const first=await prepareCompanionVoice(db,scope,options);
  await saveCompanionVoice(db,scope,first,reply,undefined,makeClient);
  const history:ChatMessage[]=[
    {role:"user",content:"我还有很多话没说完，听我说完",id:"not-indexed"},
    {role:"assistant",content:"我在听。"},
  ];
  let embedded=0;
  const input={...options, liveState:state.live, history,message:"那场婚礼其实是他自己操办的",
    embedBatch:async()=>{embedded++;return []}};
  for(const sessionId of ["web","qq1"]){
    for(const ephemeral of [false,true]){
      const follow=await prepareCompanionVoice(db,{...scope,sessionId},{...input,ephemeral});
      assert.equal(follow.turn.listening,"holding");
      assert.equal(follow.turn.decision?.action.move,"listen");
      assert.deepEqual(follow.used,[]);
      assert.ok(!follow.messages[0].content.includes(plan));
      if(ephemeral) assert.equal(follow.turn.inner,undefined);
    }
  }
  assert.equal(embedded,0);
  const handedBack=await prepareCompanionVoice(db,scope,{...input,message:"说完了，我们一起写那场婚礼吧"});
  assert.equal(handedBack.turn.listening,undefined);
  assert.equal(handedBack.turn.decision?.action.move,"create");
  assert.equal(handedBack.used[0]?.quote,plan);
});
