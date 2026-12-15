import assert from "node:assert/strict";
import test from "node:test";
import { buildGreetingPrompt } from "../lib/amara-prompt";
import { buildCompanionMessages, type CompanionRow } from "../lib/companion-context";
import {
  decideDigitalInnerLife,
  decideGreetingInnerLife,
  resolveInnerLifeTimeContext,
} from "../lib/digital-inner-life";
import { KNAPP_STAGES } from "../lib/knapp-relationship";
import type { PersonaType } from "../lib/amara-persona";

const FIXED_FRIDAY_EVE_UTC = new Date("2026-12-18T11:30:00.000Z"); // Friday 19:30 in Asia/Shanghai

function makeCompanion(persona: PersonaType = "gentle"): CompanionRow {
  return {
    id: "comp-inner-life-1",
    user_id: "user-inner-life-1",
    relationship_type: "lover",
    gender: "女",
    companion_name: "Amara",
    user_nickname: "阿远",
    persona,
    relationship_stage: 5,
    last_active_at: "2026-12-18T08:00:00.000Z",
  };
}

function buildStateForTurn(
  message: string,
  options: {
    persona?: PersonaType;
    locale?: "zh" | "en";
    timezone?: string;
    now?: Date;
    dbHistory?: Array<{ role: string; content: string; created_at?: string }>;
    ephemeralMode?: boolean;
    sessionRestCue?: boolean;
    dreamContext?: { title: string; content: string } | null;
    letterContext?: { title: string; content: string } | null;
    freshEmotionState?: Record<string, any> | null;
    promptMode?: "v2" | "legacy";
    innerLifeMode?: "v1" | "off";
    relationshipStage?: number;
    relationshipState?: any;
  } = {},
): string {
  const companion: CompanionRow = {
    ...makeCompanion(options.persona ?? "gentle"),
    relationship_stage: options.relationshipStage ?? 5,
    relationship_state: options.relationshipState ?? null,
  };
  const msgs = buildCompanionMessages({
    companion,
    userGender: "",
    profileText: "",
    memText: "",
    eventsText: "",
    vetoText: "",
    backgroundContextCues: "",
    freshEmotionState: options.freshEmotionState ?? null,
    freshLiveState: null,
    message,
    dbHistory: options.dbHistory ?? [],
    clientHistory: [],
    locale: options.locale ?? "zh",
    timezone: options.timezone ?? "Asia/Shanghai",
    ephemeralMode: options.ephemeralMode ?? false,
    sessionRestCue: options.sessionRestCue ?? false,
    dreamContext: options.dreamContext ?? null,
    letterContext: options.letterContext ?? null,
    promptMode: options.promptMode,
    innerLifeMode: options.innerLifeMode,
    now: options.now ?? FIXED_FRIDAY_EVE_UTC,
  });
  return String(msgs.at(-2)?.content || "");
}

test("Foreground inner-life injects concrete persona-distinct digital thoughts when handed the floor", () => {
  const foregroundPrompts = [
    "你在干嘛呀",
    "今天换你找话题",
    "我好无聊啊",
    "我不想聊这个了，你讲点别的吧",
    "换个话题吧",
  ];

  for (const userMsg of foregroundPrompts) {
    const state = buildStateForTurn(userMsg, { persona: "playful" });
    assert.match(state, /<digital_inner_moment mode="foreground">/, `Expected foreground block for: ${userMsg}`);
    assert.match(state, /绝非线下物理活动|绝不衍生出门/);
  }

  // English foreground check
  const enState = buildStateForTurn("What are you up to right now?", {
    locale: "en",
    persona: "quiet",
    timezone: "UTC",
  });
  assert.match(enState, /<digital_inner_moment mode="foreground">/);
  assert.match(enState, /never invent physical-world outings/i);

  // All 4 personas produce distinct foreground inner-life content for the same moment
  const blocks = new Set<string>();
  for (const persona of ["gentle", "playful", "quiet", "clingy"] as const) {
    const decision = decideDigitalInnerLife({
      persona,
      companionId: "comp-same",
      locale: "zh",
      timezone: "Asia/Shanghai",
      now: FIXED_FRIDAY_EVE_UTC,
      message: "你在干嘛呢",
    });
    assert.equal(decision.level, "foreground");
    assert.ok(decision.seedId?.startsWith(`${persona}-`));
    assert.ok(decision.promptBlock);
    // Must never claim physical offline outings/meals/commutes
    assert.doesNotMatch(decision.promptBlock!, /我刚去买|我刚散步回来|我正在做饭|我在喝咖啡|我在地铁上/);
    blocks.add(decision.promptBlock!);
  }
  assert.equal(blocks.size, 4);
});

test("Ambient inner-life warms casual check-ins while cooling down on echoed motifs and deep ongoing threads", () => {
  const casualDecision = decideDigitalInnerLife({
    persona: "clingy",
    companionId: "comp-1",
    locale: "zh",
    timezone: "Asia/Shanghai",
    now: FIXED_FRIDAY_EVE_UTC,
    message: "刚下班，到家了",
    emotionState: { valence: 0.45, arousal: 0.4 },
  });
  assert.equal(casualDecision.level, "ambient");
  assert.match(casualDecision.promptBlock!, /<digital_inner_moment mode="ambient">/);
  assert.match(casualDecision.promptBlock!, /对话余温/);
  assert.match(casualDecision.promptBlock!, /周五夜晚/);

  // Extract a frase from the chosen seed and simulate Amara having just used it on the previous turn:
  // 1) Next casual turn cools down (`ambient_recent_seed_cooldown`) so she doesn't spam inner thoughts every turn.
  const firstSeedLine = casualDecision.promptBlock!
    .split("\n")
    .find((line) => line.startsWith("心头掠过的小留意："))!
    .replace("心头掠过的小留意：", "");
  const cooldownDecision = decideDigitalInnerLife({
    persona: "clingy",
    companionId: "comp-1",
    locale: "zh",
    timezone: "Asia/Shanghai",
    now: FIXED_FRIDAY_EVE_UTC,
    message: "刚喝了口水",
    recentHistory: [
      { role: "user", content: "刚下班，到家了" },
      { role: "assistant", content: `回来就好。${firstSeedLine}` },
    ],
  });
  assert.equal(cooldownDecision.level, "off");
  assert.equal(cooldownDecision.trace, "ambient_recent_seed_cooldown");

  // 2) If the user explicitly asks "换你找话题" right after, foreground still activates and rotates to a DIFFERENT seed!
  const rotatedForeground = decideDigitalInnerLife({
    persona: "clingy",
    companionId: "comp-1",
    locale: "zh",
    timezone: "Asia/Shanghai",
    now: FIXED_FRIDAY_EVE_UTC,
    message: "今天换你找话题",
    recentHistory: [
      { role: "user", content: "刚下班，到家了" },
      { role: "assistant", content: `回来就好。${firstSeedLine}` },
    ],
  });
  assert.equal(rotatedForeground.level, "foreground");
  assert.notEqual(rotatedForeground.seedId, casualDecision.seedId);

  // 3) Deep ongoing multi-turn story (history >= 4, non-small-talk) yields ambient space
  const deepThreadDecision = decideDigitalInnerLife({
    persona: "gentle",
    companionId: "comp-1",
    locale: "zh",
    timezone: "Asia/Shanghai",
    now: FIXED_FRIDAY_EVE_UTC,
    message: "后来客户端那个接口终于调通了，比预计快了不少",
    recentHistory: [
      { role: "user", content: "下午一直在查接口延迟的问题" },
      { role: "assistant", content: "听着挺磨人的，定位到哪一层了吗？" },
      { role: "user", content: "查出来是序列化多跑了一遍" },
      { role: "assistant", content: "找到病灶就好办多了。" },
    ],
  });
  assert.equal(deepThreadDecision.level, "off");
  assert.equal(deepThreadDecision.trace, "ambient_yield_active_thread");
});

test("Safety, distress, fatigue, tasks, recall/correction probes, boundaries, handoffs, and active continuations strictly suppress inner-life", () => {
  const suppressedMessages = [
    "我真的活不下去了，想结束生命", // crisis
    "电视新闻主播一直在读我的心给我发秘密讯号", // ungrounded belief
    "今天开会又替别人背黑锅了，好委屈好难过", // distress / vent
    "有时候觉得自己挺失败的，怕做出来的东西没人需要", // vulnerability
    "虽然项目拿奖了，但心里反而没有想象中那么开心", // contrast
    "今天太累了，不想说话", // low energy
    "在床上翻来覆去还是睡不着", // insomnia
    "帮我写一段请假微信给主管", // explicit task request
    "困了先睡了，晚安", // leave / goodbye
    "你还记得我妹妹搬去哪个城市了吗？", // recall probe
    "你记错了，我早就不吃辣了", // memory correction
    "先不聊这个了", // explicit boundary stop
    "我妈刚给我发了条长语音", // unfamiliar sensitive family topic
  ];

  for (const msg of suppressedMessages) {
    const state = buildStateForTurn(msg, { persona: "playful" });
    assert.doesNotMatch(
      state,
      /<digital_inner_moment/,
      `Inner-life must stay suppressed on: ${msg}`,
    );
  }

  // Active offer acceptance ("好呀" after Amara offered a song), "你接着说", and "别总顺着我说" stay focused
  const offerHistory = [
    { role: "user", content: "刚出公司门" },
    { role: "assistant", content: "我想给你这段路配一首歌，想听听我选了哪首吗？" },
  ];
  assert.doesNotMatch(buildStateForTurn("好呀", { dbHistory: offerHistory }), /<digital_inner_moment/);
  assert.doesNotMatch(buildStateForTurn("你接着说", { dbHistory: offerHistory }), /<digital_inner_moment/);
  assert.doesNotMatch(
    buildStateForTurn("别总顺着我说", {
      dbHistory: [
        { role: "user", content: "我喜欢路上什么都不听" },
        { role: "assistant", content: "安静走走也挺舒服的。" },
      ],
    }),
    /<digital_inner_moment/,
  );

  // Ephemeral mode, 2-hour rest cue, Dream handoff, Letter handoff, legacy mode, and mode="off" rollback
  assert.doesNotMatch(buildStateForTurn("你在干嘛呀", { ephemeralMode: true }), /<digital_inner_moment/);
  assert.doesNotMatch(buildStateForTurn("你在干嘛呀", { sessionRestCue: true }), /<digital_inner_moment/);
  assert.doesNotMatch(
    buildStateForTurn("你在干嘛呀", { dreamContext: { title: "雨夜", content: "梦见..." } }),
    /<digital_inner_moment/,
  );
  assert.doesNotMatch(
    buildStateForTurn("你在干嘛呀", { letterContext: { title: "给你", content: "写信..." } }),
    /<digital_inner_moment/,
  );
  assert.doesNotMatch(buildStateForTurn("你在干嘛呀", { promptMode: "legacy" }), /<digital_inner_moment/);
  assert.doesNotMatch(buildStateForTurn("你在干嘛呀", { innerLifeMode: "off" }), /<digital_inner_moment/);
});

test("Timezone shifts temporal resonance accurately, Knapp stage has zero effect, and proactive greeting adapts cleanly", () => {
  // 2026-12-18T19:30:00Z is 19:30 UTC (Friday evening), 03:30+1 Asia/Shanghai (Saturday late_night), 14:30 America/New_York (Friday afternoon)
  const instant = new Date("2026-12-18T19:30:00.000Z");
  const utcCtx = resolveInnerLifeTimeContext(instant, "UTC");
  const shanghaiCtx = resolveInnerLifeTimeContext(instant, "Asia/Shanghai");
  const nyCtx = resolveInnerLifeTimeContext(instant, "America/New_York");

  assert.equal(utcCtx.timeBucket, "evening");
  assert.equal(utcCtx.dayMood, "friday_evening");
  assert.equal(shanghaiCtx.timeBucket, "late_night");
  assert.equal(shanghaiCtx.dayMood, "weekend");
  assert.equal(nyCtx.timeBucket, "afternoon");
  assert.equal(nyCtx.dayMood, "weekday");

  // Stage invariance across all 10 Knapp stages
  const baseline = buildStateForTurn("你在干嘛呀", { persona: "gentle" });
  assert.match(baseline, /<digital_inner_moment mode="foreground">/);
  for (const stage of KNAPP_STAGES) {
    const staged = buildStateForTurn("你在干嘛呀", {
      persona: "gentle",
      relationshipStage: 88,
      relationshipState: stage,
    });
    assert.equal(staged, baseline);
  }

  // Greeting integration: yields to dreamHook, ambient with open memories, foreground without memories
  const withDream = decideGreetingInnerLife({
    persona: "gentle",
    locale: "zh",
    timezone: "Asia/Shanghai",
    now: FIXED_FRIDAY_EVE_UTC,
    hasDreamHook: true,
    hasOpenMemoryThread: false,
  });
  assert.equal(withDream.level, "off");

  const withMemories = decideGreetingInnerLife({
    persona: "gentle",
    locale: "zh",
    timezone: "Asia/Shanghai",
    now: FIXED_FRIDAY_EVE_UTC,
    hasDreamHook: false,
    hasOpenMemoryThread: true,
  });
  assert.equal(withMemories.level, "ambient");

  const coldStart = decideGreetingInnerLife({
    persona: "playful",
    locale: "zh",
    timezone: "Asia/Shanghai",
    now: FIXED_FRIDAY_EVE_UTC,
    hasDreamHook: false,
    hasOpenMemoryThread: false,
    daysApart: 3,
  });
  assert.equal(coldStart.level, "foreground");
  assert.match(coldStart.promptBlock!, /重逢心绪/);

  const renderedGreeting = buildGreetingPrompt({
    locale: "zh",
    persona: "playful",
    companion_gender: "女",
    companion_name: "Amara",
    current_time: "周五 19:30",
    last_chat_context: "距上次聊天已过 3 天。",
    user_profile: "",
    memory_summaries: "",
    is_member: false,
    inner_life_block: coldStart.promptBlock,
  });
  assert.match(renderedGreeting, /<digital_inner_moment mode="foreground">/);
});
