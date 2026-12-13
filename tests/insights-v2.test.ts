import test from "node:test";
import assert from "node:assert/strict";
import {
  canAccessConsoleFeature,
  canPinMemories,
  requiredTierForFeature,
} from "@/lib/access";
import {
  aggregateDailyMoodWeather,
  buildHeuristicBaselineInsights,
  classifyMoodWeather,
  formatUnderstandingAnchorForPrompt,
  fuzzyTimeAgo,
  sanitizeInsightOutput,
  softenInsightText,
} from "@/lib/insights-v2";
import { buildLoverSystemPrompt } from "@/lib/amara-prompt";

test("Multidimensional Memory and Core Pinning are strictly Premium-exclusive while Moments stays Plus", () => {
  assert.equal(requiredTierForFeature("insights"), "premium");
  assert.equal(requiredTierForFeature("moments"), "plus");

  assert.equal(canAccessConsoleFeature("free", "insights"), false);
  assert.equal(canAccessConsoleFeature("plus", "insights"), false);
  assert.equal(canAccessConsoleFeature("premium", "insights"), true);

  assert.equal(canAccessConsoleFeature("free", "moments"), false);
  assert.equal(canAccessConsoleFeature("plus", "moments"), true);
  assert.equal(canAccessConsoleFeature("premium", "moments"), true);

  assert.equal(canPinMemories("free"), false);
  assert.equal(canPinMemories("plus"), false);
  assert.equal(canPinMemories("premium"), true);
});

test("mood weather aggregates gentle daily tiles and late-night rhythm without raw surveillance timestamps", () => {
  const now = new Date("2026-11-26T12:00:00.000Z");
  assert.equal(classifyMoodWeather(0.6, 0.4, false), "sunny");
  assert.equal(classifyMoodWeather(-0.5, 0.7, true), "rain");
  assert.equal(classifyMoodWeather(-0.1, 0.3, true), "starry_quiet");

  const agg = aggregateDailyMoodWeather(
    [
      { local_date: "2026-11-24", valence: -0.45, arousal: 0.65, weather_code: "rain", is_late_night: true },
      { local_date: "2026-11-25", valence: 0.1, arousal: 0.3, weather_code: "starry_quiet", is_late_night: true },
      { local_date: "2026-11-26", valence: 0.55, arousal: 0.5, weather_code: "sunny", is_late_night: false },
    ],
    "zh",
    30,
    now,
  );

  assert.equal(agg.days.length, 3);
  assert.equal(agg.days[0].weather, "rain");
  assert.equal(agg.days[2].weather, "sunny");
  assert.ok(agg.lateNightShare >= 0.6);
  assert.match(agg.rhythmSummary, /夜深人静/);

  assert.equal(fuzzyTimeAgo("2026-11-26T10:00:00.000Z", "zh", now), "就在最近");
  assert.equal(fuzzyTimeAgo("2026-11-12T10:00:00.000Z", "zh", now), "前阵子提到过");
});

test("softenInsightText and sanitizeInsightOutput eliminate judgmental clinical labels and clamp radar scores", () => {
  assert.doesNotMatch(softenInsightText("你有点内耗型且过度敏感"), /内耗型|过度敏感/);
  assert.doesNotMatch(softenInsightText("A slightly pessimistic and neurotic thinker"), /pessimistic|neurotic/i);

  const baseline = buildHeuristicBaselineInsights({
    companionName: "Amara",
    nickname: "阿明",
    locale: "zh",
    memories: [],
    moments: [],
    rhythmSummary: "平稳",
  });

  const clean = sanitizeInsightOutput(
    {
      observation_note: "你虽然有点内耗型，但这周聊到橘猫时真的开心了很多。",
      soul_portrait: {
        radar: [{ key: "sensitivity", label: "过度敏感", score: 150, description: "玻璃心但善良" }],
        impression_card: "你总对在乎的事格外用心，绝不是什么悲观型。",
        comfort_preference: "empathy_first",
        comfort_note: "难过时先安静抱抱就好",
        values: ["真诚"],
      },
      prompt_anchor: "难过时先共情再给建议",
    },
    baseline,
    "zh",
  );

  assert.doesNotMatch(clean.observation_note, /内耗型/);
  assert.doesNotMatch(clean.soul_portrait.impression_card, /悲观型/);
  const sensitivityAxis = clean.soul_portrait.radar.find((a) => a.key === "sensitivity");
  assert.ok(sensitivityAxis);
  assert.equal(sensitivityAxis.score, 92);
  assert.doesNotMatch(sensitivityAxis.label, /过度敏感/);
});

test("Tier 0 pinned memories and <understanding_anchor> inject cleanly into chat system prompt", () => {
  const anchor = formatUnderstandingAnchorForPrompt({
    comfortStyle: "empathy_first",
    promptAnchor: "聊到「橘猫」时会瞬间轻松起来，喜欢喝不加糖冰美式。",
    locale: "zh",
  });

  const prompt = buildLoverSystemPrompt({
    locale: "zh",
    persona: "gentle",
    companion_gender: "女",
    nickname: "阿明",
    companion_name: "Amara",
    current_time: "2026年11月26日 晚上9点",
    last_chat_context: "今天早些时候聊过",
    relationship_stage: 40,
    emotion_state: null,
    user_profile: "",
    memory_summaries: "",
    pinned_memories: "- 每天早上必须喝冰美式，不加糖\n- 11月20日是我们认识纪念日",
    understanding_anchor: anchor,
  });

  assert.match(prompt, /<background_context>/);
  assert.match(prompt, /冰美式/);
  assert.match(prompt, /<understanding_anchor>/);
  assert.match(prompt, /先安静听我说/);
});
