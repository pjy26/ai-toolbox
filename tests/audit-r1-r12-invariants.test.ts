import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyMemoryPair,
  dedupeMemoryEntries,
  extractScheduledEventDate,
  isExpiredTransientMemory,
} from "../lib/memory-reliability";
import { validatedExtraction } from "../lib/trusted-extraction";
import { resolveDeduplicatedFactKey } from "../lib/memory-worker";
import { isCareConstraintMemory } from "../lib/memory-categories";
import {
  buildCompanionMessages,
  resolveTurnPolicy,
  shouldEmitSessionRestCue,
  splitVetoMemories,
  type CompanionRow,
} from "../lib/companion-context";
import { buildLoverStatePrompt } from "../lib/amara-prompt";
import { resolveEffectiveTimeZone } from "../lib/timezone";
import { resolveHomeTimeZone } from "../lib/today-scope";
import { joinUserBurst } from "../lib/chat-burst";
import { semanticRecall } from "../lib/memory-retrieval";
import { synthesizeMultidimensionalInsights } from "../lib/insights-v2";
import { maybeCompactSessionHistory } from "../lib/session-compaction";

test("R3: Multi-bubble burst restore preserves exact \\n\\n delimiter so retry fingerprint stays identical", () => {
  const parts = ["第一条消息", "第二条补充"];
  const sentText = joinUserBurst(parts);
  const restoredText = joinUserBurst(parts);
  assert.equal(restoredText, sentText);
  assert.equal(restoredText, "第一条消息\n\n第二条补充");
});

test("R5: Compaction rebuild after invalidation anchors from the newest 60 messages, not Day 1", async () => {
  const baseMs = Date.parse("2026-11-01T00:00:00.000Z");
  const all100 = Array.from({ length: 100 }, (_, i) => ({
    id: `msg-${String(i + 1).padStart(3, "0")}`,
    role: i % 2 === 0 ? "user" : "assistant",
    content: `message ${i + 1}`,
    created_at: new Date(baseMs + i * 3600_000).toISOString(),
  }));

  let committedAnchorAt: string | null = null;
  const mockAdmin: any = {
    rpc: async (name: string, payload: any) => {
      if (name === "acquire_scoped_generation_slot" || name === "acquire_generation_slot") {
        return { data: { allowed: true }, error: null };
      }
      if (name === "commit_session_compaction") {
        committedAnchorAt = payload.p_anchor_at;
        return { data: "compacted", error: null };
      }
      return { data: null, error: null };
    },
    from(table: string) {
      let ascending = true;
      let limitN = 1000;
      const chain: any = {
        select: () => chain,
        eq: () => chain,
        or: () => chain,
        order: (_col: string, opts?: { ascending?: boolean }) => {
          if (opts && typeof opts.ascending === "boolean") ascending = opts.ascending;
          return chain;
        },
        limit: (n: number) => {
          limitN = n;
          return chain;
        },
        maybeSingle: async () => {
          if (table === "user_settings") return { data: { memory_enabled: true }, error: null };
          return { data: null, error: null };
        },
        then: (resolve: (v: any) => unknown) => {
          if (table === "memory_eligible_messages") {
            const ordered = ascending ? [...all100] : [...all100].reverse();
            return resolve({ data: ordered.slice(0, limitN), error: null });
          }
          return resolve({ data: [], error: null });
        },
      };
      return chain;
    },
  };

  const res = await maybeCompactSessionHistory({
    admin: mockAdmin,
    userId: "u1",
    companionId: "c1",
    sessionId: "s1",
    locale: "zh",
    generate: async () => "近期对话脉络摘要",
  });
  assert.equal(res, "compacted");
  assert.ok(committedAnchorAt);
  // Anchor must be inside the newest 60 messages (msg-041..msg-100), NOT Day-1 msg-046!
  assert.ok(
    Date.parse(committedAnchorAt) >= Date.parse(all100[70].created_at),
    `Expected recent anchor >= msg-071, got ${committedAnchorAt}`,
  );
});

test("R6: Same-week different Chinese dates and parallel pet preferences stay distinct on write and display", () => {
  assert.equal(
    classifyMemoryPair("12月8日（周二）去看牙医", "12月9日（周三）去看展"),
    "distinct",
  );
  assert.equal(
    resolveDeduplicatedFactKey(
      { key: "ongoing.exhibition", summary: "12月9日（周三）去看展", embedding: null },
      [{ key: "ongoing.dentist", summary: "12月8日（周二）去看牙医" }],
    ),
    "ongoing.exhibition",
  );

  assert.equal(classifyMemoryPair("喜欢猫", "喜欢狗"), "distinct");
  assert.equal(
    resolveDeduplicatedFactKey(
      { key: "interests.dogs", summary: "喜欢狗", embedding: null },
      [{ key: "interests.cats", summary: "喜欢猫" }],
    ),
    "interests.dogs",
  );

  // Display mode with keepConflicts:true keeps conflicting pairs visible while still deduping exact/near.
  const displayed = dedupeMemoryEntries(
    [
      { id: "a", text: "喜欢喝咖啡" },
      { id: "b", text: "很喜欢喝咖啡" },
      { id: "c", text: "不喜欢喝咖啡" },
    ],
    (x) => x.text,
    () => false,
    { keepConflicts: true },
  );
  assert.deepEqual(displayed.map((x) => x.id), ["a", "c"]);
});

test("R7: Contrastive corrections & positive Chinese compounds keep clean summaries while real polarity flips stay blocked", () => {
  const s1 = validatedExtraction(
    { facts: [{ key: "ongoing.interview", summary: "2026年12月11日周五面试", evidence: "其实不是周四面试，是周五。" }] },
    "其实不是周四面试，是周五。",
  );
  assert.equal(s1.facts[0]?.summary, "2026年12月11日周五面试");

  const s5 = validatedExtraction(
    { facts: [{ key: "lifestyle.run", summary: "2026年12月11日早跑了5公里", evidence: "昨天没睡好，今早跑了5公里" }] },
    "昨天没睡好，今早跑了5公里",
  );
  assert.equal(s5.facts[0]?.summary, "2026年12月11日早跑了5公里");

  const s9 = validatedExtraction(
    { facts: [{ key: "background.company", summary: "Works at Meta now", evidence: "I no longer work at Google, I'm at Meta now" }] },
    "I no longer work at Google, I'm at Meta now",
  );
  assert.equal(s9.facts[0]?.summary, "Works at Meta now");

  // Bonus bug fix: positive Chinese compounds ("特别", "不错", "无糖") must NOT be rejected.
  const pos1 = validatedExtraction(
    { facts: [{ key: "lifestyle.coffee", summary: "喜欢喝拿铁", evidence: "我特别喜欢喝拿铁。" }] },
    "我特别喜欢喝拿铁。",
  );
  assert.equal(pos1.facts[0]?.summary, "喜欢喝拿铁");

  const pos2 = validatedExtraction(
    { facts: [{ key: "lifestyle.cafe", summary: "喜欢这家咖啡馆的味道", evidence: "这家咖啡馆味道不错。" }] },
    "这家咖啡馆味道不错。",
  );
  assert.equal(pos2.facts[0]?.summary, "喜欢这家咖啡馆的味道");

  // Real polarity flip MUST STILL be rejected!
  const flip = validatedExtraction(
    { facts: [{ key: "lifestyle.cilantro", summary: "喜欢吃香菜", evidence: "我讨厌吃香菜。" }] },
    "我讨厌吃香菜。",
  );
  assert.equal(flip.facts[0]?.summary, undefined);
});

test("R8: Scheduled calendar dates and valid_until expire automatically while birthdays stay durable", () => {
  assert.equal(extractScheduledEventDate("12月12日去复查", "2026-12-11T00:00:00Z"), "2026-12-12");
  assert.equal(
    isExpiredTransientMemory("12月12日去复查", "2026-12-11T00:00:00Z", new Date("2026-12-12T10:00:00Z")),
    false,
  );
  assert.equal(
    isExpiredTransientMemory("12月12日去复查", "2026-12-11T00:00:00Z", new Date("2026-12-15T00:00:00Z")),
    true,
  );
  assert.equal(
    isExpiredTransientMemory("生日是12月12日", "2025-12-01T00:00:00Z", new Date("2026-12-20T00:00:00Z")),
    false,
  );
  assert.equal(
    isExpiredTransientMemory("提交项目方案", "2026-12-01T00:00:00Z", new Date("2026-12-15T00:00:00Z"), undefined, {
      eventDate: "2026-12-10",
    }),
    true,
  );
});

test("R9: Mutual-exclusion matrix, negation-aware VETO/Care, and 1-msg/min 2-hour continuous chat rest cue", () => {
  // Mutual-exclusion matrix: distressMode=true must NEVER emit rest cue.
  for (const ephemeralMode of [false, true]) {
    for (const sessionRestCue of [false, true]) {
      const policy = resolveTurnPolicy({ distressMode: true, sessionRestCue, ephemeralMode });
      assert.equal(policy.sessionRestCue, false);
      const rendered = buildLoverStatePrompt({
        locale: "zh",
        persona: "gentle",
        companion_gender: "女",
        nickname: "小晚",
        current_time: "2026-12-11 周五 20:00",
        last_chat_context: "刚刚聊过",
        emotion_state: null,
        user_profile: "",
        memory_summaries: "",
        distress_mode: true,
        session_rest_cue: true,
        ephemeral_mode: ephemeralMode,
      });
      assert.match(rendered, /情绪托底提示/);
      assert.doesNotMatch(rendered, /两小时中场休止符|喝口水/);
    }
  }

  // Negation-aware VETO & Care checks (Samples #7 & #8).
  const sleepGood = splitVetoMemories("- 最近睡眠很好，每天11点前睡", "zh");
  assert.equal(sleepGood.vetoText, "");
  assert.match(sleepGood.restText, /最近睡眠很好/);

  assert.equal(isCareConstraintMemory({ summary: "我对花生不过敏，只是不太爱吃" }), false);
  const noAllergy = splitVetoMemories("- 我对花生不过敏，只是不太爱吃", "zh");
  assert.equal(noAllergy.vetoText, "");

  // Real allergy & real insomnia still trigger care & veto.
  assert.equal(isCareConstraintMemory({ summary: "对花生过敏" }), true);
  assert.match(splitVetoMemories("- 最近严重失眠", "zh").vetoText, /避免提咖啡/);

  // Heavy user sending 1 msg/min for 2 hours (240 messages) triggers rest cue; server lastRestCueAt enforces 90m cooldown.
  const now = new Date("2026-12-11T14:00:00.000Z");
  const heavy2h = Array.from({ length: 240 }, (_, i) => ({
    role: i % 2 === 0 ? "user" : "assistant",
    content: i % 2 === 0 ? `消息 ${i}` : `回复 ${i}`,
    created_at: new Date(now.getTime() - (240 - i) * 30_000).toISOString(),
  }));
  assert.equal(shouldEmitSessionRestCue(heavy2h, now, null), true);
  assert.equal(
    shouldEmitSessionRestCue(heavy2h, now, new Date(now.getTime() - 30 * 60_000).toISOString()),
    false,
    "Server last_rest_cue_at must enforce 90m cooldown regardless of reply wording",
  );

  // Understanding anchor explicitly states lower priority than explicit user rules.
  const companion: CompanionRow = {
    id: "c1",
    user_id: "u1",
    relationship_type: "lover",
    gender: "女",
    companion_name: "Amara",
    user_nickname: "小晚",
    persona: "gentle",
    relationship_stage: 30,
    last_active_at: "2026-12-11T10:00:00.000Z",
  };
  const msgs = buildCompanionMessages({
    companion,
    userGender: "",
    profileText: "",
    memText: "",
    eventsText: "",
    vetoText: "",
    userAuthoredCare: "- 难过时先听我说",
    understandingAnchor: "温和理性分析",
    sessionSummary: "聊了搬家和面试的事",
    sessionSummaryThroughAt: "2026-12-08T10:00:00.000Z",
    freshEmotionState: null,
    freshLiveState: null,
    message: "今天还好",
    dbHistory: [],
    clientHistory: [],
    locale: "zh",
    timezone: "Asia/Shanghai",
    now,
  });
  assert.match(String(msgs[0].content), /覆盖截至 2026-12-08 的过往聊天/);
  assert.match(String(msgs.at(-2)?.content), /低优先级/);
});

test("R10 & R11: Canonical timezone resolver, Day-1 Insights maturity gate, and pinned semantic recall exemption", async () => {
  // R10: Same rule everywhere
  assert.equal(resolveEffectiveTimeZone("UTC", "Asia/Shanghai"), "Asia/Shanghai");
  assert.equal(resolveEffectiveTimeZone("Asia/Shanghai", "America/New_York"), "Asia/Shanghai");
  assert.equal(resolveHomeTimeZone("UTC", "Asia/Shanghai"), resolveEffectiveTimeZone("UTC", "Asia/Shanghai"));

  // R11: Day-1 Insights with >=3 messages must NOT call LLM or emit growth_arcs / prompt_anchor.
  const day1Insights = await synthesizeMultidimensionalInsights({
    companionName: "Amara",
    nickname: "小晚",
    persona: "gentle",
    relationshipStage: 5,
    daysTogether: 1,
    activeDays: 1,
    locale: "zh",
    memories: [{ summary: "喜欢猫" }, { summary: "喜欢咖啡" }],
    moments: [],
    people: [],
    supersededVersions: [],
    moodWeatherDays: [],
    rhythmSummary: "刚认识",
    recentUserMessages: [
      { content: "你好", created_at: "2026-12-11T01:00:00Z" },
      { content: "今天上班很忙", created_at: "2026-12-11T02:00:00Z" },
      { content: "晚上想喝奶茶", created_at: "2026-12-11T03:00:00Z" },
    ],
  });
  assert.equal(day1Insights.model, "heuristic-baseline");
  assert.deepEqual(day1Insights.payload.growth_arcs, []);
  assert.equal(day1Insights.payload.prompt_anchor, "");

  // R11: Semantic recall must NOT expire a pinned memory with transient wording.
  const now = new Date("2026-12-11T12:00:00.000Z");
  const fakeSupabase = {
    rpc: async (name: string) => {
      if (name === "match_memory_summaries_v2") {
        return {
          data: [
            {
              id: "pinned-1",
              summary: "最近在准备长期考研计划",
              importance: 5,
              updated_at: "2026-10-01T00:00:00.000Z",
              effective_at: "2026-10-01T00:00:00.000Z",
              is_pinned: true,
              score: 0.95,
            },
            {
              id: "unpinned-stale",
              summary: "最近在加班",
              importance: 3,
              updated_at: "2026-10-01T00:00:00.000Z",
              effective_at: "2026-10-01T00:00:00.000Z",
              is_pinned: false,
              score: 0.90,
            },
          ],
          error: null,
        };
      }
      return { data: [], error: null };
    },
  };
  const recall = await semanticRecall(fakeSupabase, "c1", "聊聊考研的复习进度吧", {
    now,
    embed: async () => [0.5, 0.5],
  });
  assert.deepEqual(recall?.memories.map((m) => m.id), ["pinned-1"]);
});
