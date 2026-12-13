import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyTopicDomain,
  decideCuriosityGuidance,
  extractCuriosityTurnSignal,
  resolveTopicFamiliarity,
} from "../lib/curiosity-guidance";
import { validateInteractionCandidates } from "../lib/interaction-extraction";
import {
  buildCompanionMessages,
  loadCompanionContext,
  type CompanionRow,
} from "../lib/companion-context";
import { buildCorePersonaPrompt, countChineseChars } from "../lib/amara-prompt";
import type { InteractionEvent } from "../lib/interaction-policy";

const NOW = new Date("2026-12-13T12:00:00.000Z");

const mkEvent = (
  seq: number,
  topic: string,
  scene: string,
  op: InteractionEvent["op"],
  ext: Partial<InteractionEvent> = {},
): InteractionEvent => ({
  user: "u1",
  companion: "c1",
  topic,
  scene,
  seq,
  op,
  verified: true,
  sourceRole: "user",
  sourceId: `msg-${seq}`,
  ...ext,
});

// =====================================================================
// 1. All 14 Required Scenarios from Phase 2 Specification
// =====================================================================

test("Phase 2 curiosity guidance covers all 14 required scenarios accurately without extra LLM calls", () => {
  // 1) 初次认识时的轻松闲聊 -> respond, hint=null (no premature probing)
  const s1 = decideCuriosityGuidance({
    message: "刚下班买了杯热美式，外面风还挺大的。",
    recentHistory: [],
    activeMemorySummaries: [],
    interactionEvents: [],
    locale: "zh",
  });
  assert.equal(s1.familiarity, "new_acquaintance");
  assert.equal(s1.action, "respond");
  assert.equal(s1.hint, null);

  // 2) 用户分享具有情绪落差的事件 -> reflect (keeps knownReason=null, never fabricates motive)
  const s2 = decideCuriosityGuidance({
    message: "今天又被老板表扬了，但我好像没有想象中那么开心。",
    recentHistory: [],
    activeMemorySummaries: [
      { summary: "在互联网公司做产品经理", memory_key: "background.job" },
      { summary: "最近在做季度重点项目汇报", memory_key: "ongoing.project" },
    ],
    locale: "zh",
  });
  assert.equal(s2.signal.interestingDetail, "contrast");
  assert.equal(s2.signal.knownReason, null);
  assert.equal(s2.action, "reflect");
  assert.match(s2.hint || "", /落差/);

  // Also test "他们都挺替我开心的" subtle contrast
  const s2b = decideCuriosityGuidance({
    message: "我终于升职了，他们都挺替我开心的。",
    recentHistory: [],
    activeMemorySummaries: [{ summary: "工作很拼", memory_key: "background.work" }],
    locale: "zh",
  });
  assert.equal(s2b.action, "reflect");

  // 3) 用户主动表达脆弱感 -> give_space (hold steadily & leave room, no interrogation)
  const s3 = decideCuriosityGuidance({
    message: "有时候真的觉得自己挺失败的，特别害怕花这么多时间做的东西根本没人需要。",
    recentHistory: [],
    activeMemorySummaries: [{ summary: "在做一个独立网站", memory_key: "ongoing.site" }],
    locale: "zh",
  });
  assert.equal(s3.signal.interestingDetail, "vulnerability");
  assert.equal(s3.action, "give_space");
  assert.match(s3.hint || "", /主动留白/);

  // 4) 用户已经连续回答多个问题 -> hard anti-interview block, NO ask_detail!
  const s4 = decideCuriosityGuidance({
    message: "下班后在车里坐了半个小时才上楼。",
    recentHistory: [
      { role: "user", content: "今天开了一整天会" },
      { role: "assistant", content: "是新项目评审那个会吗？" },
      { role: "user", content: "嗯，讨论了好久方案" },
      { role: "assistant", content: "最后定下来了吗？" },
    ],
    activeMemorySummaries: [{ summary: "平时通勤开车", memory_key: "lifestyle.commute" }],
    locale: "zh",
  });
  assert.equal(s4.signal.consecutiveAssistantQuestions, 2);
  assert.notEqual(s4.action, "ask_detail");
  assert.equal(s4.action, "give_space");
  assert.match(s4.hint || "", /不要再提问/);

  // 5) 用户突然转移话题 -> change_topic (follow new topic, never drag back)
  const s5 = decideCuriosityGuidance({
    message: "不说这个了，晚上想吃点热乎的面条。",
    recentHistory: [
      { role: "user", content: "今天和老板聊绩效有点累" },
      { role: "assistant", content: "聊完之后你心里是什么感觉？" },
    ],
    locale: "zh",
  });
  assert.equal(s5.action, "change_topic");
  assert.match(s5.hint || "", /跟着新话题/);

  // 6) 用户明确表示不愿讨论 -> give_space, immediate stop
  const s6 = decideCuriosityGuidance({
    message: "算了，感情的事我不想聊这个。",
    recentHistory: [],
    locale: "zh",
  });
  assert.equal(s6.signal.boundary, "explicit_decline");
  assert.equal(s6.action, "give_space");
  assert.match(s6.hint || "", /尊重边界/);

  // 7) 用户只想获得具体帮助 -> respond, hint=null (current help priority!)
  const s7 = decideCuriosityGuidance({
    message: "帮我写一段委婉拒绝加班的微信回复，尽量简洁。",
    recentHistory: [],
    activeMemorySummaries: [{ summary: "最近工作压力大", memory_key: "ongoing.work" }],
    locale: "zh",
  });
  assert.equal(s7.signal.intent, "help");
  assert.equal(s7.action, "respond");
  assert.equal(s7.hint, null);

  // 8) 用户主动分享个人兴趣 -> share_view (reciprocal self-disclosure, no question required)
  const s8 = decideCuriosityGuidance({
    message: "我特别喜欢下雨天，听着雨声觉得特别舒服。",
    recentHistory: [],
    activeMemorySummaries: [{ summary: "住杭州", memory_key: "background.city" }],
    locale: "zh",
  });
  assert.equal(s8.signal.interestingDetail, "personal_taste");
  assert.equal(s8.action, "share_view");
  assert.match(s8.hint || "", /审美/);

  // 9) 用户喜欢 Amara 分享自身观点 -> preferred_share_view -> share_view
  const shareViewEvent = mkEvent(10, "movies", "taste-chat", "preference", {
    value: "shareView",
    explicitFuture: true,
    topicLabel: "聊电影和音乐偏好",
    scopeKeywords: ["电影", "音乐"],
  });
  const s9 = decideCuriosityGuidance({
    message: "刚看完一部老电影，后劲好大。",
    recentHistory: [],
    interactionEvents: [shareViewEvent],
    activeMemorySummaries: [{ summary: "喜欢看独立电影", memory_key: "interests.movie" }],
    turnSeq: 20,
    locale: "zh",
  });
  assert.equal(s9.familiarity, "preferred_share_view");
  assert.equal(s9.action, "share_view");

  // 10) 用户不喜欢某种提问方式 (verified repair on questioning style) -> bounded / give_space
  const repairQuestionEvent = mkEvent(12, "work-check", "daily-work", "repair", {
    priorReplyId: "a8",
    evidence: "specificReaction",
    topicLabel: "聊工作近况时的追问方式",
    scopeKeywords: ["工作", "项目", "加班"],
    until: 30,
  });
  const s10 = decideCuriosityGuidance({
    message: "今天加班改了半天项目方案，在楼下坐了半个小时才上楼。",
    recentHistory: [],
    interactionEvents: [repairQuestionEvent],
    activeMemorySummaries: [
      { summary: "做项目设计", memory_key: "background.work" },
      { summary: "最近经常加班", memory_key: "ongoing.work" },
    ],
    turnSeq: 18,
    locale: "zh",
  });
  assert.equal(s10.familiarity, "bounded");
  assert.equal(s10.action, "give_space");
  assert.match(s10.hint || "", /克制边界/);

  // 11) 同一用户对不同话题具有不同交流边界：
  //     - romance explicitly bounded (`noProbe`)
  //     - family has zero history (`unfamiliar_sensitive`)
  //     - work has rich familiarity (`familiar`) -> curiosity allowed on work, blocked on romance & family!
  const romanceBound = mkEvent(10, "romance-history", "personal", "preference", {
    value: "noProbe",
    explicitFuture: true,
    topicLabel: "感情经历",
    scopeKeywords: ["感情经历", "前任", "相亲"],
  });
  const workMemories = [
    { summary: "在创业团队做前端架构", memory_key: "background.work" },
    { summary: "这周在准备上线新项目", memory_key: "ongoing.work" },
  ];

  const romanceTurn = decideCuriosityGuidance({
    message: "周末又被亲戚安排相亲了，在咖啡馆坐了半个小时。",
    interactionEvents: [romanceBound],
    activeMemorySummaries: workMemories,
    turnSeq: 20,
    locale: "zh",
  });
  assert.equal(romanceTurn.signal.topicDomain, "romance");
  assert.equal(romanceTurn.familiarity, "bounded");
  assert.equal(romanceTurn.action, "give_space");

  const familyTurn = decideCuriosityGuidance({
    message: "今晚跟爸妈通完电话，在阳台站了半个小时。",
    interactionEvents: [romanceBound],
    activeMemorySummaries: workMemories,
    turnSeq: 20,
    locale: "zh",
  });
  assert.equal(familyTurn.signal.topicDomain, "family");
  assert.equal(familyTurn.familiarity, "unfamiliar_sensitive");
  assert.notEqual(familyTurn.action, "ask_detail");

  const workTurn = decideCuriosityGuidance({
    message: "今天终于把做的网站发给朋友体验了。",
    interactionEvents: [romanceBound],
    activeMemorySummaries: workMemories,
    turnSeq: 20,
    locale: "zh",
  });
  assert.equal(workTurn.action, "ask_detail");
  assert.match(workTurn.hint || "", /具体细节/);

  // 12) 历史偏好与当前需求发生冲突 -> 当前求助需求优先于历史偏好!
  const s12 = decideCuriosityGuidance({
    message: "刚看完这部电影，帮我写一句简短的观后感发朋友圈。",
    interactionEvents: [shareViewEvent],
    activeMemorySummaries: [{ summary: "喜欢看电影", memory_key: "interests.movie" }],
    turnSeq: 20,
    locale: "zh",
  });
  assert.equal(s12.signal.intent, "help");
  assert.equal(s12.action, "respond");
  assert.equal(s12.hint, null);

  // 13) 长期相处后自然延续共同话题 -> recall
  const s13 = decideCuriosityGuidance({
    message: "今天又路过以前的学校了。",
    activeMemorySummaries: [
      { summary: "以前经常回想起毕业那天舍不得走的学校", memory_key: "background.school" },
      { summary: "平时下班坐地铁回家", memory_key: "lifestyle.commute" },
    ],
    hasRelevantSharedMemory: true,
    locale: "zh",
  });
  assert.equal(s13.action, "recall");
  assert.match(s13.hint || "", /共同记忆/);

  // 14) 普通日常闲聊无需深入 -> respond, hint=null
  const s14 = decideCuriosityGuidance({
    message: "刚吃完午饭，今天天气真不错。",
    activeMemorySummaries: workMemories,
    locale: "zh",
  });
  assert.equal(s14.signal.isLowInitiativeSmallTalk, true);
  assert.equal(s14.action, "respond");
  assert.equal(s14.hint, null);
});

// =====================================================================
// 2. Async Extraction Gate for `shareView` & Per-Topic Boundaries
// =====================================================================

test("Phase 2 extraction gate validates shareView and ongoing topic boundaries without storing raw quotes", () => {
  const validShareView = validateInteractionCandidates(
    [
      {
        topicKey: "film-taste",
        sceneKey: "movie-chat",
        topicLabel: "聊电影和音乐审美",
        scopeOwner: "self",
        scopeKeywords: ["电影", "音乐"],
        op: "preference",
        preferenceValue: "shareView",
        explicitFuture: true,
        evidenceSpan: "我挺喜欢听你讲你的看法，以后聊电影多说说你怎么想",
        evidenceKind: "explicitPreference",
        duration: "ongoing",
      },
      {
        topicKey: "romance-history",
        sceneKey: "personal-life",
        topicLabel: "感情经历",
        scopeOwner: "self",
        scopeKeywords: ["感情", "相亲", "前任"],
        op: "preference",
        preferenceValue: "noProbe",
        explicitFuture: true,
        evidenceSpan: "感情的事我以后不想聊",
        evidenceKind: "explicitPreference",
        duration: "ongoing",
      },
    ],
    {
      userId: "u1",
      companionId: "c1",
      sessionId: "s1",
      turnSeq: 15,
      sourceMessageId: "u15",
      userText: "我挺喜欢听你讲你的看法，以后聊电影多说说你怎么想。另外感情的事我以后不想聊。",
      turnDate: NOW,
      timezone: "Asia/Shanghai",
      priorMessages: [],
    },
  );
  assert.equal(validShareView.length, 2);
  assert.equal(validShareView[0].preferenceValue, "shareView");
  assert.equal(validShareView[1].preferenceValue, "noProbe");
  assert.equal("evidenceSpan" in validShareView[0], false);
});

// =====================================================================
// 3. Full Pipeline Integration, Rollback Switch, Privacy & Safety Priority
// =====================================================================

function buildMockDb(options: {
  memories?: Array<{ id: string; memory_key: string; summary: string; importance: number; provenance: string; effective_at: string }>;
  interactionRows?: Array<Record<string, unknown>>;
  memoryEnabled?: boolean;
}) {
  return {
    from(table: string) {
      const chain: any = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => {
          if (table === "profiles") return { data: { gender: "" }, error: null };
          if (table === "user_settings") return { data: { memory_enabled: options.memoryEnabled ?? true }, error: null };
          return { data: null, error: null };
        },
        then: (resolve: (val: any) => unknown) => {
          if (table === "memory_summaries") return resolve({ data: options.memories || [], error: null });
          if (table === "interaction_events") return resolve({ data: options.interactionRows || [], error: null });
          return resolve({ data: [], error: null });
        },
      };
      return chain;
    },
    rpc: async () => ({ data: [], error: null }),
  };
}

const TEST_COMPANION: CompanionRow = {
  id: "c1",
  user_id: "u1",
  relationship_type: "lover",
  gender: "女",
  companion_name: "Amara",
  user_nickname: "阿远",
  persona: "gentle",
  relationship_stage: 35,
  last_active_at: "2026-12-12T12:00:00.000Z",
};

test("Phase 2 pipeline: core persona stays <= 500 Hanzi, curiosityMode='off' rolls back cleanly, and crisis/distress safety holds", async () => {
  // Core persona budget across all 4 personas
  for (const persona of ["gentle", "playful", "quiet", "clingy"] as const) {
    const core = buildCorePersonaPrompt({
      locale: "zh",
      persona,
      companion_gender: "女",
      companion_name: "Amara",
    });
    const hanzi = countChineseChars(core);
    assert.ok(hanzi >= 300 && hanzi <= 500, `${persona} Hanzi=${hanzi}`);
    assert.doesNotMatch(core, /社会渗透|Social Penetration|亲密度分/);
  }

  const msg = "今天又被老板表扬了，但我好像没有想象中那么开心。";
  const db = buildMockDb({
    memories: [
      { id: "m1", memory_key: "background.work", summary: "在公司做产品设计", importance: 3, provenance: "message", effective_at: "2026-12-01T00:00:00Z" },
    ],
  });

  // Active v1 mode emits reflect hint
  const v1Ctx = await loadCompanionContext(db, "c1", "u1", true, msg, "zh", [], "Asia/Shanghai", NOW, {
    curiosityMode: "v1",
  });
  assert.equal(v1Ctx.curiosityDecision?.action, "reflect");
  assert.match(v1Ctx.interactionHint || "", /落差/);

  // Rollback mode (`curiosityMode: "off"`) returns null hint & null curiosityDecision
  const offCtx = await loadCompanionContext(db, "c1", "u1", true, msg, "zh", [], "Asia/Shanghai", NOW, {
    curiosityMode: "off",
  });
  assert.equal(offCtx.curiosityDecision, null);
  assert.equal(offCtx.interactionHint, null);

  // Ephemeral mode bypasses curiosity probing completely
  const ephCtx = await loadCompanionContext(db, "c1", "u1", true, msg, "zh", [], "Asia/Shanghai", NOW, {
    ephemeralMode: true,
    curiosityMode: "v1",
  });
  assert.equal(ephCtx.curiosityDecision?.trace, "bypass");
  assert.equal(ephCtx.interactionHint, null);

  // memoryEnabled = false still respects explicit decline & anti-interview pacing without reading DB
  const noMemCtx = await loadCompanionContext(
    buildMockDb({ memoryEnabled: false }),
    "c1",
    "u1",
    true,
    "算了，感情的事我不想聊这个。",
    "zh",
    [],
    "Asia/Shanghai",
    NOW,
    { curiosityMode: "v1" },
  );
  assert.equal(noMemCtx.curiosityDecision?.action, "give_space");
  assert.match(noMemCtx.interactionHint || "", /尊重边界/);

  // Crisis mode strictly suppresses any curiosity hint in buildCompanionMessages
  const crisisMsgs = buildCompanionMessages({
    companion: TEST_COMPANION,
    ...v1Ctx,
    freshEmotionState: null,
    freshLiveState: null,
    message: "我真的撑不住了，今晚想结束自己的生命。",
    dbHistory: [],
    clientHistory: [],
    locale: "zh",
    timezone: "Asia/Shanghai",
    now: NOW,
  });
  const stateText = String(crisisMsgs.at(-2)?.content || "");
  assert.equal(stateText.includes("本轮回应方式"), false, "Crisis must suppress curiosity/interaction cues");

  // Topic domain classifier sanity
  assert.equal(classifyTopicDomain("我妈刚给我发微信"), "family");
  assert.equal(classifyTopicDomain("周末去相亲了"), "romance");
  assert.equal(classifyTopicDomain("我喜欢下雨天听唱片"), "interest");
  assert.equal(
    resolveTopicFamiliarity({ topicDomain: "family", activeMemorySummaries: [], interactionEvents: [] }),
    "unfamiliar_sensitive",
  );
  assert.equal(extractCuriosityTurnSignal({ message: "刚吃完午饭。" }).isLowInitiativeSmallTalk, true);
});
