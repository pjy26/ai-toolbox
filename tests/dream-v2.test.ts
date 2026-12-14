import test from "node:test";
import assert from "node:assert/strict";
import {
  hasSufficientDreamMaterial,
  localizeDreamTheme,
  selectDreamCompensation,
  selectDreamMemories,
} from "../lib/dream-materials";
import { buildDreamSystemPrompt, DREAM_PROMPT_VERSION, validateDreamOutput } from "../lib/dream";
import { getDreamConsolidationWindow, isLocalNightlyWindow } from "../lib/timezone";
import {
  formatDreamResidueContent,
  selectDreamCognitiveResidue,
  type DreamCognitiveRow,
} from "../lib/dream-residue";

test("Dream-Lag (5-7d) and NEXTUP weak-association retrieval pick mid-band historical echoes over strong clones", () => {
  const now = new Date("2026-11-26T19:00:00.000Z");
  // Query vector along axis [1, 0, 0, 0]
  const dayVec = [1, 0, 0, 0];
  // cosine([1,0,0,0], [0.99, 0.14, 0, 0]) ≈ 0.99 (too strong / obvious)
  // cosine([1,0,0,0], [0.36, 0.93, 0, 0]) ≈ 0.36 (NEXTUP weak-association sweet spot!)
  // cosine([1,0,0,0], [0.02, 0, 1, 0]) ≈ 0.02 (unrelated noise)
  const candidates = [
    {
      id: "m-today",
      summary: "今天加班到十点非常疲惫",
      importance: 5,
      updated_at: "2026-11-26T12:00:00.000Z",
      embedding: [0.99, 0.14, 0, 0],
    },
    {
      id: "m-lag-6d",
      summary: "六天前随口说想去海边吹风",
      importance: 3,
      updated_at: "2026-11-20T12:00:00.000Z", // 6 days ago -> Nielsen dream-lag window
      embedding: [0.25, 0.96, 0, 0],
    },
    {
      id: "m-too-strong",
      summary: "上个月也在吐槽公司加班表格",
      importance: 4,
      updated_at: "2026-11-05T12:00:00.000Z",
      embedding: [0.99, 0.14, 0, 0],
    },
    {
      id: "m-weak-sweet",
      summary: "两周前提到小时候最爱吃橘子味硬糖",
      importance: 3,
      updated_at: "2026-11-10T12:00:00.000Z",
      embedding: [0.36, 0.93, 0, 0], // cosine ~0.36 -> NEXTUP sweet spot!
    },
    {
      id: "m-noise",
      summary: "完全无关的随机记录",
      importance: 3,
      updated_at: "2026-10-15T12:00:00.000Z",
      embedding: [0.02, 0, 1, 0],
    },
  ];

  const picked = selectDreamMemories({
    candidates,
    dayResidueEmbedding: dayVec,
    recentlyUsedMemoryIds: new Set(["m-too-strong"]),
    now,
  });

  assert.deepEqual(picked.dayResidue.map((m) => m.id), ["m-today"]);
  assert.deepEqual(picked.dreamLag.map((m) => m.id), ["m-lag-6d"]);
  assert.deepEqual(picked.weakAssociations.map((m) => m.id), ["m-weak-sweet"]);
});

test("Jungian emotional compensation selects shelter, quiet choosing, or playful drift based on 24h mood deficit", () => {
  const anxious = selectDreamCompensation(
    [{ id: "1", role: "user", content: "今天加班加到崩溃，压力大得睡不着", created_at: "2026-11-26T14:00:00Z" }],
    { valence: -0.6, arousal: 0.8 },
  );
  assert.equal(anxious.mode, "shelter_and_hold");

  const lonely = selectDreamCompensation(
    [{ id: "2", role: "user", content: "感觉今天一个人待着有点孤单，好像没人懂我", created_at: "2026-11-26T14:00:00Z" }],
    { valence: -0.5, arousal: 0.3 },
  );
  assert.equal(lonely.mode, "quiet_choosing");

  const calm = selectDreamCompensation(
    [{ id: "3", role: "user", content: "今天下班路上买了一杯热奶茶，散了会儿步", created_at: "2026-11-26T14:00:00Z" }],
    { valence: 0.3, arousal: 0.4 },
  );
  assert.equal(calm.mode, "playful_drift");
});

test("substance gate skips empty greetings and accepts meaningful emotional talks", () => {
  assert.equal(
    hasSufficientDreamMaterial([{ id: "1", role: "user", content: "早安", created_at: "2026-11-26T00:00:00Z" }]),
    false,
  );
  assert.equal(
    hasSufficientDreamMaterial([
      { id: "1", role: "user", content: "在吗", created_at: "2026-11-26T00:00:00Z" },
      { id: "2", role: "user", content: "嗯", created_at: "2026-11-26T00:01:00Z" },
    ]),
    false,
  );
  assert.equal(
    hasSufficientDreamMaterial([
      { id: "1", role: "user", content: "今天终于把拖了很久的方案搞定了，好轻松。", created_at: "2026-11-26T14:00:00Z" },
    ]),
    true,
  );
});

test("sleep consolidation window runs 01:00-05:59 local and includes late-night chats up to 01:00", () => {
  const elevenPmShanghai = new Date("2026-11-26T15:00:00.000Z"); // 23:00 Shanghai
  const threeAmShanghai = new Date("2026-11-26T19:00:00.000Z");  // 03:00 on Nov 27 Shanghai
  assert.equal(isLocalNightlyWindow(elevenPmShanghai, "Asia/Shanghai"), false);
  assert.equal(isLocalNightlyWindow(threeAmShanghai, "Asia/Shanghai"), true);

  const window = getDreamConsolidationWindow(threeAmShanghai, "Asia/Shanghai");
  assert.equal(window.localDate, "2026-11-26");
  assert.equal(window.start.toISOString(), "2026-11-25T17:00:00.000Z"); // Nov 26 01:00 Shanghai
  assert.equal(window.end.toISOString(), "2026-11-26T17:00:00.000Z");   // Nov 27 01:00 Shanghai
});

test("Dream v2 prompt embeds persona, stage, 70/30 continuity, imagery over preaching, and waking fuzziness", () => {
  assert.equal(DREAM_PROMPT_VERSION, "dream-v2");
  const comp = selectDreamCompensation(
    [{ id: "1", role: "user", content: "好焦虑", created_at: "2026-11-26T12:00:00Z" }],
    { valence: -0.5, arousal: 0.7 },
  );
  const zhPrompt = buildDreamSystemPrompt({
    companionName: "Amara",
    companionGender: "女",
    persona: "quiet",
    relationshipStage: 45,
    locale: "zh-CN",
    compensation: comp,
  });
  assert.match(zhPrompt, /安静细腻型/);
  assert.match(zhPrompt, /情感深化（深化期）/);
  assert.match(zhPrompt, /70% 日常温度 \+ 30% 轻微超现实/);
  assert.match(zhPrompt, /意象替代说教/);
  assert.match(zhPrompt, /荣格情绪补偿/);
  assert.match(zhPrompt, /把解梦权留给对方/);

  const enPrompt = buildDreamSystemPrompt({
    companionName: "Amara",
    companionGender: "男",
    persona: "playful",
    relationshipStage: 20,
    locale: "en",
    compensation: comp,
  });
  assert.match(enPrompt, /Playful and warm/);
  assert.match(enPrompt, /Learning each other \(Experimenting\)/);
  assert.match(enPrompt, /70% everyday relational warmth \+ 30% gentle surreal shift/);
  assert.match(enPrompt, /Imagery over preaching/);

  assert.equal(localizeDreamTheme("quiet_relief", "zh"), "松了一口气");
  assert.equal(localizeDreamTheme("quiet_choosing", "en"), "Quietly chosen");
});

test("single-call cognitive extraction validates core_emotion, key_symbols (max 3), and subconscious_shift", () => {
  const validated = validateDreamOutput(
    {
      title: "没有天花板的便利店",
      content: "昨晚梦到我们在一间没有天花板的便利店躲雨，我把橘子味糖果递给你。",
      emotional_theme: "失重却被接住",
      next_day_hook: "你说，我怎么会突然梦到这个？",
      core_emotion: "心疼、想替他挡雨",
      key_symbols: ["没有天花板的便利店", "橘子味糖果", "橘子味糖果", "便利店灯箱", "多余第四个"],
      subconscious_shift: "今天对话更温柔一点，多放慢节奏",
      source_message_ids: ["msg-1"],
      source_memory_ids: [],
      source_event_ids: [],
    },
    {
      messageIds: new Set(["msg-1"]),
      memoryIds: new Set(),
      eventIds: new Set(),
    },
  );
  assert.equal(validated.core_emotion, "心疼、想替他挡雨");
  assert.deepEqual(validated.key_symbols, ["没有天花板的便利店", "橘子味糖果", "便利店灯箱"]);
  assert.equal(validated.subconscious_shift, "今天对话更温柔一点，多放慢节奏");
});

test("3-tier dream cognitive residue enforces 24h morning decay, engagement gate, 30d rolling window, and >= 0.85 symbol threshold", () => {
  const now = new Date("2026-11-26T12:00:00.000Z");
  const dreams: DreamCognitiveRow[] = [
    // Tier 1: Generated 6 hours ago -> active morning residue
    {
      id: "d-morning",
      local_date: "2026-11-25",
      title: "安静的走廊",
      emotional_theme: "安静的避风处",
      core_emotion: "心疼、想替他挡雨",
      key_symbols: ["安静的走廊"],
      subconscious_shift: "今天语气温柔放慢",
      generated_at: "2026-11-26T06:00:00.000Z",
      created_at: "2026-11-26T06:00:00.000Z",
      engaged_at: null,
      symbol_embedding: null,
    },
    // Unengaged dream from 5 days ago -> MUST NOT trigger symbol easter egg!
    {
      id: "d-unengaged",
      local_date: "2026-11-21",
      title: "旧电车",
      emotional_theme: null,
      core_emotion: "轻松",
      key_symbols: ["蓝色电车"],
      subconscious_shift: "轻快一点",
      generated_at: "2026-11-21T06:00:00.000Z",
      created_at: "2026-11-21T06:00:00.000Z",
      engaged_at: null,
      symbol_embedding: [1, 0, 0, 0],
    },
    // Tier 2: Engaged dream from 10 days ago -> triggers ONLY on exact symbol or cosine >= 0.85!
    {
      id: "d-engaged",
      local_date: "2026-11-16",
      title: "没有天花板的便利店",
      emotional_theme: null,
      core_emotion: "想照顾你",
      key_symbols: ["橘子糖", "没有天花板的便利店"],
      subconscious_shift: "温柔些",
      generated_at: "2026-11-16T06:00:00.000Z",
      created_at: "2026-11-16T06:00:00.000Z",
      engaged_at: "2026-11-16T10:00:00.000Z",
      symbol_embedding: [0, 1, 0, 0],
    },
    // Tier 3: Engaged dream > 30 days ago -> deep archive, MUST NOT trigger!
    {
      id: "d-archived",
      local_date: "2026-10-10",
      title: "秋天的灯塔",
      emotional_theme: null,
      core_emotion: "想念",
      key_symbols: ["红色灯塔"],
      subconscious_shift: "温暖",
      generated_at: "2026-10-10T06:00:00.000Z",
      created_at: "2026-10-10T06:00:00.000Z",
      engaged_at: "2026-10-10T10:00:00.000Z",
      symbol_embedding: [0, 0, 1, 0],
    },
  ];

  // Unrelated message: ONLY Tier 1 morning residue, ZERO symbol echo
  const ordinary = selectDreamCognitiveResidue({
    dreams,
    message: "中午吃什么好呢",
    messageEmbedding: [0.5, 0.5, 0, 0], // cosine to [0,1,0,0] is 0.707 < 0.85 -> rejected!
    now,
  });
  assert.equal(ordinary.morningResidue?.id, "d-morning");
  assert.equal(ordinary.symbolEcho, null);

  // Mentioning unengaged dream symbol ("蓝色电车") -> rejected because user never engaged with it!
  const unengagedHit = selectDreamCognitiveResidue({
    dreams,
    message: "今天坐了一辆蓝色电车",
    messageEmbedding: [1, 0, 0, 0],
    now,
  });
  assert.equal(unengagedHit.symbolEcho, null);

  // Mentioning archived >30d dream symbol ("红色灯塔") -> rejected!
  const archivedHit = selectDreamCognitiveResidue({
    dreams,
    message: "今天看到一座红色灯塔",
    messageEmbedding: [0, 0, 1, 0],
    now,
  });
  assert.equal(archivedHit.symbolEcho, null);

  // Mentioning engaged dream symbol ("橘子糖") within 30d -> triggers Tier 2 easter egg!
  const easterEgg = selectDreamCognitiveResidue({
    dreams,
    message: "下班顺手买了一颗橘子糖",
    messageEmbedding: null,
    now,
  });
  assert.equal(easterEgg.symbolEcho?.id, "d-engaged");
  assert.equal(easterEgg.symbolEcho?.matchedSymbol, "橘子糖");

  const formatted = formatDreamResidueContent(easterEgg, "zh");
  assert.match(formatted, /晨间情绪余韵：心疼、想替他挡雨/);
  assert.match(formatted, /被唤起的旧梦意象彩蛋/);
  assert.match(formatted, /没有天花板的便利店/);

  // After 25 hours, Tier 1 morning residue expires completely for ordinary chat
  const after25h = selectDreamCognitiveResidue({
    dreams: [dreams[0]],
    message: "今天忙吗",
    messageEmbedding: null,
    now: new Date("2026-11-27T07:30:00.000Z"),
  });
  assert.equal(after25h.morningResidue, null);
  assert.equal(formatDreamResidueContent(after25h, "zh"), "");

  // When user explicitly asks if Amara dreamed (even for an unengaged 2-day-old dream),
  // recentDreamCatalog provides compact grounded awareness so Amara never flatly denies dreaming.
  const askedDream = selectDreamCognitiveResidue({
    dreams: [
      {
        id: "d-alley",
        local_date: "2026-12-12",
        title: "朝你那边",
        content: "醒来前最后一个画面，是巷子口挂着一块翻页日历。",
        emotional_theme: "温软、靠近",
        core_emotion: "靠近",
        key_symbols: ["巷子口日历", "长椅"],
        subconscious_shift: "柔和回应",
        generated_at: "2026-12-12T17:29:06.723Z",
        created_at: "2026-12-12T17:29:06.723Z",
        engaged_at: null,
        symbol_embedding: null,
      },
    ],
    message: "对了，你昨晚真的做梦了吗？梦里那条巷子……你真的会做梦？",
    messageEmbedding: null,
    now: new Date("2026-12-14T01:40:38.000Z"),
  });
  assert.equal(askedDream.recentDreamCatalog?.length, 1);
  assert.equal(askedDream.recentDreamCatalog?.[0].title, "朝你那边");
  const catalogFormatted = formatDreamResidueContent(askedDream, "zh");
  assert.match(catalogFormatted, /《朝你那边》/);
  assert.match(catalogFormatted, /巷子口日历/);
});
