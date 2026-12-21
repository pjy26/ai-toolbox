import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { PGlite } from "@electric-sql/pglite";
import { POST } from "../app/api/jobs/projects/route";
import { advanceShelf, parseShelf, type Shelf } from "../lib/amara-projects";
import { briefs, contrast } from "../lib/amara-workshop";
import { projectRequest, projectTopic } from "../lib/amara-project-talk";
import { readProjects, runProjects } from "../lib/amara-project-store";
import { newLab, prepareLabTurn, prepareVoiceTurn, extractVoiceChanges } from "../lib/amara-lab";
import { prepareCompanionVoice } from "../lib/companion-voice";
import { createLab, localProjects } from "../scripts/amara-lab";
import { TICK_MS } from "../lib/amara-inner";
import { listeningReply } from "../lib/amara-listening";

const now = Date.UTC(2026,11,21,11,37);
const day = 86400000;
const initial = advanceShelf(undefined, now);
const question = "你最近在做什么？";

test("The workshop starts at first wake and handles duplicates, restarts, long gaps and clock rollback", () => {
  assert.equal(initial.current.pages.length,1);
  assert.equal(initial.current.pages[0].started,now);
  assert.equal(initial.current.pages[0].edit,undefined);
  assert.equal(advanceShelf(initial, now + 100), initial);
  assert.equal(advanceShelf(initial, now - day), initial);
  const frozen = JSON.stringify(initial);
  const next = advanceShelf(initial, now + day);
  assert.equal(JSON.stringify(initial),frozen);
  assert.ok(next.current.pages[0].final);
  assert.equal(next.current.pages[0].edit?.at, now+day);
  assert.deepEqual(advanceShelf(parseShelf(JSON.parse(frozen)),now+day),next);
  const muchLater = advanceShelf(initial,now+365*day);
  assert.ok(muchLater.archive.length > 0 && muchLater.archive.length < 5);
  assert.throws(()=>parseShelf({ ...next, version: 2 }));
  assert.throws(()=>parseShelf({ ...next, current:{ ...next.current, pages: [] } }));
});

test("Ninety days of unattended work produce distinct themes, actual edits and legible pages with bounded history", () => {
  let s = initial;
  const themes = new Set<number>();
  const recent = new Map<number,number[]>();
  const averages = new Map<number,number>();
  let count = 0;
  for (let i=1; i<=90*96; i++) {
    const before = s;
    s = advanceShelf(s,now+i*TICK_MS);
    if (s.current.id === before.current.id) continue;
    const c = s.archive[0];
    count++;
    themes.add(c.brief);
    assert.deepEqual(before.current,c);
    assert.ok(c.finished);
    assert.notEqual(c.brief,s.current.brief);
    assert.equal(new Set(c.pages.map(p=>p.scene)).size,3);
    const older = recent.get(c.brief) || [];
    assert.equal(c.study?.average, averages.get(c.brief));
    averages.set(c.brief, Math.round(c.pages.reduce((sum,p)=>sum+p.edit!.text.length,0)/3));
    for (const page of c.pages) {
      assert.ok(page.edit && page.final);
      assert.ok(page.started < page.edit.at && page.edit.at < page.final.at);
      if (!c.study) assert.ok(page.edit.text.length < page.draft.length);
      else {
        assert.match(page.edit.note,/六个版本/);
        assert.ok(!s.archive.slice(1).flatMap(a=>a.pages).some(p=>p.edit?.text===page.edit?.text));
      }
      assert.ok(!older.includes(page.scene));
      assert.ok(contrast(page.final.ink,page.paper) >= 7);
      assert.equal(page.final.contrast, contrast(page.final.ink,page.paper));
    }
    recent.set(c.brief, c.pages.map(p=>p.scene));
    assert.equal(parseShelf(s),s);
  }
  assert.ok(count>12);
  assert.equal(themes.size,briefs.length);
  assert.equal(s.archive.length,12);
});

test("Project context is grounded, follows one piece through revisions and cannot become a personal memory", async () => {
  const state = newLab();
  const ask = (text:string,s:Shelf=initial) => prepareLabTurn(state,text,undefined,undefined,{now:new Date(now),projects:s});
  for (const text of [question, "你最近在琢磨什么？", "你最近有什么进展？","你的目标是什么？","给我看看你的作品","what are you working on?"]) {
    assert.equal(ask(text).turn.decision?.cause,"project",text);
  }
  const first = ask(question);
  const page = initial.current.pages[0];
  assert.ok(first.messages[0].content.includes(page.draft));
  assert.match(first.turn.project!,/已定稿 0 \/ 3 篇/);
  assert.doesNotMatch(first.messages[0].content,/此刻的创作素材/);
  assert.equal(first.used.length,0);
  const client = () => { throw Error("no provider call"); };
  assert.deepEqual(await extractVoiceChanges(client as any,"offline",first.turn,[],[],new AbortController().signal),[]);
  state.turns.push({...first.turn,reply:"我在写短篇。"});
  const future = advanceShelf(initial,now+7*day);
  const follow = ask("怎么改的？",future);
  assert.equal(follow.turn.decision?.action.project,initial.current.id);
  assert.ok(follow.turn.project?.includes(page.draft));
  assert.match(follow.turn.project!,/定稿/);
  assert.equal(ask("看看你完成的作品",future).turn.project?.includes("定稿"),true);
  assert.equal(ask("你做完了什么，我有很多想说的").turn.project,undefined);
  assert.equal(ask("打住").turn.project,undefined);
  state.session++;
  assert.equal(ask("继续").turn.project,undefined);
  state.versions[0].profile.behavior="classic";
  assert.equal(ask(question).turn.project,undefined);
  state.enabled=false;
  assert.equal(ask(question).turn.project,undefined);
  assert.equal(projectTopic(future,"继续",{move:"develop",project:-1}),undefined);
});

test("Sharing, quotations, selected private topics and urgent turns cannot summon the workshop", () => {
  const before = JSON.stringify(initial);
  for(const user of ["我想跟你分享今天的事", "我还没说完，先听我说", "朋友问我「你最近在做什么？」", "打住", "我不能保证安全", "我今天很难过", "你最近在做什么工作？"]) {
    const {turn,messages} = prepareLabTurn(newLab(), user,undefined,undefined,{projects:initial});
    assert.equal(turn.project,undefined);
    assert.ok(!messages[0].content.includes(initial.current.pages[0].draft));
  }
  const memory = {entries:[],focus:[],invited:[],previous:{move:"develop" as const,project:initial.current.id,page:0,at:new Date(now).toISOString()}};
  const part = prepareVoiceTurn({history:[{role:"user",content:"我还没说完"}],user:"然后呢",memory,locale:"zh",projects:initial});
  assert.equal(part.turn.listening,"holding");
  assert.equal(part.turn.project,undefined);
  assert.equal(prepareVoiceTurn({history:[],user:question,memory,locale:"zh",projects:initial,pinned:"x"}).turn.project,undefined);
  assert.equal(projectRequest("你完成的作品真好，我也有很多话想说"),undefined);
  assert.equal(listeningReply("你把毕业展办成了！我最近在写短篇。","sharing","zh"),"你把毕业展办成了！");
  assert.equal(listeningReply("你把毕业展办成了！我正在改《散场》的结尾。","sharing","zh"),"你把毕业展办成了！");
  assert.equal(JSON.stringify(initial),before);
});

test("The lab forecasts in isolation, resumes after a restart and preserves broken files",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"amara-projects-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,"projects.json");
  const labFile=join(dir,"lab.json");
  const store=localProjects(file);
  store.advance(Date.now());
  const before=readFileSync(file,"utf8");
  const lab=createLab(labFile,"",()=>{throw Error("Unexpected provider");},"offline",store.read);
  const call=async(input:object):Promise<any>=>lab(input,new AbortController().signal);
  const {revision}=await call({action:"read"});
  const future=await call({action:"projects",days:7});
  assert.ok(future.archive.length>0);
  const month=await call({action:"projects",days:30});
  assert.ok(month.current.study);
  assert.ok(month.archive.length > future.archive.length);
  assert.equal((await call({action:"projects",days:99})).days,0);
  const inspect=await call({action:"inspect",message:question,revision,days:7});
  assert.ok(inspect.idea.includes(future.current.title));
  assert.equal(readFileSync(file,"utf8"),before);
  assert.ok(!existsSync(labFile));
  const resumed=localProjects(file);
  resumed.advance(Date.now()+day);
  assert.ok(resumed.read()!.current.pages[0].edit);
  await call({action:"reset",confirm:true,revision});
  assert.deepEqual(JSON.parse(readFileSync(file,"utf8")),resumed.read());
  writeFileSync(file,"{broken");
  assert.throws(()=>resumed.advance(Date.now()+day*2));
  assert.equal(readFileSync(file,"utf8"),"{broken");
});

test("Server jobs reject untrusted requests, retry races, never overwrite a newer snapshot and degrade on a missing migration", async () => {
  assert.equal((await POST(new Request("https://test.invalid/api/jobs/projects"))).status,401);
  let row:{tick:number;shelf:Shelf|null} = {tick:-1,shelf:null};
  let missing=false, reads=0, writes=0;
  const db=createClient("https://test.invalid","offline",{global:{fetch:async(resource,init)=>{
    const url=new URL(String(resource));
    assert.ok(url.pathname.endsWith("/amara_projects"));
    assert.equal(url.searchParams.get("id"),"eq.1");
    if (missing) return Response.json({message:"missing"},{status:404});
    if(init?.method==="PATCH"){
      if(url.searchParams.get("tick")!=="eq."+row.tick) return Response.json([]);
      row=JSON.parse(String(init.body));
      writes++;
      return Response.json([{tick:row.tick}]);
    }
    reads++;
    return Response.json(row);
  }}});
  await Promise.all([runProjects(db,now),runProjects(db,now)]);
  assert.equal(writes,1);
  assert.equal((await runProjects(db,now-day)).changed,false);
  assert.deepEqual(await readProjects(db),initial);
  const scope={userId:"u",companionId:"a",sessionId:"web",turnId:"t",messageId:"m"};
  const options={history:[],message:question,enabled:true,ephemeral:false,locale:"zh" as const,liveState:{}};
  const start=reads;
  for(const override of [{ephemeral:true},{enabled:false},{message:"我有好多话想说"},{message:"今天吃了炸鸡"}]){
    assert.equal((await prepareCompanionVoice(db,scope,{...options,...override})).turn.project,undefined);
  }
  assert.equal(reads,start);
  const web=await prepareCompanionVoice(db,scope,options);
  const qq=await prepareCompanionVoice(db,{...scope,sessionId:"qq"},options);
  assert.ok(web.turn.project?.includes(initial.current.pages[0].draft));
  assert.equal(web.turn.project,qq.turn.project);
  assert.equal(writes,1);
  missing=true;
  assert.equal((await prepareCompanionVoice(db,scope,options)).turn.project,undefined);
  await assert.rejects(runProjects(db,now+day));
  assert.equal(writes,1);
});

test("Project migration is repeatable and restricted to a single server-owned row",async()=>{
  const db=new PGlite();
  try{
    const sql=readFileSync("migrations/amara_projects.sql","utf8");
    await db.exec("create role service_role bypassrls; create role anon; create role authenticated; alter default privileges grant all on tables to anon,authenticated,service_role;");
    await db.exec(sql);
    await db.exec("set role service_role");
    await db.query("update public.amara_projects set tick=$1,shelf=$2::jsonb where id=1 and tick=-1",[initial.tick,JSON.stringify(initial)]);
    await db.exec("reset role");
    await db.exec(sql);
    assert.deepEqual((await db.query("select shelf from public.amara_projects")).rows,[{shelf:initial}]);
    await assert.rejects(db.exec("insert into public.amara_projects (id) values(2)"));
    await assert.rejects(db.exec("update public.amara_projects set tick=42"));
    for(const role of ["anon","authenticated"]){
      await db.exec("set role "+role);
      await assert.rejects(db.query("select * from public.amara_projects"));
      await assert.rejects(db.exec("update public.amara_projects set tick=-1,shelf=null"));
      await db.exec("reset role");
    }
  } finally {await db.close();}
});
