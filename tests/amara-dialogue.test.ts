import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type OpenAI from "openai";
import { createLab } from "../scripts/amara-lab";
import { finishDialogue } from "../lib/amara-dialogue";
import { limitQuestions, questionDistance } from "../lib/amara-questions";
import { firstProfile, newLab, prepareLabTurn, prepareVoiceTurn } from "../lib/amara-lab";
import { prepareCompanionVoice } from "../lib/companion-voice";
import { homeCopy } from "../lib/home-copy";

const assistant = (content:string) => ({role:"assistant" as const,content});
const previous = "下班后最喜欢去哪儿？";
const history = [assistant(previous)];
function plan(user:string, prior=history, locale:"zh"|"en"="zh") {
  return prepareVoiceTurn({user,locale,history:prior,memory:{entries:[],invited:[],focus:[]}});
}

test("Conversation preserves a reaction, a check-in or a playful offer without turning it into an interview",()=>{
  for (const [user,reply] of [
    ["就你会偷懒。","我这也算偷懒？"],
    ["我今天累得不行。","怎么了？"],
    ["脚踝磕了一下。","是不是很疼？"],
    ["你是不是在躲我？","？我刚刚还在夸你呢"],
    ["这俩明明一样。","这能一样吗"],
    ["我自己去吹风了。","要我陪你去吗？"],
    ["我起来了。","要喝水吗，还是先休息？"],
  ]) {
    const {turn,messages}=plan(user,[]);
    assert.equal(finishDialogue(reply,turn,"zh"),reply);
    assert.doesNotMatch(messages[0].content,/停在陈述上|不提问/);
  }
  assert.equal(finishDialogue("You okay?",plan("What a day.",[],"en").turn,"en"),"You okay?");
  const answer=plan("你觉得这两张画有什么区别？").turn;
  assert.equal(finishDialogue("这也能混在一起吗？左边那张画的是海。",answer,"zh"),"这也能混在一起吗？左边那张画的是海。");
  const fresh=plan("今天去看展了。",[]).turn;
  assert.equal(finishDialogue("好看吗？哪个展厅？拍照了吗？",fresh,"zh"),"好看吗？");
  assert.equal(finishDialogue("我喜欢这张。你呢？",fresh,"zh"),"我喜欢这张。");
  assert.equal(finishDialogue("我喜欢这张。说说你的理由。",fresh,"zh"),"我喜欢这张。");
  assert.equal(finishDialogue("我喜欢这张。我猜你其实不满意，对吧？",fresh,"zh"),"我喜欢这张。");
  assert.equal(finishDialogue("？后来呢？我选左边。",fresh,"zh"),"我选左边。");
});

test("Both branches of each public chat example survive the same turn pipeline in both languages",()=>{
  for (const locale of ["zh","en"] as const) {
    for (const {opening,answer,replies} of homeCopy[locale].scenes) {
      const first=plan(opening,[],locale);
      const shown=finishDialogue(answer,first.turn,locale);
      assert.equal(shown,answer);
      const prior=[{role:"user" as const,content:opening},assistant(shown)];
      for (const [user,reply] of replies) {
        const next=prepareVoiceTurn({user,history:prior,locale,memory:{entries:[],invited:[],focus:[]}});
        assert.equal(finishDialogue(reply,next.turn,locale),reply);
      }
    }
  }
});

test("A conversational question never overrides a pause, active refusal or a recent follow-up",()=>{
  const check="拍下来了吗？";
  for (const user of ["我还没讲完","先别问了","我不想说","我想跟你分享个事","还行"]) {
    assert.equal(finishDialogue("好，我陪着你。"+check,plan(user,[]).turn,"zh"),"好，我陪着你。");
  }
  const history=[{role:"user" as const,content:"先别问我问题。"},assistant("好。")];
  const next=prepareVoiceTurn({user:"露台的猫睡着了。",history,locale:"zh",memory:null});
  assert.equal(finishDialogue("睡得真香。"+check,next.turn,"zh"),"睡得真香。");
  assert.equal(finishDialogue("公园也不错。你后来去了哪？",plan("去了公园").turn,"zh"),"公园也不错。");
  assert.equal(finishDialogue("Sounds nice. Where did you go?",plan("Outside.",[assistant("How was your day?")],"en").turn,"en"),"Sounds nice.");
  const invite="现在你问我一个问题吧";
  const asking=prepareVoiceTurn({user:invite,history,locale:"zh",memory:null});
  assert.equal(finishDialogue(check+"好看吗？",asking.turn,"zh"),check);
  const resumed=prepareVoiceTurn({user:"去看猫了。",history:[...history,{role:"user",content:invite},assistant(check)],locale:"zh",memory:null});
  assert.equal(resumed.turn.dialogue?.quiet,false);
});

test("A real question rests for three replies without relying on saved memory or private state",()=>{
  for(const text of [previous,"然后呢","方便展开说说吗","你最喜欢什么","跟我讲讲吧","What happened next?"]) {
    assert.equal(questionDistance([assistant(text)]),1,text);
  }
  for(const text of ["她那句“还去吗？”把我逗笑了。","我也会选蓝色。","你想不想说都可以。","链接是 https://test.invalid/?id=1"]) {
    assert.equal(questionDistance([assistant(text)]),0,text);
  }
  assert.equal(plan("你好",[]).turn.dialogue?.style,"open");
  for (let n=0;n<=3;n++) {
    const prior = [...history,...Array.from({length:n},()=>assistant("挺好。"))];
    const p=plan("你好",prior);
    assert.equal(p.turn.dialogue?.recent,n===3 ? 0 : n+1);
    assert.equal(finishDialogue("嗨。出门了吗？",p.turn,"zh"),n===3 ? "嗨。出门了吗？" : "嗨。");
  }
  assert.equal(plan("一个人去江边").turn.dialogue?.style,"detail");
  assert.equal(plan("喜欢是喜欢，不过有点失望。").turn.dialogue?.style,"contrast");
  assert.equal(plan("你觉得呢？").turn.dialogue?.style,"answer");
  const reset = newLab();
  const first = prepareLabTurn(reset,"你好").turn;
  first.reply = previous;
  reset.turns.push(first);
  assert.equal(prepareLabTurn(reset,"江边").turn.dialogue?.recent,1);
  reset.session++;
  assert.equal(prepareLabTurn(reset,"江边").turn.dialogue?.recent,0);
});

test("Use a grounded preference sparingly and keep the other person's account in focus",()=>{
  const {turn,messages}=plan("我喜欢阴天，尤其是快到傍晚的时候。");
  assert.equal(turn.dialogue?.style,"taste");
  assert.ok(firstProfile.interests.includes(turn.dialogue!.taste!));
  assert.match(messages[0].content,/刚才已经问过/);
  const [start,length]=turn.dialogue!.detail!;
  assert.equal(turn.user.slice(start,start+length),"尤其是快到傍晚的时候");
  assert.equal(plan("我喜欢阴天",[assistant("我喜欢秋天。你呢？")]).turn.dialogue?.style,"detail");
  assert.notEqual(plan("我今天在上海分手了").turn.dialogue?.style,"taste");
  const talk=plan("我分几段讲，先听我说完。上海那天是阴天。");
  assert.equal(talk.turn.dialogue?.style,"listen");
  assert.doesNotMatch(talk.messages[0].content,/相近点|个人作品存档/);
  assert.equal(finishDialogue("那天的天色你还记得。你后来怎么了？",talk.turn,"zh"),"那天的天色你还记得。");
});

test("A short answer or refusal cannot bring back an unrelated thread or be taken as an invitation",()=>{
  const old={id:"plan",kind:"plan" as const,topic:"阴天",quote:"我想聊聊阴天小册。"};
  const memory={entries:[old],focus:[old.id],invited:[]};
  for(const user of ["嗯","还行吧","不知道","我不太想说","别追问了","你问我这个干嘛","I would rather not say"]){
    const p=prepareVoiceTurn({user,history,locale:"zh",memory});
    assert.equal(p.turn.dialogue?.style,"space",user);
    assert.deepEqual(p.used,[]);
    assert.deepEqual(p.turn.changes,[]);
    assert.doesNotMatch(p.messages[0].content,/阴天小册/);
    assert.equal(finishDialogue("好。能再说一点吗？",p.turn,"zh"),"好。");
  }
  const reply=prepareVoiceTurn({user:"在阴天。",history,locale:"zh",memory});
  assert.deepEqual(reply.used,[]);
  assert.doesNotMatch(reply.messages[0].content,/阴天小册/);
  const noAsk=prepareVoiceTurn({user:"你好",history:[{role:"user",content:"以后别问我问题。"},assistant("好。")],locale:"zh",memory});
  assert.notEqual(noAsk.turn.dialogue?.style,"open");
});

test("Keep whole reactions, remove direct, comma-joined and disguised probes, never turn a question into a fact",()=>{
  for (const [text,want] of [
    ["一个人吹吹风挺好的。为什么喜欢一个人？","一个人吹吹风挺好的。"],
    ["天还亮着，路灯已经开了。你呢？你什么时候最喜欢出去？","天还亮着，路灯已经开了。"],
    ["你把画挂在门口了，后来呢","你把画挂在门口了。"],
    ["你把画挂在门口了，那她看见了吗？","你把画挂在门口了。"],
    ["你留着那张票。我有点好奇你当时怎么想的。","你留着那张票。"],
    ["夜里确实安静。你愿意的话，可以跟我多说说。","夜里确实安静。"],
    ["你终于拿到了。展开说说呗。","你终于拿到了。"],
    ["你喜欢什么，为什么？",""],
    ["你其实最想要的是什么，能告诉我吗？",""],
    ["他那句「你也来吗？」挺突然的。你怎么说？","他那句「你也来吗？」挺突然的。"],
    ["好不容易等到这一天。你是怎么做到的","好不容易等到这一天。"],
    ["你愿意说多少都行。","你愿意说多少都行。"],
    ["你告诉我的那件事，我记得。","你告诉我的那件事，我记得。"],
    ["他没有解释为什么。","他没有解释为什么。"],
    ["你不知道怎么说也没关系。","你不知道怎么说也没关系。"],
    ["好。那我猜你肯定遇到了什么。","好。"],
    ["是想安静一下吧，还是最近发生了什么？",""],
    ["你没问她为什么，也没等她解释。","你没问她为什么，也没等她解释。"],
    ["你终于知道自己想要什么了。","你终于知道自己想要什么了。"],
  ])assert.equal(limitQuestions(text,0,"zh"),want,text);
  assert.equal(limitQuestions("I like that detail. Tell me more.",0,"en"),"I like that detail.");
  assert.equal(limitQuestions("It landed on your birthday, how did that feel?",0,"en"),"It landed on your birthday.");
  assert.equal(limitQuestions("A: `flag ? on : off`. What about you?",0,"en"),"A: `flag ? on : off`.");
});

test("One invitation allows one question. Preserve genuine tasks, ordinary answers and safety checks",()=>{
  const ask="喜欢什么颜色？为什么？跟童年有关系吗？";
  for (const text of ["你问我一个问题","那再问我一个问题吧","问吧","ask me something"]) {
    assert.equal(finishDialogue(ask,plan(text).turn,"zh"),"喜欢什么颜色？",text);
  }
  assert.equal(finishDialogue("你喜欢什么，为什么？",plan("你问我一个问题").turn,"zh"),"你喜欢什么？");
  assert.equal(finishDialogue("能贴一下代码吗？你学多久了？",plan("帮我检查代码",[]).turn,"zh"),"能贴一下代码吗？");
  assert.equal(finishDialogue("她那句“你来吗？”说得真轻。你回了什么？",plan("我还没讲完").turn,"zh"),"她那句“你来吗？”说得真轻。");
  for(const text of ["帮我写三个面试问题","请翻译“你呢？”","写一段对话","write three questions"]) {
    assert.equal(finishDialogue(ask,plan(text).turn,"zh"),ask,text);
  }
  assert.notEqual(plan("我今天写了几个面试题").turn.dialogue?.style,"content");
  assert.equal(finishDialogue("我觉得他很骄傲。你觉得呢？",plan("我说完了，你怎么看？").turn,"zh"),"我觉得他很骄傲。");
  const safety=plan("我不能保证安全");
  assert.equal(safety.turn.dialogue,undefined);
  assert.equal(finishDialogue("你现在安全吗？",safety.turn,"zh"),"你现在安全吗？");
});

test("Production web, QQ, memory-off and private turns share the pre-review guard",async()=>{
  const options={history,message:"江边。",locale:"zh" as const,liveState:{},ephemeral:false,enabled:true};
  for(const [sessionId,enabled,ephemeral] of [["web",true,false],["qq",true,false],["web",false,false],["qq",true,true]] as const){
    const {turn} = await prepareCompanionVoice({}, {userId:"u",companionId:"a",sessionId,turnId:"t",messageId:"m"},{...options,enabled,ephemeral});
    assert.equal(turn.dialogue?.recent,1);
    assert.equal(finishDialogue("江边确实安静。你常去吗？",turn,"zh"),"江边确实安静。");
    const fresh=await prepareCompanionVoice({}, {userId:"u",companionId:"a",sessionId,turnId:"t2",messageId:"m2"},
      {...options,history:[],message:"你还好意思说我。",enabled,ephemeral});
    assert.equal(finishDialogue("这也怪我？",fresh.turn,"zh"),"这也怪我？");
  }
});

test("Rehearsal is isolated; the trial sends, reviews, indexes and persists exactly the trimmed reply",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"amara-dialogue-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,"lab.json");
  const reviewed:string[]=[],indexed:string[]=[],streamed:string[]=[];
  let reply="",calls=0;
  const client=()=>({chat:{completions:{create:(req:any)=>{
    calls++;
    if(req.stream)return (async function*(){yield {choices:[{delta:{content:reply},finish_reason:"stop"}]};})();
    const request=req.messages[1].content;
    if(req.response_format)indexed.push(JSON.parse(request).reply);
    if(request.startsWith("Stage: output"))reviewed.push(request.split("Text:\n")[1]);
    return {choices:[{finish_reason:"stop",message:{content:req.response_format?'{"items":[]}':"ALLOW"}}]};
  }}}} as unknown as OpenAI);
  const lab=createLab(file,"local",client,"offline");
  const post=async(input:object):Promise<any>=>lab(input,new AbortController().signal,line=>streamed.push(line));
  let state=await post({action:"read"});
  const pre=await post({action:"dialogue",previous,message:"江边",candidate:"江边安静。为什么去江边？",revision:state.revision});
  assert.equal(pre.reply,"江边安静。");
  assert.equal(calls,0);
  assert.equal(existsSync(file),false);
  assert.deepEqual(await post({action:"read"}),state);
  for(const [message,draft] of [["你问我一个问题",previous],["去江边。","江边安静。为什么去江边？"],["我喜欢听风。","风声很轻。再跟我讲讲吧。"]]){
    reply=draft;
    state=await post({action:"send",message,revision:state.revision});
  }
  assert.deepEqual(reviewed,[previous,"江边安静。","风声很轻。"]);
  assert.deepEqual(indexed,reviewed);
  assert.deepEqual(streamed,reviewed);
  assert.equal(calls,12);
  assert.doesNotMatch(readFileSync(file,"utf8"),/为什么去江边|再跟我讲讲/);
});
