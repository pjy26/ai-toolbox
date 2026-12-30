import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createClient } from "@supabase/supabase-js";
import type OpenAI from "openai";
import { advanceShelf, parseShelf, type Shelf } from "../lib/amara-projects";
import { due, writeMonologue, withMonologue } from "../lib/amara-monologue";
import { readProjects, runProjects } from "../lib/amara-project-store";
import { extractVoiceChanges, prepareVoiceTurn } from "../lib/amara-lab";
import { createLab, localProjects } from "../scripts/amara-lab";

const now=Date.parse("2026-12-28T04:00:00Z");
const six=6*3600000;
const shelf=advanceShelf(undefined, now);
const question="我每次都删掉最后那句，真的每次都该删吗？";
const reply="我想把那句搬到开头试试。换个地方，说不定就顺耳了。";
const make=(s:Shelf,n=0)=>({tick:s.tick,at:new Date().toISOString(),title:s.current.pages[0].title,
  question:n?"第"+n+"回，还有别的办法吗？":question,reply:n?reply+n:reply});

test("A second model call receives the first published question and a later entry continues the prior one",async()=>{
  let calls=0;
  const entry=await writeMonologue(shelf,{
    voice:"友善",generate:async input=>{
      assert.equal(input.thinkingMode,"disabled");
      const context=JSON.stringify(input.messages);
      assert.ok(context.includes(shelf.current.pages[0].draft));
      if (++calls===1) {assert.ok(!context.includes(question));return {text:question};}
      assert.ok(context.includes(question));
      return {text:reply};
    },review:async text=>text===question+"\n"+reply,
  });
  const saved=parseShelf(withMonologue(shelf,entry));
  assert.equal(calls,2);
  assert.equal(due(saved),false);
  const next=advanceShelf(saved,now+six);
  assert.equal(due(next),true);
  await assert.rejects(writeMonologue(next,{voice:"",generate:async input=>{
    assert.ok(JSON.stringify(input.messages).includes(reply));
    return {text:question};
  },review:async()=>true}),/opening/);
  await assert.rejects(writeMonologue(shelf,{voice:"",generate:async input=>({
    text:input.messages.length===3?question:reply,
  }),review:async()=>false}),/not approved/);
  assert.throws(()=>parseShelf({...shelf,monologues:[{...entry,reply:"<think>bad</think>"}]}));
  let rolling=saved;
  for(let i=1;i<=14;i++) {
    const advanced = advanceShelf(rolling,now+six*i);
    rolling=withMonologue(advanced,make(advanced,i));
  }
  assert.equal(parseShelf(rolling).monologues?.length,12);
});

test("Scheduled duplicate jobs only charge one writer and a failed review preserves the previous page",async()=>{
  let row:{tick:number,shelf:Shelf|null}={tick:-1,shelf:null},writes=0;
  const db=createClient("https://test.invalid","offline",{global:{fetch:async(resource,init)=>{
    const url=new URL(String(resource));
    assert.ok(url.pathname.endsWith("/amara_projects"));
    if(init?.method==="PATCH"){
      if(url.searchParams.get("tick")!=="eq."+row.tick) return Response.json([]);
      row=JSON.parse(String(init.body));
      return Response.json([{tick:row.tick}]);
    }
    return Response.json(row);
  }}});
  const writer=async(s:Shelf)=>{ writes++;return make(s); };
  await Promise.all([runProjects(db,now,writer),runProjects(db,now,writer)]);
  await runProjects(db,now+3600000,writer);
  assert.equal(writes,1);
  assert.equal((await readProjects(db))?.monologues?.[0].question,question);
  const failed=await runProjects(db,now+six,async()=>{throw Error("blocked");});
  assert.equal(failed.monologue,"skipped");
  await runProjects(db,now+six+3600000,writer);
  assert.equal(writes,1);
  assert.equal((await readProjects(db))?.monologues?.length,1);
});

test("Chat can discuss the actual self-dialogue and follow up without claiming fiction as a user memory",async()=>{
  const projects=withMonologue(shelf,make(shelf));
  const memory={entries:[],focus:[],invited:[]};
  const options={history:[],locale:"zh" as const,projects,memory};
  const ask=prepareVoiceTurn({...options,user:"你最近在想什么？"});
  assert.equal(ask.turn.decision?.cause,"monologue");
  assert.ok(ask.messages[0].content.includes(reply));
  assert.deepEqual(await extractVoiceChanges({} as OpenAI,"",ask.turn,[],[],new AbortController().signal),[]);
  const follow=prepareVoiceTurn({...options,user:"为什么？",memory:{...memory,previous:{...ask.turn.decision!.action,at:ask.turn.at}}});
  assert.ok(follow.messages[0].content.includes(question));
  assert.ok(prepareVoiceTurn({...options,user:"让我看看你的独白"}).messages[0].content.includes(reply));
  for(const user of ["我还没说完","你好","帮我写一篇内心独白","我不能保证安全","看看你的作品"]) {
    assert.ok(!prepareVoiceTurn({...options,user}).messages[0].content.includes(question),user);
  }
  assert.ok(!prepareVoiceTurn({...options,memory:null,user:"你的独白"}).messages[0].content.includes(reply));
  assert.equal(prepareVoiceTurn({...options,projects:shelf,user:"你的独白"}).turn.monologue,null);
});

test("Local studio saves approved self-dialogue outside private conversations without retaining the key",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"amara-local-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,"shelf.json");
  const store=localProjects(file);
  store.advance(Date.now());
  const answers=[question,reply,"ALLOW"];
  const create=()=>({chat:{completions:{create:async()=>({choices:[
    {finish_reason:"stop",message:{content:answers.shift(),reasoning_content:"NEVER_SAVE"}},
  ]})}}}) as unknown as OpenAI;
  const lab=createLab(join(dir,"chat.json"),"",create,"offline",store.read,store.write);
  const signal=new AbortController().signal;
  const initial=await lab({action:"read"},signal);
  assert.ok("revision" in initial);
  await lab({action:"monologue",revision:initial.revision,key:"TEST_SECRET"},signal);
  const restarted=localProjects(file);
  restarted.advance(Date.now());
  assert.equal(restarted.read()?.monologues?.[0].reply,reply);
  assert.doesNotMatch(JSON.stringify(restarted.read()),/NEVER_SAVE|TEST_SECRET/);
  assert.deepEqual(await lab({action:"read"},signal),initial);
});
