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

async function createV5Db() {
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

test("v5 SQL invariants: R1 lease-expiry reclaims never burn attempts and poison-pill emits failed event", async () => {
  const db = await createV5Db();
  const one = async (q, p = []) => (await db.query(q, p)).rows[0];
  try {
    const u = randomUUID(), c = randomUUID(), t1 = randomUUID(), l1 = randomUUID();
    await db.query("insert into auth.users values ($1,'r1@example.test','{}')", [u]);
    await db.query("insert into companions(id,user_id,relationship_type) values($1,$2,'lover')", [c, u]);
    await db.query("select begin_companion_turn($1,$2,$3,null,'I love oolong tea.','en',$4,'Asia/Shanghai')", [t1, u, c, l1]);
    await db.query("select finish_companion_turn($1,$2,'Nice!')", [t1, l1]);

    // Simulate 6 consecutive platform hard-kills (claim -> lease expires -> reclaim):
    for (let i = 0; i < 6; i += 1) {
      const claimed = await one("select * from claim_companion_memory_turn($1)", [c]);
      assert.ok(claimed, `claim #${i + 1} must succeed`);
      assert.equal(claimed.attempts, 0, "lease-expiry reclaim must NOT increment error attempts");
      assert.equal(claimed.job_state, "running");
      await db.query("update chat_turns set next_attempt_at = now() - interval '1 second' where id = $1", [t1]);
    }
    // Turn must STILL not be failed and must succeed on the 7th claim:
    const finalClaim = await one("select * from claim_companion_memory_turn($1)", [c]);
    assert.ok(finalClaim);
    assert.equal(finalClaim.job_state, "running");
    assert.equal(finalClaim.reclaims, 6);
    await db.query("select apply_turn_memory($1,$2,$3)", [t1, finalClaim.job_lease, JSON.stringify({ facts: [], people: [] })]);
    assert.equal((await one("select job_state from chat_turns where id=$1", [t1])).job_state, "done");

    // Poison-pill reclaim cap (>=20) marks failed AND records a memory_extract_failed event in product_events.
    const t2 = randomUUID(), l2 = randomUUID();
    await db.query("select begin_companion_turn($1,$2,$3,null,'Crash turn','en',$4,'UTC')", [t2, u, c, l2]);
    await db.query("select finish_companion_turn($1,$2,'ok')", [t2, l2]);
    await db.query("update chat_turns set job_state='running', reclaims=20, next_attempt_at=now()-interval '1 second' where id=$1", [t2]);
    const nothing = await one("select * from claim_companion_memory_turn($1)", [c]);
    assert.equal(nothing, undefined);
    assert.equal((await one("select job_state from chat_turns where id=$1", [t2])).job_state, "failed");
    const ev = await one("select event_name, metadata from product_events where companion_id=$1 and event_name='memory_extract_failed'", [c]);
    assert.ok(ev, "SQL failure transition must emit memory_extract_failed product_event");
    assert.equal(ev.metadata.reason, "reclaim_limit_exceeded");
  } finally {
    await db.close();
  }
});

test("v5 SQL invariants: R2 background traffic cannot starve interactive quota; deferred companion skipped globally", async () => {
  const db = await createV5Db();
  const one = async (q, p = []) => (await db.query(q, p)).rows[0];
  try {
    const u1 = randomUUID(), u2 = randomUUID();
    await db.query("insert into auth.users values ($1,'u1@example.test','{}'), ($2,'u2@example.test','{}')", [u1, u2]);

    // Exhaust background user limit (limit=2) AND background global limit (limit=2).
    const bg1 = (await one("select acquire_scoped_generation_slot($1,$2,'background',2,2,5,35) as r", [u1, randomUUID()])).r;
    const bg2 = (await one("select acquire_scoped_generation_slot($1,$2,'background',2,2,5,35) as r", [u1, randomUUID()])).r;
    const bg3 = (await one("select acquire_scoped_generation_slot($1,$2,'background',2,2,5,35) as r", [u1, randomUUID()])).r;
    assert.equal(bg1.allowed, true);
    assert.equal(bg2.allowed, true);
    assert.equal(bg3.allowed, false, "background bucket is exhausted");

    // Interactive slot for BOTH u1 (same user) and u2 (global) must remain completely unaffected!
    const fg1 = (await one("select acquire_scoped_generation_slot($1,$2,'interactive',2,2,5,35) as r", [u1, randomUUID()])).r;
    const fg2 = (await one("select acquire_scoped_generation_slot($1,$2,'interactive',2,2,5,35) as r", [u2, randomUUID()])).r;
    assert.equal(fg1.allowed, true, "same-user interactive chat must not 429 due to background load");
    assert.equal(fg2.allowed, true, "other-user interactive chat must not 429 due to background global load");

    // Skipping a deferred companion in claim_memory_turn lets other companions drain immediately.
    const c1 = randomUUID(), c2 = randomUUID();
    await db.query("insert into companions(id,user_id,relationship_type) values($1,$2,'lover'),($3,$4,'lover')", [c1, u1, c2, u2]);
    const t1 = randomUUID(), l1 = randomUUID(), t2 = randomUUID(), l2 = randomUUID();
    await db.query("select begin_companion_turn($1,$2,$3,null,'First user','en',$4,'UTC')", [t1, u1, c1, l1]);
    await db.query("select finish_companion_turn($1,$2,'ok')", [t1, l1]);
    await db.query("select begin_companion_turn($1,$2,$3,null,'Second user','en',$4,'UTC')", [t2, u2, c2, l2]);
    await db.query("select finish_companion_turn($1,$2,'ok')", [t2, l2]);

    const skippedFirst = await one("select * from claim_memory_turn(null, $1::uuid[])", [[c1]]);
    assert.equal(skippedFirst.companion_id, c2, "excluding deferred companion c1 must claim c2");
  } finally {
    await db.close();
  }
});

test("v5 SQL invariants: R3 35s lease, R4 prev_active_at snapshot, R5 non-destructive overwrite & per-update people pruning, R8 selective updated_at", async () => {
  const db = await createV5Db();
  const one = async (q, p = []) => (await db.query(q, p)).rows[0];
  try {
    const u = randomUUID(), c = randomUUID();
    await db.query("insert into auth.users values ($1,'r5@example.test','{}')", [u]);
    await db.query("insert into profiles(id,membership_type,membership_expires_at) values($1,'plus_monthly',now()+interval '30 days') on conflict(id) do update set membership_type='plus_monthly', membership_expires_at=now()+interval '30 days'", [u]);
    await db.query("insert into companions(id,user_id,relationship_type,last_active_at) values($1,$2,'lover',now()-interval '15 days')", [c, u]);

    // R3 & R4 & R10: Turn 1 snapshots prev_active_at (15 days ago), timezone, and 35s lease.
    const t1 = randomUUID(), l1 = randomUUID();
    const b1 = (await one("select begin_companion_turn($1,$2,$3,null,'周四有面试，林琳昨天搬家了。','zh',$4,'Asia/Shanghai') as r", [t1, u, c, l1])).r;
    const turn1Row = await one("select prev_active_at, timezone, extract(epoch from (request_until - created_at)) as lease_secs from chat_turns where id=$1", [t1]);
    assert.ok(turn1Row.lease_secs <= 40, `R3: lease must be <= maxDuration+margin, got ${turn1Row.lease_secs}s`);
    assert.equal(turn1Row.timezone, "Asia/Shanghai");
    assert.ok(Date.now() - Date.parse(turn1Row.prev_active_at) >= 14.5 * 86400 * 1000, "R4: prev_active_at preserves 15-day silence");

    // Simulate onPersist mutating companions.last_active_at to now(): prev_active_at must remain 15 days ago.
    await db.query("select finish_companion_turn($1,$2,'加油！')", [t1, l1]);
    await db.query("update companions set last_active_at = now() where id = $1", [c]);
    const stillOld = await one("select prev_active_at from chat_turns where id=$1", [t1]);
    assert.equal(Date.parse(stillOld.prev_active_at), Date.parse(turn1Row.prev_active_at));

    // Apply Turn 1 memory: Fact + Person (林琳) + Moment + rolling summary.
    const claim1 = await one("select * from claim_companion_memory_turn($1)", [c]);
    await db.query("select apply_turn_memory($1,$2,$3)", [
      t1,
      claim1.job_lease,
      JSON.stringify({
        facts: [{ key: "ongoing.interview", quote: "周四有面试", summary: "2026年12月10日面试", importance: 4, event_date: "2026-12-10" }],
        people: [{ name: "林琳", quote: "林琳昨天搬家了", summary: "林琳昨天搬家了" }],
        event: { type: "milestone", quote: "周四有面试", description: "你告诉我周四要参加面试" },
      }),
    ]);
    await db.query(
      "insert into chat_session_summaries(session_id,companion_id,user_id,rolling_summary,summary_through_at,summary_through_id,summarized_count) values($1,$2,$3,'周一聊了面试和林琳搬家的事',now(),$4,10)",
      [b1.session_id, c, u, b1.message_id],
    );

    // R5: Turn 2 corrects the interview to Friday — overwrites same key `ongoing.interview`.
    const t2 = randomUUID(), l2 = randomUUID();
    const b2 = (await one("select begin_companion_turn($1,$2,$3,$4,'其实不是周四面试，是周五。','zh',$5,'Asia/Shanghai') as r", [t2, u, c, b1.session_id, l2])).r;
    await db.query("select finish_companion_turn($1,$2,'记下啦，周五加油！')", [t2, l2]);
    const claim2 = await one("select * from claim_companion_memory_turn($1)", [c]);
    await db.query("select apply_turn_memory($1,$2,$3)", [
      t2,
      claim2.job_lease,
      JSON.stringify({
        facts: [{ key: "ongoing.interview", quote: "其实不是周四面试，是周五。", summary: "2026年12月11日面试", importance: 4, event_date: "2026-12-11" }],
        people: [],
      }),
    ]);

    // Invariant R5: Updating key K MUST NOT exclude Turn 1 or delete unrelated Moment, Person, or Summary!
    assert.equal((await one("select excluded from chat_turns where id=$1", [t1])).excluded, false);
    assert.equal((await one("select count(*)::int n from relationship_events where companion_id=$1", [c])).n, 1);
    assert.equal((await one("select count(*)::int n from chat_session_summaries where companion_id=$1", [c])).n, 1);
    const peopleAfterOverwrite = (await one("select profile->'important_people' as p from user_profiles where companion_id=$1", [c])).p;
    assert.equal(peopleAfterOverwrite.length, 1);
    assert.equal(peopleAfterOverwrite[0].name, "林琳");

    // R5 per-update people pruning: add a 2nd update to 林琳 from Turn 2, then explicitly exclude Turn 2.
    await db.query(
      `update user_profiles set profile = jsonb_set(profile, '{important_people}', $2::jsonb) where companion_id = $1`,
      [
        c,
        JSON.stringify([
          {
            name: "林琳",
            notes: "林琳安顿好了",
            source_message_id: b2.message_id,
            updates: [
              { text: "林琳安顿好了", source_message_id: b2.message_id },
              { text: "林琳昨天搬家了", source_message_id: b1.message_id },
            ],
          },
        ]),
      ],
    );
    await db.query("update chat_turns set excluded = true where id = $1", [t2]);
    const peopleAfterPrune = (await one("select profile->'important_people' as p from user_profiles where companion_id=$1", [c])).p;
    assert.equal(peopleAfterPrune.length, 1, "Person must survive when earlier non-excluded updates remain");
    assert.equal(peopleAfterPrune[0].updates.length, 1);
    assert.equal(peopleAfterPrune[0].updates[0].text, "林琳昨天搬家了");
    assert.equal(peopleAfterPrune[0].source_message_id, b1.message_id);

    // R8: Pinning/unpinning & importance bumps MUST NOT refresh memory_summaries.updated_at.
    const mem = await one("select id, updated_at from memory_summaries where companion_id=$1 and memory_key='ongoing.interview'", [c]);
    await db.query("update memory_summaries set updated_at = '2026-11-01T00:00:00Z' where id = $1", [mem.id]);
    const oldMemUpdatedAt = (await one("select updated_at from memory_summaries where id=$1", [mem.id])).updated_at;
    await new Promise((r) => setTimeout(r, 20));
    await db.query("update memory_summaries set is_pinned = true, pinned_at = now(), importance = 5 where id = $1", [mem.id]);
    const afterPinUpdatedAt = (await one("select updated_at from memory_summaries where id=$1", [mem.id])).updated_at;
    assert.equal(Date.parse(afterPinUpdatedAt), Date.parse(oldMemUpdatedAt), "R8: pin/importance must not bump updated_at");

    // R11: Updating important_people MUST NOT bump user_profiles.updated_at.
    await db.query("update user_profiles set profile = profile || '{\"basic_info\":{\"city\":\"Shanghai\"}}'::jsonb where companion_id = $1", [c]);
    await db.exec("reset role; alter table user_profiles disable trigger user_profiles_set_updated_at");
    await db.query("update user_profiles set updated_at = '2026-10-01T00:00:00Z' where companion_id = $1", [c]);
    await db.exec("alter table user_profiles enable trigger user_profiles_set_updated_at; set role service_role");
    const oldProfileAt = (await one("select updated_at from user_profiles where companion_id=$1", [c])).updated_at;
    await new Promise((r) => setTimeout(r, 20));
    await db.query("update user_profiles set profile = jsonb_set(profile, '{important_people}', '[{\"name\":\"阿哲\"}]'::jsonb) where companion_id = $1", [c]);
    const afterPeopleMergeAt = (await one("select updated_at from user_profiles where companion_id=$1", [c])).updated_at;
    assert.equal(Date.parse(afterPeopleMergeAt), Date.parse(oldProfileAt), "R11: people merge must not bump user_profiles.updated_at");
  } finally {
    await db.close();
  }
});

test("v5 SQL invariants: R11 Chronicles stats ignore 600-row cap & R12 paid-only nightly scan reaches users beyond rank 150", async () => {
  const db = await createV5Db();
  const rows = async (q, p = []) => (await db.query(q, p)).rows;
  const one = async (q, p = []) => (await rows(q, p))[0];
  try {
    // R11: Seed 700 user messages across 25 distinct days (would lose earlier days under limit 600).
    const u = randomUUID(), c = randomUUID(), sid = randomUUID();
    await db.query("insert into auth.users values ($1,'chron@example.test','{}')", [u]);
    await db.query("insert into companions(id,user_id,relationship_type) values($1,$2,'lover')", [c, u]);
    await db.query("insert into chat_sessions(id,user_id,companion_id) values($1,$2,$3)", [sid, u, c]);
    await db.query(
      `insert into chat_messages(session_id, role, content, created_at)
       select $1, 'user', 'msg ' || n,
              date_trunc('day', now()) - ((n % 25) * interval '1 day') + ((n % 12) * interval '1 hour')
       from generate_series(1, 700) n`,
      [sid],
    );
    const stats = (
      await one(
        "select companion_chronicles_stats($1,$2,'UTC', now() - interval '30 days', (now() - interval '30 days')::date) as s",
        [u, c],
      )
    ).s;
    assert.equal(stats.daily_counts.length, 25, "All 25 active days must appear with no 600-row truncation");
    const totalCount = stats.daily_counts.reduce((acc, d) => acc + d.count, 0);
    assert.equal(totalCount, 700);

    // R12: Seed 160 active FREE companions + 5 older PAID companions ranked after #160.
    const paidCompanionIds = [];
    for (let i = 0; i < 160; i += 1) {
      const uid = randomUUID(), cid = randomUUID();
      await db.query("insert into auth.users values ($1,$2,'{}')", [uid, `free${i}@example.test`]);
      await db.query("insert into profiles(id,membership_type) values($1,'free') on conflict(id) do update set membership_type='free'", [uid]);
      await db.query("insert into companions(id,user_id,relationship_type,last_active_at) values($1,$2,'lover', now() - ($3 * interval '1 minute'))", [cid, uid, i]);
    }
    for (let i = 0; i < 5; i += 1) {
      const uid = randomUUID(), cid = randomUUID();
      paidCompanionIds.push(cid);
      await db.query("insert into auth.users values ($1,$2,'{}')", [uid, `paid${i}@example.test`]);
      await db.query("insert into profiles(id,membership_type,membership_expires_at) values($1,'plus_monthly', now() + interval '30 days') on conflict(id) do update set membership_type='plus_monthly', membership_expires_at=now()+interval '30 days'", [uid]);
      await db.query("insert into companions(id,user_id,relationship_type,last_active_at) values($1,$2,'lover', now() - interval '10 days' - ($3 * interval '1 minute'))", [cid, uid, i]);
    }

    const dreamCandidates = await rows("select id from list_nightly_dream_candidates(200, 0)");
    const letterCandidates = await rows("select id from list_letter_auto_candidates(200, 0)");
    const dreamIds = new Set(dreamCandidates.map((r) => r.id));
    const letterIds = new Set(letterCandidates.map((r) => r.id));
    for (const pid of paidCompanionIds) {
      assert.equal(dreamIds.has(pid), true, "R12: Paid user beyond rank 150 must be scanned for Dreams");
      assert.equal(letterIds.has(pid), true, "R12: Paid user beyond rank 150 must be scanned for Letters");
    }
    assert.equal(dreamCandidates.length, 5, "Free users must never consume dream scan slots");
    assert.equal(letterCandidates.length, 5, "Free users must never consume letter scan slots");
  } finally {
    await db.close();
  }
});
