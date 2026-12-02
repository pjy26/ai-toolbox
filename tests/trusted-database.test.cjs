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
    assert.equal(
      (
        await one("select summary from memory_summaries where id=$1", [
          first.id,
        ])
      ).summary,
      "Now in Suzhou",
    );
    assert.equal(await edit(u, 3, null), "ok");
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
