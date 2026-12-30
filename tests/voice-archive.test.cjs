const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const { PGlite } = require("@electric-sql/pglite");
const { vector } = require("@electric-sql/pglite-pgvector");
const { createClient } = require("@supabase/supabase-js");
const { prepareCompanionVoice, processVoiceJob, listCompanionVoiceEntries, deleteCompanionVoiceEntry } = require("../lib/companion-voice.ts");
const { voiceJobContext } = require("../lib/voice-store.ts");
const { readChanges } = require("../lib/amara-lab.ts");

const install = mode => execFileSync(process.execPath, ["scripts/schema-plan.mjs",mode],{encoding:"utf8"});
const migration = readFileSync("migrations/amara_long_memory.sql","utf8");
const basic = {mode:"normal", used:[], closed:[], skip:false};
const address = { userId:randomUUID(), companionId:randomUUID() };

async function setup() {
  const db = new PGlite({extensions:{vector}});
  const one = async (sql,args=[]) => (await db.query(sql,args)).rows[0];
  const {userId:u, companionId:c} = address;
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
    alter default privileges in schema public grant all on tables to service_role, authenticated, anon;`);
  await db.exec(install("fresh").split("-- migrations/amara_long_memory.sql")[0]+"commit;");
  await db.exec("grant usage on schema auth to service_role; grant all on auth.users to service_role; set role service_role");
  await one("insert into auth.users values ($1,'archive@example.test','{}')",[u]);
  await one("insert into companions(id,user_id,relationship_type) values($1,$2,'lover')",[c,u]);
  async function turn(question,context=basic,{ephemeral=false,session=null,legacy=false,answer="好啊。"}={}) {
    const id = randomUUID(), lease = randomUUID();
    const {v} = await one("select begin_companion_turn($1,$2,$3,$4,$5,'zh',$6,'Asia/Shanghai',$7) v",
      [id,u,c,session,question,lease,ephemeral]);
    assert.equal(v.state,"claimed");
    if (!legacy) await one("update chat_turns set allow_memory=false where id=$1",[id]);
    if (!context) await one("select finish_companion_turn($1,$2,'好啊。')",[id,lease]);
    else await one("select finish_voice_turn($1,$2,$3,'她点点头',$4)",[id,lease,answer,JSON.stringify(context)]);
    return {id,session:v.session_id,message:v.message_id,question};
  }
  const pointer = (t,start=0) => ({source:t.id,session:t.session,id:randomUUID(),kind:"shared",userQuote:true,
    userTopic:true,start,length:t.question.length-start,topicStart:start,topicLength:2});
  const claim = async t => (await one("select claim_voice_job($1) v",[t.id])).v;
  const apply = async (t,lease,p,prior,embedding) =>
    (await one("select apply_voice_job($1,$2,$3) n",[t.id,lease,JSON.stringify([{pointer:p,prior,embedding}])])).n;
  const save = async (t,p,prior,embedding) => apply(t,(await claim(t)).lease,p,prior,embedding);
  const read = async (session,terms=[],query=null) =>
    (await one("select recall_voice_memory($1,$2,$3,$4,$5) v",[u,c,session,terms,query])).v;
  const upgrade = async () => {
    await db.exec("reset role");
    await db.exec(migration);
    await db.exec("set role service_role");
  };
  return {db,one,turn,pointer,claim,apply,save,read,upgrade,u,c};
}

test("Archive upgrade migrates verified offsets only, survives old workers, reversals, and withdrawal",async () => {
  const {db,one,turn,pointer,claim,apply,save,read,upgrade,u,c} = await setup();
  try {
    const past = await turn("老任务",null,{legacy:true});
    const old = await turn("🌳我住在上海",null);
    const hidden = await turn("我叫小明",null,{ephemeral:true});
    const p = pointer(old,2);
    const focus = {messageId:old.message,session:old.session,at:new Date().toISOString(),used:[p.id]};
    await one("update companions set live_state=$1 where id=$2",
      [JSON.stringify({last_topic:"保留",amara_v1:{refs:[p,pointer(hidden),{...p,id:"bad",session:randomUUID()}],focus:[focus]}}),c]);
    await upgrade();
    await upgrade();
    assert.equal((await one("select count(*)::int n from voice_memory_entries")).n,1);
    assert.deepEqual((await one("select live_state from companions where id=$1",[c])).live_state,{last_topic:"保留"});
    const result = await read(old.session);
    assert.equal(result.refs[0].factKey,"city");
    assert.equal(result.focus[0].messageId,old.message);
    assert.doesNotMatch(JSON.stringify(result),/上海|小明/);
    const legacy = await one("select * from claim_companion_memory_turn($1)",[c]);
    await one("select apply_turn_memory($1,$2,$3)",[past.id,legacy.job_lease,JSON.stringify({facts:[],people:[],scene:{last_topic:"旧的场景"}})]);
    await one("update chat_turns set excluded=true where id=$1",[past.id]);
    assert.equal((await read(old.session)).refs[0].id,p.id);
    const b = await turn("我住在杭州"), d = await turn("我住在苏州");
    const pb=pointer(b), pd=pointer(d);
    const lease = (await claim(d)).lease;
    assert.equal(await claim(d),null);
    assert.equal(await apply(d,randomUUID(),pd,p.id),0);
    assert.equal(await apply(d,lease,pd,p.id),1);
    assert.equal(await apply(d,lease,pd,p.id),0);
    assert.equal(await save(b,pb,p.id),0);
    assert.deepEqual((await read(old.session)).refs.map(e=>e.id),[pd.id]);
    assert.equal((await one("select count(*)::int n from voice_memory_entries where lineage=$1",[p.id])).n,3);
    const late = await turn("我住在深圳");
    const lateLease = (await claim(late)).lease;
    const delayedNew = await turn("我住在上海");
    assert.equal((await one("select delete_voice_memory($1,$2,$3) ok",[randomUUID(),c,pd.id])).ok,false);
    assert.equal((await one("select delete_voice_memory($1,$2,$3) ok",[u,c,pd.id])).ok,true);
    assert.equal(await apply(late,lateLease,pointer(late),p.id),0);
    assert.equal(await save(delayedNew,pointer(delayedNew)),0);
    assert.equal((await one("select count(*)::int n from voice_memory_entries")).n,0);
    const x = await turn("我住在成都");
    await save(x,pointer(x));
    await one("update chat_turns set excluded=true where id=$1",[x.id]);
    assert.equal((await read(x.session)).refs.length,0);
    const off = await turn("不要写入",basic,{ephemeral:true});
    assert.equal(await claim(off),null);
    const pending = await turn("关掉之前");
    const job = await claim(pending);
    await one("insert into user_settings(user_id,memory_enabled) values ($1,false) on conflict(user_id) do update set memory_enabled=false",[u]);
    assert.equal(await apply(pending,job.lease,pointer(pending)),0);
    const disabled = await turn("关闭时");
    assert.equal(await claim(disabled),null);
    assert.equal((await one("select has_table_privilege('authenticated','voice_memory_jobs','select') allowed")).allowed,false);
    assert.equal((await one("select has_table_privilege('anon','voice_memory_sources','select') allowed")).allowed,false);
    assert.equal((await one("select has_function_privilege('authenticated','claim_voice_job(uuid,uuid)','execute') allowed")).allowed,false);
    await db.exec("reset role");
    await db.exec(install("upgrade"));
    assert.equal((await one("select count(*)::int n from voice_memory_entries")).n,0);
  } finally { await db.close(); }
});

// Supabase transport adapter for the real TypeScript pipeline and the real
// SQL functions. Models are deterministic and no API key or network is used.
function offline(db,u,c) {
  return createClient("https://test.invalid","offline",{global:{fetch:async (url,init) => {
    const {pathname,searchParams:q} = new URL(url);
    const table = pathname.split("/").pop();
    const body = init?.body ? JSON.parse(init.body) : {};
    const rows = async (sql,args) => (await db.query(sql,args)).rows;
    const rpc = {
      claim_voice_job:["p_id","p_companion"],fail_voice_job:["p_id","p_lease"],
      apply_voice_job:["p_id","p_lease","p_changes"],delete_voice_memory:["p_user","p_companion","p_entry"],
      recall_voice_memory:["p_user","p_companion","p_session","p_terms","p_vector"],
    };
    if (table==="search_web_note_ids") {
      return Response.json(await rows("select * from search_web_note_ids($1,$2,$3)",
        [body.p_user,body.p_companion,body.p_terms]));
    }
    if (table==="match_memory_summaries_v2") {
      return Response.json(await rows("select id,score from match_memory_summaries_v2($1,$2,$3,$4,$5,$6)",
        [
          body.p_companion_id,
          JSON.stringify(body.p_query_embedding),
          body.p_limit,
          body.p_w_importance ?? 0.3,
          body.p_w_cosine ?? 0.5,
          body.p_w_recency ?? 0.2,
        ]));
    }
    if (rpc[table]) {
      const args = rpc[table].map(k => k==="p_changes" ? JSON.stringify(body[k]) : body[k]);
      return Response.json((await rows("select "+table+"("+args.map((_,i)=>"$"+(i+1)).join(",")+") v",args))[0].v);
    }
    assert.equal(q.get("user_id"),"eq."+u);
    if (table==="user_settings") return Response.json([{memory_enabled:true}]);
    if (table==="companions") return Response.json(await rows("select voice_memory_version,live_state,id from companions where user_id=$1 and id=$2",[u,c]));
    assert.equal(q.get("companion_id"),"eq."+c);
    const sid = q.get("session_id")?.slice(3) ?? null;
    const ids = q.get("id")?.startsWith("in.") ? q.get("id").slice(4,-1).split(",") :
      q.has("id") ? [q.get("id").slice(3)] : null;
    if (table==="voice_memory_entries") {
      return Response.json(await rows(`select pointer,fact_key from voice_memory_entries where user_id=$1
        and companion_id=$2 and ($3::uuid is null or session_id=$3) and ($4::text[] is null or id=any($4))
        and (not $5 or active) order by occurred_at desc,id limit $6 offset $7`,
        [u,c,sid,ids,q.has("active"),q.get("limit"),q.get("offset")||0]));
    }
    assert.equal(table,"chat_turns");
    assert.equal(q.get("excluded"),"eq.false");
    assert.equal(q.get("is_ephemeral"),"eq.false");
    assert.equal(q.get("allow_memory"),"eq.false");
    const all = await rows(`select * from voice_memory_sources where user_id=$1 and companion_id=$2
      and ($3::uuid is null or session_id=$3) and id=any($4)`,[u,c,sid,ids]);
    return Response.json(all.map(t => ({...t,
      question:{role:"user",session_id:t.session_id,content:t.question},
      answer:{role:"assistant",session_id:t.session_id,content:t.answer}})));
  }}});
}

test("Old web facts, lexical matches and vectors survive more than 200 newer entries, QQ stays isolated",async () => {
  const {db,one,turn,pointer,save,read,upgrade,u,c} = await setup();
  try {
    await upgrade();
    const api = offline(db,u,c);
    const name = await turn("我叫林知夏");
    await save(name,pointer(name));
    const phrase = await turn("我要去云杉谷看星星");
    const token = pointer(phrase);
    await save(phrase,token);
    const special = await turn("我喜欢周末泛舟");
    const vec = JSON.stringify([1,...Array(1023).fill(0)]);
    const hidden = pointer(special);
    await save(special,hidden,undefined,vec);
    const qq = randomUUID();
    await one("insert into chat_sessions(id,user_id,companion_id,title) values ($1,$2,$3,'QQ · 群组')",[qq,u,c]);
    const privateQQ = await turn("我叫阿青",basic,{session:qq});
    await save(privateQQ,pointer(privateQQ));
    for (let i=0;i<201;i++) {
      const t = await turn("第"+i+"场音乐会");
      await save(t,pointer(t));
    }
    const scope = {...address,sessionId:name.session,turnId:randomUUID(),messageId:randomUUID()};
    const ask = message => prepareCompanionVoice(api,scope,{
      history:[],locale:"zh",enabled:true,ephemeral:false,liveState:{},durable:true,message,
      embedBatch:async texts => texts.map(() => null),
    });
    const results = await read(name.session,["云杉"],vec);
    assert.ok(results.refs.length < 100);
    assert.ok(results.refs.some(p=>p.id===token.id));
    assert.equal(results.refs.find(p=>p.id===hidden.id)?.score,1);
    assert.deepEqual((await read(qq)).refs.map(p=>p.source),[privateQQ.id]);
    const who = await ask("你还记得我叫什么吗");
    assert.match(who.messages[0].content,/林知夏/);
    assert.doesNotMatch(who.messages[0].content,/阿青/);
    assert.ok(who.used.length<=4);
    assert.deepEqual(who.thinkingContext.candidateMemories,who.used);
    assert.match((await ask("云杉谷的事还记得吗")).messages[0].content,/云杉谷看星星/);
    assert.equal((await listCompanionVoiceEntries(api,address)).length,205);
    const listed = await listCompanionVoiceEntries(api,scope);
    assert.equal(listed.length,204);
    const entryId = listed.find(e=>e.quote===name.question).id;
    assert.equal((await deleteCompanionVoiceEntry(api,{...address,entryId})).ok,true);
    assert.doesNotMatch((await ask("你还记得我叫什么吗")).messages[0].content,/林知夏/);
  } finally { await db.close(); }
});

test("Failed extraction, expired lease and cron replay use the original reviewed source and avoid double writes",async () => {
  const {db,one,turn,claim,upgrade,u,c,read} = await setup();
  const key = process.env.EMBEDDING_API_KEY;
  delete process.env.EMBEDDING_API_KEY;
  try {
    await upgrade();
    const api = offline(db,u,c);
    const first = await turn("我住在上海");
    const fakeClient = () => ({});
    const extract = async (_client,_model,t,used,live) => readChanges(JSON.stringify({items:[
      {kind:"shared",quote:t.user,topic:"住在",speaker:"user",prior:used.length},
    ]}),t,used,live);
    await assert.rejects(processVoiceJob(api,first.id,c,async()=>{throw Error("timeout");},fakeClient));
    assert.equal((await one("select attempts from voice_memory_jobs where source=$1",[first.id])).attempts,1);
    assert.equal(await claim(first),null);
    const expire = () => one("update voice_memory_jobs set due=now()-interval '1 second' where source=$1",[first.id]);
    await expire();
    assert.ok((await claim(first)).lease);
    await expire();
    assert.equal(await processVoiceJob(api,null,null,extract,fakeClient),1);
    assert.equal(await processVoiceJob(api,first.id,c,extract,fakeClient),null);
    const prior = (await read(first.session)).refs[0];
    const ctx = {...basic,used:[prior.id]};
    const second = await turn("我住在杭州",ctx);
    const third = await turn("我住在苏州",ctx);
    assert.equal(await processVoiceJob(api,second.id,c,extract,fakeClient),1);
    assert.equal(await processVoiceJob(api,third.id,c,extract,fakeClient),1);
    assert.deepEqual((await listCompanionVoiceEntries(api,address)).map(e=>e.quote),["我住在苏州"]);
    const end = await turn("我住在广州");
    assert.equal(await processVoiceJob(api,end.id,c,extract,fakeClient),1);
    assert.deepEqual((await listCompanionVoiceEntries(api,address)).map(e=>e.quote),["我住在广州"]);
    assert.equal((await one("select count(*)::int n from voice_memory_entries")).n,4);
    const extra = await turn("谢谢。");
    const embed = async texts => {
      assert.deepEqual(texts,["我住在广州"]);
      return texts.map(()=>[1,...Array(1023).fill(0)]);
    };
    assert.equal(await processVoiceJob(api,extra.id,c,async()=>[],fakeClient,embed),0);
    assert.equal((await one("select count(*)::int n from voice_memory_entries where embedding is not null")).n,1);
    const failed = await turn("失败后应可查");
    for(let i=0;i<5;i++) {
      const job = await claim(failed);
      await one("select fail_voice_job($1,$2)",[failed.id,job.lease]);
      if (i<4) await one("update voice_memory_jobs set due=now() where source=$1",[failed.id]);
    }
    assert.equal(await claim(failed),null);
    assert.deepEqual(await one("select attempts,due,lease from voice_memory_jobs where source=$1",[failed.id]),{attempts:5,due:null,lease:null});
  } finally {
    if (key !== undefined) process.env.EMBEDDING_API_KEY=key;
    await db.close();
  }
});

test("Retries preserve skip modes and exclude psychological guesses without storing reasoning or chat text",() => {
  const turn = {user:"我在听",reply:"你害怕失去朋友。",mode:"normal",used:["note:123","xyz"],changes:[],
    thinking:{modules:[{module:"psychology",items:["害怕失去朋友"]}]}};
  const context = voiceJobContext(turn,turn.reply);
  assert.deepEqual(context.used,["xyz"]);
  assert.doesNotMatch(JSON.stringify(context),/我在听|害怕|朋友/);
  assert.equal(voiceJobContext({...turn,mode:"safety"},turn.reply),null);
  assert.equal(voiceJobContext({...turn,mode:"paused"},turn.reply),null);
  assert.equal(voiceJobContext({...turn,project:"fiction"},turn.reply).skip,true);
  const input = JSON.stringify({items:[{kind:"view",quote:turn.reply,topic:"朋友"}]});
  assert.deepEqual(readChanges(input,{...turn,thinking:undefined,...context},[],[]),[]);
});

test("Direct corrections outrank stale profiles; simultaneous preferences remain distinct",() => {
  const {prepareVoiceTurn} = require("../lib/amara-lab.ts");
  const facts = [
    {id:"now",topic:"住在",quote:"目前我住在苏州",at:"2026-12-26"},
    {id:"note:profile",topic:"城市",quote:"city: 南京",note:"profile",at:"2026-12-27"},
    {id:"tea",topic:"乌龙茶",quote:"我最喜欢喝乌龙茶",at:"2026-12-27"},
    {id:"milk",topic:"牛奶",quote:"我也爱喝牛奶",at:"2026-12-28"},
  ].map(e=>({...e,kind:"shared",speaker:"user"}));
  const ask = user => prepareVoiceTurn({locale:"zh",memory:{entries:facts,focus:[],invited:[]},history:[],user});
  const voice = ask("我现在住在哪里？");
  assert.match(voice.messages[0].content,/苏州/);
  assert.doesNotMatch(voice.messages[0].content,/南京/);
  assert.deepEqual(voice.used,voice.thinkingContext.candidateMemories);
  assert.equal(ask("我钟爱的饮品是哪种？").used.length,2);
  facts.push({id:"note:edit",topic:"城市",quote:"city: 宁波",note:"manual",at:"2026-12-29",kind:"shared",speaker:"user"});
  assert.deepEqual(ask("我住在哪里？").used.map(e=>e.id),["note:edit"]);
});

test("All cold vector batches participate and a valid note after 200 invalid candidates stays visible",async () => {
  const {scoreVoiceEntries} = require("../lib/companion-voice.ts");
  const {listMemoryRecords} = require("../lib/memory-records.ts");
  const entries = Array.from({length:64},(_,i) => ({id:"e"+i,topic:"远行"+i,kind:"shared",quote:"坐船"+i}));
  const scores = await scoreVoiceEntries("旅行",entries,async texts => texts.map(()=>[1,0]));
  assert.equal(Object.keys(scores).length,64);
  assert.equal(scores.e63,1);
  const data = Array.from({length:201},(_,i) => ({
    id:"n"+i,companion_id:"amara",summary:"我喜欢木刻版画",provenance:"user_edit",
    lifecycle_state:"active",updated_at:"2026-01-01",effective_at:"2026-01-01",
    valid_until:i<200 ? "2026-01-02" : null,
  }));
  const pages = [];
  const web = createClient("https://test.invalid","offline",{global:{fetch:async url => {
    const {pathname,searchParams:q} = new URL(url);
    if (pathname.endsWith("user_profiles")) return Response.json([]);
    assert.equal(q.get("lifecycle_state"),"in.(active)");
    const offset = Number(q.get("offset"));
    pages.push(offset);
    return Response.json(data.slice(offset,offset+Number(q.get("limit"))));
  }}});
  const records = await listMemoryRecords(web,["amara"],new Date("2026-12-29"));
  assert.deepEqual(pages,[0,200]);
  assert.deepEqual(records.map(item=>item.id),["n200"]);
});

test("Deleted prior reference during retry still saves new turn facts, DB dedupes past 64 entries, and fact_key handles prefixes/occupation", async () => {
  const {db,one,turn,pointer,save,upgrade,u,c} = await setup();
  const key = process.env.EMBEDDING_API_KEY;
  delete process.env.EMBEDDING_API_KEY;
  try {
    await upgrade();
    const api = offline(db,u,c);

    // 1. Deleted dependency in context.used must NOT discard brand-new facts on retry.
    const first = await turn("我住在上海");
    const firstPtr = pointer(first);
    await save(first, firstPtr);
    const second = await turn("对了，我的职业是建筑师", { ...basic, used: [firstPtr.id] });
    assert.equal((await one("select delete_voice_memory($1,$2,$3) ok", [u, c, firstPtr.id])).ok, true);
    const savedCount = await processVoiceJob(
      api,
      second.id,
      c,
      async (_client, _model, t, used, live) => {
        assert.deepEqual(used, []);
        return readChanges(
          JSON.stringify({ items: [{ kind: "shared", quote: t.user, topic: "职业", speaker: "user", prior: 0 }] }),
          t,
          used,
          live,
        );
      },
      () => ({}),
    );
    assert.equal(savedCount, 1);
    const occRow = await one("select fact_key from voice_memory_entries where source=$1 and active", [second.id]);
    assert.equal(occRow.fact_key, "occupation");

    // 2. Prefix-tolerant single-valued update supersedes prior fact_key cleanly.
    const occUpdate = await turn("其实，我的职业是独立设计师");
    await save(occUpdate, pointer(occUpdate));
    assert.equal((await one("select count(*)::int n from voice_memory_entries where fact_key='occupation' and active")).n, 1);

    // 3. DB-level exact dedupe prevents duplicate active rows even beyond the 64-entry live window.
    const coriander = await turn("我不吃香菜");
    await save(coriander, pointer(coriander));
    for (let i = 0; i < 66; i++) {
      const filler = await turn(`今天画了第${i}张速写`);
      await save(filler, pointer(filler));
    }
    const repeat = await turn("我不吃香菜");
    const dupCount = await processVoiceJob(
      api,
      repeat.id,
      c,
      async (_client, _model, t, used, live) =>
        readChanges(
          JSON.stringify({ items: [{ kind: "shared", quote: "我不吃香菜", topic: "香菜", speaker: "user", prior: 0 }] }),
          t,
          used,
          live,
        ),
      () => ({}),
    );
    assert.equal(dupCount, 0);
    const listedAll = await listCompanionVoiceEntries(api, { ...address, limit: 100 });
    assert.equal(listedAll.filter((e) => e.quote === "我不吃香菜").length, 1);
    const limited = await listCompanionVoiceEntries(api, { ...address, limit: 5 });
    assert.equal(limited.length, 5);
  } finally {
    if (key !== undefined) process.env.EMBEDDING_API_KEY = key;
    await db.close();
  }
});

test("Deleting a preference blocks stale duplicates, allows unrelated facts and later deliberate restatements",async () => {
  const {db,one,turn,pointer,save,claim,apply,upgrade,u,c} = await setup();
  try {
    await upgrade();
    const api = offline(db,u,c);
    const original = await turn("我不吃香菜");
    const ref = pointer(original);
    await save(original,ref);
    const repeated = await turn("我不吃香菜。",{...basic,used:[ref.id]});
    const running = await claim(repeated);
    const pending = await turn("我不吃香菜，另外我喜欢葡萄",{...basic,used:[ref.id]});
    assert.deepEqual(await deleteCompanionVoiceEntry(api,{...address,entryId:ref.id}),{ok:true});
    assert.equal(await apply(repeated,running.lease,pointer(repeated)),0);
    const saved = await processVoiceJob(api,pending.id,c,async (_client,_model,t,used,live)=>{
      assert.equal(used.length,0);
      return readChanges(JSON.stringify({items:[
        {kind:"shared",topic:"香菜",quote:"我不吃香菜",speaker:"user"},
        {kind:"shared",topic:"葡萄",quote:"我喜欢葡萄",speaker:"user"},
      ]}),t,used,live);
    },()=>({}),async()=>[]);
    assert.equal(saved,1);
    assert.deepEqual((await listCompanionVoiceEntries(api,address)).map(e=>e.quote),["我喜欢葡萄"]);
    assert.doesNotMatch(JSON.stringify((await one("select focus from voice_memory_focus where source=$1",[pending.id])).focus),new RegExp(ref.id));
    assert.doesNotMatch(JSON.stringify((await db.query("select * from voice_memory_cutoffs")).rows),/香菜/);
    const again = await turn("我不吃香菜");
    assert.equal(await save(again,pointer(again)),1);
  } finally { await db.close(); }
});

test("Durable extraction receives only eligible earlier pairs, never copied transcript, withdrawn or future messages",async () => {
  const {db,one,turn,pointer,save,upgrade,u,c} = await setup();
  try {
    await upgrade();
    const api=offline(db,u,c);
    const past=await turn("我养了一只猫");
    await save(past,pointer(past));
    const withdrawn=await turn("不该进入上下文");
    await save(withdrawn,pointer(withdrawn));
    const ctx=voiceJobContext({used:[],changes:[],mode:"normal",user:"叫团子"},"好啊。",[
      {role:"user",id:past.message,content:past.question},{role:"assistant",content:"好啊。"},
      {role:"user",id:withdrawn.message,content:withdrawn.question},{role:"assistant",content:"好啊。"},
    ]);
    assert.doesNotMatch(JSON.stringify(ctx),/养了一只猫|上下文|好啊/);
    const t=await turn("叫团子",ctx);
    await one("update chat_turns set excluded=true where id=$1",[withdrawn.id]);
    const future=await turn("后来的内容");
    await save(future,pointer(future));
    let request;
    const client=()=>({chat:{completions:{create:async body=>{
      request=JSON.parse(body.messages[1].content);
      return {choices:[{finish_reason:"stop",message:{content:JSON.stringify({items:[
        {kind:"shared",topic:"猫咪",speaker:"user",quote:past.question},
        {kind:"shared",topic:"团子",speaker:"user",quote:t.question},
      ]})}}]};
    }}}});
    assert.equal(await processVoiceJob(api,t.id,c,undefined,client,async()=>[]),1);
    assert.deepEqual(request.recent,[{role:"user",text:past.question},{role:"amara",text:"好啊。"}]);
    assert.equal((await one("select pointer->>'source' id from voice_memory_entries where source=$1",[t.id])).id,t.id);
    const secret=await turn("私密轮次",basic,{ephemeral:true});
    const paused=await turn("未开启记忆",null);
    const other=randomUUID();
    await one("insert into chat_sessions(id,user_id,companion_id,title) values ($1,$2,$3,'QQ · 群组')",[other,u,c]);
    const qq=await turn("另一会话",basic,{session:other});
    await save(qq,pointer(qq));
    const clean=await turn("简短回答",{...basic,recentIds:[secret.message,paused.message,qq.message]});
    assert.deepEqual((await one("select claim_voice_job($1)->'recent' history",[clean.id])).history,[]);
  } finally {await db.close();}
});

test("Manual notes past 600 remain reachable by lexical and vector search, and are reloaded through the owner client",async () => {
  const {db,one,upgrade,u,c} = await setup();
  try {
    await upgrade();
    const api=offline(db,u,c);
    const vec=[1,...Array(1023).fill(0)];
    const weakVec=[0.45,Math.sqrt(1-0.45*0.45),...Array(1022).fill(0)];
    const lexical=await one("insert into memory_summaries(companion_id,summary,importance,provenance,effective_at) values ($1,'我最喜欢的画家是莫兰迪',4,'user_edit',now()-interval '2 days') returning id",[c]);
    const semantic=await one("insert into memory_summaries(companion_id,summary,importance,provenance,effective_at,embedding) values ($1,'我偏爱紫色的风信子',5,'user_edit',now()-interval '1 day',$2) returning id",[c,JSON.stringify(vec)]);
    await one("insert into memory_summaries(companion_id,summary,importance,provenance,effective_at,embedding) values ($1,'我绝不该被低余弦拉出来',5,'user_edit',now(),$2) returning id",[c,JSON.stringify(weakVec)]);
    await one("insert into memory_summaries(companion_id,summary,importance,provenance) select $1,'我爱散步',3,'user_edit' from generate_series(1,601)",[c]);
    await one("insert into memory_summaries(companion_id,summary,importance,provenance,valid_until) values ($1,'我喜欢画家旧记录',4,'user_edit',now()-interval '1 day')",[c]);
    assert.deepEqual((await db.query("select id from search_web_note_ids($1,$2,$3)",[u,c,["画家"]])).rows,[lexical]);
    assert.equal(await one("select id from search_web_note_ids($1,$2,$3)",[randomUUID(),c,["画家"]]),undefined);
    assert.equal((await one("select has_function_privilege('authenticated','search_web_note_ids(uuid,uuid,text[])','execute') ok")).ok,false);
    const extra=[];
    const web=createClient("https://test.invalid","offline",{global:{fetch:async url=>{
      const {pathname,searchParams:q}=new URL(url);
      if (pathname.endsWith("user_profiles")) return Response.json([]);
      assert.equal(q.get("companion_id"),"in.("+c+")");
      assert.equal(q.get("lifecycle_state"),"in.(active)");
      assert.equal(q.has("offset"),false);
      const ids=q.get("id")?.slice(4,-1).split(",") ?? null;
      if (ids) extra.push(...ids);
      const result=await db.query(`select id,companion_id,summary,provenance,importance,is_pinned,updated_at,effective_at,valid_until
        from memory_summaries where companion_id=$1 and ($2::uuid[] is null or id=any($2))
        order by effective_at desc,id limit $3`,[c,ids,Number(q.get("limit"))]);
      return Response.json(result.rows);
    }}});
    const ask=(message,vector)=>prepareCompanionVoice(api,{...address,sessionId:randomUUID(),turnId:randomUUID(),messageId:randomUUID()},
      {history:[],locale:"zh",enabled:true,ephemeral:false,durable:true,liveState:{},webDb:web,message,
        embedBatch:async texts=>texts.map(()=>vector)});
    const first=await ask("莫兰迪是谁？",null);
    assert.match(first.messages[0].content,/我最喜欢的画家是莫兰迪/);
    const second=await ask("想挑点植物",vec);
    assert.match(second.messages[0].content,/风信子/);
    assert.doesNotMatch(second.messages[0].content,/低余弦/);
    assert.doesNotMatch(first.messages[0].content,/画家旧记录/);
    assert.deepEqual(extra,[lexical.id,semantic.id]);
  } finally {await db.close();}
});

function propose(api, c, t, ...items) {
  const client = () => ({chat:{completions:{create:async () => ({
    choices:[{finish_reason:"stop", message:{content:JSON.stringify({items})}}],
  })}}});
  return processVoiceJob(api,t.id,c,undefined,client,async () => []);
}
const userFact = (topic,quote,prior=0) => ({kind:"shared",speaker:"user",topic,quote,prior});
function nextReply(api, sessionId, message, history=[]) {
  return prepareCompanionVoice(api,{...address,sessionId,turnId:randomUUID(),messageId:randomUUID()},
    {history,message,locale:"zh",enabled:true,ephemeral:false,durable:true,liveState:{},embedBatch:async()=>[]});
}

test("Hypotheticals cannot replace a city via extraction, direct RPC or a bogus prior, but explicit moves can",async () => {
  const {db,one,turn,pointer,save,upgrade,u,c} = await setup();
  try {
    await upgrade();
    const api=offline(db,u,c);
    const city=await turn("我住在北京"), old=pointer(city);
    await save(city,old);
    const ctx={...basic,used:[old.id]};
    const condition="🌳假如有一天，我住在上海，你会来看我吗？";
    const clause="我住在上海";
    const t=await turn(condition,ctx);
    assert.equal(await propose(api,c,t,userFact("上海",clause,1)),0);
    // Exercise a stale worker which did not run the new application check.
    for (const text of [condition,"我住在上海吗？","我住在上海。开玩笑的！","朋友说：“我住在上海。”"]) {
      const raw=await turn(text,ctx);
      const p={...pointer(raw,text.indexOf(clause)),length:clause.length};
      assert.equal(await save(raw,p,old.id),0,text);
    }
    const other=await turn("我想去上海旅游",ctx);
    assert.equal(await save(other,pointer(other),old.id),0);
    assert.equal((await one("select count(*)::int n from voice_memory_entries")).n,1);
    const before=await nextReply(api,city.session,"我住在哪里？");
    assert.deepEqual(before.thinkingContext.candidateMemories.map(e=>e.quote),[city.question]);
    assert.match(before.messages[0].content,/我住在北京/);
    assert.doesNotMatch(before.messages[0].content,/住在上海/);
    const moved=await turn("我以前住在北京，现在搬到杭州了",ctx);
    assert.equal(await propose(api,c,moved,userFact("杭州","现在搬到杭州了",1)),1);
    assert.deepEqual((await listCompanionVoiceEntries(api,address)).map(x=>x.quote),["现在搬到杭州了"]);
    const repeated=await turn("如果我住在青岛就好了。说真的，我住在青岛。");
    assert.equal(await propose(api,c,repeated,userFact("青岛","我住在青岛")),1);
    const current=await one("select pointer from voice_memory_entries where active and fact_key='city'");
    assert.equal(current.pointer.start,repeated.question.lastIndexOf("我住在青岛"));
    assert.equal((await one("select has_function_privilege('authenticated','voice_asserts_fact(text,integer,text)','execute') ok")).ok,false);
  } finally {await db.close();}
});

test("Identical first-person user and Amara quotes survive in both orders, including scoped deletion and replay",async () => {
  const {db,turn,pointer,save,upgrade,u,c} = await setup();
  try {
    await upgrade();
    const api=offline(db,u,c);
    const list=()=>listCompanionVoiceEntries(api,address);
    for (const [topic,ownFirst] of [["秋天",true],["春天",false]]) {
      const quote="我喜欢"+topic;
      const amara=async () => propose(api,c,await turn("你喜欢什么季节？",basic,{answer:quote}),
        {kind:"view",speaker:"amara",topic,quote});
      const user=async () => propose(api,c,await turn(quote),userFact(topic,quote));
      assert.equal(await (ownFirst ? amara() : user()),1);
      assert.equal(await (ownFirst ? user() : amara()),1);
      assert.equal(await user(),0);
      assert.deepEqual((await list()).filter(x=>x.quote===quote).map(x=>x.speaker).sort(),["amara","user"]);
    }
    const quote="下雨天就叫它蓝窗";
    const shared=await turn(quote);
    const p=pointer(shared);
    assert.equal(await save(shared,p),1);
    const asReply=async () => {
      const source=await turn("我们的暗号是什么？",basic,{answer:quote});
      return {source,ref:{...pointer(source),userQuote:false,userTopic:false,length:quote.length}};
    };
    const cross=await asReply();
    assert.equal(await save(cross.source,cross.ref,p.id),0);
    const also=await asReply();
    assert.equal(await save(also.source,also.ref),1);
    const reverse=await turn(quote);
    assert.equal(await save(reverse,pointer(reverse),also.ref.id),0);
    const delayed=await turn(quote);
    assert.deepEqual(await deleteCompanionVoiceEntry(api,{...address,entryId:p.id}),{ok:true});
    assert.equal(await save(delayed,pointer(delayed)),0);
    assert.deepEqual((await list()).filter(x=>x.quote===quote).map(x=>x.speaker),["amara"]);
    // A deletion only blocks in-flight jobs for the relevant speaker.
    const second=await turn("月亮是暗号");
    await save(second,pointer(second));
    const wait=await turn("说个暗号",basic,{answer:second.question});
    const orig=(await list()).find(x=>x.quote===second.question);
    assert.deepEqual(await deleteCompanionVoiceEntry(api,{...address,entryId:orig.id}),{ok:true});
    assert.equal(await save(wait,{...pointer(wait),userQuote:false,userTopic:false,length:second.question.length}),1);
  } finally {await db.close();}
});

test("An answer to a food question retains the restriction in the shared context and Pro, without vectors",async () => {
  const {db,turn,upgrade,u,c} = await setup();
  try {
    await upgrade();
    const api=offline(db,u,c);
    const note=await turn("我对菠萝过敏");
    assert.equal(await propose(api,c,note,userFact("过敏",note.question)),1);
    const history=[{role:"user",content:"有点饿"},{role:"assistant",content:"晚餐想吃什么？"}];
    for (const prior of [[],history]) {
      const answer=await nextReply(api,note.session,"来份菠萝炒饭吧",prior);
      assert.deepEqual(answer.thinkingContext.candidateMemories.map(x=>x.quote),[note.question]);
      assert.match(answer.messages[0].content,/我对菠萝过敏/);
    }
    const cat=await turn("我养的布偶猫叫奶球");
    assert.equal(await propose(api,c,cat,userFact("奶球",cat.question)),1);
    const answer=await nextReply(api,cat.session,"我的猫呢？");
    assert.deepEqual(answer.used.map(x=>x.quote),[cat.question]);
    assert.match(answer.messages[0].content,/奶球/);
  } finally {await db.close();}
});
