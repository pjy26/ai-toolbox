import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanLetterQuote,
  countUnreadLetters,
  hasCrossedOutTrace,
  isLetterSealed,
  isLetterTimeLocked,
  parseLetterSpans,
} from "@/lib/letter";
import {
  ANNIVERSARY_MILESTONES,
  evaluateUrgentCareEligibility,
  LETTER_MILESTONES,
  selectLongTermCallbackMemories,
  selectNextLetterMilestone,
} from "@/lib/letter-policy";
import { buildLetterSystemPrompt } from "@/lib/letter-generation";
import { formatLetterResidueContent, selectRecentReadLetterResidue } from "@/lib/letter-residue";
import { buildLoverSystemPrompt } from "@/lib/amara-prompt";

test("parseLetterSpans parses handwritten crossed-out traces cleanly without leaking tildes", () => {
  const line = "你昨晚说要早睡的时候，我~~有点舍不得你走~~希望你真的有好好休息。";
  assert.equal(hasCrossedOutTrace(line), true);
  assert.deepEqual(parseLetterSpans(line), [
    { text: "你昨晚说要早睡的时候，我", struck: false },
    { text: "有点舍不得你走", struck: true },
    { text: "希望你真的有好好休息。", struck: false },
  ]);
  assert.equal(
    cleanLetterQuote(line),
    "你昨晚说要早睡的时候，我（划掉：有点舍不得你走）希望你真的有好好休息。",
  );
});

test("time-locked capsules, in-transit slow-mail, and sealed Open-When letters stay out of unread count", () => {
  const now = new Date("2026-11-26T12:00:00.000Z");
  const futureCapsule = {
    status: "published" as const,
    letter_kind: "time_capsule" as const,
    read_at: null,
    unsealed_at: null,
    unlock_at: "2026-12-26T12:00:00.000Z",
  };
  const arrivedCapsule = {
    status: "published" as const,
    letter_kind: "time_capsule" as const,
    read_at: null,
    unsealed_at: null,
    unlock_at: "2026-11-26T09:00:00.000Z",
  };
  const sealedOpenWhen = {
    status: "published" as const,
    letter_kind: "open_when" as const,
    read_at: null,
    unsealed_at: null,
    unlock_at: null,
  };
  const inTransitReply = {
    status: "published" as const,
    letter_kind: "reply" as const,
    read_at: null,
    unlock_at: "2026-11-26T18:00:00.000Z",
  };
  const urgentLetter = {
    status: "published" as const,
    letter_kind: "urgent_care" as const,
    read_at: null,
    unlock_at: null,
  };

  assert.equal(isLetterTimeLocked(futureCapsule, now), true);
  assert.equal(isLetterTimeLocked(arrivedCapsule, now), false);
  assert.equal(isLetterSealed(sealedOpenWhen, now), true);
  assert.equal(isLetterSealed(arrivedCapsule, now), true);
  assert.equal(isLetterTimeLocked(inTransitReply, now), true);

  // Only arrivedCapsule + urgentLetter should light up the unread indicator.
  assert.equal(
    countUnreadLetters([futureCapsule, arrivedCapsule, sealedOpenWhen, inTransitReply, urgentLetter], now),
    2,
  );
});

test("selectLongTermCallbackMemories separates older 14-120d echoes from recent memories", () => {
  const now = new Date("2026-11-26T12:00:00.000Z");
  const split = selectLongTermCallbackMemories(
    [
      { id: "m-recent", text: "昨天加班很晚", updated_at: "2026-11-25T10:00:00.000Z", importance: 5 },
      { id: "m-10d", text: "十天前开始早起跑步", updated_at: "2026-11-16T10:00:00.000Z", importance: 4 },
      { id: "m-45d", text: "一个半月前说想去海边看日出", updated_at: "2026-10-12T10:00:00.000Z", importance: 4 },
      { id: "m-200d", text: "很久以前养过一只橘猫", updated_at: "2026-05-01T10:00:00.000Z", importance: 5 },
    ],
    now,
  );

  assert.equal(split.recentMemories.length, 1);
  assert.equal(split.recentMemories[0].id, "m-recent");
  // Sweet spot (14-120 days) ranks first over both 10d and 200d memories.
  assert.equal(split.longTermCallbacks[0].id, "m-45d");
  assert.equal(split.longTermCallbacks.length, 3);
});

test("evaluateUrgentCareEligibility enforces anti-mechanical triggers and cooldowns", () => {
  const now = new Date("2026-11-26T12:00:00.000Z");

  // Trigger 1: high-arousal distress within 24h
  assert.deepEqual(
    evaluateUrgentCareEligibility({
      relationshipStage: 20,
      emotionState: { valence: -0.6, arousal: 0.72, updated_at: "2026-11-26T04:00:00.000Z" },
      lastActiveAt: "2026-11-26T04:00:00.000Z",
      lastAnyLetterAt: "2026-11-10T00:00:00.000Z",
      lastUrgentCareAt: null,
      substantiveUserMessageCount: 6,
      now,
    }),
    { eligible: true, reason: "overnight_distress" },
  );

  // Blocked by 14-day urgent-care cooldown
  assert.deepEqual(
    evaluateUrgentCareEligibility({
      relationshipStage: 20,
      emotionState: { valence: -0.6, arousal: 0.72, updated_at: "2026-11-26T04:00:00.000Z" },
      lastActiveAt: "2026-11-26T04:00:00.000Z",
      lastAnyLetterAt: "2026-11-18T00:00:00.000Z",
      lastUrgentCareAt: "2026-11-18T00:00:00.000Z",
      substantiveUserMessageCount: 6,
      now,
    }),
    { eligible: false },
  );

  // Trigger 2: 5-14 days of quiet absence
  assert.deepEqual(
    evaluateUrgentCareEligibility({
      relationshipStage: 20,
      emotionState: null,
      lastActiveAt: "2026-11-19T12:00:00.000Z",
      lastAnyLetterAt: "2026-11-10T00:00:00.000Z",
      lastUrgentCareAt: null,
      substantiveUserMessageCount: 8,
      now,
    }),
    { eligible: true, reason: "quiet_absence" },
  );
});

test("selectNextLetterMilestone unlocks 30-day anniversary after stage milestones", () => {
  const used = new Set(LETTER_MILESTONES.map((m) => m.key));
  const richMaterial = { userMessageCount: 40, substantiveUserMessageCount: 20, contextRecordCount: 6 };
  assert.equal(selectNextLetterMilestone(85, richMaterial, used, 20), null);
  assert.equal(selectNextLetterMilestone(85, richMaterial, used, 35)?.key, ANNIVERSARY_MILESTONES[0].key);
});

test("24h read-letter residue stays compact and injects cleanly into <letter_memory>", () => {
  const now = new Date("2026-11-26T12:00:00.000Z");
  const selection = selectRecentReadLetterResidue(
    [
      {
        id: "l-old",
        title: "很久以前的信",
        cognitive_summary: "旧心意",
        read_at: "2026-11-20T10:00:00.000Z",
      },
      {
        id: "l-fresh",
        title: "给昨晚还在硬撑的你",
        emotional_tag: "心疼",
        cognitive_summary: "希望你别总一个人扛着，累的时候可以靠一会儿。",
        read_at: "2026-11-26T08:00:00.000Z",
        user_replied_at: "2026-11-26T09:00:00.000Z",
      },
    ],
    { now },
  );

  assert.ok(selection);
  assert.equal(selection.id, "l-fresh");
  const residueText = formatLetterResidueContent(selection, "zh");
  assert.match(residueText, /给昨晚还在硬撑的你/);
  assert.match(residueText, /给你写了回信/);

  const prompt = buildLoverSystemPrompt({
    locale: "zh",
    persona: "gentle",
    companion_gender: "女",
    nickname: "阿明",
    companion_name: "Amara",
    current_time: "2026年11月26日 晚上8点",
    last_chat_context: "今天早些时候聊过",
    relationship_stage: 35,
    emotion_state: null,
    user_profile: "",
    memory_summaries: "",
    letter_residue: residueText,
    letter_context: {
      title: "给昨晚还在硬撑的你",
      written_setting: "凌晨两点，窗台刚停雨",
      content: "我~~其实很想抱抱你~~希望你今晚能踏实睡个好觉。",
    },
  });

  assert.match(prompt, /<letter_memory>/);
  assert.match(prompt, /其实很想抱抱你/);
  assert.match(prompt, /凌晨两点，窗台刚停雨/);
});

test("buildLetterSystemPrompt enforces strikethrough craft, subtext reading, and cognitive_summary", () => {
  const prompt = buildLetterSystemPrompt({
    companionName: "Amara",
    companionGender: "女",
    persona: "gentle",
    relationshipType: "lover",
    relationshipStage: 45,
    locale: "zh",
    letterKind: "open_when",
    openWhenLabel: "在我熬夜崩溃时拆开",
  });

  assert.match(prompt, /条件拆封信/);
  assert.match(prompt, /在我熬夜崩溃时拆开/);
  assert.match(prompt, /~~/);
  assert.match(prompt, /cognitive_summary/);
  assert.match(prompt, /long_term_callbacks/);
});
