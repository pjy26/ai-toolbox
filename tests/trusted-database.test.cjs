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

test("clean install and upgrade preserve legacy data; retries, evidence, correction and forgetting are atomic", async () => {
  const db = new PGlite({ extensions: { vector } });
  const rows = async (q, params = []) => (await db.query(q, params)).rows;
  const one = async (q, params = []) => (await rows(q, params))[0];
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
 create schema auth;
 create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);
 create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
 alter default privileges in schema public grant all on tables to service_role, authenticated, anon;`);
    const fresh = plan("fresh"),
      cut = fresh.indexOf("-- migrations/trusted_memory.sql");
    await db.exec(fresh.replace(/commit;\s*$/, "rollback;"));
    await db.exec(fresh.slice(0, cut) + "commit;");
    const u = randomUUID(),
      c = randomUUID(),
      id = randomUUID(),
      lease = randomUUID(),
      legacy = randomUUID();
    await db.query(
      "insert into auth.users values ($1,'local@example.test','{}')",
      [u],
    );
    await db.query(
      "insert into companions(id,user_id,relationship_type) values($1,$2,'lover')",
      [c, u],
    );
    await db.query(
      "insert into memory_summaries(id,companion_id,summary) values($1,$2,'Old note')",
      [legacy, c],
    );
    await db.exec(plan("upgrade"));
    await db.exec(plan("upgrade"));
    assert.equal(
      (
        await one("select provenance from memory_summaries where id=$1", [
          legacy,
        ])
      ).provenance,
      "legacy",
    );
    await db.exec("set role authenticated");
    await assert.rejects(
      db.query("select * from claim_memory_turn(null)"),
      /permission denied/,
    );
    await db.exec("reset role;set role service_role");
    const begin = (turn, token, msg = "I live in Shanghai.", sid = null) =>
      one("select begin_companion_turn($1,$2,$3,$4,$5,'en',$6) as t", [
        turn,
        u,
        c,
        sid,
        msg,
        token,
      ]).then((r) => r.t);
    const t = await begin(id, lease);
    assert.equal(t.state, "claimed");
    assert.equal((await begin(id, randomUUID())).state, "busy");
    assert.equal(
      (await begin(id, randomUUID(), "Different payload")).state,
      "conflict",
    );
    await assert.rejects(
      db.query("select finish_companion_turn($1,$2,'stale reply')", [
        id,
        randomUUID(),
      ]),
    );
    await db.query("select finish_companion_turn($1,$2,'saved reply')", [
      id,
      lease,
    ]);
    assert.equal((await begin(id, randomUUID())).reply, "saved reply");
    assert.equal((await one("select count(*)::int n from chat_messages")).n, 2);
    const apply = async (turn, facts) => {
      const task = await one("select * from claim_memory_turn($1)", [turn]);
      assert.equal(
        (await rows("select * from claim_memory_turn($1)", [turn])).length,
        0,
      );
      await db.query("select apply_turn_memory($1,$2,$3)", [
        turn,
        task.job_lease,
        JSON.stringify({ facts, people: [] }),
      ]);
      assert.equal(
        (await rows("select * from claim_memory_turn($1)", [turn])).length,
        0,
      );
    };
    await apply(id, [
      { key: "residence", quote: "I live in Shanghai.", summary: "Lives in Shanghai", importance: 4 },
      { key: "fake", quote: "Paris", summary: "Lives in Paris", importance: 5 },
    ]);
    const first = await one(
      "select * from memory_summaries where memory_key='residence'",
    );
    assert.equal(first.source_message_id, t.message_id);
    assert.equal(first.summary, "Lives in Shanghai");
    assert.equal(first.importance, 4);
    assert.equal(
      (await rows("select id from memory_summaries where memory_key='fake'"))
        .length,
      0,
    );
    const queryVector = JSON.stringify([1,...Array(1023).fill(0)]);
    await db.query("update memory_summaries set embedding=$1::vector where id=$2",[queryVector,first.id]);
    const hits=await rows("select summary from match_memory_summaries($1,$2::vector)",[c,queryVector]);
    assert.equal(hits[0].summary,"Lives in Shanghai");
    const again=randomUUID(), againLease=randomUUID();
    await begin(again,againLease,"I live in Shanghai.",t.session_id);
    await db.query("select finish_companion_turn($1,$2,'noted')",[again,againLease]);
    await apply(again,[{key:"residence",quote:"I live in Shanghai.",summary:"Lives in Shanghai",importance:5}]);
    assert.equal((await one("select count(*)::int n from memory_evidence where memory_id=$1",[first.id])).n,2);
    assert.equal((await one("select importance from memory_summaries where id=$1",[first.id])).importance,5);
    assert.equal((await one("select count(*)::int n from amara_schema_versions where version='memory_system_v2'")).n,1);
    assert.equal((await one("select count(*)::int n from amara_schema_versions where version='dream_cognitive_layer_v1'")).n,1);
    assert.equal((await one("select count(*)::int n from amara_schema_versions where version='letters_v2'")).n,1);
    assert.equal((await one("select count(*)::int n from amara_schema_versions where version='multidimensional_memory_v1'")).n,1);
    assert.equal((await one("select count(*)::int n from amara_schema_versions where version='session_compaction_v1'")).n,1);
    assert.equal((await one("select count(*)::int n from amara_schema_versions where version='continuous_thread_v1'")).n,1);
    await db.query(
      "insert into chat_session_summaries(session_id,companion_id,user_id,rolling_summary,summary_through_at,summary_through_id,summarized_count) values($1,$2,$3,'刚才聊到搬去上海的事，泡了一壶热乌龙茶。',now(),$4,12)",
      [t.session_id, c, u, t.message_id],
    );
    await db.exec("set role authenticated");
    await assert.rejects(
      db.query("select * from chat_session_summaries"),
      /permission denied/,
    );
    await db.exec("reset role;set role service_role");
    assert.equal((await one("select count(*)::int n from chat_session_summaries where session_id=$1", [t.session_id])).n, 1);
    await db.query("update memory_summaries set is_pinned=true, pinned_at=now() where id=$1", [first.id]);
    assert.equal((await one("select is_pinned from memory_summaries where id=$1", [first.id])).is_pinned, true);
    await db.query(
      "insert into emotion_snapshots(companion_id,user_id,local_date,valence,arousal,weather_code,hour_of_day,is_late_night) values($1,$2,'2026-11-26',0.45,0.4,'sunny',23,true)",
      [c, u],
    );
    assert.equal((await one("select weather_code from emotion_snapshots where companion_id=$1", [c])).weather_code, "sunny");
    await db.query(
      "insert into memory_insights_snapshots(companion_id,user_id,locale,observation_note,comfort_style,prompt_anchor) values($1,$2,'zh','这周你总拖到很晚才睡，聊到橘猫时轻松了不少。','empathy_first','先共情再给建议')",
      [c, u],
    );
    assert.equal((await one("select comfort_style from memory_insights_snapshots where companion_id=$1", [c])).comfort_style, "empathy_first");
    await db.query(
      "insert into dream_entries(companion_id,local_date,timezone,title,content,core_emotion,key_symbols,subconscious_shift,status,generated_at) values($1,'2026-11-25','Asia/Shanghai','便利店','梦境正文内容足够长','心疼',array['橘子糖'],'温柔些','published',now())",
      [c],
    );
    const dreamRow = await one("select core_emotion, key_symbols, subconscious_shift from dream_entries where companion_id=$1", [c]);
    assert.equal(dreamRow.core_emotion, "心疼");
    assert.deepEqual(dreamRow.key_symbols, ["橘子糖"]);
    assert.equal(dreamRow.subconscious_shift, "温柔些");
    await db.query(
      "insert into letters(companion_id,user_id,title,content,locale,relationship_stage,milestone_key,status,generated_at,letter_kind,emotional_tag,written_setting,cognitive_summary,open_when_label,sequence_number) values($1,$2,'给深夜的你','这是一封足够长的信件正文，里面有~~没说出口的话~~想给你的拥抱。','zh',35,'open_when-test-1','published',now(),'open_when','心疼','凌晨两点，雨刚停','提醒你不用一个人硬撑','在我熬夜崩溃时拆开',1)",
      [c, u],
    );
    const letterRow = await one("select letter_kind, emotional_tag, written_setting, cognitive_summary, open_when_label, sequence_number from letters where companion_id=$1", [c]);
    assert.equal(letterRow.letter_kind, "open_when");
    assert.equal(letterRow.emotional_tag, "心疼");
    assert.equal(letterRow.written_setting, "凌晨两点，雨刚停");
    assert.equal(letterRow.cognitive_summary, "提醒你不用一个人硬撑");
    assert.equal(letterRow.open_when_label, "在我熬夜崩溃时拆开");
    assert.equal(letterRow.sequence_number, 1);
    const id2 = randomUUID(),
      l2 = randomUUID();
    await begin(id2, l2, "I moved to Hangzhou.", t.session_id);
    await db.query("select finish_companion_turn($1,$2,'ok')", [id2, l2]);
    await apply(id2, [{ key: "residence", quote: "I moved to Hangzhou." }]);
    const edit = (owner, version, text) =>
      one("select edit_trusted_memory($1,$2,$3,$4) as result", [
        owner,
        first.id,
        version,
        text,
      ]).then((r) => r.result);
    assert.equal(await edit(randomUUID(), 2, "Other"), "missing");
    assert.equal(await edit(u, 1, "Stale"), "conflict");
    assert.equal(await edit(u, 2, "Now in Suzhou"), "ok");
    // R5: Non-destructive user typo edits preserve historical turns and rolling summary.
    assert.equal(
      (await one("select count(*)::int n from chat_session_summaries where session_id=$1", [t.session_id])).n,
      1,
      "Editing a memory typo must NOT wipe the rolling summary",
    );
    assert.equal(
      (
        await one("select summary from memory_summaries where id=$1", [
          first.id,
        ])
      ).summary,
      "Now in Suzhou",
    );
    assert.equal(await edit(u, 3, null), "ok");
    // Explicit deletion (forgetting) excludes source turns and invalidates the rolling summary.
    assert.equal(
      (await one("select count(*)::int n from chat_session_summaries where session_id=$1", [t.session_id])).n,
      0,
      "Explicitly forgetting a memory invalidates the session rolling summary",
    );
    assert.equal(
      (await rows("select * from memory_summaries where id=$1", [first.id]))
        .length,
      0,
    );
    assert.equal(
      (await rows("select * from memory_versions where summary is not null"))
        .length,
      0,
    );
    const next = randomUUID();
    await begin(next, randomUUID(), "Next topic", t.session_id);
    assert.equal(
      (await rows("select * from turn_history($1,$2)", [next, u])).length,
      0,
    );
    const pending = randomUUID(),
      pendingLease = randomUUID();
    await begin(pending, pendingLease, "I live in Paris.", t.session_id);
    await db.query("select finish_companion_turn($1,$2,'ok')", [
      pending,
      pendingLease,
    ]);
    const running = await one("select * from claim_memory_turn($1)", [pending]);
    await db.exec("reset role");
    await db.query(
      "insert into user_settings(user_id,memory_enabled) values($1,false) on conflict(user_id) do update set memory_enabled=false",
      [u],
    );
    await assert.rejects(
      db.query("select apply_turn_memory($1,$2,$3)", [
        pending,
        running.job_lease,
        JSON.stringify({
          facts: [{ key: "residence", quote: "I live in Paris." }],
        }),
      ]),
    );
    assert.equal(
      (await one("select job_state from chat_turns where id=$1", [pending]))
        .job_state,
      "done",
    );
    const off = randomUUID(),
      offLease = randomUUID();
    await begin(off, offLease, "Private", t.session_id);
    await db.query("select finish_companion_turn($1,$2,'ok')", [off, offLease]);
    assert.equal(
      (await rows("select * from claim_memory_turn($1)", [off])).length,
      0,
    );
    await db.query(
      "update user_profiles set profile=$1 where companion_id=$2",
      [
        JSON.stringify({
          basic_info: { city: "Shanghai" },
          key_facts: ["one", "two"],
        }),
        c,
      ],
    );
    const at = (
      await one(
        "select updated_at::text at from user_profiles where companion_id=$1",
        [c],
      )
    ).at;
    assert.equal(
      (
        await one(
          "select edit_profile_fact($1,$2,array['basic_info','city'],$3,'Hangzhou',null) as result",
          [u, c, at],
        )
      ).result,
      "ok",
    );
    assert.equal(
      (
        await one(
          "select profile#>>'{basic_info,city}' city from user_profiles where companion_id=$1",
          [c],
        )
      ).city,
      null,
    );
    assert.equal(
      (
        await one(
          "select count(*)::int n from memory_summaries where provenance='user_edit' and summary='Hangzhou'",
        )
      ).n,
      1,
    );
    assert.equal(
      (
        await one(
          "select edit_profile_fact($1,$2,array['key_facts','0'],null,null,$3) result",
          [u, c, JSON.stringify("one")],
        )
      ).result,
      "ok",
    );
    assert.equal(
      (
        await one(
          "select edit_profile_fact($1,$2,array['key_facts','1'],null,null,$3) result",
          [u, c, JSON.stringify("two")],
        )
      ).result,
      "ok",
    );
  } finally {
    await db.close();
  }
});


async function createContinuousTestDb(includeContinuous = true) {
  const db = new PGlite({ extensions: { vector } });
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
    alter default privileges in schema public grant all on tables to service_role, authenticated, anon;`);
  const fresh = plan("fresh");
  await db.exec(includeContinuous ? fresh : fresh.split("-- migrations/continuous_thread.sql")[0] + "commit;");
  await db.exec("grant usage on schema auth to service_role; grant all on auth.users to service_role; set role service_role");
  return db;
}

async function seedRelationship(db, email = "continuous@example.test") {
  const user = randomUUID();
  const companion = randomUUID();
  await db.query("insert into auth.users values ($1,$2,'{}')", [user, email]);
  await db.query("insert into companions(id,user_id,relationship_type) values($1,$2,'lover')", [companion, user]);
  return { user, companion };
}

async function insertMessage(db, session, role, content, createdAt, id = randomUUID()) {
  await db.query(
    "insert into chat_messages(id,session_id,role,content,created_at) values($1,$2,$3,$4,$5)",
    [id, session, role, content, createdAt],
  );
  return id;
}

async function insertCompletedTurn(db, {
  user, companion, session, at, excluded = false, text = "historical user", reply = "historical assistant",
}) {
  const turn = randomUUID();
  const userMessage = await insertMessage(db, session, "user", text, at);
  const assistantMessage = await insertMessage(db, session, "assistant", reply, at);
  await db.query(
    `insert into chat_turns(
      id,user_id,companion_id,session_id,user_message_id,assistant_message_id,
      request_lease,request_until,locale,excluded,created_at
    ) values($1,$2,$3,$4,$5,$6,$7,now(),'en',$8,$9)`,
    [turn, user, companion, session, userMessage, assistantMessage, randomUUID(), excluded, at],
  );
  return { turn, userMessage, assistantMessage };
}

test("continuous thread merges old sessions, protects server fields, and compacts atomically", async () => {
  const db = await createContinuousTestDb();
  const rows = async (q, params = []) => (await db.query(q, params)).rows;
  const one = async (q, params = []) => (await rows(q, params))[0];
  try {
    const { user: u, companion: c } = await seedRelationship(db);
    const { companion: otherCompanion } = await seedRelationship(db, "other@example.test");
    // seedRelationship creates a second user; use an owned second companion for the cross-owner pointer check.
    const otherSession = randomUUID();
    await db.query(
      "insert into chat_sessions(id,user_id,companion_id) values($1,(select user_id from companions where id=$2),$2)",
      [otherSession, otherCompanion],
    );

    const oldSession = randomUUID(), recentSession = randomUUID(), emptySession = randomUUID();
    await db.query(
      "insert into chat_sessions(id,user_id,companion_id,created_at,updated_at) values($1,$2,$3,'2026-01-01','2026-01-02')",
      [oldSession, u, c],
    );
    await db.query(
      "insert into chat_sessions(id,user_id,companion_id,created_at,updated_at) values($1,$2,$3,'2026-01-03','2026-01-04')",
      [recentSession, u, c],
    );
    await db.query(
      "insert into chat_sessions(id,user_id,companion_id,created_at,updated_at) values($1,$2,$3,'2026-01-05','2026-01-06')",
      [emptySession, u, c],
    );
    const excluded = await insertCompletedTurn(db, {
      user: u, companion: c, session: oldSession, at: "2026-01-02T00:00:00Z", excluded: true,
      text: "excluded old question", reply: "excluded old reply",
    });
    const invalidating = await insertCompletedTurn(db, {
      user: u, companion: c, session: oldSession, at: "2026-01-02T01:00:00Z",
      text: "old question later corrected", reply: "old reply later corrected",
    });
    const recent = await insertCompletedTurn(db, {
      user: u, companion: c, session: recentSession, at: "2026-01-04T00:00:00Z",
      text: "recent primary question", reply: "recent primary reply",
    });
    const oldProactive = await insertMessage(
      db, oldSession, "assistant", "old proactive still visible", "2026-01-02T02:00:00Z",
    );

    // A forged pointer to another companion's session is repaired, and the
    // newest non-empty owned session wins over the newer empty session.
    const sortTime = async () => Date.parse((await one("select updated_at from companions where id=$1", [c])).updated_at);
    await db.exec("reset role; alter table companions disable trigger companions_set_updated_at");
    await db.query("update companions set updated_at='2001-01-01T00:00:00Z' where id=$1", [c]);
    await db.exec("alter table companions enable trigger companions_set_updated_at; set role service_role");
    const originalSortTime = await sortTime();
    await db.query("update companions set primary_session_id=$1 where id=$2", [otherSession, c]);
    assert.equal(await sortTime(), originalSortTime);
    await db.query("update companions set suggested_openers=$1 where id=$2", [{ entries: [], attempt_at: "2026-01-04" }, c]);
    assert.equal(await sortTime(), originalSortTime);
    const ensured = await one("select ensure_primary_session($1,$2) as id", [u, c]);
    assert.equal(ensured.id, recentSession);
    const concurrentEnsures = await Promise.all(
      Array.from({ length: 6 }, () => one("select ensure_primary_session($1,$2) as id", [u, c])),
    );
    assert.deepEqual(new Set(concurrentEnsures.map((row) => row.id)), new Set([recentSession]));
    assert.equal((await one("select count(*)::int n from chat_sessions where companion_id=$1", [c])).n, 3);
    assert.equal(await sortTime(), originalSortTime);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await db.query("update companions set user_nickname='Visible profile edit' where id=$1", [c]);
    assert.notEqual(await sortTime(), originalSortTime);

    const blank = await seedRelationship(db, "blank-race@example.test");
    const blankEnsures = await Promise.all(
      Array.from({ length: 6 }, () => one("select ensure_primary_session($1,$2) as id", [blank.user, blank.companion])),
    );
    assert.equal(new Set(blankEnsures.map((row) => row.id)).size, 1);
    assert.equal((await one("select count(*)::int n from chat_sessions where companion_id=$1", [blank.companion])).n, 1);
    const emptyState = (await one("select companion_proactive_state($1,$2) as state", [blank.user, blank.companion])).state;
    assert.deepEqual(emptyState, { has_messages: false, last_message: null, last_proactive_at: null });

    const tiedAt = "2026-02-01T00:00:00.000Z";
    const tiedIds = [];
    for (const [index, session] of [oldSession, recentSession, oldSession, recentSession].entries()) {
      tiedIds.push(await insertMessage(
        db,
        session,
        index % 2 === 0 ? "user" : "assistant",
        `tied message ${index}`,
        tiedAt,
      ));
    }
    const expectedPage = await rows(
      "select id from chat_messages where session_id=any($1::uuid[]) order by created_at desc,id desc",
      [[oldSession, recentSession, emptySession]],
    );
    const page1 = await rows(
      "select * from companion_thread_page($1,$2,null,null,2)",
      [u, c],
    );
    const page2 = await rows(
      "select * from companion_thread_page($1,$2,$3,$4,2)",
      [u, c, page1.at(-1).created_at, page1.at(-1).id],
    );
    assert.equal(page1.length, 2);
    assert.equal(page2.length, 2);
    assert.deepEqual([...page1, ...page2].map((row) => row.id), expectedPage.slice(0, 4).map((row) => row.id));
    assert.equal(new Set([...page1, ...page2].map((row) => row.id)).size, 4);

    const allThread = await rows("select * from companion_thread_page($1,$2,null,null,100)", [u, c]);
    assert.equal(allThread.some((row) => row.id === excluded.userMessage), true, "excluded user text stays visible");
    assert.equal(allThread.some((row) => row.id === excluded.assistantMessage), true, "excluded reply stays visible");
    assert.equal(allThread.find((row) => row.id === recent.assistantMessage).is_proactive, false);
    assert.equal(allThread.find((row) => row.id === oldProactive).is_proactive, true);
    const proactiveState = (await one("select companion_proactive_state($1,$2) as state", [u, c])).state;
    assert.equal(proactiveState.has_messages, true);
    assert.equal(proactiveState.last_message.role, allThread[0].role);
    assert.equal(proactiveState.last_message.is_proactive, allThread[0].is_proactive);
    assert.equal(Date.parse(proactiveState.last_message.created_at), Date.parse(allThread[0].created_at));
    assert.ok(proactiveState.last_proactive_at);

    const begin = (turn, text, lease = randomUUID()) =>
      one("select begin_companion_turn($1,$2,$3,null,$4,'en',$5) as result", [turn, u, c, text, lease])
        .then((row) => row.result);
    const firstTurn = randomUUID(), firstLease = randomUUID();
    const first = await begin(firstTurn, "first null-session turn", firstLease);
    await db.query("select finish_companion_turn($1,$2,'first saved reply')", [firstTurn, firstLease]);
    const secondTurn = randomUUID();
    const second = await begin(secondTurn, "second null-session turn");
    assert.equal(first.session_id, recentSession);
    assert.equal(second.session_id, recentSession);
    assert.equal((await one("select primary_session_id from companions where id=$1", [c])).primary_session_id, recentSession);

    const history = await rows("select * from turn_history($1,$2)", [secondTurn, u]);
    assert.equal(history.length > 0, true);
    assert.equal(history.every((row) => Boolean(row.id)), true);
    assert.equal(history.some((row) => row.id === oldProactive), true, "model history crosses old sessions");
    assert.equal(history.some((row) => row.id === excluded.userMessage), false);
    assert.equal(history.some((row) => row.id === excluded.assistantMessage), false);
    const eligible = await rows("select * from memory_eligible_messages where companion_id=$1 and user_id=$2", [c, u]);
    assert.equal(eligible.some((row) => row.id === excluded.userMessage || row.id === excluded.assistantMessage), false);

    const compacted = await one(
      `select commit_session_compaction(
        $1,$2,$3,null,null,$4,$5,$6,1,$7::uuid[]
      ) as result`,
      [u, c, recentSession, "first atomic summary", "2026-01-04T00:00:00Z", recent.assistantMessage, [recent.assistantMessage]],
    );
    assert.equal(compacted.result, "compacted");
    const stale = await one(
      `select commit_session_compaction(
        $1,$2,$3,null,null,$4,$5,$6,1,$7::uuid[]
      ) as result`,
      [u, c, recentSession, "stale overwrite must not win", "2026-01-04T00:00:00Z", recent.assistantMessage, [recent.assistantMessage]],
    );
    assert.equal(stale.result, "conflict");
    assert.equal((await one("select rolling_summary from chat_session_summaries where companion_id=$1", [c])).rolling_summary, "first atomic summary");

    // Excluding a turn in an old session clears the summary stored against the
    // primary session for the whole relationship.
    await db.query("update chat_turns set excluded=true where id=$1", [invalidating.turn]);
    assert.equal((await one("select count(*)::int n from chat_session_summaries where companion_id=$1", [c])).n, 0);

    // The HTTP route asks for 101 rows to detect another page after exactly 100.
    await db.query(
      `insert into chat_messages(session_id,role,content,created_at)
       select $1,'assistant','lookahead '||n,'2026-03-01'::timestamptz+n*interval '1 microsecond'
       from generate_series(1,101) n`,
      [recentSession],
    );
    const lookAhead = await rows("select * from companion_thread_page($1,$2,null,null,101)", [u, c]);
    assert.equal(lookAhead.length, 101);
    const capped = await rows("select * from companion_thread_page($1,$2,null,null,999)", [u, c]);
    assert.equal(capped.length, 101);

    await db.exec("set role authenticated");
    for (const query of [
      "select ensure_primary_session(null,null)",
      "select * from companion_thread_page(null,null,null,null,1)",
      "select companion_proactive_state(null,null)",
      "select * from turn_history(null,null)",
    ]) {
      await assert.rejects(db.query(query), /permission denied/);
    }
    await assert.rejects(
      db.query("update companions set primary_session_id=null where id=$1", [c]),
      /permission denied/,
    );
    await assert.rejects(
      db.query("update companions set suggested_openers='[]' where id=$1", [c]),
      /permission denied/,
    );
    await db.exec("reset role");
    assert.equal((await one("select has_column_privilege('authenticated','public.companions','companion_name','UPDATE') as allowed")).allowed, true);
    assert.equal((await one("select has_column_privilege('authenticated','public.companions','stage_date','UPDATE') as allowed")).allowed, true);
    assert.equal((await one("select has_column_privilege('authenticated','public.companions','primary_session_id','UPDATE') as allowed")).allowed, false);
    assert.equal((await one("select has_column_privilege('authenticated','public.companions','suggested_openers','UPDATE') as allowed")).allowed, false);
  } finally {
    await db.close();
  }
});

test("append_companion_greeting rechecks ordered rules and serializes concurrent callers", async () => {
  const db = await createContinuousTestDb();
  const one = async (q, params = []) => (await db.query(q, params)).rows[0];
  try {
    const { user: u, companion: c } = await seedRelationship(db, "greeting@example.test");
    const session = (await one("select ensure_primary_session($1,$2) as id", [u, c])).id;
    const append = (companion = c, target = session, dream = false, text = "hello") =>
      one(
        "select append_companion_greeting($1,$2,$3,$4,'UTC',$5) as result",
        [u, companion, target, text, dream],
      ).then((row) => row.result);

    const raced = await Promise.all(Array.from({ length: 6 }, (_, index) => append(c, session, false, `hello ${index}`)));
    assert.equal(raced.filter((result) => result.state === "inserted").length, 1);
    assert.equal(raced.filter((result) => result.state === "not_due").length, 5);
    assert.equal((await one("select count(*)::int n from chat_messages where session_id=$1", [session])).n, 1);

    // Under 72 hours, even a due Dream cannot repeat an unanswered proactive.
    await db.query("update chat_messages set created_at=clock_timestamp()-interval '71 hours' where session_id=$1", [session]);
    assert.equal((await append(c, session, true, "too soon")).state, "not_due");
    await db.query("update chat_messages set created_at=clock_timestamp()-interval '73 hours' where session_id=$1", [session]);
    assert.equal((await append(c, session, true, "after seventy two hours")).state, "inserted");

    // The daily cap still wins after the user has replied.
    const daily = await seedRelationship(db, "daily@example.test");
    const dailySession = (await one("select ensure_primary_session($1,$2) as id", [daily.user, daily.companion])).id;
    const dailyAppend = () => one(
      "select append_companion_greeting($1,$2,$3,'daily','UTC',true) as result",
      [daily.user, daily.companion, dailySession],
    ).then((row) => row.result);
    assert.equal((await dailyAppend()).state, "inserted");
    await insertMessage(db, dailySession, "user", "user replied", new Date().toISOString());
    assert.equal((await dailyAppend()).state, "not_due");

    // A normal recent message permits a Dream, but not an ordinary return.
    const dream = await seedRelationship(db, "dream@example.test");
    const dreamSession = (await one("select ensure_primary_session($1,$2) as id", [dream.user, dream.companion])).id;
    await insertMessage(db, dreamSession, "user", "recent ordinary message", new Date(Date.now() - 3600_000).toISOString());
    const dreamResult = await one(
      "select append_companion_greeting($1,$2,$3,'dream opening','UTC',true) as result",
      [dream.user, dream.companion, dreamSession],
    );
    assert.equal(dreamResult.result.state, "inserted");

    const ordinary = await seedRelationship(db, "ordinary@example.test");
    const ordinarySession = (await one("select ensure_primary_session($1,$2) as id", [ordinary.user, ordinary.companion])).id;
    await insertMessage(db, ordinarySession, "user", "too recent", new Date(Date.now() - 3600_000).toISOString());
    assert.equal((await one(
      "select append_companion_greeting($1,$2,$3,'quiet','UTC',false) as result",
      [ordinary.user, ordinary.companion, ordinarySession],
    )).result.state, "not_due");
    await db.query("update chat_messages set created_at=clock_timestamp()-interval '26 hours' where session_id=$1", [ordinarySession]);
    assert.equal((await one(
      "select append_companion_greeting($1,$2,$3,'new day','UTC',false) as result",
      [ordinary.user, ordinary.companion, ordinarySession],
    )).result.state, "inserted");

    await assert.rejects(
      db.query("select append_companion_greeting($1,$2,$3,'wrong owner','UTC',false)", [u, c, ordinarySession]),
      /Session does not belong/,
    );
  } finally {
    await db.close();
  }
});


test("continuous_thread migration clears legacy summaries once and remains retryable", async () => {
  const { readFileSync } = require("node:fs");
  const { join } = require("node:path");
  const migration = readFileSync(join(__dirname, "..", "migrations", "continuous_thread.sql"), "utf8");
  const db = await createContinuousTestDb(false);
  const one = async (q, params = []) => (await db.query(q, params)).rows[0];
  try {
    const { user, companion } = await seedRelationship(db, "retry@example.test");
    const session = randomUUID();
    await db.query("insert into chat_sessions(id,user_id,companion_id) values($1,$2,$3)", [session, user, companion]);
    const message = await insertMessage(db, session, "user", "summary source", "2026-03-01T00:00:00Z");
    // This is the actual pre-continuous_thread table shape: no user_id column.
    await db.query(
      `insert into chat_session_summaries(
        session_id,companion_id,rolling_summary,summary_through_at,summary_through_id,summarized_count
      ) values($1,$2,'legacy summary','2026-03-01T00:00:00Z',$3,1)`,
      [session, companion, message],
    );
    await db.exec("reset role");
    await db.exec(migration);
    assert.equal((await one("select count(*)::int n from chat_session_summaries where companion_id=$1", [companion])).n, 0);

    await db.query(
      `insert into chat_session_summaries(
        session_id,companion_id,user_id,rolling_summary,summary_through_at,summary_through_id,summarized_count
      ) values($1,$2,$3,'current summary','2026-03-01T00:00:00Z',$4,1)`,
      [session, companion, user, message],
    );
    await db.exec(migration);
    await db.exec(migration);
    assert.equal(
      (await one("select count(*)::int n from chat_session_summaries where companion_id=$1", [companion])).n,
      1,
      "retrying an installed migration must not erase current summaries",
    );
    assert.equal((await one("select count(*)::int n from amara_schema_versions where version='continuous_thread_v1'")).n, 1);
  } finally {
    await db.close();
  }
});

test("knapp_relationship_v1 protects server-owned relationship columns, audit table, and updated_at ordering", async () => {
  const db = await createContinuousTestDb(true);
  const one = async (q, params = []) => (await db.query(q, params)).rows[0];
  try {
    const { user, companion } = await seedRelationship(db, "knapp@example.test");
    assert.equal((await one("select count(*)::int n from amara_schema_versions where version='knapp_relationship_v1'")).n, 1);

    // authenticated must not mutate server-owned relationship_state or persona_rhythm, nor read audit table.
    assert.equal(
      (await one("select has_column_privilege('authenticated','public.companions','relationship_state','UPDATE') as allowed")).allowed,
      false,
    );
    assert.equal(
      (await one("select has_column_privilege('authenticated','public.companions','persona_rhythm','UPDATE') as allowed")).allowed,
      false,
    );
    assert.equal(
      (await one("select has_table_privilege('authenticated','public.relationship_evaluations','SELECT') as allowed")).allowed,
      false,
    );

    // Updating relationship_state / persona_rhythm as service_role must not bump companions.updated_at.
    await db.exec("set role service_role");
    await db.query("update companions set updated_at='2026-01-01T00:00:00Z' where id=$1", [companion]);
    const before = (await one("select updated_at from companions where id=$1", [companion])).updated_at;
    await db.query(
      "update companions set relationship_state=$2::jsonb, persona_rhythm=$3::jsonb where id=$1",
      [
        companion,
        JSON.stringify({ version: 1, stage: "experimenting", peak_stage: "experimenting", track: "coming_together" }),
        JSON.stringify({ reply_length: "brief", bubble_split: "single", playfulness: "soft" }),
      ],
    );
    const after = (await one("select updated_at from companions where id=$1", [companion])).updated_at;
    assert.equal(new Date(after).toISOString(), new Date(before).toISOString());

    await db.query(
      `insert into relationship_evaluations(companion_id,user_id,local_date,previous_stage,next_stage,disclosure_level,drift_score,surge_detected)
       values($1,$2,'2026-12-07','initiating','experimenting','M',0.0,true)`,
      [companion, user],
    );
    assert.equal((await one("select count(*)::int n from relationship_evaluations where companion_id=$1", [companion])).n, 1);
  } finally {
    await db.close();
  }
});

test("memory_reliability_v3 retires supersede_keys without excluding turns and freezes published dreams and letters", async () => {
  const db = await createContinuousTestDb(true);
  const rows = async (q, params = []) => (await db.query(q, params)).rows;
  const one = async (q, params = []) => (await rows(q, params))[0];
  try {
    const { user, companion } = await seedRelationship(db, "v3@example.test");
    assert.equal((await one("select count(*)::int n from amara_schema_versions where version='memory_reliability_v3'")).n, 1);

    // 1) Seed an initial fact, then supersede it on a later turn without excluding the earlier turn.
    const t1 = randomUUID(), l1 = randomUUID();
    const b1 = (await one("select begin_companion_turn($1,$2,$3,null,'The talk is tomorrow.','en',$4) as r", [t1, user, companion, l1])).r;
    await db.query("select finish_companion_turn($1,$2,'good luck')", [t1, l1]);
    const job1 = await one("select * from claim_memory_turn($1)", [t1]);
    await db.query("select apply_turn_memory($1,$2,$3)", [
      t1,
      job1.job_lease,
      JSON.stringify({
        facts: [{ key: "ongoing.talk_pending", quote: "The talk is tomorrow.", summary: "Talk is scheduled for tomorrow", importance: 4 }],
        people: [],
      }),
    ]);

    const t2 = randomUUID(), l2 = randomUUID();
    await one("select begin_companion_turn($1,$2,$3,$4,'The talk went great!','en',$5) as r", [t2, user, companion, b1.session_id, l2]);
    await db.query("select finish_companion_turn($1,$2,'glad to hear it')", [t2, l2]);
    const job2 = await one("select * from claim_memory_turn($1)", [t2]);
    await db.query("select apply_turn_memory($1,$2,$3)", [
      t2,
      job2.job_lease,
      JSON.stringify({
        facts: [{ key: "ongoing.talk_outcome", quote: "The talk went great!", summary: "Talk went great", importance: 3 }],
        supersede_keys: ["ongoing.talk_pending"],
        people: [],
      }),
    ]);

    assert.equal((await rows("select id from memory_summaries where companion_id=$1 and memory_key='ongoing.talk_pending'", [companion])).length, 0);
    assert.equal((await rows("select id from memory_summaries where companion_id=$1 and memory_key='ongoing.talk_outcome'", [companion])).length, 1);
    assert.equal((await one("select status from memory_versions where companion_id=$1 and memory_key='ongoing.talk_pending'", [companion])).status, "superseded");
    assert.equal((await one("select excluded from chat_turns where id=$1", [t1])).excluded, false, "Superseding completed fact must not exclude historical chat turn");

    // 2) Published dream_entries freeze title/content/local_date while permitting engaged_at & soft delete.
    const dreamId = (await one(
      "insert into dream_entries(companion_id,local_date,timezone,title,content,status,generated_at) values($1,'2026-12-08','UTC','Frozen Dream','Original dream prose that must stay immutable.','published',now()) returning id",
      [companion],
    )).id;
    await assert.rejects(
      db.query("update dream_entries set title='Mutated Title' where id=$1", [dreamId]),
      /immutable/i,
    );
    await assert.rejects(
      db.query("update dream_entries set content='Rewritten prose' where id=$1", [dreamId]),
      /immutable/i,
    );
    await db.query("update dream_entries set engaged_at=now() where id=$1", [dreamId]);
    await db.query("update dream_entries set status='deleted' where id=$1", [dreamId]);
    assert.equal((await one("select status from dream_entries where id=$1", [dreamId])).status, "deleted");

    // 3) Published letters freeze title/content while permitting read_at, user_reply, and soft delete.
    const letterId = (await one(
      "insert into letters(companion_id,user_id,title,content,locale,relationship_stage,milestone_key,status,generated_at) values($1,$2,'Frozen Letter','Original letter body that must stay unchanged for the reader.','en',25,'getting-acquainted','published',now()) returning id",
      [companion, user],
    )).id;
    await assert.rejects(
      db.query("update letters set title='Changed Letter Title' where id=$1", [letterId]),
      /immutable/i,
    );
    await db.query("update letters set read_at=now(), user_reply='Thank you' where id=$1", [letterId]);
    await db.query("update letters set status='deleted' where id=$1", [letterId]);
    assert.equal((await one("select status from letters where id=$1", [letterId])).status, "deleted");

    // 4) memory_reliability_v4: companion-scoped FIFO claim drains older pending turns without head-of-line deadlock.
    assert.equal((await one("select count(*)::int n from amara_schema_versions where version='memory_reliability_v4'")).n, 1);
    await db.exec("set role authenticated");
    await assert.rejects(
      db.query("select * from claim_companion_memory_turn($1)", [companion]),
      /permission denied/,
    );
    await db.exec("reset role;set role service_role");

    const t3 = randomUUID(), l3 = randomUUID();
    const t4 = randomUUID(), l4 = randomUUID();
    await one("select begin_companion_turn($1,$2,$3,$4,'Older pending turn','en',$5) as r", [t3, user, companion, b1.session_id, l3]);
    await db.query("select finish_companion_turn($1,$2,'reply 3')", [t3, l3]);
    await one("select begin_companion_turn($1,$2,$3,$4,'Newer pending turn','en',$5) as r", [t4, user, companion, b1.session_id, l4]);
    await db.query("select finish_companion_turn($1,$2,'reply 4')", [t4, l4]);

    // Legacy single-turn claim on t4 would stall behind t3, whereas companion-scoped claim drains t3 first, then t4.
    assert.equal((await rows("select * from claim_memory_turn($1)", [t4])).length, 0);
    const claimedFirst = await one("select * from claim_companion_memory_turn($1)", [companion]);
    assert.equal(claimedFirst.id, t3);
    // While t3 is running, companion-scoped claim must preserve FIFO ordering and return nothing.
    assert.equal((await rows("select * from claim_companion_memory_turn($1)", [companion])).length, 0);
    await db.query("select apply_turn_memory($1,$2,$3)", [t3, claimedFirst.job_lease, JSON.stringify({ facts: [], people: [] })]);

    const claimedSecond = await one("select * from claim_companion_memory_turn($1)", [companion]);
    assert.equal(claimedSecond.id, t4);
    await db.query("select apply_turn_memory($1,$2,$3)", [t4, claimedSecond.job_lease, JSON.stringify({ facts: [], people: [] })]);
    assert.equal((await rows("select * from claim_companion_memory_turn($1)", [companion])).length, 0);
  } finally {
    await db.close();
  }
});
