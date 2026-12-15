import test from "node:test";
import assert from "node:assert/strict";
import { decideMamo, formatMamoText, mamoActionForReply } from "../lib/mamo-policy";
import { buildCompanionMessages, type CompanionRow } from "../lib/companion-context";
import { createCompanionStream } from "../lib/companion-stream";
import { readSavedReply } from "../lib/chat-reply";
import { recoverPersistedReply } from "../lib/chat-recovery";
import { loadMamoContext, mamoPresentations } from "../lib/mamo-memory";
import { KNAPP_COMING_APART_STAGES } from "../lib/knapp-relationship";
import type { MamoContext, MamoPresentation } from "../lib/pet";

type Input = Parameters<typeof decideMamo>[0];
const state: MamoContext = { pet:null, met:false, declined:false, invited:false, invite_turn_id:null, memories:null };
const adopted: MamoContext = {
  ...state, met:true, invited:true,
  pet:{ name:"糯米", adoption_turn_id:"a", adopted_at:"2026-12-14T00:00:00Z", adopted_on:"2026-12-14", show_in_chronicles:true },
  memories:{ "mamo.identity":"2026-12-14 在应用里共同领养小象 Mamo，昵称是「糯米」。", "mamo.play":"昨天摸了小象的耳朵" },
};
function decide(message: string, options: Partial<Input> = {}) {
  return decideMamo({ message, state, history:[], stage:"intensifying", locale:"zh", memoryEnabled:true,
    crisisMode:false, distressMode:false, ungroundedBeliefMode:false, ephemeralMode:false,
    sessionRestCue:false, ...options });
}

test("Mamo · stage is an eligibility check, never a countdown", () => {
  assert.equal(decide("今天睡了个午觉", {stage:"initiating"}).mode,"quiet");
  const mystery = decide("你们的小象是谁呀？", {stage:"initiating"});
  assert.equal(mystery.mode,"mystery");
  assert.doesNotMatch(formatMamoText("那是 Mamo！",mystery,"zh"), /Mamo/);
  const intro = decide("今天午睡了三个小时，好满足", {stage:"experimenting"});
  assert.equal(intro.mode,"introduce");
  assert.equal(mamoActionForReply(intro,"睡饱就好。"),undefined);
  assert.equal(mamoActionForReply(intro,"你跟小象 Mamo 挺像。"),"meet");
  assert.equal(decide("今天午睡了三个小时", {stage:"experimenting",state:{...state,met:true}}).mode,"quiet");
  assert.equal(decide("我想养这只小象", {stage:"experimenting"}).mode,"respond");
  assert.equal(decide("小象去哪了？").mode,"respond");
  assert.equal(decide("我好喜欢小象！").mode,"invite");
  assert.equal(decide("它太可爱了！",{history:[{role:"assistant",content:"Mamo 又睡着啦。"}]}).mode,"invite");
  assert.equal(decide("今天阳光真好",{stage:"bonding"}).mode,"quiet");
  for (const stage of KNAPP_COMING_APART_STAGES) {
    assert.equal(decide("我好喜欢小象！",{stage}).mode,"respond");
    assert.equal(decide("我好喜欢小象！",{stage,state:adopted}).action,undefined);
  }
});

test("Mamo · distress overrides interest across turns, greetings, requests and ephemeral scope", () => {
  for (const message of ["今天刚失恋，好喜欢小象","我面试没过，但 Mamo 太可爱了","今天很低落，我想养小象",
    "分手了，我想领养 Mamo","我有点不开心，小象真可爱","我被辞退了，好喜欢小象",
    "I lost my job but I love Mamo","I feel down, can we adopt Mamo?","我刚刚被甩了，能领养小象吗"]) {
    const d = decide(message);
    assert.equal(d.mode,"respond",message);
    assert.equal(d.action,undefined);
    assert.doesNotMatch(formatMamoText("我听到了。我们一起养它吧？",d,"zh"),/养它/);
    assert.equal(decide(message,{state:adopted}).action,undefined);
  }
  const hurting = decide("我今天刚失恋");
  assert.equal(formatMamoText("我在听。要不，我们一起养它吧？",hurting,"zh"),"我在听。");
  const recent = [{role:"user",content:"今天分手了"},{role:"assistant",content:"我陪你。"}];
  assert.equal(decide("哈哈，小象好可爱",{history:recent}).mode,"respond");
  for (const key of ["ephemeralMode","crisisMode","distressMode","ungroundedBeliefMode","sessionRestCue","handoff"]) {
    assert.equal(decide("我喜欢小象",{[key]:true}).action,undefined,key);
  }
  assert.equal(decide("我喜欢小象",{valence:-0.64}).action,undefined);
  assert.notEqual(decide("今天有一些事我真的不知道怎么开口，Mamo 很可爱").mode,"invite");
  assert.notEqual(decide("还没决定要不要领养 Mamo").mode,"invite");
  assert.equal(decide("帮我写一个我喜欢小象的故事").action,undefined);
  assert.equal(decide("我喜欢小象",{state:null}).action,undefined);
});

test("Mamo · decline persists until an explicit request, including English", () => {
  const active = {...state,met:true,invited:true,invite_turn_id:"a"};
  const refused = {...active,declined:true,invite_turn_id:null};
  for (const text of ["不想养了","不了","以后再说","不想养小象","No thanks"]) {
    assert.equal(decide(text,{state:active}).action,"decline",text);
  }
  assert.equal(decide("Mamo 真可爱",{state:refused}).mode,"respond");
  assert.equal(decide("我想领养那只小象了",{state:refused}).action,"reopen");
  assert.equal(decide("能不能领养小象？",{state:refused}).action,"reopen");
  assert.equal(decide("要不要一起领养小象？",{state:refused}).action,"reopen");
  assert.notEqual(decide("动物园的小象好可爱").mode,"invite");
  assert.notEqual(decide("我听说小象能领养，真的吗？",{state:refused}).mode,"invite");
  assert.equal(decide("Can we adopt Mamo?",{state:refused,locale:"en"}).action,"reopen");
  assert.equal(decide("我不喜欢这只小象").action,"decline");
  assert.equal(decide("换个话题",{state:active}).action,"close");
  assert.equal(decide("今天好喜欢小象",{state:active}).mode,"respond");
});

test("Mamo · navigation answers use pet state, even after an evasive reply or misspelling", () => {
  const history = [{role:"user", content:"memo在哪呢"}, {role:"assistant", content:"你是想它了，还是没找到？"}];
  const first = decide("memo在哪呢", {stage:"initiating", state:adopted});
  assert.match(first.locationReply!, /小象的话.*返回.*宠物.*更多/);
  const second = decide("在哪", {history, state:adopted});
  assert.match(second.locationReply!, /左上角.*更多.*宠物/);
  assert.notEqual(first.locationReply, second.locationReply);
  for (const message of ["小象去哪了？", "Mamo 在哪儿呀", "在哪能找到小象", "糯米在哪"]) {
    assert.match(decide(message, {state:adopted}).locationReply!, /宠物/, message);
  }
  assert.match(decide("Where is Mamo?", {locale:"en", state:adopted}).locationReply!, /More.*Pet/);
  assert.match(decide("Mamo在哪", {state:null}).locationReply!, /看不到领养状态/);
  for (const current of [state, {...state, declined:true}, {...state, invite_turn_id:"invite"}]) {
    const answer = decide("在哪", {history, state:current});
    assert.equal(answer.action, current.invite_turn_id ? "close" : undefined);
    assert.match(answer.locationReply!, /领养后/);
    const initial = decide("memo在哪呢", {state:current});
    assert.match(formatMamoText(initial.locationReply!, initial, "zh"), /宠物/);
    assert.match(formatMamoText("就在你旁边。", answer, "zh"), /领养后/);
    assert.doesNotMatch(answer.locationReply!, /旁边|想它|取名卡|一起养/);
  }
});

test("Mamo · ordinary notes, new subjects, privacy and urgent turns don't inherit a pet query", () => {
  for (const message of ["memo文件在哪", "备忘录里的 memo 在哪", "where is my memo?", "动物园的小象在哪", "memo很好看"]) {
    assert.equal(decide(message).locationReply, undefined, message);
  }
  const previous = {role:"user", content:"小象在哪"};
  const last = {role:"assistant", content:"想它了？"};
  assert.equal(decide("在哪", {history:[{...previous, created_at:"2020-01-01T00:00:00Z"}, last]}).locationReply, undefined);
  assert.equal(decide("在哪", {history:[previous, last, {role:"user", content:"我的手机"}, last]}).locationReply, undefined);
  for (const overrides of [{crisisMode:true}, {ungroundedBeliefMode:true}, {handoff:true}]) {
    assert.equal(decide("Mamo在哪", overrides).locationReply, undefined);
  }
  assert.equal(decide("糯米在哪", {state:adopted, memoryEnabled:false}).locationReply, undefined);
  assert.equal(decide("糯米在哪", {state:{...adopted, memories:null}}).locationReply, undefined);
  assert.equal(decide("糯米在哪", {state:adopted, ephemeralMode:true}).locationReply, undefined);
  assert.equal(decide("Mamo在哪", {state:adopted, ephemeralMode:true}).action, undefined);
});

test("Mamo · no changes to ordinary copy, no silent character dialogue, invite or raw tags escaping", () => {
  const regular = decide("今天有点累");
  const ordinary = "Here is a note. Follow me.\n\n`x = 2`";
  assert.equal(formatMamoText(ordinary, regular,"en"), ordinary);
  assert.equal(formatMamoText("好呀。[[MAMO:nap]]<mamo:pat>",regular,"zh"),"好呀。");
  assert.doesNotMatch(formatMamoText("Mamo：我也想说话！",regular,"zh"), /想说话/);
  const d=decide("我喜欢这只小象");
  const text=formatMamoText("我也觉得。我们一起养它吧？",d,"zh");
  assert.equal((text.match(/养它/g)||[]).length,1);
  assert.equal(mamoActionForReply(d,text),"invite");
});

test("Mamo · turn state and pet memory stay after identical static prefix", () => {
  const companion: CompanionRow = {id:"c",user_id:"u",relationship_type:"lover",gender:null,companion_name:"Amara",
    user_nickname:null,persona:"gentle",relationship_stage:5};
  const messages=(instruction:string)=>buildCompanionMessages({companion, userGender:"",profileText:"",memText:"",
    eventsText:"",vetoText:"",freshEmotionState:null,freshLiveState:null,dbHistory:[],clientHistory:[],
    message:"小象叫什么？",locale:"zh",timezone:"Asia/Shanghai",mamoInstruction:instruction});
  const before=messages(decide("小象叫什么？").instruction);
  const after=messages(decide("小象叫什么？",{state:adopted}).instruction);
  assert.deepEqual(before[0],after[0]);
  assert.match(String(after[0].content),/Mamo/);
  assert.doesNotMatch(String(after[0].content),/糯米|2026-12-14/);
  assert.match(String(after.at(-2)?.content),/糯米/);
  assert.match(String(after.at(-2)?.content),/2026-12-14/);
  assert.match(String(after.at(-2)?.content),/耳朵/);
  assert.doesNotMatch(decide("小象叫什么？",{state:adopted,memoryEnabled:false}).instruction,/糯米|耳朵/);
  assert.equal(decide("摸摸糯米的耳朵",{state:adopted}).action,"pat");
  assert.equal(decide("糯米睡着了",{state:adopted}).action,"nap");
  assert.equal(decide("晚安",{state:adopted}).action,"nap");
  assert.doesNotMatch(decide("小象叫什么？",{state:{...adopted,memories:null}}).instruction,/糯米/);
  const recall = decide("记得那只小象吗？",{state:adopted});
  assert.equal(formatMamoText("我们一起领养的糯米呀。",recall,"zh"),"我们一起领养的糯米呀。");
});

test("Mamo · reviewed SSE, fragmented bytes, recovery and unavailable storage",async () => {
  const event: MamoPresentation = { turnId:"turn",effect:"nap" };
  const d = decide("糯米睡着了",{state:adopted});
  const stream = createCompanionStream({
    requestId:"mamo",locale:"zh",heartbeatIntervalMs:0,
    generate:async()=>({text:"它睡得正香。<mamo:nap>",attempts:1,durationMs:5,firstTokenMs:2,
      thinkingMode:"disabled",fallbackUsed:false,finishReason:"stop",sawReasoning:false,usage:null}),
    formatReply:raw=>formatMamoText(raw,d,"zh"),
    review:async text=>{ assert.equal(text,"它睡得正香。"); return {status:"allowed",verdict:null} as any; },
    onPersist:async text=>{assert.equal(text,"它睡得正香。"); return event;},
  });
  const bytes = await new Response(stream).arrayBuffer();
  const response = () => new Response(new ReadableStream({start(controller){
    for (const byte of new Uint8Array(bytes)) controller.enqueue(Uint8Array.of(byte));
    controller.close();
  }}));
  const events: MamoPresentation[]=[];
  const reply=await readSavedReply(response(),"oops",undefined,e=>events.push(e));
  assert.equal(reply,"它睡得正香。");
  assert.deepEqual(events,[event]);
  const recovered=await recoverPersistedReply({fetchImpl:async()=>response(),requestPayload:"same",networkError:"x",
    isCancelled:()=>false,sleep:async()=>{}});
  assert.deepEqual(recovered?.mamo,event);
  assert.equal(await loadMamoContext({},"u","c"),null);
  assert.equal((await mamoPresentations({},"u","c",["id"])).size,0);
});
