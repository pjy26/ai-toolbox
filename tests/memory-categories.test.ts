import test from "node:test";
import assert from "node:assert/strict";
import {
  buildManualMemoryKey,
  classifyMemoryCategory,
  groupMemoriesByCategory,
  isCareConstraintMemory,
  partitionVoiceMemories,
} from "../lib/memory-categories";

test("classifies explicit category-prefixed keys and legacy profile sections deterministically", () => {
  assert.equal(
    classifyMemoryCategory({ summary: "我难过时先听我说", memory_key: "care.comfort_style" }),
    "care",
  );
  assert.equal(
    classifyMemoryCategory({ summary: "爱喝冰美式", memory_key: "lifestyle.coffee" }),
    "lifestyle",
  );
  assert.equal(
    classifyMemoryCategory({ summary: "喜欢胶片摄影", memory_key: "interests.photography" }),
    "interests",
  );
  assert.equal(
    classifyMemoryCategory({ summary: "下个月要答辩", memory_key: "ongoing.thesis" }),
    "ongoing",
  );
  assert.equal(
    classifyMemoryCategory({ summary: "住在杭州", memory_key: "background.residence" }),
    "background",
  );
  assert.equal(
    classifyMemoryCategory({ summary: "city: Hangzhou", profile_section: "basic_info" }),
    "background",
  );
  assert.equal(
    classifyMemoryCategory({ summary: "Preparing a presentation", profile_section: "ongoing_matters" }),
    "ongoing",
  );
});

test("classifies legacy unprefixed memories by domain and identifies care boundaries", () => {
  assert.equal(classifyMemoryCategory({ summary: "我对花生过敏" }), "care");
  assert.equal(classifyMemoryCategory({ summary: "压力大时别给我列清单，先听我说就好" }), "care");
  assert.equal(classifyMemoryCategory({ summary: "最近这两周都在准备面试" }), "ongoing");
  assert.equal(classifyMemoryCategory({ summary: "很喜欢独立民谣和看电影" }), "interests");
  assert.equal(classifyMemoryCategory({ summary: "喜欢吃辣，每天早上要喝美式" }), "lifestyle");
  assert.equal(classifyMemoryCategory({ summary: "我现在住在上海，是一名产品设计师" }), "background");

  assert.equal(isCareConstraintMemory({ summary: "不要在我吐槽时说教", memory_key: "care.manual_1" }), true);
  assert.equal(isCareConstraintMemory({ summary: "我对海鲜过敏" }), true);
  assert.equal(isCareConstraintMemory({ summary: "喜欢晴天散步", memory_key: "lifestyle.walk" }), false);
});

test("groups similar memories together in canonical category order and builds valid manual keys", () => {
  const items = [
    { id: "1", summary: "住在杭州", memory_key: "background.city" },
    { id: "2", summary: "难过时不要急着给建议", memory_key: "care.comfort" },
    { id: "3", summary: "喜欢冰美式", memory_key: "lifestyle.drink" },
    { id: "4", summary: "讨厌吃香菜", memory_key: "lifestyle.food" },
  ];
  const groups = groupMemoriesByCategory(items);
  assert.deepEqual(
    groups.map((g) => g.id),
    ["care", "lifestyle", "interests", "ongoing", "background"],
  );
  assert.deepEqual(groups.find((g) => g.id === "care")?.items.map((i) => i.id), ["2"]);
  assert.deepEqual(groups.find((g) => g.id === "lifestyle")?.items.map((i) => i.id), ["3", "4"]);
  assert.deepEqual(groups.find((g) => g.id === "background")?.items.map((i) => i.id), ["1"]);

  const manualKey = buildManualMemoryKey("care", "abc_123");
  assert.match(manualKey, /^[a-z][a-z0-9_.]{0,79}$/);
  assert.equal(classifyMemoryCategory({ summary: "anything", memory_key: manualKey }), "care");
});

test("routes personality, values, and non-dietary personal traits to background instead of lifestyle, and partitions voice memories cleanly", () => {
  assert.equal(classifyMemoryCategory({ summary: "性格比较慢热，讨厌形式主义" }), "background");
  assert.equal(classifyMemoryCategory({ summary: "讨厌开没完没了又没结论的会" }), "background");
  assert.equal(
    classifyMemoryCategory({ summary: "做事喜欢先看清底层逻辑", profile_section: "personality_notes" }),
    "background",
  );
  assert.equal(classifyMemoryCategory({ summary: "不能吃香菜和海鲜" }), "care");

  const partitioned = partitionVoiceMemories([
    {
      id: "v-shift",
      kind: "view" as const,
      speaker: "amara" as const,
      topic: "删照片",
      quote: "要是每次看见都困在原地，先收起来也行。",
      reason: "他留着照片每天都在内耗",
    },
    {
      id: "v-held",
      kind: "view" as const,
      speaker: "amara" as const,
      topic: "傍晚",
      quote: "我偏爱天还没黑透、街灯刚亮起来的那几分钟。",
    },
    {
      id: "v-curiosity",
      kind: "interest" as const,
      speaker: "amara" as const,
      topic: "雨前气味",
      quote: "一直好奇下雨前的土腥味到底像什么。",
    },
    {
      id: "v-bond-amara",
      kind: "shared" as const,
      speaker: "amara" as const,
      topic: "海边暗号",
      quote: "以后“拐过那个弯”就是我们俩的暗号了。",
    },
    {
      id: "v-bond-pact",
      kind: "shared" as const,
      speaker: "user" as const,
      topic: "透气约定",
      quote: "以后我说想出去透气，你就提醒我去海边骑车吧。",
    },
    {
      id: "v-user-care",
      kind: "shared" as const,
      speaker: "user" as const,
      topic: "忌口",
      quote: "我对海鲜严重过敏。",
    },
    {
      id: "v-user-ongoing",
      kind: "shared" as const,
      speaker: "user" as const,
      topic: "答辩",
      quote: "下周三要参加产品答辩。",
    },
    {
      id: "v-user-bg",
      kind: "shared" as const,
      speaker: "user" as const,
      topic: "城市",
      quote: "我现在住在杭州做产品设计。",
    },
  ]);

  assert.deepEqual(partitioned.shiftedViews.map((x) => x.id), ["v-shift"]);
  assert.deepEqual(partitioned.sharedBonds.map((x) => x.id), ["v-bond-amara", "v-bond-pact"]);
  assert.deepEqual(partitioned.amaraMind.map((x) => x.id), ["v-held", "v-curiosity"]);
  assert.deepEqual(
    partitioned.aboutYouVoice.map((x) => [x.item.id, x.category]),
    [
      ["v-user-care", "care"],
      ["v-user-ongoing", "ongoing"],
      ["v-user-bg", "background"],
    ],
  );
});
