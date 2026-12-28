import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateBetaSignupGate,
  matchesInviteCode,
  parseBetaMaxUsers,
  parseInviteCodes,
} from "../lib/beta-access";
import {
  deriveEffectiveLetterStage,
  evaluateLetterMaterial,
  LETTER_MILESTONES,
} from "../lib/letter-policy";
import {
  selectTodayHomePayload,
  voiceEntriesToTodayRecords,
} from "../lib/today-scope";

test("beta signup gate defaults to open public registration and never skips email confirmation without an invite gate", () => {
  assert.deepEqual(parseInviteCodes(""), []);
  assert.equal(parseBetaMaxUsers(""), null);
  assert.equal(parseBetaMaxUsers("0"), null);
  assert.equal(parseBetaMaxUsers("20"), 20);

  const openGate = evaluateBetaSignupGate({
    suppliedCode: "",
    currentUserCount: null,
    env: { BETA_SKIP_EMAIL_CONFIRM: "true" },
  });
  assert.deepEqual(openGate, {
    allowed: true,
    inviteVerified: false,
    skipEmailConfirm: false,
  });
});

test("beta signup gate enforces invite codes case-insensitively and fails closed on user capacity", () => {
  const codes = parseInviteCodes(" amara20 , friend-wave1 \n AMARA20 ");
  assert.deepEqual(codes, ["AMARA20", "FRIEND-WAVE1"]);
  assert.equal(matchesInviteCode("amara20", codes), true);
  assert.equal(matchesInviteCode("  Friend-Wave1 ", codes), true);
  assert.equal(matchesInviteCode("wrong", codes), false);
  assert.equal(matchesInviteCode("", codes), false);

  const env = {
    BETA_INVITE_CODES: "AMARA20,FRIEND-WAVE1",
    BETA_MAX_USERS: "20",
    BETA_SKIP_EMAIL_CONFIRM: "true",
  };

  // Missing DB user count when BETA_MAX_USERS is configured fails closed (503).
  assert.deepEqual(
    evaluateBetaSignupGate({ suppliedCode: "AMARA20", currentUserCount: null, env }),
    { allowed: false, status: 503, code: "BETA_GATE_UNAVAILABLE" },
  );

  // At or above capacity rejects before allowing new registrations (403).
  assert.deepEqual(
    evaluateBetaSignupGate({ suppliedCode: "AMARA20", currentUserCount: 20, env }),
    { allowed: false, status: 403, code: "BETA_CAPACITY_REACHED" },
  );

  // Under capacity with wrong code rejects (403).
  assert.deepEqual(
    evaluateBetaSignupGate({ suppliedCode: "WRONG", currentUserCount: 19, env }),
    { allowed: false, status: 403, code: "INVALID_INVITE_CODE" },
  );

  // Under capacity with valid code passes and permits configured skipEmailConfirm.
  assert.deepEqual(
    evaluateBetaSignupGate({ suppliedCode: "amara20", currentUserCount: 19, env }),
    { allowed: true, inviteVerified: true, skipEmailConfirm: true },
  );
});

test("deriveEffectiveLetterStage unlocks v3 milestones from verified multi-day chat engagement without breaking stage gates", () => {
  // Too few messages stays at initial default 5 -> getting-acquainted remains blocked.
  const thinStage = deriveEffectiveLetterStage({
    storedStage: 5,
    relationshipState: null,
    userMessages: [
      { content: "你好", created_at: "2026-12-20T10:00:00.000Z" },
      { content: "今天刚下班准备回家做饭", created_at: "2026-12-20T10:05:00.000Z" },
    ],
  });
  assert.equal(thinStage, 5);
  assert.equal(
    evaluateLetterMaterial(LETTER_MILESTONES[0], thinStage, {
      userMessageCount: 2,
      substantiveUserMessageCount: 1,
      contextRecordCount: 0,
    }).eligible,
    false,
  );

  // 4+ messages with 2+ substantive messages unlocks getting-acquainted (stage >= 12), but not Day-1 growing-familiar.
  const day1Messages = [
    { content: "嗨，第一次来试试", created_at: "2026-12-20T10:00:00.000Z" },
    { content: "最近在准备第一波二十名用户的内测", created_at: "2026-12-20T10:05:00.000Z" },
    { content: "嗯嗯", created_at: "2026-12-20T10:08:00.000Z" },
    { content: "希望他们进来的时候觉得自然一点", created_at: "2026-12-20T10:12:00.000Z" },
  ];
  const day1Stage = deriveEffectiveLetterStage({
    storedStage: 5,
    relationshipState: null,
    userMessages: day1Messages,
  });
  assert.equal(day1Stage, 15);
  assert.equal(
    evaluateLetterMaterial(LETTER_MILESTONES[0], day1Stage, {
      userMessageCount: 4,
      substantiveUserMessageCount: 3,
      contextRecordCount: 0,
    }).eligible,
    true,
  );
  assert.equal(
    evaluateLetterMaterial(LETTER_MILESTONES[1], day1Stage, {
      userMessageCount: 12,
      substantiveUserMessageCount: 6,
      contextRecordCount: 2,
    }).eligible,
    false,
  );

  // 10+ messages across 2+ distinct days unlocks growing-familiar (stage >= 30).
  const twoDayMessages = Array.from({ length: 10 }, (_, idx) => ({
    content: `这是第 ${idx + 1} 条认真聊天的测试消息内容`,
    created_at: idx < 5 ? "2026-12-20T10:00:00.000Z" : "2026-12-22T11:00:00.000Z",
  }));
  const twoDayStage = deriveEffectiveLetterStage({
    storedStage: 5,
    relationshipState: null,
    userMessages: twoDayMessages,
  });
  assert.equal(twoDayStage, 35);
  assert.equal(
    evaluateLetterMaterial(LETTER_MILESTONES[1], twoDayStage, {
      userMessageCount: 10,
      substantiveUserMessageCount: 10,
      contextRecordCount: 1,
    }).eligible,
    true,
  );

  // Never downgrades a higher stored legacy stage.
  assert.equal(
    deriveEffectiveLetterStage({ storedStage: 65, relationshipState: null, userMessages: [] }),
    65,
  );
});

test("Today view surfaces today's v3 voice memories, thread topic, and shared moments while filtering older days", () => {
  const now = new Date("2026-12-25T06:00:00.000Z"); // 14:00 Asia/Shanghai on 2026-12-25
  const voiceEntries = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      kind: "shared" as const,
      topic: "周末海边散步",
      quote: "打算周六下午去海边吹吹风",
      speaker: "user" as const,
      at: "2026-12-25T03:00:00.000Z",
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      kind: "view" as const,
      topic: "内测节奏",
      quote: "我觉得二十个人的小规模反而更能听见真话。",
      speaker: "amara" as const,
      at: "2026-12-24T05:00:00.000Z", // Yesterday in Shanghai
    },
  ];

  const { voiceMemories, voiceMoments } = voiceEntriesToTodayRecords(voiceEntries, "comp-1");
  assert.equal(voiceMemories.length, 2);
  assert.equal(voiceMoments.length, 1);

  const today = selectTodayHomePayload({
    liveState: { amara_v1: { refs: [] } },
    lastActiveAt: "2026-12-25T03:00:00.000Z",
    dreams: [],
    memories: voiceMemories,
    events: voiceMoments,
    voiceEntries,
    timezone: "Asia/Shanghai",
    now,
  });

  assert.equal(today.chattedToday, true);
  assert.equal(today.todayThread, "周末海边散步");
  assert.deepEqual(today.todayMemories.map((m) => m.id), ["voice:11111111-1111-4111-8111-111111111111"]);
  assert.deepEqual(today.todayMoments.map((e) => e.id), ["voice:11111111-1111-4111-8111-111111111111"]);
});
