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

async function createV6Db() {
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

test("v6 SQL invariants: P1-01 ephemeral scope isolates off-the-record turns from normal turn_history and memory_eligible_messages", async () => {
  const db = await createV6Db();
  const one = async (q, p = []) => (await db.query(q, p)).rows[0];
  try {
    const u = randomUUID(), c = randomUUID();
    await db.query("insert into auth.users values ($1,'ephemeral@example.test','{}')", [u]);
    await db.query("insert into companions(id,user_id,relationship_type) values($1,$2,'lover')", [c, u]);

    // Turn 1: Normal turn
    const t1 = randomUUID(), l1 = randomUUID();
    await db.query("select begin_companion_turn($1,$2,$3,null,'平时喜欢喝乌龙茶','zh',$4,'Asia/Shanghai',false)", [t1, u, c, l1]);
    await db.query("select finish_companion_turn($1,$2,'记下来啦，乌龙茶挺清爽的。')", [t1, l1]);

    // Turn 2: Ephemeral turn with unique sentinel nickname
    const t2 = randomUUID(), l2 = randomUUID();
    await db.query("select begin_companion_turn($1,$2,$3,null,'我的秘密绰号是星雾七号','zh',$4,'Asia/Shanghai',true)", [t2, u, c, l2]);
    const t2Row = await one("select is_ephemeral, allow_memory from chat_turns where id=$1", [t2]);
    assert.equal(t2Row.is_ephemeral, true);
    assert.equal(t2Row.allow_memory, false);
    await db.query("select finish_companion_turn($1,$2,'好，只在这一刻听着。')", [t2, l2]);
    const t2Done = await one("select job_state from chat_turns where id=$1", [t2]);
    assert.equal(t2Done.job_state, "done", "Ephemeral turn must never enqueue memory extraction");

    // Turn 3: Second ephemeral turn CAN still see Turn 2 for multi-turn coherence while ephemeral is ON
    const t3 = randomUUID(), l3 = randomUUID();
    await db.query("select begin_companion_turn($1,$2,$3,null,'刚才那个绰号只是随口说说','zh',$4,'Asia/Shanghai',true)", [t3, u, c, l3]);
    const ephHistory = (await db.query("select content from turn_history($1,$2)", [t3, u])).rows.map((r) => r.content);
    assert.ok(ephHistory.some((c) => c.includes("星雾七号")), "Active ephemeral streak stays coherent");
    await db.query("select finish_companion_turn($1,$2,'嗯，懂的。')", [t3, l3]);

    // Turn 4: Back to NORMAL mode -> MUST NOT see Turn 2 or Turn 3 in turn_history!
    const t4 = randomUUID(), l4 = randomUUID();
    await db.query("select begin_companion_turn($1,$2,$3,null,'叫我原来的名字就好','zh',$4,'Asia/Shanghai',false)", [t4, u, c, l4]);
    const normalHistory = (await db.query("select content from turn_history($1,$2)", [t4, u])).rows.map((r) => r.content);
    assert.ok(normalHistory.some((c) => c.includes("乌龙茶")), "Normal history remains intact");
    assert.ok(!normalHistory.some((c) => c.includes("星雾七号")), "Normal mode must NEVER see ephemeral turn content");
    assert.ok(!normalHistory.some((c) => c.includes("刚才那个绰号")), "Normal mode must NEVER see any ephemeral follow-up");

    // memory_eligible_messages (used by session compaction, dreams, letters) MUST also exclude ephemeral turns
    const eligible = (await db.query("select content from memory_eligible_messages where companion_id=$1", [c])).rows.map((r) => r.content);
    assert.ok(eligible.some((c) => c.includes("乌龙茶")));
    assert.ok(!eligible.some((c) => c.includes("星雾七号")), "Compaction/eligible view must exclude ephemeral messages");
  } finally {
    await db.close();
  }
});

test("v6 SQL invariants: P1-03 forgetting manual memory clears companion-wide compaction summary and memory_retractions table works", async () => {
  const db = await createV6Db();
  const one = async (q, p = []) => (await db.query(q, p)).rows[0];
  try {
    const u = randomUUID(), c = randomUUID();
    await db.query("insert into auth.users values ($1,'retract@example.test','{}')", [u]);
    await db.query("insert into companions(id,user_id,relationship_type) values($1,$2,'lover')", [c, u]);

    // Ensure a primary session and a rolling session summary mentioning a manual card's entity
    const sid = (await one("select ensure_primary_session($1,$2) as id", [u, c])).id;
    await db.query(
      "insert into chat_session_summaries(session_id, companion_id, user_id, rolling_summary, summary_through_at, summarized_count) values($1,$2,$3,'聊到了松针九号',now(),6)",
      [sid, c, u],
    );

    // Insert a manual memory card (source_message_id IS NULL)
    const manualMem = await one(
      "insert into memory_summaries(companion_id, memory_key, summary, importance, provenance) values($1,'lifestyle.manual_pine','松针九号',4,'user_edit') returning id",
      [c],
    );

    // Forget the manual memory card
    const status = (await one("select edit_trusted_memory($1,$2,1,null) as r", [u, manualMem.id])).r;
    assert.equal(status, "ok");

    // Companion-wide rolling summary MUST be invalidated even though source_message_id was NULL!
    const summaryCount = (await one("select count(*)::int as cnt from chat_session_summaries where companion_id=$1", [c])).cnt;
    assert.equal(summaryCount, 0, "Forgetting a manual memory card must clear companion-wide rolling compaction summary");

    // memory_retractions accepts hashed tokens cleanly
    await db.query(
      "insert into memory_retractions(companion_id, memory_key_hash, entity_hashes) values($1,$2,$3)",
      [c, "hash_key_1", ["hash_entity_pine9"]],
    );
    const retractions = (await db.query("select entity_hashes from memory_retractions where companion_id=$1", [c])).rows;
    assert.equal(retractions.length, 1);
    assert.deepEqual(retractions[0].entity_hashes, ["hash_entity_pine9"]);
  } finally {
    await db.close();
  }
});

test("v6 SQL invariants: P2-01 match_memory_summaries_v2 recalls associative cues at cosine ~0.45 while filtering low noise", async () => {
  const db = await createV6Db();
  try {
    const u = randomUUID(), c = randomUUID();
    await db.query("insert into auth.users values ($1,'recall@example.test','{}')", [u]);
    await db.query("insert into companions(id,user_id,relationship_type) values($1,$2,'lover')", [c, u]);

    // Build unit vectors of dim 1024:
    // query = [1, 0, 0, ...]
    // associative = [0.45, sqrt(1 - 0.45^2), 0, ...] -> cosine = 0.45 (passes >= 0.42)
    // noise = [0.20, sqrt(1 - 0.20^2), 0, ...] -> cosine = 0.20 (rejected < 0.42)
    const makeVec = (x) => {
      const arr = new Array(1024).fill(0);
      arr[0] = x;
      arr[1] = Math.sqrt(Math.max(0, 1 - x * x));
      return `[${arr.join(",")}]`;
    };

    await db.query(
      "insert into memory_summaries(companion_id, memory_key, summary, importance, embedding) values($1,'interests.puzzle','喜欢拼环形拼图',3,$2::vector), ($1,'lifestyle.noise','完全无关的噪声',3,$3::vector)",
      [c, makeVec(0.45), makeVec(0.2)],
    );

    const hits = (
      await db.query("select summary from match_memory_summaries_v2($1, $2::vector, 6)", [c, makeVec(1.0)])
    ).rows;
    assert.deepEqual(hits.map((r) => r.summary), ["喜欢拼环形拼图"]);
  } finally {
    await db.close();
  }
});

test("Isolated chat persists verbatim, replays once, and never queues a memory job", async () => {
  const db = await createV6Db();
  const one = async (q, p = []) => (await db.query(q, p)).rows[0];
  try {
    const u = randomUUID(), c = randomUUID(), t = randomUUID(), lease = randomUUID();
    const { webChatSessionId } = require("../lib/chat-session.ts");
    const sid = webChatSessionId(u, c);
    await db.query("insert into auth.users values ($1,'chat@example.test','{}')", [u]);
    await db.query("insert into companions(id,user_id,relationship_type) values($1,$2,'lover')", [c, u]);
    const old = (await one("select ensure_primary_session($1,$2) as id", [u,c])).id;
    await db.query("insert into chat_messages(session_id,role,content) values($1,'assistant','old')", [old]);
    await db.query("insert into chat_sessions(id,user_id,companion_id,title) values($1,$2,$3,'新对话')", [sid,u,c]);
    const begin = "select begin_companion_turn($1,$2,$3,$4,'hello','zh',$5,'UTC',false) as result";
    assert.equal((await one(begin, [t,u,c,sid,lease])).result.state, "claimed");
    const saved = await one("update chat_turns set allow_memory=false where id=$1 and user_id=$2 and companion_id=$3 and session_id=$4 and request_lease=$5 and is_ephemeral=false and assistant_message_id is null returning created_at", [t,u,c,sid,lease]);
    assert.ok(saved.created_at);
    const reply = "  a\n\na\n\nb  ";
    const finish = "select finish_companion_turn_with_cue($1,$2,$3,$4)";
    const cue = "（安静听着）";
    await assert.rejects(db.query(finish, [t,randomUUID(),reply,cue]));
    await assert.rejects(db.query(finish, [t,lease,reply,"invalid\ncue"]));
    assert.equal((await one("select assistant_message_id from chat_turns where id=$1", [t])).assistant_message_id, null);
    await db.query(finish, [t,lease,reply,cue]);
    await assert.rejects(db.query(finish, [t,lease,"replacement","（轻声）"]));
    assert.equal((await one("select reply_cue from chat_turns where id=$1", [t])).reply_cue, cue);
    assert.equal((await one("select has_function_privilege('authenticated','finish_companion_turn_with_cue(uuid,uuid,text,text)','execute') as ok")).ok, false);
    assert.deepEqual(await one("select job_state,allow_memory,is_ephemeral from chat_turns where id=$1", [t]),
      { job_state: "done", allow_memory: false, is_ephemeral: false });
    const replay = (await one(begin, [t,u,c,sid,randomUUID()])).result;
    assert.equal(replay.state, "complete");
    assert.equal(replay.reply, reply);
    assert.equal((await one("select count(*)::int as n from chat_messages where session_id=$1", [sid])).n, 2);
    assert.equal((await one("select content from chat_messages where session_id=$1", [old])).content, "old");
    assert.equal((await db.query("select * from claim_memory_turn($1)", [t])).rows.length, 0);
  } finally {
    await db.close();
  }
});
