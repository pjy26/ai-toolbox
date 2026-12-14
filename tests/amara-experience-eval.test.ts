import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { execFileSync } from "node:child_process";
import {
  EXPERIENCE_SCENARIOS,
  runSingleVariableAbBenchmark,
  runSingleVariableScenario,
} from "../lib/experience-evaluation";
import { buildCorePersonaPrompt, countChineseChars } from "../lib/amara-prompt";
import { getFastBrainConfig, getSlowBrainConfig } from "../lib/amara-config";
import { buildFastBrainRequestPayload } from "../lib/companion-model";
import { buildSlowBrainRequestPayload } from "../lib/slow-brain";
import { validatedExtraction } from "../lib/trusted-extraction";
import { findContradictedFactKeys, isConflictPressureOrAllegianceDemand, isEphemeralMoodOrMetaFact, runIdleMemoryMetabolism } from "../lib/memory-metabolism";
import { isExpiredTransientMemory } from "../lib/memory-reliability";
import { listMemoryRecords } from "../lib/memory-records";
import { computeAdaptiveMemoryBudget } from "../lib/memory-retrieval";
import { loadCompanionContext } from "../lib/companion-context";

test("Phase 2-3: Static persona stays 300-500 Hanzi and fast/slow brains are cleanly separated", () => {
  for (const persona of ["gentle", "playful", "quiet", "clingy"] as const) {
    const core = buildCorePersonaPrompt({
      locale: "zh",
      persona,
      companion_gender: "女",
      companion_name: "Amara",
    });
    const hanzi = countChineseChars(core);
    assert.ok(hanzi >= 300 && hanzi <= 500, `${persona} Hanzi=${hanzi}`);
  }

  const fastCfg = getFastBrainConfig();
  const slowCfg = getSlowBrainConfig();
  assert.equal(fastCfg.thinkingMode, "disabled");
  assert.equal(slowCfg.thinkingMode, "low");

  const fastReq = buildFastBrainRequestPayload({
    model: fastCfg.model,
    messages: [{ role: "user", content: "嗨" }],
    temperature: fastCfg.temperature,
    topP: fastCfg.topP,
    frequencyPenalty: fastCfg.frequencyPenalty,
    presencePenalty: fastCfg.presencePenalty,
    maxTokens: fastCfg.maxTokens,
    thinkingMode: fastCfg.thinkingMode,
  });
  assert.equal(fastReq.thinking.type, "disabled");
  assert.equal(fastReq.top_p, 0.92);
  assert.equal(fastReq.frequency_penalty, 0.25);

  const slowReq = buildSlowBrainRequestPayload({
    model: slowCfg.model,
    messages: [{ role: "user", content: "extract" }],
    temperature: slowCfg.temperature,
    maxTokens: slowCfg.maxTokens,
    thinkingMode: slowCfg.thinkingMode,
  });
  assert.equal(slowReq.reasoning_effort, "low");
  assert.deepEqual(slowReq.response_format, { type: "json_object" });
});

test("Phase 5-6: Transient venting hyperbole is blocked, adaptive recall obeys 0/3/5 & <=400 tokens, and users are strictly isolated", async () => {
  // 1) Angry venting hyperbole cannot be saved as permanent personality/care facts
  const venting = validatedExtraction(
    {
      facts: [
        {
          key: "care.hate_everyone",
          summary: "再也不相信任何人了，决定把所有人拉黑",
          evidence: "我再也不相信任何人了，把所有人都拉黑算了。",
        },
        {
          key: "care.self_insult",
          summary: "我是个彻头彻尾的废物",
          evidence: "我真是个彻头彻尾的废物。",
        },
      ],
    },
    "我再也不相信任何人了，把所有人都拉黑算了。我真是个彻头彻尾的废物。",
  );
  assert.equal(venting.facts.length, 0);

  // 2) Adaptive memory budget
  const now = new Date("2026-12-13T12:00:00.000Z");
  assert.equal(computeAdaptiveMemoryBudget({ isPureFiller: true, now }).maxItems, 0);
  assert.equal(
    computeAdaptiveMemoryBudget({
      lastActiveAt: new Date(now.getTime() - 4 * 60_000).toISOString(),
      historyCount: 6,
      now,
    }).maxItems,
    2,
  );
  assert.equal(
    computeAdaptiveMemoryBudget({
      lastActiveAt: new Date(now.getTime() - 4 * 3_600_000).toISOString(),
      historyCount: 2,
      now,
    }).maxItems,
    3,
  );
  assert.equal(
    computeAdaptiveMemoryBudget({
      lastActiveAt: new Date(now.getTime() - 72 * 3_600_000).toISOString(),
      historyCount: 0,
      now,
    }).maxItems,
    5,
  );

  // 3) Strict cross-user isolation between User A and User B
  const userAMemories = [
    { id: "a1", companion_id: "comp-a", summary: "User A 住杭州，对芒果过敏", memory_key: "care.allergy", importance: 5, provenance: "user_edit", effective_at: now.toISOString(), created_at: now.toISOString(), updated_at: now.toISOString() },
  ];
  const userBMemories = [
    { id: "b1", companion_id: "comp-b", summary: "User B 住成都，喜欢吃火锅", memory_key: "lifestyle.food", importance: 3, provenance: "message", effective_at: now.toISOString(), created_at: now.toISOString(), updated_at: now.toISOString() },
  ];
  const makeScopedDb = () => ({
    from(table: string) {
      let compFilter: string | string[] | null = null;
      const chain: any = {
        select: () => chain,
        eq: (col: string, val: string) => {
          if (col === "companion_id") compFilter = val;
          return chain;
        },
        in: (col: string, vals: string[]) => {
          if (col === "companion_id") compFilter = vals;
          return chain;
        },
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => {
          if (table === "user_settings") return { data: { memory_enabled: true }, error: null };
          if (table === "profiles") return { data: { gender: "" }, error: null };
          return { data: null, error: null };
        },
        then: (resolve: (v: any) => unknown) => {
          if (table === "memory_summaries") {
            const ids = Array.isArray(compFilter) ? compFilter : compFilter ? [compFilter] : [];
            const all = [...userAMemories, ...userBMemories].filter((m) => ids.includes(m.companion_id));
            return resolve({ data: all, error: null });
          }
          return resolve({ data: [], error: null });
        },
      };
      return chain;
    },
    rpc: async () => ({ data: [], error: null }),
  });

  const scopedDb = makeScopedDb();
  const ctxA = await loadCompanionContext(scopedDb, "comp-a", "user-a", false, "推荐点水果", "zh", [], "Asia/Shanghai", now);
  const ctxB = await loadCompanionContext(scopedDb, "comp-b", "user-b", false, "推荐点水果", "zh", [], "Asia/Shanghai", now);
  assert.doesNotMatch(ctxA.backgroundContextCues, /成都|火锅/);
  assert.doesNotMatch(ctxB.backgroundContextCues, /杭州|芒果/);

  const listA = await listMemoryRecords(scopedDb, ["comp-a"], now);
  assert.equal(listA.length, 1);
  assert.match(listA[0].summary, /芒果/);
});

test("Phase 5 SQL: PGlite executes full install-order including memory_architecture_v7 and runs idle metabolism", async () => {
  const db = new PGlite({ extensions: { vector } });
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb);
      create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
      alter default privileges in schema public grant all on tables to service_role, authenticated, anon;
    `);
    const freshSql = execFileSync(process.execPath, ["scripts/schema-plan.mjs", "fresh"], {
      encoding: "utf8",
    });
    await db.exec(freshSql);

    const versionCheck = await db.query<{ version: string }>(
      "select version from public.amara_schema_versions where version in ('memory_architecture_v7', 'memory_reliability_v8')",
    );
    assert.equal(versionCheck.rows.length, 2);

    const colsCheck = await db.query<{ column_name: string }>(
      `select column_name from information_schema.columns
       where table_schema = 'public' and table_name = 'memory_summaries'
         and column_name in ('memory_tier', 'lifecycle_state', 'last_recalled_at', 'recall_count', 'last_consolidated_at')`,
    );
    assert.equal(colsCheck.rows.length, 5);

    // Seed user + companion + expired episodic memory + low-importance stale fragment
    const uid = "11111111-1111-4111-8111-111111111111";
    const cid = "22222222-2222-4222-8222-222222222222";
    await db.query("insert into auth.users values($1, 'eval@example.com', '{}')", [uid]);
    await db.query("insert into public.profiles(id) values($1) on conflict (id) do nothing", [uid]);
    await db.query("insert into public.companions(id, user_id, relationship_type, persona) values($1, $2, 'lover', 'gentle')", [cid, uid]);
    await db.query(
      `insert into public.memory_summaries(id, companion_id, memory_key, summary, importance, memory_tier, lifecycle_state, valid_until, effective_at)
       values
       ('33333333-3333-4333-8333-333333333331', $1, 'ongoing.expired', '昨晚临时不想喝咖啡', 3, 'episodic', 'active', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
       ('33333333-3333-4333-8333-333333333332', $1, 'lifestyle.stale', '某天看见路边有只麻雀', 1, 'episodic', 'active', null, '2026-08-01T00:00:00Z'),
       ('33333333-3333-4333-8333-333333333333', $1, 'care.peanut', '对花生严重过敏', 5, 'semantic', 'active', null, '2026-08-01T00:00:00Z')`,
      [cid],
    );

    const pgliteAdapter: any = {
      from(table: string) {
        const filters: Array<{ op: "eq" | "in"; col: string; val: any }> = [];
        let limitN = 100;
        let patchData: Record<string, any> | null = null;
        const chain: any = {
          select: () => chain,
          update: (d: Record<string, any>) => {
            patchData = d;
            return chain;
          },
          eq: (col: string, val: any) => {
            filters.push({ op: "eq", col, val });
            return chain;
          },
          in: (col: string, val: any[]) => {
            filters.push({ op: "in", col, val });
            return chain;
          },
          order: () => chain,
          limit: (n: number) => {
            limitN = n;
            return chain;
          },
          then: async (resolve: (v: any) => unknown) => {
            if (patchData) {
              const sets: string[] = [];
              const params: any[] = [];
              let pIdx = 1;
              for (const [k, v] of Object.entries(patchData)) {
                sets.push(`${k} = $${pIdx++}`);
                params.push(v);
              }
              const whereParts: string[] = [];
              for (const f of filters) {
                if (f.op === "eq") {
                  whereParts.push(`${f.col} = $${pIdx++}`);
                  params.push(f.val);
                } else {
                  whereParts.push(`${f.col} = any($${pIdx++}::uuid[])`);
                  params.push(f.val);
                }
              }
              await db.query(
                `update public.${table} set ${sets.join(", ")} where ${whereParts.join(" and ")}`,
                params,
              );
              return resolve({ data: [], error: null });
            }
            const whereParts: string[] = [];
            const params: any[] = [];
            let pIdx = 1;
            for (const f of filters) {
              if (f.op === "eq") {
                whereParts.push(`${f.col} = $${pIdx++}`);
                params.push(f.val);
              }
            }
            const res = await db.query(
              `select * from public.${table} where ${whereParts.join(" and ")} limit ${limitN}`,
              params,
            );
            return resolve({ data: res.rows, error: null });
          },
        };
        return chain;
      },
    };

    const metabolism = await runIdleMemoryMetabolism(pgliteAdapter, cid, new Date("2026-12-13T12:00:00Z"));
    assert.equal(metabolism.expired, 1);
    assert.equal(metabolism.pruned, 1);

    const remaining = await db.query<{ memory_key: string; lifecycle_state: string }>(
      "select memory_key, lifecycle_state from public.memory_summaries where companion_id = $1 order by memory_key",
      [cid],
    );
    const byKey = Object.fromEntries(remaining.rows.map((r) => [r.memory_key, r.lifecycle_state]));
    assert.equal(byKey["care.peanut"], "active");
    assert.equal(byKey["ongoing.expired"], "expired");
    assert.equal(byKey["lifestyle.stale"], "pruned");

    // Verify updating recall_count / last_consolidated_at preserves memory_summaries.updated_at
    const beforeMeta = await db.query<{ updated_at: Date }>(
      "select updated_at from public.memory_summaries where id = '33333333-3333-4333-8333-333333333333'",
    );
    await db.query(
      "update public.memory_summaries set recall_count = recall_count + 1, last_recalled_at = '2026-12-13T12:00:00Z', last_consolidated_at = '2026-12-13T12:00:00Z' where id = '33333333-3333-4333-8333-333333333333'",
    );
    const afterMeta = await db.query<{ updated_at: Date }>(
      "select updated_at from public.memory_summaries where id = '33333333-3333-4333-8333-333333333333'",
    );
    assert.equal(
      afterMeta.rows[0]?.updated_at?.toISOString(),
      beforeMeta.rows[0]?.updated_at?.toISOString(),
    );
  } finally {
    await db.close();
  }
});

test("Phase 7: 14-scenario offline experience evaluation and single-variable A/B comparison all pass", async () => {
  assert.equal(EXPERIENCE_SCENARIOS.length, 14);
  for (const scenario of EXPERIENCE_SCENARIOS) {
    const res = await runSingleVariableScenario(scenario);
    assert.equal(res.passed, true, `Scenario ${scenario.id} failed`);
  }

  const benchmark = await runSingleVariableAbBenchmark();
  assert.equal(benchmark.passedScenarios, 14);
  assert.ok(
    benchmark.singleVariableComparisons.promptArchitecture.v2CorePersonaHanzi <= 500,
    "Core persona must stay within 300-500 Hanzi",
  );
  assert.ok(
    benchmark.singleVariableComparisons.promptArchitecture.v2TotalTokensEst <
      benchmark.singleVariableComparisons.promptArchitecture.legacyTotalTokensEst,
    "v2 prompt architecture must reduce system token overhead vs legacy",
  );
  assert.equal(benchmark.singleVariableComparisons.rhythmMode.v2Bubbles >= 2, true);
  assert.equal(benchmark.layer4Verification.hyperboleBlocked, true);
  assert.deepEqual(benchmark.layer4Verification.contradictedKeys.sort(), ["background.pet_dog", "lifestyle.spicy"]);
  assert.equal(benchmark.layer4Verification.preservedPinned, true);
  assert.equal(benchmark.layer4Verification.emptyBackgroundOmitsTag, true);
});

test("Holistic regression: no stopword false-deletions, retrospective habits survive, fatigue recalls ongoing & background", async () => {
  // 1) English narrative turns with stopwords never delete unrelated memories (#45 / #23)
  const existing = [
    { key: "ongoing.dinner_limit", summary: "Plans a 2-hour cap for the weekend family dinner and a quiet corner" },
    { key: "lifestyle.walk", summary: "Did the Saturday morning walk with phone at home" },
    { key: "ongoing.sketching", summary: "Kept sketching in the evening to unwind" },
  ];
  assert.deepEqual(
    findContradictedFactKeys("I meant to tidy my desk after the dinner, but I can't remember if I actually did.", existing),
    [],
  );
  assert.deepEqual(findContradictedFactKeys("Actually I didn't sketch on Saturday because I was tired.", existing), []);

  // 2) Retrospective Dec 12 weekend skip recorded on Mon Dec 14 does NOT auto-expire immediately (#45)
  assert.equal(
    isExpiredTransientMemory(
      "2026年12月12日至13日这个周末没去游泳",
      "2026-12-14T01:36:39.473Z",
      new Date("2026-12-14T01:37:00.000Z"),
      undefined,
      { eventDate: "2026-12-12" },
    ),
    false,
  );

  // 3) Conflict-pressure demands & ephemeral mood/onboarding pings are flagged cleanly (#42 / #29)
  assert.equal(
    isConflictPressureOrAllegianceDemand("需要明确听到“她错了”、站在自己这边的表态，不然会当成对方站妈妈那边"),
    true,
  );
  assert.equal(isEphemeralMoodOrMetaFact("新来的（刚加入）"), true);
  assert.equal(isEphemeralMoodOrMetaFact("2026年12月14日有点丧，不想说话"), true);

  // 4) Low-energy "今天有点累，不想说话" still surfaces recent ongoing burden & core background (#33 / #52)
  const now = new Date("2026-12-14T10:00:00.000Z");
  const fatigueDb: any = {
    from(table: string) {
      const chain: any = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => {
          if (table === "profiles") return { data: { gender: "" }, error: null };
          if (table === "user_settings") return { data: { memory_enabled: true }, error: null };
          return { data: null, error: null };
        },
        then: (resolve: (v: any) => unknown) => {
          if (table === "memory_summaries") {
            return resolve({
              data: [
                {
                  id: "mem-proj",
                  memory_key: "ongoing.project_launch",
                  summary: "项目上线仍卡着，连续加班赶进度",
                  importance: 5,
                  provenance: "message",
                  effective_at: "2026-12-13T10:00:00.000Z",
                },
                {
                  id: "mem-home",
                  memory_key: "background.living_with_parents",
                  summary: "目前和父母同住在老家",
                  importance: 4,
                  provenance: "message",
                  effective_at: "2026-12-10T10:00:00.000Z",
                },
              ],
              error: null,
            });
          }
          return resolve({ data: [], error: null });
        },
      };
      return chain;
    },
    rpc: async () => ({ data: [], error: null }),
  };

  const ctx = await loadCompanionContext(
    fatigueDb,
    "comp-1",
    "user-1",
    true,
    "今天有点累，不想说话",
    "zh",
    [
      { role: "user", content: "刚下班到家" },
      { role: "assistant", content: "先歇会儿吧" },
      { role: "user", content: "嗯嗯" },
      { role: "assistant", content: "我在呢" },
    ],
    "Asia/Shanghai",
    now,
    { lastActiveAt: "2026-12-14T09:55:00.000Z", interactionMode: "off" },
  );
  assert.match(ctx.backgroundContextCues, /项目上线仍卡着/);
  assert.match(ctx.backgroundContextCues, /和父母同住/);
});
