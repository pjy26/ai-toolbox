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
    older:[] as ReturnType<typeof row>[],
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
      if (q.get("id")?.startsWith("in.")) {
        const ids = q.get("id")!.slice(4,-1).split(",");
        return Response.json((state.exclude ? state.older : [...state.older,state.source]).filter(r=>ids.includes(r.id)));
      }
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

test("Reviewed revisions round-trip as bounded pointers. Old quotes are inspector-only and transfers vanish on removal",async()=>{
  const {db,state} = mockDb();
  const initialUser = "训练营应该让家长直接报名吗？";
  const original = "我觉得可以，省得错过报名时间。";
  const topic = "训练营";
  const reason = "孩子从没答应过";
  const message = "可是"+reason+"。";
  const current = "我改主意了，还是先问问他。";
  const principle = "替别人做选择之前，先确认他愿不愿意";
  const answer = current+principle+"。";
  const client = (item:object) => () => ({chat:{completions:{create:async (req:any)=>{
    assert.match(req.messages[0].content,/counterexample/);
    const input = JSON.parse(req.messages[1].content);
    if (input.reply === answer) {
      assert.equal(input.old[0]?.quote,original);
      assert.equal(input.old[0]?.number,1);
    }
    return {choices:[{finish_reason:"stop",message:{content:JSON.stringify({items:[item]})}}]};
  }}}}) as unknown as OpenAI;
  state.source = row(scope.turnId,scope.messageId,initialUser,original);
  const initial = await prepareCompanionVoice(db,scope,{...options,message:initialUser});
  await saveCompanionVoice(db,scope,initial,original,undefined,client({kind:"view",topic,quote:original}));

  const next = {...scope,turnId:"turn-2",messageId:"msg-2"};
  const history:ChatMessage[] = [{role:"user",content:initialUser,id:scope.messageId},{role:"assistant",content:original}];
  const prepared = await prepareCompanionVoice(db,next,{...options,message,history,liveState:state.live});
  assert.equal(prepared.used[0]?.topic,topic);
  state.older.push(state.source);
  state.source = row(next.turnId,next.messageId,message,answer);
  await saveCompanionVoice(db,next,prepared,answer,undefined,client({
    kind:"view",topic,quote:current,prior:1,reason,basis:"fact",criterion:"choice",principle,
  }));
  const list = () => listCompanionVoiceEntries(db,scope);
  const refs = state.live.amara_v1.refs;
  assert.equal(refs.length,1);
  assert.equal(refs[0].source,next.turnId);
  assert.doesNotMatch(JSON.stringify(state.live),/训练营|愿不愿意|先问问|孩子|省得/);
  const [item] = await list();
  assert.equal(item.previous,original);
  assert.equal(item.topic,topic);
  assert.equal(item.quote,current);
  assert.equal(item.reason,reason);
  assert.equal(item.by,"user");
  assert.equal(item.principle,principle);
  const direct = await prepareCompanionVoice(db,next,{...options,message:"训练营呢？",liveState:state.live});
  assert.equal(direct.used[0]?.basis,"fact");
  assert.ok(direct.messages[0].content.includes(current));
  assert.ok(!JSON.stringify(direct.messages).includes(original));
  const input = {...options,message:"父母该替她决定专业吗？",liveState:state.live};
  const transfer = await prepareCompanionVoice(db,next,input);
  assert.equal(transfer.turn.analogy,item.id);
  assert.ok(transfer.messages[0].content.includes(principle));
  assert.doesNotMatch(transfer.messages[0].content,/先问问|省得|答应过|训练营/);
  for (const excluded of [{ephemeral:true},{enabled:false}]) {
    assert.equal((await prepareCompanionVoice(db,next,{...input,...excluded})).turn.analogy,undefined);
  }
  assert.equal((await prepareCompanionVoice(db,{...next,sessionId:"qq"},input)).turn.analogy,undefined);
  state.older[0].answer.session_id="other";
  const [detached] = await list();
  assert.equal(detached.previous,undefined);
  assert.notEqual(detached.topic,topic);
  state.older[0].answer.session_id="web";
  state.exclude=true;
  assert.deepEqual(await list(),[]);
  assert.equal((await prepareCompanionVoice(db,next,input)).turn.analogy,undefined);
  state.exclude=false;
  state.busy=true;
  assert.ok((await deleteCompanionVoiceEntry(db,{...scope,entryId:item.id})).ok);
  assert.deepEqual(await list(),[]);
  assert.equal((await prepareCompanionVoice(db,next,{...input,liveState:state.live})).turn.analogy,undefined);
});

test("A delayed revision cannot bring back a concurrently deleted view",async()=>{
  const {db,state} = mockDb();
  const initial = await prepareCompanionVoice(db,scope,options);
  await saveCompanionVoice(db,scope,initial,reply,undefined,makeClient);
  const next = {...scope,turnId:"turn-2",messageId:"msg-2"};
  const message = "结局里她尊重了他的选择。";
  const prepared = await prepareCompanionVoice(db,next,{...options,message,liveState:state.live});
  const prior = prepared.used[0].id;
  state.older.push(state.source);
  const answer = "那我改主意了，结局可以和好。";
  state.source = row(next.turnId,next.messageId,message,answer);
  await saveCompanionVoice(db,next,prepared,answer,async()=>{
    assert.ok((await deleteCompanionVoiceEntry(db,{...scope,entryId:prior})).ok);
    return [{id:"late",kind:"view",topic:"结局",quote:answer,prior,reason:"她尊重了他的选择",
      by:"user",basis:"fact",criterion:"choice"}];
  },makeClient);
  assert.equal((await listCompanionVoiceEntries(db,scope)).some(e=>e.kind==="view"),false);
  assert.doesNotMatch(JSON.stringify(state.live.amara_v1.refs),/late|choice/);
});

test("Updated shared facts replace stale pointers and inherit the original topic safely", async () => {
  const { db, state } = mockDb();
  const firstUser = "邻居小林是我姐的男朋友，刚搬来不久。";
  const firstReply = "那挺巧的，离得这么近。";
  state.source = row(scope.turnId, scope.messageId, firstUser, firstReply);
  const first = await prepareCompanionVoice(db, scope, { ...options, message: firstUser });
  const initialClient = () => ({
    chat: {
      completions: {
        create: async () => ({
          choices: [{
            finish_reason: "stop",
            message: {
              content: JSON.stringify({
                items: [{ kind: "shared", topic: "邻居小林", quote: "邻居小林是我姐的男朋友", speaker: "user" }],
              }),
            },
          }],
        }),
      },
    },
  }) as unknown as OpenAI;
  await saveCompanionVoice(db, scope, first, firstReply, undefined, initialClient);
  assert.equal(state.live.amara_v1.refs.length, 1);

  const next = { ...scope, turnId: "turn-2", messageId: "msg-2" };
  const updateUser = "对了，邻居小林现在变成前男友了，上个月分了。";
  const updateReply = "行，我记成前男友了。";
  const second = await prepareCompanionVoice(db, next, {
    ...options,
    message: "是前男友了，上个月刚分。",
    liveState: state.live,
    embedBatch: async (texts) => texts.map(() => [1, 0]),
  });
  assert.equal(second.used.length, 1);
  // Test inherited topic when the updated turn omits "邻居小林".
  state.older.push(state.source);
  state.source = row(next.turnId, next.messageId, "是前男友了，上个月刚分。", updateReply);
  const updateClient = () => ({
    chat: {
      completions: {
        create: async () => ({
          choices: [{
            finish_reason: "stop",
            message: {
              content: JSON.stringify({
                items: [{ kind: "shared", topic: "邻居小林", quote: "是前男友了，上个月刚分", speaker: "user", prior: 1 }],
              }),
            },
          }],
        }),
      },
    },
  }) as unknown as OpenAI;
  await saveCompanionVoice(db, next, second, updateReply, undefined, updateClient);
  assert.equal(state.live.amara_v1.refs.length, 1);
  assert.doesNotMatch(JSON.stringify(state.live), /前男友|邻居小林/);
  const [updated] = await listCompanionVoiceEntries(db, scope);
  assert.equal(updated.kind, "shared");
  assert.equal(updated.topic, "邻居小林");
  assert.equal(updated.quote, "是前男友了，上个月刚分");

  // If the earlier turn disappears later, the replacement still resolves cleanly using its own span.
  state.older[0].question.session_id = "other";
  const [fallback] = await listCompanionVoiceEntries(db, scope);
  assert.equal(fallback.quote, "是前男友了，上个月刚分");
  assert.equal(fallback.topic, "是前男友了，上个月刚分");

  // Also verify verbatim new topic replaces topic directly when present.
  state.older[0].question.session_id = "web";
  const third = await prepareCompanionVoice(db, { ...scope, turnId: "turn-3", messageId: "msg-3" }, {
    ...options,
    message: updateUser,
    liveState: state.live,
  });
  assert.equal(third.used[0]?.id, updated.id);
});
