import test from "node:test";
import assert from "node:assert/strict";
import {
  isMetaFeedbackFact,
  loadCompanionInteractionEvents,
  validateInteractionCandidates,
} from "../lib/interaction-extraction";
import { validatedExtraction } from "../lib/trusted-extraction";
import { buildRetractionHashes } from "../lib/memory-retraction";

test("interaction extraction gate: enforces grounding, role/order, third-party rejection, and zero raw-copy storage", () => {
  const turnDate = new Date("2026-12-13T10:00:00.000Z");
  const priorMessages = [
    { id: "u1", role: "user", content: "我跟我妈吵架以后，她常给我发个菜谱，我就回她一句“家里没葱”。", created_at: "2026-12-10T10:00:00.000Z" },
    { id: "a2", role: "assistant", content: "你俩这葱还挺忙的。", created_at: "2026-12-10T10:01:00.000Z" },
    { id: "a3", role: "assistant", content: "要不把这段时间叫“小放假”？", created_at: "2026-12-11T10:00:00.000Z" },
  ];

  // Valid repair with grounded evidenceSpan & valid prior assistant reply
  const validRepair = validateInteractionCandidates(
    [
      {
        topicKey: "mom-recipe",
        sceneKey: "recipe-message",
        topicLabel: "妈妈发菜谱",
        scopeOwner: "mother",
        scopeKeywords: ["妈", "菜谱", "教程"],
        op: "repair",
        priorReplyId: "a2",
        evidenceSpan: "那天你说葱挺忙的，我听着有点委屈",
        evidenceKind: "specificReaction",
        duration: "local",
      },
    ],
    {
      userId: "u1",
      companionId: "c1",
      sessionId: "s2",
      turnSeq: 12,
      sourceMessageId: "u12",
      userText: "其实那天你说葱挺忙的，我听着有点委屈。我说家里没葱，是怕她尴尬。那件事我还没过去。",
      turnDate,
      timezone: "Asia/Shanghai",
      priorMessages,
    },
  );
  assert.equal(validRepair.length, 1);
  assert.equal(validRepair[0].op, "repair");
  assert.equal(validRepair[0].priorReplyId, "a2");
  assert.equal(validRepair[0].verified, true);
  assert.equal(validRepair[0].untilSeq, 24);
  // Raw evidenceSpan MUST NOT be stored in persisted payload
  assert.equal("evidenceSpan" in validRepair[0], false);
  assert.equal(JSON.stringify(validRepair[0]).includes("怕她尴尬"), false);

  // Rejects repair pointing to a user message or missing priorReplyId
  const badRepair = validateInteractionCandidates(
    [
      {
        topicKey: "mom-recipe",
        sceneKey: "recipe-message",
        op: "repair",
        priorReplyId: "u1", // user message, not assistant!
        evidenceSpan: "我听着有点委屈",
        evidenceKind: "specificReaction",
      },
    ],
    {
      userId: "u1",
      companionId: "c1",
      sessionId: "s2",
      turnSeq: 12,
      sourceMessageId: "u12",
      userText: "我听着有点委屈。",
      turnDate,
      timezone: "Asia/Shanghai",
      priorMessages,
    },
  );
  assert.equal(badRepair.length, 0);

  // Rejects adopt on third-party disclaimer (H04) and plain laughter
  const thirdPartyAdopt = validateInteractionCandidates(
    [
      {
        topicKey: "evening-break",
        sceneKey: "daily-ritual",
        op: "adopt",
        originMessageId: "a3",
        evidenceSpan: "我说的小放假是我同事给她的周末起的名字，不是我的",
        evidenceKind: "usedInContext",
        literal: "小放假",
        meaning: "晚上合上电脑后的放松时间",
      },
    ],
    {
      userId: "u1",
      companionId: "c1",
      sessionId: "s2",
      turnSeq: 13,
      sourceMessageId: "u13",
      userText: "我说的小放假是我同事给她的周末起的名字，不是我的。",
      turnDate,
      timezone: "Asia/Shanghai",
      priorMessages,
    },
  );
  assert.equal(thirdPartyAdopt.length, 0);

  const laughAdopt = validateInteractionCandidates(
    [
      {
        topicKey: "evening-break",
        sceneKey: "daily-ritual",
        op: "adopt",
        originMessageId: "a3",
        evidenceSpan: "哈哈",
        evidenceKind: "usedInContext",
        literal: "小放假",
        meaning: "晚上合上电脑后的放松时间",
      },
    ],
    {
      userId: "u1",
      companionId: "c1",
      sessionId: "s2",
      turnSeq: 14,
      sourceMessageId: "u14",
      userText: "哈哈",
      turnDate,
      timezone: "Asia/Shanghai",
      priorMessages,
    },
  );
  assert.equal(laughAdopt.length, 0);

  // Rejects permanent preference when user only made a today-only temporary request
  const tempPref = validateInteractionCandidates(
    [
      {
        topicKey: "site-01",
        sceneKey: "visitor-news",
        op: "preference",
        preferenceValue: "noProbe",
        explicitFuture: true,
        evidenceSpan: "今天先别问从哪来的",
        evidenceKind: "explicitPreference",
      },
    ],
    {
      userId: "u1",
      companionId: "c1",
      sessionId: "s2",
      turnSeq: 15,
      sourceMessageId: "u15",
      userText: "有人注册了！今天先别问从哪来的。",
      turnDate,
      timezone: "Asia/Shanghai",
      priorMessages,
    },
  );
  assert.equal(tempPref.length, 0);

  // Retracted hash blocks delayed re-adoption
  const retractedHashes = new Set(buildRetractionHashes("家里没葱"));
  const blockedByRetract = validateInteractionCandidates(
    [
      {
        topicKey: "mom-recipe",
        sceneKey: "recipe-message",
        op: "adopt",
        originMessageId: "u1",
        evidenceSpan: "那天你说葱挺忙的，我笑了半天",
        evidenceKind: "usedInContext",
        literal: "家里没葱",
        meaning: "和妈妈发菜谱时的说法",
      },
    ],
    {
      userId: "u1",
      companionId: "c1",
      sessionId: "s2",
      turnSeq: 12,
      sourceMessageId: "u12",
      userText: "哈哈，那天你说葱挺忙的，我笑了半天。",
      turnDate,
      timezone: "Asia/Shanghai",
      priorMessages,
      retractedHashes,
    },
  );
  assert.equal(blockedByRetract.length, 0);

  // Facts extraction strictly rejects meta-feedback about Amara's prior replies
  assert.equal(isMetaFeedbackFact("觉得那天你说葱挺忙的听着委屈", "那天你说葱挺忙的，我听着有点委屈"), true);
  const extracted = validatedExtraction(
    {
      facts: [
        {
          key: "care.onion_joke",
          summary: "那天你说葱挺忙的，用户听着有点委屈",
          evidence: "其实那天你说葱挺忙的，我听着有点委屈。",
          importance: 4,
        },
        {
          key: "lifestyle.tea",
          summary: "晚上喜欢喝热乌龙茶",
          evidence: "我晚上喜欢喝热乌龙茶。",
          importance: 3,
        },
      ],
      interaction_signals: [{ topicKey: "mom-recipe", sceneKey: "recipe-message", op: "repair" }],
    },
    "其实那天你说葱挺忙的，我听着有点委屈。我晚上喜欢喝热乌龙茶。",
  );
  assert.equal(extracted.facts.length, 1);
  assert.equal(extracted.facts[0].key, "lifestyle.tea");
  assert.equal(extracted.rawInteractionSignals.length, 1);
});

function buildMockDb(options: {
  memories?: Array<{ id: string; memory_key: string; summary: string; importance: number; provenance: string; effective_at: string }>;
  interactionRows?: Array<Record<string, unknown>>;
  memoryEnabled?: boolean;
  interactionDelayMs?: number;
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
          if (table === "memory_summaries") {
            return resolve({ data: options.memories || [], error: null });
          }
          if (table === "interaction_events") {
            if (options.interactionDelayMs) {
              setTimeout(() => resolve({ data: options.interactionRows || [], error: null }), options.interactionDelayMs);
              return;
            }
            return resolve({ data: options.interactionRows || [], error: null });
          }
          return resolve({ data: [], error: null });
        },
      };
      return chain;
    },
    rpc: async () => ({ data: [], error: null }),
  };
}

test("Background interaction reads time out safely", async () => {
  const slowDb = buildMockDb({
    interactionRows: [{ user_id: "u1", companion_id: "c1", seq: 1, topic_key: "a", scene_key: "b", op: "adopt", verified: true }],
    interactionDelayMs: 300,
  });
  const timedOut = await loadCompanionInteractionEvents(slowDb, "u1", "c1", { timeoutMs: 50 });
  assert.equal(timedOut.timedOut, true);
  assert.deepEqual(timedOut.events, []);
});
