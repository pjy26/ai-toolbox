import assert from "node:assert/strict";
import test from "node:test";
import type OpenAI from "openai";
import { advanceShelf } from "../lib/amara-projects";
import { craftForWriting, selectWritingMaterial, writingDirection, writingIssue } from "../lib/amara-writing";
import { generateDream, prepareDreamWriting, type DreamGenerationInput } from "../lib/dream";
import { generateLetter, prepareLetterWriting, LETTER_PROMPT_VERSION, type LetterGenerationInput } from "../lib/letter-generation";

const now = Date.UTC(2026,11,21,11,37);
function message(id:string,content:string,role:"user"|"assistant"="user") {
  return {id,role,content,created_at:new Date(now).toISOString()};
}
const main=message("bus","晚上站台就我一个人。司机特意把车门停在我面前，刚好一步就能上车。");
const messages=[
  message("coffee","午饭吃的是三明治。"),message("noise","我替你想了一个生日惊喜。","assistant"),
  main,message("filler","好的。"),message("private","别再提这件事，我把旧相片放进了柜子里。"),
];
const common={
  companionName:"Amara",userNickname:null,persona:"quiet" as const,relationshipType:"lover",relationshipStage:30,
  locale:"zh" as const, timezone:"Asia/Shanghai", messages,
  memories:[{id:"old",text:"以前爱收藏车票。"}],
  events:[{id:"unrelated",text:"上次玩过拼图。"}],
  craft:{technique:"last_action" as const,compact:true,variation:2},
};
const letter:LetterGenerationInput={...common,milestoneKey:"getting-acquainted"};
const dream:DreamGenerationInput={...common,localDate:"2026-12-21"};
const sources={source_message_ids:["bus"],source_memory_ids:[],source_event_ids:[]};
const note={title:"一步",content:"我喜欢那个司机。\n\n我平时对体贴有点挑剔。有人替我做了件事，还要站在旁边等我发现，我就得赶快找一句分量刚好的谢谢。\n\n他倒好。把车往前多开了那么一点，开门，连看起来都像是顺路。",...sources};
const vision={title:"靠站",content:"车门一开，你坐在站台的长椅上。车开了半个钟头，到下一站，还是你。\n\n第三次，你往旁边挪了一点。我就下去了。\n\n司机关上门，整条街跟着车开走了。只剩我们坐在长椅上，脚底下一排白色的虚线还在往后跑。",...sources};

function fake(...outputs:unknown[]){
  const sent:Array<{messages:Array<{role:string;content:string}>}>=[];
  const client={chat:{completions:{create:async(req:any)=>{
    sent.push(req);
    const value=outputs[sent.length-1];
    if (value===undefined) throw Error("Unexpected provider attempt");
    return {choices:[{finish_reason:"stop",message:{content:value===null?"":JSON.stringify(value)}}]};
  }}}} as unknown as OpenAI;
  return {client,sent,payload:()=>JSON.parse(sent[0].messages[1].content)};
}

test("One shared moment yields a personal letter and a different fictional constraint, without transcript stuffing",async()=>{
  assert.equal(LETTER_PROMPT_VERSION,"letter-v3");
  const a=fake({...note,written_setting:"我正在上海街角喝茶"});
  const b=fake({...vision,next_day_hook:"你觉得这个梦是什么意思？",subconscious_shift:"用户需要陪伴"});
  const result=await generateLetter(letter,a.client);
  const night=await generateDream(dream,b.client);
  assert.equal(result.letter.content,note.content);
  assert.equal(result.letter.written_setting,null);
  assert.equal(night.dream.content,vision.content);
  assert.equal(night.dream.next_day_hook,null);
  assert.equal(night.dream.subconscious_shift,null);
  for(const provider of [a,b]){
    assert.equal(provider.sent.length,1);
    assert.deepEqual(provider.payload().messages,[main]);
    assert.deepEqual(provider.payload().events,[]);
    assert.deepEqual(provider.payload().memories,[]);
    assert.doesNotMatch(JSON.stringify(provider.sent),/三明治|相片|生日惊喜|收藏车票|拼图/);
  }
  assert.notEqual(a.payload().writing_direction,b.payload().writing_direction);
  assert.match(b.payload().writing_direction,/一伸手的距离/);
});

test("Only the active craft and editing preference leave the public shelf",()=>{
  const s=advanceShelf(undefined,now);
  const original=JSON.stringify(s);
  const craft=craftForWriting(s,now);
  const payload=prepareDreamWriting({...dream,craft})!;
  assert.ok(!JSON.stringify(payload).includes(s.current.pages[0].draft));
  assert.equal(JSON.stringify(s),original);
  assert.match(writingDirection("dream",{...craft,technique:"sound"},"abc",false),/single sound/);
  assert.notEqual(writingDirection("letter",{...craft,technique:"sound"},"abc",true),
    writingDirection("letter",{...craft,technique:"gesture"},"abc",true));
  assert.deepEqual(craftForWriting(undefined,now),craftForWriting(undefined,now));
});

test("Rank only eligible user material, avoid recent sources, and use a single connected echo at most",()=>{
  const next=message("light","我把那盏台灯修好了，灯罩上有两个小小的手印。");
  const picked=selectWritingMaterial({kind:"letter",messages:[...messages,next],previous:[{...note,source_message_ids:["bus"]}],
    memories:[{id:"good",text:"老台灯一直没舍得扔。"},{id:"other",text:"后来回了家。"}],
    events:[{id:"event",text:"一起画过台灯。"}]});
  assert.equal(picked.messages[0].id,"light");
  assert.equal(picked.memories.length+picked.events.length,1);
  const hidden=message("private","不想再提那张旧车票。");
  const diary=message("daily","早上喝了咖啡。下午开会。晚上司机把车门停在我面前。然后回家了。");
  assert.equal(prepareLetterWriting({...letter,messages:[diary]})!.messages[0].content,"晚上司机把车门停在我面前。");
  assert.equal(prepareDreamWriting({...dream,messages:[messages[1],messages[3],hidden]}),undefined);
  assert.equal(prepareLetterWriting({...letter,messages:[hidden]}),undefined);
  assert.equal(prepareLetterWriting({...letter,urgentReason:"overnight_distress",
    messages:[message("tired","我这几天很焦虑，睡得特别少。"),main]})!.messages[0].id,"tired");
  const past = [{title:"前夜",emotional_theme:"安静",local_date:"2026-12-20",content_excerpt:"不要把前夜的故事再送进模型",key_symbols:["电梯"]}];
  const planned=prepareDreamWriting({...dream,recentDreams:past})!;
  assert.deepEqual(planned.avoid_symbols,["电梯"]);
  assert.doesNotMatch(JSON.stringify(planned),/前夜/);
});

test("Reply, capsule and sealed letters stay with the requested subject and avoid unrelated chats",async()=>{
  for(const extra of [
    {letterKind:"reply" as const,userReplyContext:{userReply:"你也喜欢素描吗",parentContent:"关于画画",parentTitle:"铅笔"}},
    {letterKind:"open_when" as const,openWhenLabel:"在面试前拆开"},
    {letterKind:"time_capsule" as const,capsuleNote:"写给第一次登山的我"},
  ]){
    const mock=fake({...note,source_message_ids:[]});
    await generateLetter({...letter,...extra},mock.client);
    assert.deepEqual(mock.payload().messages,[]);
    assert.deepEqual(mock.payload().memories,[]);
    assert.doesNotMatch(JSON.stringify(mock.sent),/司机|站台/);
    assert.match(JSON.stringify(mock.payload()),/素描|面试|登山/);
  }
});

test("An actual recap gets one revision. Invalid citations, a second bad draft or repeated text cannot publish",async()=>{
  const recap={...note,content:"上午你说工作很忙，中午你说午饭吃了三明治，下午你又提到会议的事情，晚上我们聊了回家路上的公交车。今天真是充实的一天。"};
  const mock=fake(recap,note);
  assert.deepEqual((await generateLetter(letter,mock.client)).letter.content,note.content);
  assert.equal(mock.sent.length,2);
  assert.equal(mock.sent[0].messages.length,2);
  assert.match(mock.sent[1].messages.at(-1)!.content,/recap/);
  const twice=fake(recap,recap);
  await assert.rejects(generateDream(dream,twice.client),/review failed/);
  assert.equal(twice.sent.length,2);
  const stale=fake({...vision,source_message_ids:["coffee"]});
  await assert.rejects(generateDream(dream,stale.client),/unapproved/);
  assert.equal(stale.sent.length,1);
  const bad=fake({...note,source_memory_ids:["old"]});
  await assert.rejects(generateLetter(letter,bad.client),/unapproved/);
  const empty=fake(null,recap);
  await assert.rejects(generateDream(dream,empty.client),/review failed/);
  assert.equal(empty.sent.length,2);
  assert.equal(writingIssue("dream",{...vision,title:"不一样的名字"},[vision]),"repeat");
  assert.equal(writingIssue("letter",note,[],note.content),"copied");
  assert.equal(writingIssue("letter",{...note,content:note.content+"你觉得呢？"},[]),"explained_ending");
  assert.equal(writingIssue("letter",{title:"One",content:"First you said this. Then you mentioned that. Finally you told me something else."},[]),"recap");
  assert.equal(writingIssue("dream",{title:"叶子",content:"醒来才发现，手还举着。"},[]),undefined);
});
