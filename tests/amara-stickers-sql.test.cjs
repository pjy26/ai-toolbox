const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { PGlite } = require("@electric-sql/pglite");
const { vector } = require("@electric-sql/pglite-pgvector");

const plan = (mode) =>
  execFileSync(process.execPath, ["scripts/schema-plan.mjs", mode], {
    encoding: "utf8",
  });

async function createDb() {
  const db = new PGlite({ extensions: { vector } });
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
    alter default privileges in schema public grant all on tables to service_role, authenticated, anon;`);
  await db.exec(plan("fresh"));
  await db.exec("grant usage on schema auth to service_role; grant all on auth.users to service_role; set role service_role");
  return db;
}

test("amara_reply_stickers.sql persists reply_sticker atomically across classic and durable voice RPCs and enforces constraints", async () => {
  const db = await createDb();
  const one = async (q, p = []) => (await db.query(q, p)).rows[0];
  try {
    const u = randomUUID();
    const c = randomUUID();
    await db.query("insert into auth.users values ($1,'stickers@example.test','{}')", [u]);
    await db.query("insert into companions(id,user_id,relationship_type) values($1,$2,'lover')", [c, u]);

    // 1) Non-durable path: finish_companion_turn_with_meta stores reply, cue, and sticker together.
    const t1 = randomUUID();
    const l1 = randomUUID();
    await db.query(
      "select begin_companion_turn($1,$2,$3,null,'承认吧你刚才故意逗我','zh',$4,'Asia/Shanghai',false)",
      [t1, u, c, l1],
    );
    await db.query(
      "select finish_companion_turn_with_meta($1,$2,'被你看穿了 😌','（差点没绷住）','mamo_hello')",
      [t1, l1],
    );
    const row1 = await one(
      "select t.reply_cue, t.reply_sticker, m.content from chat_turns t join chat_messages m on m.id=t.assistant_message_id where t.id=$1",
      [t1],
    );
    assert.equal(row1.content, "被你看穿了 😌");
    assert.equal(row1.reply_cue, "（差点没绷住）");
    assert.equal(row1.reply_sticker, "mamo_hello");

    // 2) Durable voice path: finish_voice_turn_with_sticker stores reply, cue, sticker, and outbox job atomically.
    const t2 = randomUUID();
    const l2 = randomUUID();
    await db.query(
      "select begin_companion_turn($1,$2,$3,null,'晚安啦','zh',$4,'Asia/Shanghai',false)",
      [t2, u, c, l2],
    );
    await db.query("update chat_turns set allow_memory=false where id=$1", [t2]);
    await db.query(
      "select finish_voice_turn_with_sticker($1,$2,'晚安，早点歇。',null,'mamo_nap',$3::jsonb)",
      [t2, l2, JSON.stringify({ mode: "normal", used: [], closed: [] })],
    );
    const row2 = await one(
      "select t.reply_cue, t.reply_sticker, m.content, (select count(*)::int from voice_memory_jobs j where j.source=t.id) as jobs from chat_turns t join chat_messages m on m.id=t.assistant_message_id where t.id=$1",
      [t2],
    );
    assert.equal(row2.content, "晚安，早点歇。");
    assert.equal(row2.reply_cue, null);
    assert.equal(row2.reply_sticker, "mamo_nap");
    assert.equal(row2.jobs, 1);

    // 3) CHECK constraint rejects invalid sticker IDs.
    await assert.rejects(
      db.query("update chat_turns set reply_sticker='INVALID!' where id=$1", [t1]),
    );
    await assert.rejects(
      db.query("update chat_turns set reply_sticker='../etc/passwd' where id=$1", [t1]),
    );

    // 4) Non-service roles cannot call the RPCs.
    const perms = await one(`
      select
        has_function_privilege('anon', 'public.finish_companion_turn_with_meta(uuid,uuid,text,text,text)', 'execute') as anon_meta,
        has_function_privilege('authenticated', 'public.finish_companion_turn_with_meta(uuid,uuid,text,text,text)', 'execute') as auth_meta,
        has_function_privilege('service_role', 'public.finish_companion_turn_with_meta(uuid,uuid,text,text,text)', 'execute') as svc_meta,
        has_function_privilege('anon', 'public.finish_voice_turn_with_sticker(uuid,uuid,text,text,text,jsonb)', 'execute') as anon_voice,
        has_function_privilege('authenticated', 'public.finish_voice_turn_with_sticker(uuid,uuid,text,text,text,jsonb)', 'execute') as auth_voice,
        has_function_privilege('service_role', 'public.finish_voice_turn_with_sticker(uuid,uuid,text,text,text,jsonb)', 'execute') as svc_voice
    `);
    assert.equal(perms.anon_meta, false);
    assert.equal(perms.auth_meta, false);
    assert.equal(perms.svc_meta, true);
    assert.equal(perms.anon_voice, false);
    assert.equal(perms.auth_voice, false);
    assert.equal(perms.svc_voice, true);
  } finally {
    await db.close();
  }
});
