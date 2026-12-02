import test from "node:test";
import assert from "node:assert/strict";
import {
  isGroundedEvidence,
  resolveFactImportance,
  validatedExtraction,
} from "../lib/trusted-extraction";
import { buildRecallQuery } from "../lib/memory-retrieval";
import {
  buildCompanionMessages,
  loadCompanionContext,
  type CompanionRow,
} from "../lib/companion-context";

test("compound sentence with trailing question extracts declarative care clause and rejects trailing question", () => {
  const user = "我难过时不想听大道理，顺便问下你吃晚饭了吗？";
  assert.equal(isGroundedEvidence("我难过时不想听大道理", user), true);
  assert.equal(isGroundedEvidence("顺便问下你吃晚饭了吗", user), false);

  const out = validatedExtraction(
    {
      facts: [
        {
          key: "care.comfort_style",
          evidence: "我难过时不想听大道理",
          summary: "难过时不希望听大道理",
          importance: 5,
        },
        {
          key: "lifestyle.dinner",
          evidence: "顺便问下你吃晚饭了吗",
          summary: "问了晚饭",
          importance: 2,
        },
      ],
    },
    user,
  );
  assert.equal(out.facts.length, 1);
  assert.equal(out.facts[0].key, "care.comfort_style");
  assert.equal(out.facts[0].summary, "难过时不希望听大道理");
  assert.equal(out.facts[0].importance, 5);
});

test("preserves negation, blocks hypotheticals, and blocks polarity-flipped summaries", () => {
  assert.equal(
    isGroundedEvidence("我搬去北京了", "如果我搬去北京了，你会想我吗？"),
    false,
  );
  assert.equal(
    isGroundedEvidence("I live in Shanghai", "I never said I live in Shanghai."),
    false,
  );

  // If the model accidentally flips a negative user quote into a positive summary, discard the bad summary and fall back safely.
  const out = validatedExtraction(
    {
      facts: [
        {
          key: "lifestyle.cilantro",
          evidence: "我真的完全受不了香菜。",
          summary: "很喜欢吃香菜",
          importance: 4,
        },
      ],
    },
    "我真的完全受不了香菜。",
  );
  assert.equal(out.facts.length, 1);
  assert.equal(out.facts[0].summary, undefined);
  assert.equal(out.facts[0].quote, "我真的完全受不了香菜。");
  assert.equal(resolveFactImportance({ key: "care.sleep", quote: "睡不好" }), 5);
  assert.equal(resolveFactImportance({ key: "ongoing.exam", quote: "在备考" }), 4);
  assert.equal(resolveFactImportance({ key: "lifestyle.tea", quote: "爱喝乌龙茶" }), 3);
});

test("resolves updates for known people from recent context while still blocking unknown names", () => {
  const user = "安顿好了，这周刚开始上班。";
  const out = validatedExtraction(
    {
      facts: [],
      people: [
        {
          name: "林琳",
          quote: "安顿好了，这周刚开始上班。",
          summary: "林琳已经安顿好，这周刚开始上班",
        },
        {
          name: "王小明",
          quote: "安顿好了，这周刚开始上班。",
          summary: "王小明开始上班",
        },
      ],
    },
    user,
    {
      existingPeopleNames: ["林琳"],
      recentContextText: "你妹妹林琳最近搬完家还适应吗？",
    },
  );
  assert.equal(out.people.length, 1);
  assert.equal(out.people[0].name, "林琳");
  assert.equal(out.people[0].summary, "林琳已经安顿好，这周刚开始上班");
});

test("buildRecallQuery skips pure fillers but enriches short topical replies with previous turn context", () => {
  const history = [
    { role: "assistant", content: "今晚想吃点什么呀？要不要点个清淡的？" },
  ];
  assert.equal(buildRecallQuery("嗯", history), "");
  assert.equal(buildRecallQuery("好的！", history), "");
  assert.equal(buildRecallQuery("ok", history), "");

  const enriched = buildRecallQuery("饿了", history);
  assert.match(enriched, /今晚想吃点什么/);
  assert.match(enriched, /饿了/);
  assert.ok(enriched.length >= 8);
});

test("loadCompanionContext and buildCompanionMessages separate explicit care rules, ongoing matters, people, background, preferences, and moments", async () => {
  const nowIso = new Date().toISOString();
  const mockSupabase = {
    from(table: string) {
      const chain: any = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => {
          if (table === "profiles") return { data: { gender: "" }, error: null };
          if (table === "user_settings") return { data: { memory_enabled: true }, error: null };
          if (table === "user_profiles") {
            return {
              data: {
                profile: {
                  important_people: [
                    { name: "林琳", relation: "妹妹", updates: [{ text: "刚搬去上海安顿好" }] },
                  ],
                },
              },
              error: null,
            };
          }
          return { data: null, error: null };
        },
        then: (resolve: (val: any) => unknown) => {
          if (table === "memory_summaries") {
            return resolve({
              data: [
                {
                  id: "m-care-user",
                  summary: "难过时先听我说，不要急着列建议清单",
                  memory_key: "care.manual_comfort",
                  provenance: "user_edit",
                  importance: 5,
                  created_at: nowIso,
                  updated_at: nowIso,
                },
                {
                  id: "m-ongoing",
                  summary: "这周在准备下个月的答辩",
                  memory_key: "ongoing.thesis",
                  provenance: "message",
                  importance: 4,
                  created_at: nowIso,
                  updated_at: nowIso,
                },
                {
                  id: "m-bg",
                  summary: "住在杭州，做产品设计",
                  memory_key: "background.city",
                  provenance: "message",
                  importance: 3,
                  created_at: nowIso,
                  updated_at: nowIso,
                },
                {
                  id: "m-pref",
                  summary: "讨厌吃香菜，爱喝热乌龙茶",
                  memory_key: "lifestyle.food",
                  provenance: "message",
                  importance: 4,
                  created_at: nowIso,
                  updated_at: nowIso,
                },
              ],
              error: null,
            });
          }
          if (table === "relationship_events") {
            return resolve({
              data: [
                {
                  id: "ev-1",
                  description: "那个下暴雨的晚上，你跟我说了很多心里的压力，我们一起慢慢聊到平静下来。",
                  event_type: "support",
                  occurred_at: nowIso,
                  importance: 5,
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

  // Short filler message ("嗯") -> skips semantic recall, yet core layers + fallback moments still inject cleanly!
  const ctx = await loadCompanionContext(
    mockSupabase,
    "comp-1",
    "user-1",
    true,
    "嗯",
    "zh",
    [],
  );

  assert.match(ctx.userAuthoredCare, /难过时先听我说/);
  assert.match(ctx.ongoingText, /准备下个月的答辩/);
  assert.match(ctx.peopleText, /林琳（妹妹）/);
  assert.match(ctx.backgroundText, /住在杭州/);
  assert.match(ctx.memText, /讨厌吃香菜/);
  assert.doesNotMatch(ctx.memText, /难过时先听我说/, "Care constraints must not duplicate into generic memory list");
  assert.doesNotMatch(ctx.memText, /准备下个月的答辩/, "Ongoing matters must not duplicate into generic memory list");
  assert.match(ctx.eventsText, /下暴雨的晚上/, "Short messages retain fallback shared moments");

  const companion: CompanionRow = {
    id: "comp-1",
    user_id: "user-1",
    relationship_type: "lover",
    gender: "女",
    companion_name: "Amara",
    user_nickname: "P",
    persona: "gentle",
    relationship_stage: 35,
    last_active_at: nowIso,
  };
  const messages = buildCompanionMessages({
    companion,
    ...ctx,
    freshEmotionState: null,
    freshLiveState: null,
    message: "我今天有点累",
    dbHistory: [],
    clientHistory: [],
    locale: "zh",
    timezone: "Asia/Shanghai",
  });
  const stateSystem = String(messages.at(-2)?.content || "");
  assert.match(stateSystem, /TA 亲手写下的明确相处要求/);
  assert.match(stateSystem, /# TA 最近正在经历的事/);
  assert.match(stateSystem, /# TA 生命中的人/);
  assert.match(stateSystem, /# 基本底色/);
});
