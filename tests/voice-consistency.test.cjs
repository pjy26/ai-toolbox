const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const { PGlite } = require("@electric-sql/pglite");
const { vector } = require("@electric-sql/pglite-pgvector");
const { clearCompanionMemories, excludeCompanionTurn } = require("../lib/companion-voice.ts");
const { prepareVoiceTurn } = require("../lib/amara-lab.ts");
const { asksMemory } = require("../lib/amara-recall.ts");

const upgrade = readFileSync("migrations/memory_completeness_v9.sql", "utf8");
const plan = execFileSync(process.execPath, ["scripts/schema-plan.mjs", "fresh"], { encoding: "utf8" });
async function fixture(t, legacy = false) {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
    alter default privileges in schema public grant all on tables to service_role, authenticated, anon;`);
  await db.exec(legacy ? plan.split("-- migrations/memory_completeness_v9.sql")[0]+"commit;" : plan);
  await db.exec("grant usage on schema auth to service_role; grant all on auth.users to service_role; set role service_role");
  const q = async (sql,...params) => (await db.query(sql,params)).rows[0]?.v;
  const u=randomUUID(), c=randomUUID();
  await q("insert into auth.users values ($1,'test@example.test','{}')",u);
  await q("insert into companions(id,user_id,relationship_type) values ($1,$2,'lover')",c,u);
  const send = async (text, paused=false) => {
    const id=randomUUID(), token=randomUUID();
    const s=await q("select begin_companion_turn($1,$2,$3,null,$4,'zh',$5) v",id,u,c,text,token);
    await q("update chat_turns set allow_memory=false where id=$1",id);
    await q("select finish_voice_turn($1,$2,'知道了',null,$3)",id,token,
      paused ? null : JSON.stringify({mode:"normal",used:[],closed:[],skip:false}));
    const job=await q("select claim_voice_job($1) v",id);
    const pointer={id:randomUUID(),source:id,session:s.session_id,kind:"shared",userQuote:true,
      userTopic:true,start:0,length:text.length,topicStart:0,topicLength:2};
    const commit=(effects={},changes=[{pointer}])=>q("select commit_voice_job($1,$2,$3,$4) v",
      id,job.lease,JSON.stringify(changes),JSON.stringify(effects));
    const edit=(note=null,exclude=false)=>q("select revise_voice_memory($1,$2,$3,$4,$5) v",
      u,c,pointer.id,exclude,note && JSON.stringify(note));
    return {id,pointer,commit,edit,mid:s.message_id,job};
  };
  return {db,q,u,c,send};
}

test("upgrading an existing database quarantines ambiguous paused material without losing verified facts", async t=>{
  const {db,q,u,send}=await fixture(t,true);
  const ok=await send("我住在苏州");
  await q("select apply_voice_job($1,$2,$3)",ok.id,ok.job.lease,JSON.stringify([{pointer:ok.pointer}]));
  await q("insert into user_settings(user_id,memory_enabled) values ($1,false) on conflict(user_id) do update set memory_enabled=false",u);
  const hidden=await send("关掉记忆后才说的事情",true);
  await q("update user_settings set memory_enabled=true where user_id=$1",u);
  const day=mid=>q("select exists(select from memory_eligible_messages where id=$1) v",mid);
  assert.equal(await day(hidden.mid),true);
  for (let i=0;i<2;i++) {
    await db.exec("reset role");
    await db.exec(upgrade);
    await db.exec("set role service_role");
    assert.equal(await day(hidden.mid),false);
    assert.equal(await day(ok.mid),true);
    assert.equal(await q("select count(*)::int v from voice_memory_entries"),1);
  }
});

const mood={date:"2026-12-01",valence:0.5,arousal:0.5,weather:"sunny",hour:10,late:false};
test("clear invalidates claimed jobs, but valid zero-entry jobs still save mood exactly once",async t=>{
  const {q,u,c,send}=await fixture(t);
  const old=await send("我姐林琳换了工作");
  assert.equal((await q("select clear_companion_memories($1,$2,false) v",u,c)).ok,true);
  assert.equal((await old.commit({emotion:mood,people:[{name:"林琳"}]})).status,"stale");
  assert.equal(await q("select count(*)::int v from user_profiles"),0);
  assert.equal(await q("select count(*)::int v from emotion_snapshots"),0);
  const fresh=await send("今天过得很开心");
  assert.equal((await fresh.commit({emotion:mood},[])).status,"committed");
  assert.equal((await fresh.commit({emotion:mood},[])).status,"stale");
  assert.equal(await q("select count(*)::int v from emotion_snapshots"),1);
  await q("select clear_companion_memories($1,$2,true)",u,c);
  assert.equal(await q("select count(*)::int v from memory_eligible_messages"),0);
});

test("forgetting a quote prunes only its own person update; failed correction rolls back and retry cannot duplicate",async t=>{
  const {q,send,c,u,db}=await fixture(t);
  const text="我姐林琳刚换了新工作";
  const a=await send(text);
  const manual={text:"我姐擅长画画"};
  const people=[{name:"林琳",relation:"姐姐",notes:text,updates:[{text,voice_turn_id:a.id},manual]},
    {name:"陈思",notes:"独立手填"}];
  assert.equal((await a.commit({previousPeople:null,people,emotion:mood})).count,1);
  const list=()=>q("select profile->'important_people' v from user_profiles where companion_id=$1",c);
  const note={summary:"我姐林琳准备换工作",memory_key:"family.manual_test",importance:4};
  await db.exec("reset role; alter table memory_summaries add constraint reject_test check(false); set role service_role");
  await assert.rejects(a.edit(note,true),/reject_test/);
  assert.equal(await q("select excluded v from chat_turns where id=$1",a.id),false);
  assert.equal(await q("select count(*)::int v from voice_memory_entries"),1);
  assert.deepEqual(await list(),people);
  await db.exec("reset role; alter table memory_summaries drop constraint reject_test; set role service_role");
  assert.equal((await a.edit()).ok,true);
  const retained=await list();
  assert.deepEqual(retained[0].updates,[manual]);
  assert.equal(retained[0].notes,manual.text);
  assert.deepEqual(retained[1],people[1]);
  assert.equal(await q("select excluded v from chat_turns where id=$1",a.id),false);
  const b=await send("我姐林琳最近在学日语");
  await b.commit({emotion:mood});
  const saved=await b.edit(note,true);
  assert.equal(saved.memory.summary,note.summary);
  assert.equal(saved.excludedTurn,true);
  assert.equal((await b.edit(note,true)).ok,false);
  assert.equal(await q("select count(*)::int v from memory_summaries"),1);
  assert.equal(await q("select count(*)::int v from emotion_snapshots where source_message_id=$1",b.mid),0);
  assert.equal(await q("select count(*)::int v from emotion_snapshots where source_message_id=$1",a.mid),1);
  assert.equal(await q("select excluded v from chat_turns where id=$1",b.id),true);
  assert.equal(await q("select has_function_privilege('authenticated','revise_voice_memory(uuid,uuid,text,boolean,jsonb)','execute') v"),false);
  assert.equal(await q("select has_function_privilege('anon','commit_voice_job(uuid,uuid,jsonb,jsonb)','execute') v"),false);
});

test("missing mutation RPCs do not start partial client-side writes", async()=>{
  const db={rpc:async()=>({error:{code:"PGRST202"}}),from(){assert.fail("unsafe fallback")}};
  const scope={userId:randomUUID(),companionId:randomUUID(),turnId:randomUUID()};
  assert.equal((await clearCompanionMemories(db,scope)).status,503);
  assert.equal((await excludeCompanionTurn(db,scope)).status,503);
});

test("concurrent profile edits, duplicate work and expired leases cannot undo withdrawal",async t=>{
  const {q,send,u,c}=await fixture(t);
  const text="我姐林琳刚换了新工作";
  const a=await send(text);
  const duplicate=await send(text);
  const added=id=>({name:"林琳",updates:[{text,voice_turn_id:id}],notes:text});
  const owner=[{name:"手填联系人",keep_person:true}];
  assert.equal(await q("select replace_voice_people($1,$2,null,$3) v",u,c,JSON.stringify(owner)),true);
  const stale=await a.commit({previousPeople:null,people:[added(a.id)]});
  assert.equal(stale.status,"conflict");
  assert.equal((await a.commit({previousPeople:owner,people:[...owner,added(a.id)]})).count,1);
  assert.equal((await a.edit()).ok,true);
  assert.equal((await duplicate.commit({previousPeople:owner,people:[...owner,added(duplicate.id)]})).count,0);
  const list=()=>q("select profile->'important_people' v from user_profiles where companion_id=$1",c);
  assert.deepEqual(await list(),owner);
  const again=await send(text);
  await q("update voice_memory_jobs set due=now()-interval '1 second' where source=$1",again.id);
  assert.equal((await again.commit({emotion:mood})).status,"stale");
  const live=await q("select claim_voice_job($1) v",again.id);
  const renewed=await q("select commit_voice_job($1,$2,$3,$4) v",again.id,live.lease,
    JSON.stringify([{pointer:again.pointer}]),JSON.stringify({previousPeople:owner,people:[...owner,added(again.id)]}));
  assert.equal(renewed.count,1);
  assert.equal((await list()).length,2);
  assert.equal((await q("select exclude_companion_turn($1,$2,$3,null) v",u,c,again.id)).ok,true);
  assert.deepEqual(await list(),owner);
});

test("clear during generation blocks a later finish, transaction errors leave the lease retryable",async t=>{
  const {q,send,u,c}=await fixture(t);
  const id=randomUUID(), token=randomUUID();
  await q("select begin_companion_turn($1,$2,$3,null,'尚在生成回复','zh',$4)",id,u,c,token);
  await q("update chat_turns set allow_memory=false where id=$1",id);
  await q("select clear_companion_memories($1,$2,false)",u,c);
  await q("select finish_voice_turn($1,$2,'刚才的回复',null,$3)",id,token,JSON.stringify({mode:"normal",used:[]}));
  assert.equal(await q("select claim_voice_job($1) v",id),null);
  const fresh=await send("我住在杭州");
  await assert.rejects(fresh.commit({emotion:{...mood,weather:"invalid"}}),/check constraint/);
  assert.equal(await q("select count(*)::int v from voice_memory_entries"),0);
  assert.equal(await q("select lease v from voice_memory_jobs where source=$1",fresh.id),fresh.job.lease);
  assert.equal((await fresh.commit({emotion:mood})).count,1);
  assert.equal(await q("select count(*)::int v from voice_memory_entries"),1);
});

test("indirect self-recall without vectors stays scoped to the user",()=>{
  const pairs=[
    ["我叫林知夏","之前怎么自我介绍的来着？"],
    ["我住在苏州","我的常住地是哪儿？"],
    ["我生日是十月十六日","我是哪天吹蜡烛来着？"],
    ["我养的布偶猫叫奶球","我家毛孩子叫啥来着？"],
    ["我的职业是建筑师","我是干哪一行的来着？"],
    ["我最喜欢喝桂花乌龙","帮我选杯饮料，按我以前的口味"],
  ];
  const entries=pairs.map(([quote])=>({kind:"shared",speaker:"user",quote,topic:quote.slice(-3),id:randomUUID()}));
  for(const [quote,user] of pairs){
    const response=prepareVoiceTurn({user,history:[],locale:"zh",memory:{entries,focus:[],invited:[]}});
    assert.ok(response.used.some(e=>e.quote===quote),user);
  }
  for(const text of ["同事的毛孩子叫啥？","他是干哪一行的？","小林哪天吹蜡烛？","怎样写好自我介绍？"]) {
    assert.equal(asksMemory(text),false,text);
  }
  const job={...entries[4],factKey:"occupation"};
  const sister={...entries[4],id:randomUUID(),quote:"我姐林琳刚换了新工作",topic:"工作"};
  const specific=prepareVoiceTurn({user:"我的职业是什么？",history:[],locale:"zh",
    memory:{entries:[sister,job],focus:[],invited:[]}});
  assert.deepEqual(specific.used.map(e=>e.quote),[job.quote]);
});
