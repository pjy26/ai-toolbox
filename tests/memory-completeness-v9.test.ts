import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { canAccessConsoleFeature, canPinMemories } from "../lib/access";
import { prepareVoiceTurn, readChanges } from "../lib/amara-lab";
import {
  clearCompanionMemories,
  excludeCompanionTurn,
  prepareCompanionVoice,
  processVoiceJob,
} from "../lib/companion-voice";
import { estimateTurnEmotion } from "../lib/voice-sidecar";

const freshPlan = () =>
  execFileSync(process.execPath, ["scripts/schema-plan.mjs", "fresh"], { encoding: "utf8" });

async function createV9TestDb() {
  const db = new PGlite({ extensions: { vector } });
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
    alter default privileges in schema public grant all on tables to service_role, authenticated, anon;
  `);
  await db.exec(freshPlan());
  await db.exec("grant usage on schema auth to service_role; grant all on auth.users to service_role; set role service_role;");
  return db;
}

test("Plus excludes Multidimensional Memory (insights) and Core Pinning, keeping them strictly Premium-only", () => {
  assert.equal(canAccessConsoleFeature("free", "insights"), false);
  assert.equal(canAccessConsoleFeature("plus", "insights"), false);
  assert.equal(canAccessConsoleFeature("premium", "insights"), true);

  assert.equal(canPinMemories("free"), false);
  assert.equal(canPinMemories("plus"), false);
  assert.equal(canPinMemories("premium"), true);
});

test("memory_paused keeps messages sent while memory_enabled=false out of memory_eligible_messages even after re-enabling", async () => {
  const db = await createV9TestDb();
  const one = async (sql: string, args: unknown[] = []) => (await db.query(sql, args)).rows[0] as any;
  const rows = async (sql: string, args: unknown[] = []) => (await db.query(sql, args)).rows as any[];
  try {
    const userId = randomUUID();
    const companionId = randomUUID();
    await one("insert into auth.users(id, email, raw_user_meta_data) values ($1, 'v9@example.test', '{}')", [userId]);
    await one("insert into companions(id, user_id, relationship_type) values ($1, $2, 'lover')", [companionId, userId]);

    // 1. Normal turn while memory_enabled = true
    const t1 = randomUUID(), l1 = randomUUID();
    const c1 = (await one("select begin_companion_turn($1,$2,$3,null,'开启记忆时的句子','zh',$4,'Asia/Shanghai',false) v", [t1, userId, companionId, l1])).v;
    await one("update chat_turns set allow_memory=false where id=$1", [t1]);
    await one("select finish_voice_turn($1,$2,'收到啦。',null,$3)", [t1, l1, JSON.stringify({ mode: "normal", used: [], closed: [], skip: false })]);

    // 2. Turn off memory_enabled -> send normal (non-ephemeral) turn
    await one("insert into user_settings(user_id, memory_enabled) values ($1, false) on conflict(user_id) do update set memory_enabled=false", [userId]);
    const t2 = randomUUID(), l2 = randomUUID();
    await one("select begin_companion_turn($1,$2,$3,$4,'关闭记忆期间的私话','zh',$5,'Asia/Shanghai',false) v", [t2, userId, companionId, c1.session_id, l2]);
    await one("update chat_turns set allow_memory=false where id=$1", [t2]);
    await one("select finish_companion_turn($1,$2,'我只当场听着。')", [t2, l2]);

    const pausedFlag = await one("select memory_paused from chat_turns where id=$1", [t2]);
    assert.equal(pausedFlag.memory_paused, true);

    // 3. Re-enable memory_enabled later -> t2 must STILL never enter memory_eligible_messages or voice_memory_sources!
    await one("update user_settings set memory_enabled=true where user_id=$1", [userId]);
    const eligible = await rows("select content from memory_eligible_messages where companion_id=$1 order by created_at asc", [companionId]);
    assert.deepEqual(eligible.map((r) => r.content), ["开启记忆时的句子", "收到啦。"]);

    const voiceSources = await rows("select question from voice_memory_sources where companion_id=$1", [companionId]);
    assert.deepEqual(voiceSources.map((r) => r.question), ["开启记忆时的句子"]);

    // Browser role cannot invoke new v9 RPCs directly.
    await db.exec("set role authenticated;");
    await assert.rejects(db.query("select exclude_companion_turn(null,null,null,null)"), /permission denied/);
    await assert.rejects(db.query("select clear_companion_memories(null,null,false)"), /permission denied/);
    await assert.rejects(db.query("select voice_peer_sessions(null,null,null)"), /permission denied/);
  } finally {
    await db.close();
  }
});

test("QQ private chat preserves long-term voice memories across /new resets while isolating Web, groups, and other QQ OpenIDs", async () => {
  const db = await createV9TestDb();
  const one = async (sql: string, args: unknown[] = []) => (await db.query(sql, args)).rows[0] as any;
  try {
    const u = randomUUID();
    const c = randomUUID();
    await one("insert into auth.users(id, email, raw_user_meta_data) values ($1, 'qqpeer@example.test', '{}')", [u]);
    await one("insert into companions(id, user_id, relationship_type) values ($1, $2, 'lover')", [c, u]);

    const peerAHash = createHash("sha256").update("qq-openid-alice").digest("hex").slice(0, 16);
    const peerBHash = createHash("sha256").update("qq-openid-bob").digest("hex").slice(0, 16);
    const groupHash = createHash("sha256").update("qq-group-1").digest("hex").slice(0, 16);

    const sAlice1 = randomUUID();
    const sAlice2 = randomUUID();
    const sBob = randomUUID();
    const sGroup = randomUUID();
    const sWeb = randomUUID();

    await one("insert into chat_sessions(id,user_id,companion_id,title) values ($1,$2,$3,$4)", [sAlice1, u, c, `QQ · 新对话 · 私聊 ${peerAHash}`]);
    await one("insert into chat_sessions(id,user_id,companion_id,title) values ($1,$2,$3,$4)", [sAlice2, u, c, `QQ · 新对话 · 私聊 ${peerAHash} · 1798800000000`]);
    await one("insert into chat_sessions(id,user_id,companion_id,title) values ($1,$2,$3,$4)", [sBob, u, c, `QQ · 新对话 · 私聊 ${peerBHash}`]);
    await one("insert into chat_sessions(id,user_id,companion_id,title) values ($1,$2,$3,$4)", [sGroup, u, c, `QQ · 新对话 · 群 ${groupHash}`]);
    await one("insert into chat_sessions(id,user_id,companion_id,title) values ($1,$2,$3,'新对话')", [sWeb, u, c]);

    const runTurn = async (session: string, question: string, answer = "记下了。") => {
      const id = randomUUID(), lease = randomUUID();
      await one("select begin_companion_turn($1,$2,$3,$4,$5,'zh',$6,'Asia/Shanghai',false)", [id, u, c, session, question, lease]);
      await one("update chat_turns set allow_memory=false where id=$1", [id]);
      await one("select finish_voice_turn($1,$2,$3,null,$4)", [id, lease, answer, JSON.stringify({ mode: "normal", used: [], closed: [], skip: false })]);
      const job = (await one("select claim_voice_job($1) v", [id])).v;
      const ptr = {
        id: randomUUID(),
        source: id,
        session,
        kind: "shared",
        userQuote: true,
        userTopic: true,
        start: 0,
        length: question.length,
        topicStart: 0,
        topicLength: 2,
      };
      await one("select apply_voice_job($1,$2,$3)", [id, job.lease, JSON.stringify([{ pointer: ptr }])]);
      return { id, ptr };
    };

    // Alice session 1: states city & allergy
    await runTurn(sAlice1, "我住在上海");
    const allergy = await runTurn(sAlice1, "我对芒果过敏");
    // Bob, Group, and Web have their own facts
    await runTurn(sBob, "我住在深圳");
    await runTurn(sGroup, "我住在成都");
    await runTurn(sWeb, "我住在北京");

    // Alice runs /new -> sAlice2 recalls Alice's facts from sAlice1, NOT Bob's, Group's, or Web's!
    const recallAlice2 = (await one("select recall_voice_memory($1,$2,$3,$4,null) v", [u, c, sAlice2, ["芒果", "住在"]])).v;
    assert.equal(recallAlice2.refs.length, 2);
    assert.equal(recallAlice2.focus.length, 0, "/new must keep short-term focus clean");

    // Alice updates her city in sAlice2 -> supersedes sAlice1's city across peer sessions!
    await runTurn(sAlice2, "我现在搬到杭州了");
    const afterMove = (await one("select recall_voice_memory($1,$2,$3,$4,null) v", [u, c, sAlice2, ["住在"]])).v;
    const cityRefs = afterMove.refs.filter((r: any) => r.factKey === "city");
    assert.equal(cityRefs.length, 1);
    assert.equal(cityRefs[0].session, sAlice2);

    // Deleting allergy in sAlice2 removes it and blocks stale duplicates in both sAlice1 and sAlice2
    assert.equal((await one("select delete_voice_memory($1,$2,$3) ok", [u, c, allergy.ptr.id])).ok, true);
    const afterDel = (await one("select recall_voice_memory($1,$2,$3,$4,null) v", [u, c, sAlice2, ["芒果"]])).v;
    assert.equal(afterDel.refs.some((r: any) => r.id === allergy.ptr.id), false);

    // Bob, Group, and Web remain completely isolated
    const recallBob = (await one("select recall_voice_memory($1,$2,$3,$4,null) v", [u, c, sBob, ["住在", "芒果"]])).v;
    assert.equal(recallBob.refs.length, 1);
    assert.equal(recallBob.refs[0].session, sBob);

    const recallWeb = (await one("select recall_voice_memory($1,$2,$3,$4,null) v", [u, c, sWeb, ["住在", "芒果"]])).v;
    assert.equal(recallWeb.refs.length, 1);
    assert.equal(recallWeb.refs[0].session, sWeb);
  } finally {
    await db.close();
  }
});

test("Voice sidecar extracts grounded people & emotion snapshots, advances Knapp state, and respects turn exclusion & memory wipe", async () => {
  const db = await createV9TestDb();
  const one = async (sql: string, args: unknown[] = []) => (await db.query(sql, args)).rows[0] as any;
  const rows = async (sql: string, args: unknown[] = []) => (await db.query(sql, args)).rows as any[];
  try {
    const u = randomUUID();
    const c = randomUUID();
    await one("insert into auth.users(id, email, raw_user_meta_data) values ($1, 'sidecar@example.test', '{}')", [u]);
    await one(
      "insert into profiles(id, membership_type, membership_expires_at) values ($1, 'plus_monthly', now() + interval '30 days') on conflict(id) do update set membership_type=excluded.membership_type, membership_expires_at=excluded.membership_expires_at",
      [u],
    );
    await one("insert into companions(id, user_id, relationship_type) values ($1, $2, 'lover')", [c, u]);

    // Grounded people extraction rejects hypotheticals and AI names while keeping real family mentions
    const userMsg = "今天特别开心！我姐林琳刚换了新工作，如果我哥阿凯也来杭州就好了。";
    const { turn } = prepareVoiceTurn({
      history: [],
      locale: "zh",
      user: userMsg,
      memory: { entries: [], focus: [], invited: [] },
    });
    turn.reply = "替你和林琳高兴！";
    const extraction = JSON.stringify({
        items: [{ kind: "shared", topic: "林琳", quote: "我姐林琳刚换了新工作", speaker: "user" }],
        people: [
          { name: "林琳", relation: "姐姐", quote: "我姐林琳刚换了新工作" },
          { name: "阿凯", relation: "哥哥", quote: "我哥阿凯也来杭州" }, // hypothetical -> rejected!
          { name: "Amavey", relation: "伴侣", quote: "今天特别开心" }, // AI name -> rejected!
        ],
        emotion: { valence: 0.68, arousal: 0.62 },
    });
    readChanges(extraction, turn, [], []);
    assert.equal(turn.extractedPeople?.length, 1);
    assert.equal(turn.extractedPeople?.[0]?.name, "林琳");
    assert.deepEqual(turn.extractedEmotion, { valence: 0.68, arousal: 0.62 });

    // Create real turn in PGlite and run sidecar + recall verification via minimal adapter
    const turnId = randomUUID(), lease = randomUUID(), sessionId = randomUUID();
    await one("insert into chat_sessions(id, user_id, companion_id, title) values ($1, $2, $3, '新对话')", [sessionId, u, c]);
    const claimed = (await one("select begin_companion_turn($1,$2,$3,$4,$5,'zh',$6,'Asia/Shanghai',false) v", [turnId, u, c, sessionId, userMsg, lease])).v;
    await one("update chat_turns set allow_memory=false where id=$1", [turnId]);
    await one("select finish_voice_turn($1,$2,$3,null,$4)", [turnId, lease, turn.reply, JSON.stringify({ mode: "normal", used: [], closed: [], skip: false })]);

    const rpc = async (fn: string, args: Record<string, any>) => {
        if (fn === "claim_voice_job") {
          const r = await one("select claim_voice_job($1,$2) v", [args.p_id,args.p_companion]);
          return { data: r.v, error: null };
        }
        if (fn === "commit_voice_job") {
          const r = await one("select commit_voice_job($1,$2,$3,$4) v",
            [args.p_id, args.p_lease, JSON.stringify(args.p_changes), JSON.stringify(args.p_effects)]);
          return { data: r.v, error: null };
        }
        if (fn === "exclude_companion_turn") {
          const r = await one("select exclude_companion_turn($1,$2,$3,$4) v", [args.p_user, args.p_companion, args.p_turn, args.p_message]);
          return { data: r.v, error: null };
        }
        if (fn === "clear_companion_memories") {
          const r = await one("select clear_companion_memories($1,$2,$3) v", [args.p_user, args.p_companion, args.p_exclude_history]);
          return { data: r.v, error: null };
        }
        if (fn === "recall_voice_memory") {
          const r = await one("select recall_voice_memory($1,$2,$3,$4,$5) v", [args.p_user, args.p_companion, args.p_session, args.p_terms, args.p_vector]);
          return { data: r.v, error: null };
        }
        throw Error("unexpected RPC " + fn);
    };
    const pgliteAdapter: any = {
      rpc: (fn: string, args: Record<string, any>) => {
        const result = rpc(fn,args);
        return Object.assign(result, { abortSignal: () => result });
      },
      from: (table: string) => {
        const filters: Array<[string, any]> = [];
        let inCol: [string, any[]] | null = null;
        let isHeadCount = false;
        let withMessages = false;
        const builder: any = {
          select: (_cols?: string, opts?: { count?: string; head?: boolean }) => {
            if (opts?.head) isHeadCount = true;
            withMessages = !!_cols?.includes("question:");
            return builder;
          },
          eq: (col: string, val: any) => { filters.push([col, val]); return builder; },
          in: (col: string, vals: any[]) => { inCol = [col, vals]; return builder; },
          not: () => builder,
          gte: () => builder,
          order: () => builder,
          range: () => builder,
          limit: () => builder,
          abortSignal: () => builder,
          maybeSingle: async () => {
            const res = await builder.then((r: any) => r);
            return { data: Array.isArray(res.data) ? res.data[0] ?? null : res.data, error: res.error };
          },
          then: (resolve: any, reject: any) => (async () => {
            const getEq = (k: string) => filters.find(([c]) => c === k)?.[1];
            if (isHeadCount && table === "memory_versions") {
              return { count: 0, data: null, error: null };
            }
            if (table === "profiles") {
              return { data: await rows("select * from profiles where id=$1", [getEq("id")]), error: null };
            }
            if (table === "user_settings") {
              return { data: await rows("select * from user_settings where user_id=$1", [getEq("user_id")]), error: null };
            }
            if (table === "user_profiles") {
              const cid = inCol ? inCol[1][0] : getEq("companion_id");
              return { data: await rows("select * from user_profiles where companion_id=$1", [cid]), error: null };
            }
            if (table === "memory_summaries") {
              return { data: [], error: null };
            }
            if (table === "emotion_snapshots") {
              return { data: await rows("select id from emotion_snapshots where companion_id=$1 and source_message_id=$2", [getEq("companion_id"), getEq("source_message_id")]), error: null };
            }
            if (table === "companions") {
              return { data: await rows("select * from companions where id=$1", [getEq("id")]), error: null };
            }
            if (table === "chat_turns") {
              if (withMessages || inCol?.[0] === "id") {
                const found = await rows(
                  `select t.id, t.session_id, t.user_message_id, t.created_at, s.title,
                          q.content as q_content, a.content as a_content
                     from chat_turns t
                     join chat_sessions s on s.id=t.session_id
                     join chat_messages q on q.id=t.user_message_id
                     join chat_messages a on a.id=t.assistant_message_id
                    where t.user_id=$1 and t.companion_id=$2 and not t.excluded and not t.is_ephemeral and not t.memory_paused
                      and t.id = any($3::uuid[])`,
                  [getEq("user_id"), getEq("companion_id"), inCol?.[1] ?? [getEq("id")]],
                );
                return {
                  data: found.map((r) => ({
                    id: r.id,
                    session_id: r.session_id,
                    user_message_id: r.user_message_id,
                    created_at: r.created_at,
                    chat_sessions: { title: r.title },
                    question: { session_id: r.session_id, role: "user", content: r.q_content },
                    answer: { session_id: r.session_id, role: "assistant", content: r.a_content },
                  })),
                  error: null,
                };
              }
              return { data: await rows("select * from chat_turns where id=$1", [getEq("id")]), error: null };
            }
            return { data: [], error: null };
          })().then(resolve, reject),
        };
        return builder;
      },
    };

    const writes = await processVoiceJob(pgliteAdapter, turnId, c,
      async (_client, _model, pending, used, live) => readChanges(extraction, pending, used, live),
      () => ({} as any), async () => [], { syncSideEffects: true });
    assert.equal(writes, 1);

    // Verify emotion_snapshots, user_profiles.important_people, and relationship_state all updated!
    assert.equal((await one("select count(*)::int n from emotion_snapshots where companion_id=$1", [c])).n, 1);
    const savedPeople = (await one("select profile->'important_people' p from user_profiles where companion_id=$1", [c])).p;
    assert.equal(savedPeople.length, 1);
    assert.equal(savedPeople[0].name, "林琳");
    assert.equal(savedPeople[0].updates[0].voice_turn_id, turnId);
    const knapp = (await one("select relationship_state from companions where id=$1", [c])).relationship_state;
    assert.equal(knapp.evaluated_turns_count, 1);

    // Verify web chat recalls the v4-extracted person via voice_turn_id
    const recalledBeforeExclude = await prepareCompanionVoice(
      pgliteAdapter,
      { userId: u, companionId: c, sessionId, turnId: randomUUID(), messageId: randomUUID() },
      {
        history: [],
        message: "我姐叫什么？",
        locale: "zh",
        enabled: true,
        ephemeral: false,
        durable: true,
        liveState: {},
        webDb: pgliteAdapter,
        embedBatch: async () => [],
      },
    );
    assert.match(recalledBeforeExclude.messages[0].content, /林琳（姐姐）/);

    const entry = (await one("select id from voice_memory_entries where source=$1", [turnId])).id;
    assert.equal((await one("select delete_voice_memory($1,$2,$3) v", [u,c,entry])).v,true);
    const forgotten = await prepareCompanionVoice(pgliteAdapter,
      { userId: u, companionId: c, sessionId, turnId: randomUUID(), messageId: randomUUID() },
      { history: [], message: "我姐叫什么？", locale: "zh", enabled: true, ephemeral: false,
        durable: true, liveState: {}, webDb: pgliteAdapter, embedBatch: async () => [] });
    assert.doesNotMatch(forgotten.messages[0].content, /林琳|换了新工作/);
    assert.equal((await one("select excluded from chat_turns where id=$1", [turnId])).excluded,false);

    // Post-send turn exclusion (`excludeCompanionTurn`) immediately revokes the turn & hides derived person recall!
    const ex = await excludeCompanionTurn(pgliteAdapter, {
      userId: u,
      companionId: c,
      messageId: claimed.message_id,
    });
    assert.equal(ex.ok, true);
    assert.equal((await one("select excluded from chat_turns where id=$1", [turnId])).excluded, true);

    const recalledAfterExclude = await prepareCompanionVoice(
      pgliteAdapter,
      { userId: u, companionId: c, sessionId, turnId: randomUUID(), messageId: randomUUID() },
      {
        history: [],
        message: "我姐叫什么？",
        locale: "zh",
        enabled: true,
        ephemeral: false,
        durable: true,
        liveState: {},
        webDb: pgliteAdapter,
        embedBatch: async () => [],
      },
    );
    assert.doesNotMatch(recalledAfterExclude.messages[0].content, /林琳/);
    assert.equal((await one("select count(*)::int n from emotion_snapshots where companion_id=$1", [c])).n, 0);
    assert.equal((await one("select count(*)::int n from relationship_evaluations where turn_id=$1", [turnId])).n, 0);
    assert.deepEqual((await one("select profile->'important_people' p from user_profiles where companion_id=$1", [c])).p, []);

    // One-click clearCompanionMemories wipes notes, voice entries, profiles, and emotion snapshots atomically!
    await one("insert into memory_summaries(companion_id, summary, provenance) values ($1, '我喜欢喝热红茶', 'user_edit')", [c]);
    const cleared = await clearCompanionMemories(pgliteAdapter, {
      userId: u,
      companionId: c,
      excludeHistory: true,
    });
    assert.equal(cleared.ok, true);
    assert.equal((await one("select count(*)::int n from memory_summaries where companion_id=$1", [c])).n, 0);
    assert.equal((await one("select count(*)::int n from user_profiles where companion_id=$1", [c])).n, 0);
    assert.equal((await one("select count(*)::int n from emotion_snapshots where companion_id=$1", [c])).n, 0);

    // Deterministic emotion fallback handles substantive turns and ignores pure fillers
    assert.equal(estimateTurnEmotion("嗯"), null);
    const sadFallback = estimateTurnEmotion("今天加班到凌晨真的好累好焦虑，心里特别难受");
    assert.ok(sadFallback && sadFallback.valence < 0);
  } finally {
    await db.close();
  }
});
