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

test("interaction_memory_v1 SQL invariants: monotonic turn_seq, idempotent dedup, out-of-order safety, erase scrubbing, and RLS", async () => {
  const db = await createDb();
  const one = async (q, p = []) => (await db.query(q, p)).rows[0];
  try {
    const u = randomUUID();
    const c = randomUUID();
    await db.query("insert into auth.users values ($1,'interact@example.test','{}')", [u]);
    await db.query("insert into companions(id,user_id,relationship_type) values($1,$2,'lover')", [c, u]);

    // 1) Monotonic server-assigned turn_seq on chat_turns
    const t1 = randomUUID(), l1 = randomUUID();
    const t2 = randomUUID(), l2 = randomUUID();
    await db.query("select begin_companion_turn($1,$2,$3,null,'网站终于上线了','zh',$4,'Asia/Shanghai',false)", [t1, u, c, l1]);
    await db.query("select finish_companion_turn($1,$2,'恭喜开张！')", [t1, l1]);
    await db.query("select begin_companion_turn($1,$2,$3,null,'今天又在等路人甲','zh',$4,'Asia/Shanghai',false)", [t2, u, c, l2]);
    await db.query("select finish_companion_turn($1,$2,'给他留个靠窗位子。')", [t2, l2]);

    const turnRows = (await db.query("select id, user_message_id, assistant_message_id, turn_seq from chat_turns where companion_id=$1 order by turn_seq asc", [c])).rows;
    assert.equal(turnRows.length, 2);
    assert.ok(Number(turnRows[1].turn_seq) > Number(turnRows[0].turn_seq), "turn_seq must strictly increase in conversation order");

    const seq1 = Number(turnRows[0].turn_seq);
    const seq2 = Number(turnRows[1].turn_seq);
    const msg1 = turnRows[0].user_message_id;
    const msg2 = turnRows[1].user_message_id;
    const reply1 = turnRows[0].assistant_message_id;

    // 2) Out-of-order async write (Turn 2 written BEFORE Turn 1) + idempotent duplicate insert
    await db.query(
      `insert into interaction_events(user_id, companion_id, seq, topic_key, scene_key, topic_label, scope_owner, scope_keywords, op, source_message_id, source_role, prior_reply_id, evidence_kind, verified, until_seq)
       values($1,$2,$3,'site-01','visitor-news','自己做的网站收到注册','self',array['网站','注册'],'repair',$4,'user',$5,'specificReaction',true,$6)`,
      [u, c, seq2, msg2, reply1, seq2 + 12],
    );
    await db.query(
      `insert into interaction_events(user_id, companion_id, seq, topic_key, scene_key, topic_label, scope_owner, scope_keywords, op, source_message_id, source_role, origin_message_id, evidence_kind, literal, meaning, verified)
       values($1,$2,$3,'site-01','visitor-news','自己做的网站收到注册','self',array['网站','注册'],'adopt',$4,'user',$5,'usedInContext','路人甲','自己找到网站的陌生访客',true)
       on conflict (companion_id, topic_key, scene_key, source_message_id, op) where source_message_id is not null do nothing`,
      [u, c, seq1, msg1, reply1],
    );
    // Duplicate delivery of Turn 1 adopt must be silently ignored
    await db.query(
      `insert into interaction_events(user_id, companion_id, seq, topic_key, scene_key, topic_label, scope_owner, scope_keywords, op, source_message_id, source_role, origin_message_id, evidence_kind, literal, meaning, verified)
       values($1,$2,$3,'site-01','visitor-news','自己做的网站收到注册','self',array['网站','注册'],'adopt',$4,'user',$5,'usedInContext','路人甲','自己找到网站的陌生访客',true)
       on conflict (companion_id, topic_key, scene_key, source_message_id, op) where source_message_id is not null do nothing`,
      [u, c, seq1, msg1, reply1],
    );

    const ordered = (await db.query("select seq, op, literal from interaction_events where companion_id=$1 order by seq asc", [c])).rows;
    assert.equal(ordered.length, 2, "Duplicate delivery must be deduplicated");
    assert.equal(ordered[0].op, "adopt", "Query order follows original turn seq, not async write time");
    assert.equal(ordered[1].op, "repair");

    // 3) Synchronous erase_interaction_scope allocates higher seq and scrubs prior content
    const eraseSeq = Number((await one("select erase_interaction_scope($1,$2,'site-01','visitor-news') as s", [u, c])).s);
    assert.ok(eraseSeq > seq2, "Erase tombstone must have strictly higher seq than prior turns");

    const afterErase = (await db.query("select seq, op, literal, meaning, topic_label, scope_keywords from interaction_events where companion_id=$1 order by seq asc", [c])).rows;
    assert.equal(afterErase.length, 3);
    assert.equal(afterErase[0].literal, null, "Erased scope must scrub old literal");
    assert.equal(afterErase[0].meaning, null, "Erased scope must scrub old meaning");
    assert.equal(afterErase[0].topic_label, null, "Erased scope must scrub old topic_label");
    assert.equal(afterErase[2].op, "erase");
    assert.equal(afterErase[2].literal, null, "Erase tombstone itself must be contentless");

    // 4) Phase 2 curiosity_guidance_v1: preference_value accepts 'shareView' and rejects unknown values
    const t3 = randomUUID(), l3 = randomUUID();
    await db.query("select begin_companion_turn($1,$2,$3,null,'以后聊电影多说说你怎么想','zh',$4,'Asia/Shanghai',false)", [t3, u, c, l3]);
    await db.query("select finish_companion_turn($1,$2,'好呀，那我以后先亮观点。')", [t3, l3]);
    const turn3 = await one("select user_message_id, turn_seq from chat_turns where id=$1", [t3]);
    await db.query(
      `insert into interaction_events(user_id, companion_id, seq, topic_key, scene_key, topic_label, scope_owner, scope_keywords, op, source_message_id, source_role, preference_value, explicit_future, verified)
       values($1,$2,$3,'movies','taste-chat','聊电影偏好','self',array['电影'],'preference',$4,'user','shareView',true,true)`,
      [u, c, Number(turn3.turn_seq), turn3.user_message_id],
    );
    await assert.rejects(
      db.query(
        `insert into interaction_events(user_id, companion_id, seq, topic_key, scene_key, op, source_message_id, source_role, preference_value, explicit_future, verified)
         values($1,$2,$3,'movies','taste-chat','preference',$4,'user','invalidStyle',true,true)`,
        [u, c, Number(turn3.turn_seq) + 1, randomUUID()],
      ),
      /check constraint/i,
    );

    // 5) RLS: authenticated & anon cannot access interaction_events directly
    await db.exec("set role authenticated");
    await assert.rejects(
      db.query("select * from interaction_events"),
      /permission denied/i,
      "authenticated role must not read/write interaction_events directly",
    );
    await db.exec("set role service_role");
  } finally {
    await db.close();
  }
});
