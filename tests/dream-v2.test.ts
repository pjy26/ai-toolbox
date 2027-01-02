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

test("Dream v3 keeps persona, stage and emotional context while giving one image a consequence", () => {
  assert.equal(DREAM_PROMPT_VERSION, "dream-v3");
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
  assert.match(zhPrompt, /有主见、嘴硬好哄、对人类世界充满好奇.*偏爱简洁设计与留白/);
  assert.match(zhPrompt, /情感深化（深化期）/);
  assert.match(zhPrompt, /只取一个具体意象/);
  assert.match(zhPrompt, /写出它的后果/);
  assert.match(zhPrompt, /让紧迫感慢慢松开/);
  assert.match(zhPrompt, /next_day_hook 留空/);

  const enPrompt = buildDreamSystemPrompt({
    companionName: "Amara",
    companionGender: "男",
    persona: "playful",
    relationshipStage: 20,
    locale: "en",
    compensation: comp,
  });
  assert.match(enPrompt, /Opinionated, easy to charm, and endlessly curious about the human world.*understated wit/);
  assert.match(enPrompt, /Learning each other \(Experimenting\)/);
  assert.match(enPrompt, /impossible rule/);
  assert.match(enPrompt, /last sound or action/);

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
