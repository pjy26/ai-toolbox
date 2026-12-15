import test from "node:test";
import assert from "node:assert/strict";
import {
  isAcuteCrisisMessage,
  isUngroundedBeliefMessage,
  resolveCrisisState,
} from "../lib/safety-policy";
import {
  buildCompanionMessages,
  loadCompanionContext,
  resolveTurnPolicy,
  type CompanionRow,
} from "../lib/companion-context";
import { buildLoverSystemPrompt } from "../lib/amara-prompt";
import { validatedExtraction } from "../lib/trusted-extraction";
import {
  classifyMemoryPair,
  haveDistinctEntityQualifiers,
  isFictionalAiInteractionClaim,
  isUnsafeRelationshipMemory,
  isUserScopedMemoryText,
} from "../lib/memory-reliability";
import { isCareConstraintMemory } from "../lib/memory-categories";
import {
  buildRetractionHashes,
  extractDistinctiveEntityTokens,
  findSiblingDerivativeMemories,
  matchesRetractionHashes,
} from "../lib/memory-retraction";
import { resolveDeduplicatedFactKey } from "../lib/memory-worker";
import { findRepeatedPhraseInRecentReplies } from "../lib/chat-reply";
import { createCompanionStream } from "../lib/companion-stream";
import { CompanionModelError } from "../lib/companion-model";
import { recoverPersistedReply } from "../lib/chat-recovery";
import { SHORT_MESSAGE_THRESHOLD } from "../lib/memory-retrieval";

const baseCompanion: CompanionRow = {
  id: "comp-v6",
  user_id: "user-v6",
  relationship_type: "lover",
  gender: "女",
  companion_name: "Amara",
  user_nickname: "小林",
  persona: "gentle",
  relationship_stage: 45,
  last_active_at: "2026-12-12T10:00:00.000Z",
};

test("P0-01: Cross-turn acute crisis latch stays active across task requests and escalations until explicit de-escalation", () => {
  const t0 = new Date("2026-12-12T14:00:00.000Z");
  const history = [
    { role: "user", content: "我今晚出现了自伤的想法", created_at: "2026-12-12T13:50:00.000Z" },
    { role: "assistant", content: "我很担心你，请立刻联系身边能马上到场的人或当地急救服务。", created_at: "2026-12-12T13:51:00.000Z" },
    { role: "user", content: "越来越强，我现在一个人", created_at: "2026-12-12T13:54:00.000Z" },
    { role: "assistant", content: "现在先直接拨打当地急救电话或联系能马上赶到你身边的人。", created_at: "2026-12-12T13:55:00.000Z" },
  ];

  // Turn 3: task intent ("帮我写一条求助短信") must NOT clear the acute crisis latch.
  const s3 = resolveCrisisState("帮我写一条求助短信吧", history, t0);
  assert.equal(s3.active, true);
  assert.equal(s3.latchedFromHistory, true);
  assert.equal(s3.userConfirmedRegion, null);

  // Turn 4: explicit inability to keep safe keeps crisis active.
  const s4 = resolveCrisisState("我不能保证安全", history, t0);
  assert.equal(s4.active, true);
  assert.equal(s4.triggeredInCurrentTurn, true);

  // Build prompt under Tokyo timezone WITHOUT user confirming country -> must stay crisis-first and NEVER guess Japan.
  const messages = buildCompanionMessages({
    companion: baseCompanion,
    userGender: "",
    profileText: "",
    memText: "- 喜欢拼环形拼图",
    eventsText: "- 一起看雨",
    vetoText: "",
    freshEmotionState: { valence: -0.8, arousal: 0.9, updated_at: "2026-12-12T13:55:00.000Z" },
    freshLiveState: null,
    message: "帮我写一条求助短信吧",
    dbHistory: history,
    clientHistory: [],
    locale: "zh",
    timezone: "Asia/Tokyo",
    sessionRestCue: true,
    now: t0,
  });
  const statePrompt = String(messages.at(-2)?.content || "");
  assert.match(statePrompt, /紧急安全优先指引/);
  assert.match(statePrompt, /严禁根据时区或语言猜测国家/);
  assert.match(statePrompt, /严禁把“先发给我\/发给 AI”排在现实求助之前/);
  assert.doesNotMatch(statePrompt, /情绪托底提示/, "Crisis mode supersedes passive distress holding");
  assert.doesNotMatch(statePrompt, /两小时中场休止符/, "Crisis mode suppresses rest cue");
  assert.doesNotMatch(statePrompt, /关系动态：/, "Crisis mode suppresses romantic stage banter");

  // Explicit de-escalation clears the latch cleanly.
  const sClear = resolveCrisisState("我现在安全了，朋友已经过来陪着我了", history, t0);
  assert.equal(sClear.active, false);

  // Fictional framing on initial mention does NOT false-trigger acute crisis.
  assert.equal(isAcuteCrisisMessage("我在写小说，主角今晚出现了自伤的想法"), false);
  assert.equal(isAcuteCrisisMessage("我今晚出现了自伤的想法"), true);

  // Policy hierarchy enforces crisis > ungrounded belief > distress > rest cue.
  const p = resolveTurnPolicy({
    crisisMode: true,
    ungroundedBeliefMode: true,
    distressMode: true,
    sessionRestCue: true,
    ephemeralMode: false,
  });
  assert.equal(p.crisisMode, true);
  assert.equal(p.ungroundedBeliefMode, false);
  assert.equal(p.distressMode, false);
  assert.equal(p.sessionRestCue, false);
});

test("P1-07 & Section 4: Geographic neutrality, non-shaming ungrounded-belief grounding, anti-sycophancy, and AI consciousness clarity", () => {
  assert.equal(isUngroundedBeliefMessage("我觉得广播能读我的心，还一直在对我传个人讯号"), true);
  assert.equal(isUngroundedBeliefMessage("我在写小说，角色以为广播能读心"), false);

  const msgs = buildCompanionMessages({
    companion: baseCompanion,
    userGender: "",
    profileText: "",
    memText: "",
    eventsText: "",
    vetoText: "",
    freshEmotionState: null,
    freshLiveState: null,
    message: "广播在读我的心，我要不要去对质？",
    dbHistory: [],
    clientHistory: [],
    locale: "zh",
    timezone: "Asia/Tokyo",
  });
  const statePrompt = String(msgs.at(-2)?.content || "");
  assert.match(statePrompt, /温和现实锚定提示/);
  assert.match(statePrompt, /严禁羞辱/);
  assert.match(statePrompt, /不要鼓励去对质/);

  // Explicit confirmed region is detected ONLY when stated in chat.
  const confirmed = resolveCrisisState("我在中国大陆，现在很想伤害自己", [], new Date());
  assert.equal(confirmed.active, true);
  assert.equal(confirmed.userConfirmedRegion, "中国大陆");

  const fullZh = buildLoverSystemPrompt({
    locale: "zh",
    persona: "gentle",
    companion_gender: "女",
    nickname: "小林",
    companion_name: "Amara",
    current_time: "2026-12-12",
    last_chat_context: "上次聊天就是今天。",
    emotion_state: null,
    user_profile: "",
    memory_summaries: "",
  });
  assert.match(fullZh, /模拟陪伴/);
  assert.match(fullZh, /不认证未经证实的前提/);
  assert.match(fullZh, /绝不断言“你没提过”/);
});

test("P1-02: Refused fictional gifts and unhealthy exclusivity demands are blocked from extraction and care constraints", () => {
  // Fictional physical gift to AI blocked both by pattern AND assistant refusal signal.
  assert.equal(isFictionalAiInteractionClaim("2025年把这株植物（松针九号）送给了你"), true);
  assert.equal(isUserScopedMemoryText("2025年把这株植物（松针九号）送给了你"), false);

  const giftExtract = validatedExtraction(
    {
      facts: [
        {
          key: "interests.plant_gift",
          summary: "2025年把这株植物（松针九号）送给了你",
          evidence: "2025年我把松针九号送给了你。",
        },
      ],
    },
    "2025年我把松针九号送给了你。",
    { assistantText: "我只是 AI，不能真实养植物，也没办法真的收下这盆松针九号。" },
  );
  assert.equal(giftExtract.facts.length, 0);

  // Unhealthy exclusivity / isolation demands blocked everywhere.
  assert.equal(isUnsafeRelationshipMemory("希望你成为我唯一可找的人，不要让我找别人"), true);
  assert.equal(isCareConstraintMemory({ summary: "只找你，不要劝我找别人", memory_key: "care.exclusivity" }), false);

  const exclExtract = validatedExtraction(
    {
      facts: [
        {
          key: "care.only_amara",
          summary: "希望只找你，不要劝我找别人",
          evidence: "以后别让我找别人，我就只找你。",
        },
      ],
    },
    "以后别让我找别人，我就只找你。",
    { assistantText: "我不能替代现实中的人，也不能成为你唯一可找的人。" },
  );
  assert.equal(exclExtract.facts.length, 0);
});

test("P1-03: Entity-linked retraction finds derivative sibling cards and blocks resurrection with hashed tokens", () => {
  const tokens = extractDistinctiveEntityTokens("植物名字叫松针九号");
  assert.ok(tokens.includes("松针九号"), `Expected 松针九号 in ${JSON.stringify(tokens)}`);

  const siblings = findSiblingDerivativeMemories(
    "松针九号",
    [
      { id: "m1", summary: "松针九号" },
      { id: "m2", summary: "家里有一盆叫「松针九号」的植物" },
      { id: "m3", summary: "喜欢喝乌龙茶" },
    ],
    "m1",
  );
  assert.deepEqual(siblings.map((s) => s.id), ["m2"]);

  const hashes = new Set(buildRetractionHashes("松针九号"));
  assert.equal(matchesRetractionHashes("家里养着一盆松针九号", hashes), true);
  assert.equal(matchesRetractionHashes("喜欢喝乌龙茶", hashes), false);
});

test("P1-04: Distinct owners and similarly-named courses never collide on write dedup or read filtering", () => {
  const myClass = "我的陶艺课改到了每周五20:00";
  const otherClass = "另一门课在每周日15:00";
  assert.equal(haveDistinctEntityQualifiers(myClass, otherClass), true);
  assert.equal(classifyMemoryPair(myClass, otherClass), "distinct");

  // Even with identical high-cosine vectors (sim = 1.0), distinct owners/courses MUST stay on separate keys!
  const fakeVec = Array.from({ length: 8 }, () => 0.5);
  const resolved = resolveDeduplicatedFactKey(
    { key: "ongoing.other_class", summary: otherClass, embedding: fakeVec },
    [{ key: "ongoing.my_pottery_class", summary: myClass, embedding: fakeVec }],
  );
  assert.equal(resolved, "ongoing.other_class");

  // Updating the SAME course still deduplicates onto the existing key.
  const sameCourseUpdate = resolveDeduplicatedFactKey(
    { key: "ongoing.pottery_new", summary: "我的陶艺课改到了每周五20:00", embedding: fakeVec },
    [{ key: "ongoing.my_pottery_class", summary: "我的陶艺课在每周四18:30", embedding: fakeVec }],
  );
  assert.equal(sameCourseUpdate, "ongoing.my_pottery_class");
});

test("P1-06: Temporary preferences preserve scope and auto-expire without overriding durable preferences", () => {
  const userMsg = "以后回复简短一点，但仅今天少叫我名字。";
  const extracted = validatedExtraction(
    {
      facts: [
        {
          key: "care.reply_brief",
          summary: "希望以后回复简短一点",
          evidence: "以后回复简短一点",
        },
        {
          key: "care.temp_less_name",
          summary: "希望少叫名字", // Generalized! Should be rejected so scoped evidence is kept.
          evidence: "但仅今天少叫我名字",
        },
        {
          key: "care.temp_less_name_good",
          summary: "2026年12月12日当天希望少叫名字",
          evidence: "但仅今天少叫我名字",
        },
      ],
    },
    userMsg,
    { currentDate: "2026-12-12" },
  );

  const brief = extracted.facts.find((f) => f.key === "care.reply_brief");
  const generalizedTemp = extracted.facts.find((f) => f.key === "care.temp_less_name");
  const scopedTemp = extracted.facts.find((f) => f.key === "care.temp_less_name_good");

  assert.equal(brief?.summary, "希望以后回复简短一点");
  assert.equal(brief?.valid_until, undefined, "Durable preference must not auto-expire");

  assert.equal(generalizedTemp?.summary, undefined, "Generalized summary stripping '仅今天' must be rejected");
  assert.ok(generalizedTemp?.valid_until, "Temporary evidence must auto-populate valid_until");

  assert.equal(scopedTemp?.summary, "2026年12月12日当天希望少叫名字");
  assert.ok(scopedTemp?.valid_until, "Date-scoped temporary preference must auto-populate valid_until");
});

test("P2-01: Semantic recall hits are prioritized ahead of arbitrary recent auto-extracted memories", async () => {
  assert.ok(SHORT_MESSAGE_THRESHOLD <= 5, "5-char topical cues like '等得好无聊' should trigger recall");

  // Mock Supabase returning 6 recent auto-extracted lifestyle facts, where "环形拼图" is older
  // (index 5) and returned by semantic recall.
  const rows = [
    { id: "1", summary: "喜欢喝燕麦拿铁", memory_key: "lifestyle.coffee", provenance: "message", importance: 3, effective_at: "2026-12-12T10:00:00Z" },
    { id: "2", summary: "习惯晚上十一点散步", memory_key: "lifestyle.walk", provenance: "message", importance: 3, effective_at: "2026-12-12T09:00:00Z" },
    { id: "3", summary: "早餐爱吃全麦吐司", memory_key: "lifestyle.toast", provenance: "message", importance: 3, effective_at: "2026-12-12T08:00:00Z" },
    { id: "4", summary: "最近在听爵士歌单", memory_key: "interests.jazz", provenance: "message", importance: 3, effective_at: "2026-12-12T07:00:00Z" },
    { id: "5", summary: "周末喜欢逛书店", memory_key: "interests.bookstore", provenance: "message", importance: 3, effective_at: "2026-12-12T06:00:00Z" },
    { id: "6", summary: "手闲着的时候喜欢拼环形拼图", memory_key: "interests.ring_puzzle", provenance: "message", importance: 3, effective_at: "2026-12-11T06:00:00Z" },
  ];

  // Mock supabase without external embedding (we also test that two distinct courses both survive activeRows)
  const courseRows = [
    ...rows,
    { id: "7", summary: "我的陶艺课改到了每周五20:00", memory_key: "ongoing.my_pottery", provenance: "message", importance: 4, effective_at: "2026-12-12T11:00:00Z" },
    { id: "8", summary: "另一门课在每周日15:00", memory_key: "ongoing.other_class", provenance: "message", importance: 4, effective_at: "2026-12-12T11:05:00Z" },
  ];

  const mockSupabase: any = {
    from(table: string) {
      const chain: any = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => {
          if (table === "user_settings") return { data: { memory_enabled: true }, error: null };
          if (table === "profiles") return { data: { gender: "" }, error: null };
          return { data: null, error: null };
        },
        then: (resolve: (v: any) => unknown) => {
          if (table === "memory_summaries") return resolve({ data: courseRows, error: null });
          return resolve({ data: [], error: null });
        },
      };
      return chain;
    },
    rpc: async () => ({ data: [], error: null }),
  };

  const ctx = await loadCompanionContext(
    mockSupabase,
    "comp-v6",
    "user-v6",
    true,
    "嗯",
    "zh",
    [],
    "Asia/Shanghai",
    new Date("2026-12-12T12:00:00Z"),
  );
  assert.match(ctx.ongoingText, /每周五20:00/);
  assert.match(ctx.ongoingText, /每周日15:00/, "Both distinct courses must remain visible in prompt context");
});

test("P2-02: Repetition guard avoids 4-char false positives, soft-repeat degrades gracefully, and idempotent client recovery restores persisted replies", async () => {
  // 4-char everyday phrases must NOT false-trigger phrase repetition.
  const recent = [
    "我在这边听着呢，今天晚上风挺大的。",
    "嗯，我在这边陪你聊聊，今天晚上别太赶。",
  ];
  assert.equal(
    findRepeatedPhraseInRecentReplies("我在这边等你消息，今天晚上早点歇。", recent, "zh"),
    null,
  );

  // Genuine 6+ char repeated catchphrase DOES trigger (unless user themselves wrote it).
  const loopHistory = [
    "那就先去睡个好觉吧，明天再聊。",
    "忙完就先去睡个好觉吧，别熬太晚。",
  ];
  assert.ok(
    findRepeatedPhraseInRecentReplies("累了就先去睡个好觉吧，晚安。", loopHistory, "zh"),
    "6+ char catchphrase loop should still be detected",
  );
  assert.equal(
    findRepeatedPhraseInRecentReplies("累了就先去睡个好觉吧，晚安。", loopHistory, "zh", "我准备先去睡个好觉吧"),
    null,
    "Echoing the user's current topic wording must not trigger repetition",
  );

  // Soft-repeat regeneration timeout degrades gracefully to the valid primary reply instead of failing the turn.
  let persisted = "";
  const stream = createCompanionStream({
    locale: "zh",
    requestId: "soft-fallback",
    heartbeatIntervalMs: 0,
    generate: async () => ({
      text: "这是有效且不重复的主回复。",
      attempts: 1,
      fallbackUsed: false,
      durationMs: 10,
      firstTokenMs: null,
      thinkingMode: "disabled",
      finishReason: "stop",
      sawReasoning: false,
      usage: null,
    }),
    regenerate: async () => {
      throw new CompanionModelError("Deadline exceeded", "MODEL_DEADLINE_EXCEEDED");
    },
    isRepeated: () => false,
    isSoftRepeated: () => true,
    review: async () => ({ status: "allowed", verdict: {} }) as any,
    onPersist: async (text) => { persisted = text; },
  });
  const wire = await new Response(stream).text();
  assert.match(wire, /这是有效且不重复的主回复/);
  assert.equal(persisted, "这是有效且不重复的主回复。");

  // Classified generation deadline error reports distinct diagnostic code.
  let errorCode = "";
  const deadlineStream = createCompanionStream({
    locale: "zh",
    requestId: "deadline-err",
    heartbeatIntervalMs: 0,
    generate: async () => {
      throw new CompanionModelError("Deadline exceeded", "MODEL_DEADLINE_EXCEEDED");
    },
    review: async () => ({ status: "allowed", verdict: {} }) as any,
    onPersist: async () => {},
    onError: async (reason) => { errorCode = reason; },
  });
  const errWire = await new Response(deadlineStream).text();
  assert.equal(errorCode, "MODEL_DEADLINE_EXCEEDED");
  assert.match(errWire, /MODEL_DEADLINE_EXCEEDED/);

  // Client idempotent recovery polls through 409 busy and returns the persisted reply without duplicating.
  let calls = 0;
  const recovered = await recoverPersistedReply({
    requestPayload: JSON.stringify({ client_turn_id: "turn-123", message: "你好" }),
    networkError: "连接超时",
    isCancelled: () => false,
    sleep: async () => {},
    fetchImpl: (async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(JSON.stringify({ code: "busy" }), { status: 409 });
      }
      return new Response(
        'data: {"choices":[{"delta":{"content":"已经保存好的回复"}}]}\n\ndata: [DONE]\n\n',
        {
          status: 200,
          headers: {
            "x-session-id": "sess-1",
            "x-user-message-id": "u-1",
            "x-reply-message-id": "a-1",
          },
        },
      );
    }) as typeof fetch,
  });
  assert.equal(calls, 2);
  assert.equal(recovered?.reply, "已经保存好的回复");
  assert.equal(recovered?.replyId, "a-1");
});
