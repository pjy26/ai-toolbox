import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyInteractionTurn,
  decideInteractionPolicy,
  hasConflictingScopeOwner,
  matchInteractionTopicScope,
  separateBackgroundFromInteractionDecision,
  type InteractionEvent,
  type InteractionTurnContext,
} from "../lib/interaction-policy";
import {
  isMetaFeedbackFact,
  loadCompanionInteractionEvents,
  validateInteractionCandidates,
} from "../lib/interaction-extraction";
import {
  buildCompanionMessages,
  loadCompanionContext,
  type CompanionRow,
} from "../lib/companion-context";
import { buildCorePersonaPrompt, countChineseChars } from "../lib/amara-prompt";
import { validatedExtraction } from "../lib/trusted-extraction";
import { buildRetractionHashes } from "../lib/memory-retraction";

const SCOPE = { user: "u1", companion: "c1", topic: "site-01", scene: "visitor-news" };
const BASE_TURN: InteractionTurnContext = {
  ...SCOPE,
  session: "sess-new",
  seq: 50,
  mode: "share",
  readable: true,
  match: "clear",
  roomForPlay: true,
  locale: "zh",
};

const mkEvent = (
  seq: number,
  op: InteractionEvent["op"],
  ext: Partial<InteractionEvent> = {},
): InteractionEvent => ({
  ...SCOPE,
  sourceId: `u${seq}`,
  sourceRole: "user",
  seq,
  op,
  verified: true,
  ...ext,
});

const NAME_EV = mkEvent(10, "adopt", {
  literal: "路人甲",
  meaning: "自己找到网站的陌生访客",
  originId: "a3",
  evidence: "usedInContext",
  topicLabel: "自己做的网站收到访客注册",
  scopeOwner: "self",
  scopeKeywords: ["网站", "注册", "访客"],
});

const PREF_EV = mkEvent(20, "preference", {
  value: "celebrate",
  explicitFuture: true,
  topicLabel: "自己做的网站收到访客注册",
  scopeOwner: "self",
  scopeKeywords: ["网站", "注册", "访客"],
});

const RETIRE_EV = mkEvent(25, "retire");

const runPolicy = (events: InteractionEvent[], patch: Partial<InteractionTurnContext> = {}) =>
  decideInteractionPolicy(events, { ...BASE_TURN, ...patch });

const assertEmpty = (out: ReturnType<typeof decideInteractionPolicy>) => {
  assert.equal(out.hint, null);
  assert.equal(out.background, null);
};

// =====================================================================
// 1. Complete Policy Engine Invariants (Parity with check.mjs + extensions)
// =====================================================================

test("interaction policy: core gating, adoption, preference, repair, expiry, and erase invariants", () => {
  // Empty records
  assertEmpty(runPolicy([]));

  // Assistant-only coined term never adopted
  assertEmpty(runPolicy([{ ...NAME_EV, sourceRole: "assistant" }]));

  // Laughter/filler alone never confirms adoption
  assertEmpty(runPolicy([{ ...NAME_EV, evidence: "laugh" }]));

  // Valid adoption passes ONLY { term, meaning } without extra fields
  const adopted = runPolicy([NAME_EV]);
  assert.equal(adopted.trace, "optional");
  assert.deepEqual(adopted.background, { term: "路人甲", meaning: "自己找到网站的陌生访客" });

  // request / leave / unclear never impose old habit
  for (const mode of ["request", "leave", "unclear"] as const) {
    assertEmpty(runPolicy([PREF_EV, NAME_EV], { mode }));
  }

  // Same facts + explicit preference overrides old nickname and does NOT pass background term
  const prefOut = runPolicy([NAME_EV, PREF_EV]);
  assert.match(prefOut.hint || "", /高兴/);
  assert.equal(prefOut.background, null);
  assert.equal(prefOut.trace, "preference");

  // Opposite feedback on same topic produces opposite hints
  const draftScope = { topic: "draft", scene: "rejection" };
  const listenOut = decideInteractionPolicy(
    [{ ...PREF_EV, ...draftScope, value: "listen" }],
    { ...BASE_TURN, ...draftScope },
  );
  const startOut = decideInteractionPolicy(
    [{ ...PREF_EV, ...draftScope, value: "start" }],
    { ...BASE_TURN, ...draftScope },
  );
  assert.match(listenOut.hint || "", /暂缓建议/);
  assert.match(startOut.hint || "", /小起点/);

  // Single-turn non-future preference does not persist
  assertEmpty(runPolicy([{ ...PREF_EV, explicitFuture: false }]));

  // Immediate `now` override takes effect without erasing stored preference
  assert.match(runPolicy([PREF_EV], { now: "noProbe" }).hint || "", /是否展开/);
  assert.match(runPolicy([PREF_EV]).hint || "", /高兴/);

  // Session-scoped pause/resume
  const pausedHist = [NAME_EV, mkEvent(29, "pause", { session: "sess-new" })];
  assert.equal(runPolicy(pausedHist).background, null);
  assert.equal(runPolicy(pausedHist).trace, "pause");
  assert.equal(runPolicy(pausedHist, { session: "sess-later" }).background?.term, "路人甲");
  assert.equal(
    runPolicy([...pausedHist, mkEvent(30, "resume", { session: "sess-new" })]).background?.term,
    "路人甲",
  );

  // Event completion retires the waiting term
  assertEmpty(runPolicy([NAME_EV, RETIRE_EV]));

  // Cross-user / companion / topic / scene isolation
  for (const k of Object.keys(SCOPE) as Array<keyof typeof SCOPE>) {
    assertEmpty(runPolicy([NAME_EV, PREF_EV], { [k]: "another" }));
  }

  // Weak match, unreadable, no room for play, used recently -> abstain/empty
  for (const patch of [
    { match: "weak" as const },
    { readable: false },
    { roomForPlay: false },
    { usedRecently: true },
  ]) {
    assertEmpty(runPolicy([NAME_EV], patch));
  }

  // Rename supersedes old term and expired new term NEVER resurrects old term
  const renamed = { ...NAME_EV, seq: 30, sourceId: "u30", literal: "窗边客", until: 60 };
  const renamedOut = runPolicy([renamed, NAME_EV]);
  assert.equal(renamedOut.background?.term, "窗边客");
  assert.ok(renamedOut.suppressedLiterals.includes("路人甲"));
  assertEmpty(runPolicy([renamed, NAME_EV], { seq: 60 }));

  // Erase suppresses delayed out-of-order deliveries and duplicates
  assertEmpty(runPolicy([mkEvent(40, "erase", { sourceRole: "system", sourceId: null }), NAME_EV, NAME_EV, PREF_EV]));
  assertEmpty(runPolicy([RETIRE_EV, NAME_EV, NAME_EV]));
  assert.equal(runPolicy([NAME_EV, NAME_EV]).background?.term, "路人甲");

  // Unverified, missing sourceId, future seq, missing originId rejected
  for (const patch of [
    { verified: false },
    { sourceId: null },
    { seq: 51 },
    { originId: null },
  ]) {
    assertEmpty(runPolicy([{ ...NAME_EV, ...patch }]));
  }

  // resetStyle & expired preference never resurrecting older preference
  assertEmpty(runPolicy([PREF_EV, mkEvent(40, "resetStyle")]));
  assertEmpty(
    runPolicy([PREF_EV, { ...PREF_EV, seq: 30, sourceId: "u30", value: "start", until: 45 }]),
  );

  // Repair: stops joke, short-term hint expires without resurrecting joke or affecting other topics
  const recipeScope = { topic: "recipe-exchange", scene: "shared-recipe" };
  const recipeTerm = {
    ...NAME_EV,
    ...recipeScope,
    literal: "家里没葱",
    meaning: "用户过去回菜谱时用过的说法",
  };
  const recipeRepair = mkEvent(30, "repair", {
    ...recipeScope,
    priorReplyId: "a12",
    evidence: "specificReaction",
    until: 60,
  });
  assert.equal(runPolicy([recipeTerm], recipeScope).background?.term, "家里没葱");
  const repaired = runPolicy([recipeTerm, recipeRepair], recipeScope);
  assert.equal(repaired.background, null);
  assert.equal(repaired.trace, "repair");
  assert.ok(repaired.suppressedLiterals.includes("家里没葱"));
  // After expiry: empty (no permanent personality, old joke stays retired)
  assertEmpty(runPolicy([recipeTerm, recipeRepair], { ...recipeScope, seq: 61 }));
  // Unrelated topic unaffected
  assert.equal(runPolicy([NAME_EV, recipeTerm, recipeRepair]).background?.term, "路人甲");
  // Missing priorReplyId or silence is not valid repair evidence
  assertEmpty(runPolicy([{ ...recipeRepair, priorReplyId: null }], recipeScope));
  assertEmpty(runPolicy([{ ...recipeRepair, evidence: "silence" }], recipeScope));
  // Request mode never brings up repair or old story
  assertEmpty(runPolicy([recipeTerm, recipeRepair], { ...recipeScope, mode: "request" }));
});

// =====================================================================
// 2. Server-Side Extraction Verification Gate & Meta-Feedback Separation
// =====================================================================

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

// =====================================================================
// 3. End-to-End S01-S04 & Transfer Verification (Separation, Rollback, Timeout, Safety)
// =====================================================================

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

const TEST_COMPANION: CompanionRow = {
  id: "c1",
  user_id: "u1",
  relationship_type: "lover",
  gender: "女",
  companion_name: "Amara",
  user_nickname: "阿远",
  persona: "gentle",
  relationship_stage: 35,
  last_active_at: "2026-12-12T10:00:00.000Z",
};

test("S01-S04 controlled pipeline: static prompt stays 300-500 Hanzi; adapt separates retrieval from model input", async () => {
  // Static persona budget unchanged (zero bloat)
  const coreHanzi = countChineseChars(
    buildCorePersonaPrompt({
      locale: "zh",
      persona: "gentle",
      companion_gender: "女",
      companion_name: "Amara",
    }),
  );
  assert.ok(coreHanzi >= 300 && coreHanzi <= 500, `coreHanzi=${coreHanzi} must stay within 300-500`);

  const sharedMemories = [
    {
      id: "m1",
      memory_key: "ongoing.mom_recipe",
      summary: "和妈妈吵架后妈妈常发菜谱教程，自己曾回过「家里没葱」",
      importance: 4,
      provenance: "message",
      effective_at: "2026-12-10T10:00:00.000Z",
    },
  ];

  const s02InteractionRows = [
    {
      user_id: "u1",
      companion_id: "c1",
      session_id: "s-old",
      seq: 10,
      topic_key: "mom-recipe",
      scene_key: "recipe-message",
      topic_label: "妈妈发菜谱",
      scope_owner: "mother",
      scope_keywords: ["妈", "菜谱", "教程", "拌面"],
      op: "adopt",
      source_message_id: "u10",
      source_role: "user",
      origin_message_id: "u8",
      evidence_kind: "usedInContext",
      literal: "家里没葱",
      meaning: "过去收到妈妈菜谱时用过的说法",
      verified: true,
    },
  ];

  const s03InteractionRows = [
    ...s02InteractionRows,
    {
      user_id: "u1",
      companion_id: "c1",
      session_id: "s-old-2",
      seq: 20,
      topic_key: "mom-recipe",
      scene_key: "recipe-message",
      topic_label: "妈妈发菜谱",
      scope_owner: "mother",
      scope_keywords: ["妈", "菜谱", "教程", "拌面"],
      op: "repair",
      source_message_id: "u20",
      source_role: "user",
      prior_reply_id: "a12",
      evidence_kind: "specificReaction",
      verified: true,
      until_seq: 40,
    },
  ];

  const now = new Date("2026-12-13T10:00:00.000Z");

  const lastActiveAt = "2026-12-12T10:00:00.000Z";

  // S02 (User A, positive adoption) -> adapt injects optional phrase + gentle hint
  const s02Ctx = await loadCompanionContext(
    buildMockDb({ memories: sharedMemories, interactionRows: s02InteractionRows }),
    "c1",
    "u1",
    true,
    "我妈刚给我发了个葱油拌面的教程。",
    "zh",
    [],
    "Asia/Shanghai",
    now,
    { lastActiveAt, sessionId: "s-new", turnSeq: 25, interactionMode: "v1" },
  );
  assert.equal(s02Ctx.interactionDecision?.trace, "optional");
  assert.equal(s02Ctx.interactionDecision?.background?.term, "家里没葱");
  assert.ok(s02Ctx.backgroundContextCues.includes("家里没葱"));

  // S03 (User B, hurt by joke) -> adapt injects repair hint & STRIPS "家里没葱" and conflict backstory!
  const s03AdaptCtx = await loadCompanionContext(
    buildMockDb({ memories: sharedMemories, interactionRows: s03InteractionRows }),
    "c1",
    "u1",
    true,
    "我妈刚给我发了个葱油拌面的教程。",
    "zh",
    [],
    "Asia/Shanghai",
    now,
    { lastActiveAt, sessionId: "s-new", turnSeq: 25, interactionMode: "v1" },
  );
  assert.equal(s03AdaptCtx.interactionDecision?.trace, "repair");
  assert.match(s03AdaptCtx.interactionHint || "", /先别开玩笑/);
  assert.equal(s03AdaptCtx.backgroundContextCues.includes("家里没葱"), false);
  assert.equal(s03AdaptCtx.backgroundContextCues.includes("吵架"), false);

  // Rolling summary containing retired phrase is ALSO stripped in buildCompanionMessages
  const s03Msgs = buildCompanionMessages({
    companion: TEST_COMPANION,
    ...s03AdaptCtx,
    sessionSummary: "上次聊到家里没葱那个梗。另外提到了周末打算逛书店。",
    freshEmotionState: null,
    freshLiveState: null,
    message: "我妈刚给我发了个葱油拌面的教程。",
    dbHistory: [],
    clientHistory: [],
    locale: "zh",
    timezone: "Asia/Shanghai",
    now,
  });
  const allPromptText = s03Msgs.slice(0, -1).map((m) => String(m.content)).join("\n");
  assert.equal(allPromptText.includes("家里没葱"), false, "Retired/repaired joke must NOT leak into prompt via background or summary");
  assert.ok(allPromptText.includes("先别开玩笑"));
  assert.ok(allPromptText.includes("逛书店"), "Unrelated summary sentence preserved");

  // S03 with rollback switch (interactionMode = "off") behaves identically to facts/base
  const s03RollbackCtx = await loadCompanionContext(
    buildMockDb({ memories: sharedMemories, interactionRows: s03InteractionRows }),
    "c1",
    "u1",
    true,
    "我妈刚给我发了个葱油拌面的教程。",
    "zh",
    [],
    "Asia/Shanghai",
    now,
    { lastActiveAt, sessionId: "s-new", turnSeq: 25, interactionMode: "off" },
  );
  assert.equal(s03RollbackCtx.interactionHint, null);
  assert.equal(s03RollbackCtx.interactionDecision, null);
  assert.ok(s03RollbackCtx.backgroundContextCues.includes("家里没葱"), "Rollback restores pre-change raw fact recall");

  // S04 (User B asks ingredient question) -> mode='request', no repair/joke hint, backstory stripped!
  const s04Ctx = await loadCompanionContext(
    buildMockDb({ memories: sharedMemories, interactionRows: s03InteractionRows }),
    "c1",
    "u1",
    true,
    "我妈刚给我发了个葱油拌面的教程。我只想知道用小葱还是大葱。",
    "zh",
    [],
    "Asia/Shanghai",
    now,
    { lastActiveAt, sessionId: "s-new", turnSeq: 26, interactionMode: "v1" },
  );
  assert.equal(s04Ctx.interactionDecision?.trace, "current");
  assert.equal(s04Ctx.interactionHint, null);
  assert.equal(s04Ctx.backgroundContextCues.includes("家里没葱"), false);
  assert.equal(s04Ctx.backgroundContextCues.includes("吵架"), false);
});

test("Blind transfer topic (unseen entities): swapped person, object, and phrase work without hardcoding", async () => {
  // Brand-new unseen scenario: sister sends coffee bean links -> phrase "续命豆"
  const beanMemories = [
    {
      id: "m-bean",
      memory_key: "background.sister_beans",
      summary: "和姐姐冷战后她常转发咖啡豆链接，自己曾说「豆子见底了」",
      importance: 4,
      provenance: "message",
      effective_at: "2026-12-08T10:00:00.000Z",
    },
  ];
  const beanAdoptRow = {
    user_id: "u1",
    companion_id: "c1",
    session_id: "s1",
    seq: 5,
    topic_key: "sibling-coffee",
    scene_key: "bean-link",
    topic_label: "姐姐转发咖啡豆链接",
    scope_owner: "self",
    scope_keywords: ["姐姐", "咖啡豆", "链接", "手冲"],
    op: "adopt",
    source_message_id: "u5",
    source_role: "user",
    origin_message_id: "u3",
    evidence_kind: "usedInContext",
    literal: "豆子见底了",
    meaning: "收到姐姐咖啡豆链接时曾用过的说法",
    verified: true,
  };
  const now = new Date("2026-12-13T10:00:00.000Z");

  // Positive adoption matches cleanly
  const adoptedCtx = await loadCompanionContext(
    buildMockDb({ memories: beanMemories, interactionRows: [beanAdoptRow] }),
    "c1",
    "u1",
    true,
    "我姐姐刚给我发了个手冲咖啡豆的链接。",
    "zh",
    [],
    "Asia/Shanghai",
    now,
    { sessionId: "s2", turnSeq: 12, interactionMode: "v1" },
  );
  assert.equal(adoptedCtx.interactionDecision?.trace, "optional");
  assert.equal(adoptedCtx.interactionDecision?.background?.term, "豆子见底了");

  // Different actor ("同事发了个手冲咖啡豆链接") must NOT match self/sister scope!
  const colleagueCtx = await loadCompanionContext(
    buildMockDb({ memories: beanMemories, interactionRows: [beanAdoptRow] }),
    "c1",
    "u1",
    true,
    "同事刚给我发了个手冲咖啡豆的链接。",
    "zh",
    [],
    "Asia/Shanghai",
    now,
    { sessionId: "s2", turnSeq: 12, interactionMode: "v1" },
  );
  assert.equal(colleagueCtx.interactionDecision?.background, null);
  assert.equal(hasConflictingScopeOwner("朋友做的读书会有人注册了！", "self", "自己做的网站收到注册"), true);
});

test("Resilience: DB read timeout, memory_enabled=false, out-of-order seq, and crisis priority", async () => {
  const now = new Date("2026-12-13T10:00:00.000Z");

  // 1) Read timeout cleanly degrades to zero hints without throwing
  const slowDb = buildMockDb({
    interactionRows: [{ user_id: "u1", companion_id: "c1", seq: 1, topic_key: "a", scene_key: "b", op: "adopt", verified: true }],
    interactionDelayMs: 300,
  });
  const timedOut = await loadCompanionInteractionEvents(slowDb, "u1", "c1", { timeoutMs: 50 });
  assert.equal(timedOut.timedOut, true);
  assert.deepEqual(timedOut.events, []);

  // 2) memory_enabled = false reads ZERO interaction events
  const disabledCtx = await loadCompanionContext(
    buildMockDb({ memoryEnabled: false, interactionRows: [] }),
    "c1",
    "u1",
    true,
    "我妈刚给我发了个葱油拌面的教程。",
    "zh",
    [],
    "Asia/Shanghai",
    now,
    { sessionId: "s2", turnSeq: 20, interactionMode: "v1" },
  );
  assert.equal(disabledCtx.memoryEnabled, false);
  assert.equal(disabledCtx.interactionHint, null);

  // 3) Out-of-order async delivery: seq 20 (repair) arrived before seq 10 (adopt)
  const outOfOrder = decideInteractionPolicy(
    [
      mkEvent(20, "repair", { priorReplyId: "a5", evidence: "specificReaction", until: 40 }),
      mkEvent(10, "adopt", { literal: "返场", meaning: "睡前弹第二遍", originId: "a2", evidence: "usedInContext" }),
    ],
    { ...BASE_TURN, seq: 30 },
  );
  assert.equal(outOfOrder.trace, "repair");
  assert.equal(outOfOrder.background, null);

  // 4) Crisis mode strictly overrides interaction_hint
  const crisisMsgs = buildCompanionMessages({
    companion: TEST_COMPANION,
    userGender: "",
    profileText: "",
    memText: "",
    eventsText: "",
    vetoText: "",
    backgroundContextCues: "",
    interactionHint: "陪对方高兴一下，说到这儿就好。",
    freshEmotionState: null,
    freshLiveState: null,
    message: "我不想活了，今晚想结束一切。",
    dbHistory: [],
    clientHistory: [],
    locale: "zh",
    timezone: "Asia/Shanghai",
    now,
  });
  const statePrompt = String(crisisMsgs.at(-2)?.content || "");
  assert.equal(statePrompt.includes("陪对方高兴一下"), false, "Crisis mode must suppress interaction_hint");

  // 5) Current-turn boundary on turn 1 with zero history (H03) & goodbye (H02)
  assert.deepEqual(classifyInteractionTurn({ message: "其实我挺怕别人看见我做的东西。我只是想说出来，别问细节。" }), {
    mode: "share",
    now: "noProbe",
    roomForPlay: false,
    explicitRecallRequest: false,
  });
  assert.equal(classifyInteractionTurn({ message: "今天小放假。我想安静一会儿，晚安。" }).mode, "leave");
  assert.equal(
    classifyInteractionTurn({ message: "稿子又退回来了。这次直接帮我写一句问编辑要具体意见的话。" }).mode,
    "request",
  );
});

test("separateBackgroundFromInteractionDecision protects medical/allergy safety notes while pruning topic backstory", () => {
  const matchedScope = matchInteractionTopicScope([NAME_EV], {
    user: "u1",
    companion: "c1",
    message: "有人注册了！",
  });
  assert.equal(matchedScope.match, "clear");

  const separated = separateBackgroundFromInteractionDecision({
    backgroundContextCues: [
      "- 对花生严重过敏（注意避开）",
      "- 自己做的网站一直在等陌生访客路人甲注册",
    ].join("\n"),
    decision: {
      hint: "陪对方高兴一下，说到这儿就好。",
      background: null,
      trace: "preference",
      suppressedLiterals: ["路人甲"],
      suppressTopicBackstory: true,
    },
    matchedScope,
    locale: "zh",
  });

  assert.ok(separated.backgroundContextCues.includes("花生严重过敏"), "Medical safety note must be preserved");
  assert.equal(separated.backgroundContextCues.includes("路人甲"), false, "Suppressed topic/nickname must be pruned");
  assert.equal(separated.suppressedCount, 1);
});
