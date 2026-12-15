const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const { PGlite } = require("@electric-sql/pglite");
const { vector } = require("@electric-sql/pglite-pgvector");

test("Mamo · real schema, scoped invite, refusal, replay, atomic adoption, memory and erasure", async () => {
  const db = new PGlite({ extensions: { vector } });
  const u = randomUUID(), c = randomUUID();
  const first = async (sql, args = []) => (await db.query(sql,args)).rows[0];
  const change = async (action,id = randomUUID(),name=null) => (await first(
    "select change_mamo($1,$2,$3,$4,$5,null,'Asia/Shanghai','zh') as result", [u,c,action,id,name])).result;
  const turn = async (action, ephemeral=false) => {
    const t=randomUUID(), lease=randomUUID();
    await db.query("select begin_companion_turn($1,$2,$3,null,'好喜欢小象','zh',$4,'Asia/Shanghai',$5)",[t,u,c,lease,ephemeral]);
    await db.query("select finish_mamo_turn($1,$2,'我也喜欢。',$3)",[t,lease,action]);
    return t;
  };
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth;
      create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);
      create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
      alter default privileges in schema public grant all on tables to service_role, authenticated, anon;`);
    await db.exec(execFileSync(process.execPath, ["scripts/schema-plan.mjs","fresh"], {encoding:"utf8"}));
    await db.exec(readFileSync("migrations/mamo_journey.sql","utf8"));
    await db.exec("set role authenticated");
    await assert.rejects(db.query("insert into companion_pets(companion_id) values($1)",[c]),/permission denied/);
    await assert.rejects(db.query("select mamo_context($1,$2)",[u,c]),/permission denied/);
    await db.exec("reset role; grant usage on schema auth to service_role; grant all on auth.users to service_role; set role service_role");
    await db.query("insert into auth.users values($1,'mamo@example.test','{}')",[u]);
    await db.query("insert into companions(id,user_id,relationship_type) values($1,$2,'lover')",[c,u]);
    assert.equal(await change("adopt",randomUUID(),"糯米"),null);
    assert.equal(await change("adopt",await turn("invite",true),"无痕"),null);
    const old = await turn("invite");
    assert.equal((await change("decline",old)).declined,true);
    assert.equal(await change("adopt",old,"旧卡"),null);
    assert.equal(await change("adopt",await turn("invite"),"重复"),null);
    const stale = await turn("reopen");
    await turn("meet");
    assert.equal(await change("adopt",stale,"过期"),null);
    const t = await turn("reopen");
    assert.equal((await first("select change_mamo($1,$2,'adopt',$3,'x') as result",[randomUUID(),c,t])).result,null);
    const state = await change("adopt",t,"糯米");
    assert.equal(state.pet.adoption_turn_id,t);
    assert.match(state.memories["mamo.identity"], /糯米/);
    assert.deepEqual(await change("adopt",t,"别名"),state);
    const renamed = await change("rename",randomUUID(),"年糕");
    assert.equal(renamed.pet.adopted_at,state.pet.adopted_at);
    assert.match(renamed.memories["mamo.identity"], /年糕/);
    assert.doesNotMatch(renamed.memories["mamo.identity"], /糯米/);
    const id=randomUUID();
    await change("pat",id);
    await change("pat",id);
    assert.match((await change("pat")).memories["mamo.play"],/耳朵/);
    assert.equal((await first("select count(*)::int n from companion_pet_events where kind='pat'")).n,2);
    assert.equal((await first("select count(*)::int n from memory_summaries")).n,2);
    const sticker=await turn("nap");
    assert.equal((await first("select mamo_effect from chat_turns where id=$1",[sticker])).mamo_effect,"nap");
    // A second relationship remains isolated even within one account.
    const other = randomUUID();
    await db.query("insert into companions(id,user_id,relationship_type,profile_key) values($1,$2,'lover','male')",[other,u]);
    assert.equal((await first("select mamo_context($1,$2) as context",[u,other])).context.pet,null);
    await db.query("insert into companion_pets(companion_id,name,adopted_at) values($1,'旧名','2026-01-01T12:00:00Z')",[other]);
    await db.exec("reset role");
    await db.exec(readFileSync("migrations/mamo_journey.sql","utf8"));
    const legacy=(await first("select mamo_context($1,$2) as context",[u,other])).context;
    assert.equal(legacy.pet.adopted_on,"2026-01-01");
    assert.match(legacy.memories["mamo.identity"],/旧名/);
    await db.query("delete from memory_summaries where companion_id=$1",[other]);
    await db.exec(readFileSync("migrations/mamo_journey.sql","utf8"));
    assert.equal((await first("select mamo_context($1,$2) as context",[u,other])).context.memories,null);
    await db.query("delete from companions where id=$1",[other]);
    await db.exec("set role service_role");
    await db.query("insert into user_settings(user_id,memory_enabled) values($1,false) on conflict(user_id) do update set memory_enabled=false",[u]);
    assert.equal((await change("letter")).memories,null);
    assert.equal((await first("select count(*)::int n from companion_pet_events where kind='letter'")).n,0);
    assert.equal((await change("delete")).pet,null);
    for (const table of ["memory_summaries","memory_versions","companion_pet_events"]) {
      assert.equal((await first("select count(*)::int n from "+table)).n,0);
    }
  } finally { await db.close(); }
});
