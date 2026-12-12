import test from "node:test";
import assert from "node:assert/strict";
import {
  advanceKnappRelationshipState,
  createInitialKnappState,
  KNAPP_STAGES,
  knappStageBlock,
  knappStageToLegacyShadow,
  resolveKnappRelationshipState,
  shouldSuppressProactiveOutreach,
  type KnappRubricResult,
} from "../lib/knapp-relationship";
import { shouldRunKnappRubric, validateKnappRubricOutput } from "../lib/knapp-rubric";
import {
  buildCompanionMessages,
  isDistressedTurn,
  shouldEmitSessionRestCue,
  type CompanionRow,
} from "../lib/companion-context";
import { evaluateLetterMaterial, evaluateUrgentCareEligibility, LETTER_MILESTONES } from "../lib/letter-policy";
import { readChatInput } from "../lib/chat-input";

function makeRubric(overrides: Partial<KnappRubricResult> = {}): KnappRubricResult {
  return {
    reasoning: "User shared personal feelings about their week.",
    disclosure_level: "M",
    we_talk_or_idiom: "fail",
    secret_test: "fail",
    trust_faith: "fail",
    withdrawal_or_boundary: "fail",
    explicit_goodbye_or_end: "fail",
    session_surge: "fail",
    ...overrides,
  };
}

test("all 10 Knapp stages render distinct zh and en behavioral blocks with zero numeric scores", () => {
  for (const stage of KNAPP_STAGES) {
    const zh = knappStageBlock(stage, "zh");
    const en = knappStageBlock(stage, "en");
    assert.match(zh, /^# 关系动态：/);
    assert.match(en, /^# Relationship dynamics:/);
    assert.doesNotMatch(zh, /\b(?:Lv\.|XP)\b|经验|亲密度\s*\d/i);
    assert.doesNotMatch(en, /\b(?:Lv\.|XP)\b|score\s*\d/i);
  }
});

test("Coming Together progression requires semantic crystallization AND multi-day time fermentation", () => {
  let state = createInitialKnappState(5, "2026-12-01T10:00:00.000Z");
  assert.equal(state.stage, "initiating");

  // Single-day binge of H-disclosure ("stranger-on-the-train") advances at most to experimenting, never skipping straight to bonding.
  for (let i = 1; i <= 5; i += 1) {
    state = advanceKnappRelationshipState(state, {
      turnId: `t-day1-${i}`,
      localDate: "2026-12-01",
      userMessageLength: 80,
      isPureFiller: false,
      rubric: makeRubric({
        disclosure_level: "H",
        we_talk_or_idiom: "pass",
        trust_faith: "pass",
        session_surge: "pass",
      }),
    }).next;
  }
  assert.equal(state.stage, "experimenting", "Must require multi-day fermentation before entering intensifying");

  // Day 2 H-disclosure -> intensifying
  state = advanceKnappRelationshipState(state, {
    turnId: "t-day2",
    localDate: "2026-12-02",
    userMessageLength: 70,
    isPureFiller: false,
    rubric: makeRubric({ disclosure_level: "H", secret_test: "pass" }),
  }).next;
  assert.equal(state.stage, "intensifying");

  // Days 3-4 with We-Talk -> integrating
  for (const day of ["2026-12-03", "2026-12-04"]) {
    state = advanceKnappRelationshipState(state, {
      turnId: `t-${day}`,
      localDate: day,
      userMessageLength: 60,
      isPureFiller: false,
      rubric: makeRubric({ disclosure_level: "M", we_talk_or_idiom: "pass" }),
    }).next;
  }
  assert.equal(state.stage, "integrating");

  // Days 5-7 with Rempel Faith -> bonding
  for (const day of ["2026-12-05", "2026-12-06", "2026-12-07"]) {
    state = advanceKnappRelationshipState(state, {
      turnId: `t-${day}`,
      localDate: day,
      userMessageLength: 45,
      isPureFiller: false,
      rubric: makeRubric({ disclosure_level: "M", we_talk_or_idiom: "pass", trust_faith: "pass" }),
    }).next;
  }
  assert.equal(state.stage, "bonding");
  assert.equal(state.peak_stage, "bonding");
  assert.equal(knappStageToLegacyShadow(state), 92);
});

test("Coming Apart detects cross-session Crash drift and explicit withdrawal, then recovers smoothly to peak_stage", () => {
  // Start from an established Integrating relationship
  let state = resolveKnappRelationshipState({ relationship_stage: 70 }, "2026-12-01T10:00:00.000Z");
  assert.equal(state.stage, "integrating");
  assert.equal(state.peak_stage, "integrating");

  // Explicit boundary / space request -> differentiating
  state = advanceKnappRelationshipState(state, {
    turnId: "t-w1",
    localDate: "2026-12-02",
    userMessageLength: 18,
    isPureFiller: false,
    rubric: makeRubric({ disclosure_level: "G", withdrawal_or_boundary: "pass" }),
  }).next;
  assert.equal(state.stage, "differentiating");
  assert.equal(shouldSuppressProactiveOutreach(state), false);

  // Continued withdrawal -> circumscribing (suppresses intrusive outreach)
  state = advanceKnappRelationshipState(state, {
    turnId: "t-w2",
    localDate: "2026-12-03",
    userMessageLength: 8,
    isPureFiller: true,
    recentCorrections7d: 3,
    rubric: makeRubric({ disclosure_level: "G", withdrawal_or_boundary: "pass" }),
  }).next;
  assert.equal(state.stage, "circumscribing");
  assert.equal(shouldSuppressProactiveOutreach(state), true);

  // Warm return restores smoothly to peak_stage ("integrating") instead of resetting to zero!
  state = advanceKnappRelationshipState(state, {
    turnId: "t-recover",
    localDate: "2026-12-05",
    userMessageLength: 65,
    isPureFiller: false,
    rubric: makeRubric({ disclosure_level: "M", session_surge: "pass" }),
  }).next;
  assert.equal(state.stage, "integrating");
  assert.equal(shouldSuppressProactiveOutreach(state), false);

  // Explicit goodbye/end -> terminating (suppresses all outreach)
  state = advanceKnappRelationshipState(state, {
    turnId: "t-end",
    localDate: "2026-12-06",
    userMessageLength: 20,
    isPureFiller: false,
    rubric: makeRubric({ disclosure_level: "G", explicit_goodbye_or_end: "pass" }),
  }).next;
  assert.equal(state.stage, "terminating");
  assert.equal(shouldSuppressProactiveOutreach(state), true);
});

test("Binary Rubric validator enforces reasoning-first and rejects malformed payloads", () => {
  assert.equal(validateKnappRubricOutput(null), null);
  assert.equal(validateKnappRubricOutput({ disclosure_level: "H" }), null, "Missing reasoning must fail");
  assert.equal(
    validateKnappRubricOutput({ reasoning: "Clear quote.", disclosure_level: "10" }),
    null,
    "Invalid disclosure level must fail",
  );
  const valid = validateKnappRubricOutput({
    reasoning: 'User said "I feel exhausted lately and glad you are here."',
    disclosure_level: "H",
    we_talk_or_idiom: "unknown",
    secret_test: "fail",
    trust_faith: "pass",
    withdrawal_or_boundary: "fail",
    explicit_goodbye_or_end: "fail",
    session_surge: "pass",
  });
  assert.ok(valid);
  assert.equal(valid.disclosure_level, "H");
  assert.equal(valid.trust_faith, "pass");
  assert.equal(valid.we_talk_or_idiom, "unknown");

  assert.equal(shouldRunKnappRubric({ userMessage: "嗯嗯", isPureFiller: true, evaluatedTurnsCount: 0 }), false);
  assert.equal(shouldRunKnappRubric({ userMessage: "别聊了", isPureFiller: false, evaluatedTurnsCount: 0 }), true);
});

test("Context-aware memory suppression holds care rules during distress while quieting unrelated trivia", () => {
  assert.equal(isDistressedTurn("今天加班到凌晨好崩溃，觉得自己快撑不住了"), true);
  assert.equal(isDistressedTurn("刚买了一杯冰美式"), false);

  const companion: CompanionRow = {
    id: "comp-1",
    user_id: "user-1",
    relationship_type: "lover",
    gender: "女",
    companion_name: "Amara",
    user_nickname: "阿远",
    persona: "gentle",
    persona_rhythm: { reply_length: "brief", bubble_split: "single", playfulness: "soft" },
    relationship_stage: 50,
    relationship_state: resolveKnappRelationshipState({ relationship_stage: 50 }),
    last_active_at: "2026-12-07T02:00:00.000Z",
  };

  const messages = buildCompanionMessages({
    companion,
    userGender: "",
    profileText: "【基本信息】city: 杭州",
    memText: "- 喜欢独立民谣和胶片摄影",
    eventsText: "- 上个月一起聊到想去京都看秋叶",
    vetoText: "- 【注意】最近失眠 — 避免提咖啡",
    userAuthoredCare: "- 难过时先听我说，不要急着给建议",
    pinnedMemories: "- 养了一只橘猫叫团子",
    ongoingText: "- 这周在赶季度复盘",
    backgroundText: "- 做产品设计",
    peopleText: "林琳（妹妹）",
    freshEmotionState: { valence: -0.6, arousal: 0.7, tags: ["疲惫"] },
    freshLiveState: null,
    message: "我今天真的好崩溃，感觉完全撑不住了",
    dbHistory: [{ role: "user", content: "刚到家" }, { role: "assistant", content: "辛苦啦，先歇口气" }],
    clientHistory: [],
    locale: "zh",
    timezone: "Asia/Shanghai",
    ephemeralMode: true,
    sessionRestCue: true,
    now: new Date("2026-12-07T03:00:00.000Z"),
  });

  const statePrompt = String(messages.at(-2)?.content || "");
  assert.match(statePrompt, /情绪托底提示/);
  assert.match(statePrompt, /无痕倾诉模式/);
  // R9: Emotional holding must suppress the 2-hour rest cue so the same turn never emits conflicting directives.
  assert.doesNotMatch(statePrompt, /两小时中场休止符/);
  assert.match(statePrompt, /表达节奏微调/);
  assert.match(statePrompt, /难过时先听我说/);
  assert.match(statePrompt, /橘猫叫团子/);
  assert.doesNotMatch(statePrompt, /喜欢独立民谣/, "Distressed turn must quiet unrelated preferences");
  assert.doesNotMatch(statePrompt, /想去京都看秋叶/, "Distressed turn must quiet unrelated old events");

  // Non-distressed turn after 2 hours still emits the gentle rest cue cleanly.
  const calmMessages = buildCompanionMessages({
    companion,
    userGender: "",
    profileText: "",
    memText: "",
    eventsText: "",
    vetoText: "",
    freshEmotionState: null,
    freshLiveState: null,
    message: "刚泡了杯热茶，感觉今天天气不错",
    dbHistory: [{ role: "user", content: "早呀" }, { role: "assistant", content: "早安" }],
    clientHistory: [],
    locale: "zh",
    timezone: "Asia/Shanghai",
    sessionRestCue: true,
    now: new Date("2026-12-07T03:00:00.000Z"),
  });
  assert.match(String(calmMessages.at(-2)?.content || ""), /两小时中场休止符/);
});

test("2-hour continuous chat rest cue triggers cleanly and honors gap & 90-min cooldown", () => {
  const now = new Date("2026-12-07T12:00:00.000Z");
  const continuousHistory = [
    { role: "user", content: "早呀", created_at: "2026-12-07T09:50:00.000Z" },
    { role: "assistant", content: "早安", created_at: "2026-12-07T09:55:00.000Z" },
    { role: "user", content: "聊点工作", created_at: "2026-12-07T10:15:00.000Z" },
    { role: "assistant", content: "好呀你说", created_at: "2026-12-07T10:20:00.000Z" },
    { role: "user", content: "项目好麻烦", created_at: "2026-12-07T10:45:00.000Z" },
    { role: "assistant", content: "辛苦了", created_at: "2026-12-07T10:50:00.000Z" },
    { role: "user", content: "还在继续聊", created_at: "2026-12-07T11:15:00.000Z" },
    { role: "assistant", content: "我在听", created_at: "2026-12-07T11:25:00.000Z" },
    { role: "user", content: "刚喝完水回来", created_at: "2026-12-07T11:50:00.000Z" },
  ];
  assert.equal(shouldEmitSessionRestCue(continuousHistory, now), true);

  const alreadyReminded = [
    ...continuousHistory,
    { role: "assistant", content: "不知不觉已经聊了两个小时啦，先起身喝口水看看窗外吧。", created_at: "2026-12-07T11:52:00.000Z" },
  ];
  assert.equal(shouldEmitSessionRestCue(alreadyReminded, now), false, "Cooldown must prevent nagging");

  const withLongBreak = [
    { role: "user", content: "早", created_at: "2026-12-07T08:00:00.000Z" },
    { role: "assistant", content: "早", created_at: "2026-12-07T08:05:00.000Z" },
    // >30min break resets continuous streak
    { role: "user", content: "回来啦", created_at: "2026-12-07T11:10:00.000Z" },
    { role: "assistant", content: "欢迎回来", created_at: "2026-12-07T11:15:00.000Z" },
    { role: "user", content: "聊会儿", created_at: "2026-12-07T11:30:00.000Z" },
    { role: "assistant", content: "嗯嗯", created_at: "2026-12-07T11:45:00.000Z" },
  ];
  assert.equal(shouldEmitSessionRestCue(withLongBreak, now), false, "Break >30min resets continuous window");
});

test("Letter policy respects Knapp Coming Apart suppression and accepts ephemeral chat input cleanly", async () => {
  const avoidingState = {
    ...createInitialKnappState(45),
    stage: "avoiding" as const,
    track: "coming_apart" as const,
  };
  const gate = evaluateLetterMaterial(
    LETTER_MILESTONES[1],
    45,
    { userMessageCount: 20, substantiveUserMessageCount: 10, contextRecordCount: 4 },
    20,
    avoidingState,
  );
  assert.equal(gate.eligible, false);

  const urgent = evaluateUrgentCareEligibility({
    relationshipStage: 45,
    relationshipState: avoidingState,
    emotionState: null,
    lastActiveAt: "2026-12-01T00:00:00.000Z",
    lastAnyLetterAt: null,
    lastUrgentCareAt: null,
    substantiveUserMessageCount: 10,
    now: new Date("2026-12-07T00:00:00.000Z"),
  });
  assert.equal(urgent.eligible, false, "Never send quiet_absence letter during avoiding/terminating");

  const validReq = new Request("http://localhost/api/companion", {
    method: "POST",
    body: JSON.stringify({ message: "只想倾诉一下", ephemeral: true }),
  });
  const parsed = await readChatInput(validReq);
  assert.equal(parsed?.ephemeral, true);

  const invalidReq = new Request("http://localhost/api/companion", {
    method: "POST",
    body: JSON.stringify({ message: "hi", ephemeral: "yes" }),
  });
  assert.equal(await readChatInput(invalidReq), null);
});
