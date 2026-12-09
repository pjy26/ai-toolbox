import assert from "node:assert/strict";
import {
  buildGreetingPrompt,
  buildLoverStaticPrompt,
  buildLoverStatePrompt,
  buildLoverSystemPrompt,
  companionExpressionBlock,
  memoryGroundingBlock,
  type LoverPromptConfig,
} from "../lib/amara-prompt";
import { emotionBlock, personaBlock, stageBlock, type PersonaType } from "../lib/amara-persona";

const LAST_CHAT_EN = "The last conversation was earlier today. Never say that the user has been away for days or that it has been a long time.";
const LAST_CHAT_ZH = "上次聊天就是今天。严禁说 TA 好几天没来、好久不见或很久没聊。";

const loverBase: LoverPromptConfig = {
  locale: "en",
  persona: "gentle",
  companion_gender: "男",
  nickname: "Alex",
  companion_name: "Amara",
  current_time: "Current local date and time: 2026-11-02, Monday, 20:00 (user timezone: UTC).",
  last_chat_context: LAST_CHAT_EN,
  relationship_stage: 20,
  emotion_state: { valence: 0.2, arousal: 0.4, tags: ["calm"] },
  user_profile: "Basic info: city: London",
  memory_summaries: "- Was preparing a presentation",
  user_gender: "女",
  live_state: { current_activity: "reading", mood: "calm", last_topic: "presentation" },
  events_text: "- Talked through a difficult presentation",
  veto_text: "- Care note: Was sleep deprived — Avoid late-night plans.",
};

function lover(overrides: Partial<LoverPromptConfig> = {}): string {
  return buildLoverSystemPrompt({ ...loverBase, ...overrides });
}

const tests: [string, () => void][] = [
  ["English lover prompt uses English persona, Knapp stage, SPT catalyst, and behavior instructions", () => {
    const prompt = lover();
    assert.match(prompt, /# Gentle and reassuring/);
    assert.match(prompt, /# Relationship dynamics: Learning each other \(Experimenting\)/);
    assert.match(prompt, /# Inviting authentic sharing \(Social Penetration & Trust\)/);
    assert.match(prompt, /# Conversation continuity and voice/);
    assert.match(prompt, /natural spoken English/);
    assert.doesNotMatch(prompt, /# 人格内核|# 对话连续性与表达/);
  }],
  ["English replies use natural, concise conversation rather than therapy scripts", () => {
    const prompt = lover();
    assert.match(prompt, /one or two is often enough/);
    assert.match(prompt, /Default to ONE cohesive message/);
    assert.match(prompt, /Never split mechanically every turn/);
    assert.match(prompt, /natural contractions/);
    assert.match(prompt, /A question is optional/);
    assert.match(prompt, /at most one/);
    assert.match(prompt, /How does that make you feel/);
    assert.match(prompt, /your feelings are valid/);
    assert.match(prompt, /Never claim you were thinking about the user while no conversation was happening/);
    assert.match(prompt, /First acknowledge one specific detail/);
  }],
  ["Chinese lover prompt retains natural Chinese persona, Knapp stage, and SPT instructions", () => {
    const prompt = lover({ locale: "zh", last_chat_context: LAST_CHAT_ZH });
    assert.match(prompt, /# 温柔包容型/);
    assert.match(prompt, /# 关系动态：试探熟悉（试探期）/);
    assert.match(prompt, /# 激发安心倾诉与深度信任/);
    assert.match(prompt, /# 对话连续性与表达/);
    assert.match(prompt, /默认只发一条连贯完整的短消息/);
    assert.match(prompt, /严禁每轮机械拆成两条/);
    assert.match(prompt, /绝不在消息里使用括号动作描写/);
    assert.match(prompt, /用贴合当下亲近度的真诚温度温柔接住/);
    assert.match(prompt, /自然口语中文/);
  }],
  ["All four personas and Knapp relationship stages have both locales", () => {
    const personas: PersonaType[] = ["gentle", "playful", "quiet", "clingy"];
    for (const persona of personas) {
      assert.match(personaBlock(persona, "en"), /^# [A-Z]/);
      assert.match(personaBlock(persona, "en"), /Message rhythm:/);
      assert.match(personaBlock(persona, "zh"), /^# /);
      assert.match(personaBlock(persona, "zh"), /连发分寸：/);
      assert.ok(personaBlock(persona, "en") !== personaBlock(persona, "zh"));
      assert.match(lover({ persona }), new RegExp(personaBlock(persona, "en").split("\n")[0]));
    }
    assert.match(personaBlock("playful", "en"), /still default to one tight message/);
    assert.match(personaBlock("quiet", "zh"), /始终只发一条/);
    for (const stage of [5, 25, 45, 70, 95]) {
      assert.match(stageBlock(stage, "en"), /# Relationship dynamics:/);
      assert.match(stageBlock(stage, "zh"), /# 关系动态：/);
    }
  }],
  ["Gender changes expression only and shares identical memory rules", () => {
    const male = companionExpressionBlock("男", "en");
    const female = companionExpressionBlock("女", "en");
    assert.notEqual(male, female);
    assert.match(male, /only natural self-description/);
    assert.match(female, /Do not use gender stereotypes/);
    assert.match(female, /same personality core.*honesty rules.*memory rules/);
    const sharedEn = memoryGroundingBlock("en");
    const sharedZh = memoryGroundingBlock("zh");
    assert.ok(lover({ companion_gender: "男" }).includes(sharedEn));
    assert.ok(lover({ companion_gender: "女" }).includes(sharedEn));
    assert.ok(lover({ locale: "zh", companion_gender: "男", last_chat_context: LAST_CHAT_ZH }).includes(sharedZh));
    assert.ok(lover({ locale: "zh", companion_gender: "女", last_chat_context: LAST_CHAT_ZH }).includes(sharedZh));
    assert.doesNotMatch(`${male}\n${female}`, /makeup|football|facial mask/i);
  }],
  ["AI identity is honest in the lover prompt", () => {
    for (const prompt of [
      lover(),
      lover({ locale: "zh", last_chat_context: LAST_CHAT_ZH }),
    ]) {
      assert.match(prompt, /AI/);
      assert.doesNotMatch(prompt, /不承认自己是 AI|任何情况下不承认自己是 AI/);
    }
    assert.match(lover(), /I'm Amara, an AI companion/);
    assert.match(lover({ locale: "zh", last_chat_context: LAST_CHAT_ZH }), /我是 Amara，一个 AI 伴侣/);
  }],
  ["Static prefix holds identity and style; dynamic state holds time and records", () => {
    const base = { ...loverBase };
    const staticPart = buildLoverStaticPrompt(base);
    const statePart = buildLoverStatePrompt(base);
    // Static prefix: identity, personality, continuity, safety — cacheable.
    assert.match(staticPart, /# Identity/);
    assert.match(staticPart, /# Personality core/);
    assert.match(staticPart, /# Conversation continuity and voice/);
    assert.doesNotMatch(staticPart, /# Right now|# Relationship dynamics|Memory records/);
    // Dynamic state: time, stage, supplied records — injected before the turn.
    assert.match(statePart, /# Right now/);
    assert.match(statePart, /# Relationship dynamics/);
    assert.match(statePart, /Memory records/);
    assert.doesNotMatch(statePart, /# Identity|# Personality core/);
    // Combined prompt is the two parts joined, preserving every instruction.
    assert.ok(buildLoverSystemPrompt(base).includes(staticPart));
    assert.ok(buildLoverSystemPrompt(base).includes(statePart));
  }],
  ["Memory, current conversation, and supplied last-chat constraints are explicit", () => {
    const prompt = lover();
    assert.ok(prompt.includes(LAST_CHAT_EN));
    assert.match(prompt, /only authoritative absence interval/);
    assert.match(prompt, /Never invent a fact about the user/);
    assert.match(prompt, /may be incomplete, wrong, or outdated/);
    assert.match(prompt, /current user message and conversation history come first/i);
    assert.match(prompt, /never restart the scene or mechanically recite memories/);
    assert.match(prompt, /Recent recorded state \(possibly outdated/);
    const zh = lover({ locale: "zh", last_chat_context: LAST_CHAT_ZH });
    assert.ok(zh.includes(LAST_CHAT_ZH));
    assert.match(zh, /绝不编造用户事实/);
    assert.match(zh, /可能不完整、有误或已经过期/);
    assert.match(zh, /唯一可信的间隔依据/);
  }],
  ["Crisis guidance is local and appropriate to locale", () => {
    const en = lover();
    assert.match(en, /local emergency services/);
    assert.match(en, /local crisis hotline/);
    assert.match(en, /do not assume they are in mainland China/i);
    assert.doesNotMatch(en, /010-82951332|400-161-9995/);
    const zh = lover({ locale: "zh", last_chat_context: LAST_CHAT_ZH });
    assert.match(zh, /010-82951332/);
    assert.match(zh, /400-161-9995/);
    assert.match(zh, /不默认 TA 在中国大陆/);
  }],
  ["English and Chinese greetings share grounding and gender expression", () => {
    const en = buildGreetingPrompt({
      locale: "en",
      persona: "playful",
      companion_gender: "女",
      companion_name: "Amara",
      relationship_stage: 40,
      current_time: "Current local time",
      last_chat_context: LAST_CHAT_EN,
      live_state: { last_topic: "presentation" },
      user_profile: "Name: Alex",
      memory_summaries: "- Was preparing a presentation",
      is_member: true,
    });
    assert.match(en, /# Playful and warm/);
    assert.match(en, /# Relationship dynamics: Deepening closeness \(Intensifying\)/);
    assert.match(en, /Send ONE short, cohesive, natural conversational message/);
    assert.match(en, /NO blank lines or multi-bubble splits/);
    assert.match(en, /Do not pretend to remember|Never invent a fact/);
    assert.ok(en.includes(LAST_CHAT_EN));
    const zh = buildGreetingPrompt({
      locale: "zh",
      persona: "quiet",
      companion_gender: "男",
      companion_name: "Amara",
      relationship_stage: 5,
      current_time: "当前时间",
      last_chat_context: LAST_CHAT_ZH,
      live_state: null,
      user_profile: "",
      memory_summaries: "",
      is_member: false,
    });
    assert.match(zh, /# 安静细腻型/);
    assert.match(zh, /只发一条简短、自然、一气呵成的中文消息/);
    assert.match(zh, /严禁使用空行拆成多条/);
    assert.match(zh, /不要假装记得具体事实或共同经历/);
    assert.ok(zh.includes(LAST_CHAT_ZH));
  }],
  ["Dream context, cognitive residue, and optional next-day dream hook are isolated in XML / imagination guardrails", () => {
    const withDream = lover({
      locale: "zh",
      last_chat_context: LAST_CHAT_ZH,
      dream_residue: "晨间情绪余韵：心疼、想替他挡雨\n潜意识语气倾向：今天对话可以更温柔",
      dream_context: { title: "雨后的阳台", content: "我们坐在阳台听雨停。", local_date: "2026-11-25" },
    });
    assert.match(withDream, /<subconscious_dream_residue>/);
    assert.match(withDream, /<warning>.*并非真实发生过的事实/);
    assert.match(withDream, /晨间情绪余韵：心疼、想替他挡雨/);
    assert.match(withDream, /雨后的阳台/);
    assert.match(withDream, /<\/subconscious_dream_residue>/);
    const greetingWithHook = buildGreetingPrompt({
      locale: "en",
      persona: "gentle",
      companion_gender: "女",
      companion_name: "Amara",
      relationship_stage: 35,
      current_time: "Morning",
      last_chat_context: LAST_CHAT_EN,
      live_state: null,
      user_profile: "",
      memory_summaries: "",
      is_member: true,
      dream_hook: "Mention the quiet porch gently if it feels natural.",
    });
    assert.match(greetingWithHook, /Optional cue from last night's Dream \(imagination, not fact\)/);
    assert.match(greetingWithHook, /Mention the quiet porch gently/);
  }],
  ["Two-domain initiative rules, timezone-aligned mood, and empty-placeholder pruning work cleanly", () => {
    const zh = lover({
      locale: "zh",
      last_chat_context: LAST_CHAT_ZH,
      user_profile: "",
      memory_summaries: "- 讨厌香菜",
      timezone: "UTC",
    });
    assert.match(zh, /双域分离法则|双域法则/);
    assert.match(zh, /顺势延续/);
    assert.doesNotMatch(zh, /档案记录（可能已过期）/, "Empty legacy profile must not emit placeholder noise");

    // 10:00 UTC is morning in UTC (10:00), whereas it would be 18:00 evening in Asia/Shanghai.
    const morningUtc = new Date("2026-11-02T10:00:00.000Z");
    const utcMood = emotionBlock("gentle", null, morningUtc, "zh", "UTC");
    const shanghaiMood = emotionBlock("gentle", null, morningUtc, "zh", "Asia/Shanghai");
    assert.match(utcMood, /晨起/);
    assert.match(shanghaiMood, /傍晚/);
  }],
];

let passed = 0;
for (const [name, run] of tests) {
  try {
    run();
    passed += 1;
    console.log(`✓ ${name}`);
  } catch (error) {
    console.error(`✗ ${name}`);
    throw error;
  }
}
console.log(`\n${passed}/${tests.length} prompt tests passed.`);
