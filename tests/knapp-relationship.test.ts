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
