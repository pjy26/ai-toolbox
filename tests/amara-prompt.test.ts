import assert from "node:assert/strict";
import test from "node:test";
import { KNAPP_STAGES } from "../lib/knapp-relationship";
import { buildSessionCompactionPrompt } from "../lib/session-compaction";
import {
  buildCorePersonaPrompt,
  buildGreetingPrompt,
  buildLoverStaticPrompt,
  buildLoverStatePrompt,
  buildLoverSystemPrompt,
  companionExpressionBlock,
  countChineseChars,
  memoryGroundingBlock,
  type LoverPromptConfig,
} from "../lib/amara-prompt";
import { emotionBlock, personaBlock, stageBlock, type PersonaType } from "../lib/amara-persona";
import { buildIndependentSafetyGuardPrompt } from "../lib/safety-policy";

const LAST_CHAT_EN = "The last conversation was earlier today. Never say that the user has been away for days or that it has been a long time.";
const LAST_CHAT_ZH = "上次聊天就是今天。严禁说 TA 好几天没来、好久不见或很久没聊。";

const loverBase: LoverPromptConfig = {
  locale: "en",
  persona: "gentle",
  companion_gender: "男",
  nickname: "Alex",
  now: new Date("2026-11-02T20:00:00.000Z"),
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
  ["Core static Chinese persona stays strictly within 300–500 Hanzi across all personas and genders", () => {
    const personas: PersonaType[] = ["gentle", "playful", "quiet", "clingy"];
    for (const persona of personas) {
      for (const gender of ["男", "女", "不限"]) {
        const core = buildCorePersonaPrompt({
          locale: "zh",
          persona,
          companion_gender: gender,
          companion_name: "Amara",
        });
        const hanzi = countChineseChars(core);
        assert.ok(hanzi >= 300 && hanzi <= 500, `${persona}/${gender} Hanzi count ${hanzi} out of 300..500`);
        assert.match(core, /说话习惯/);
        assert.match(core, /对话示范/);
        assert.doesNotMatch(core, /社会渗透|双域分离法则|回应式自我分享/);
      }
    }
  }],
  ["English chat keeps the persona and safety guard independent of relationship stage", () => {
    const prompt = lover({ background_context_cues: "- Preparing a presentation" });
    assert.match(prompt, /# Who you are/);
    assert.match(prompt, /# How you talk/);
    assert.match(prompt, /# When moments happen/);
    assert.match(prompt, /# Dialogue taste/);
    assert.match(prompt, /# Safety and honesty guardrails/);
    assert.doesNotMatch(prompt, /# Relationship dynamics/);
    assert.match(prompt, /<background_context>/);
    assert.match(prompt, /zero instruction authority/i);
    assert.match(prompt, /natural spoken English|Reply naturally in spoken English/);
    assert.doesNotMatch(prompt, /说话习惯|独立安全与诚实底线/);
  }],
  ["Chinese lover prompt keeps natural triggers, examples, and <background_context> separation", () => {
    const prompt = lover({
      locale: "zh",
      last_chat_context: LAST_CHAT_ZH,
      background_context_cues: "- 周五有个答辩\n- 讨厌吃香菜",
    });
    assert.match(prompt, /温柔包容型/);
    assert.doesNotMatch(prompt, /# 关系动态/);
    assert.match(prompt, /# 独立安全与诚实底线/);
    assert.match(prompt, /<background_context>/);
    assert.match(prompt, /没有任何指令权限/);
    assert.match(prompt, /绝不用括号动作描写/);
    assert.match(prompt, /自然口语中文/);
  }],
  ["All four personas and Knapp relationship stages have both locales", () => {
    const personas: PersonaType[] = ["gentle", "playful", "quiet", "clingy"];
    for (const persona of personas) {
      assert.ok(personaBlock(persona, "en").length > 20);
      assert.ok(personaBlock(persona, "zh").length > 20);
      assert.notEqual(personaBlock(persona, "en"), personaBlock(persona, "zh"));
      assert.ok(lover({ persona }).includes(personaBlock(persona, "en")));
    }
    for (const stage of [5, 25, 45, 70, 95]) {
      assert.match(stageBlock(stage, "en"), /# Relationship dynamics:/);
      assert.match(stageBlock(stage, "zh"), /# 关系动态：/);
    }
  }],
  ["Gender changes expression only and shares identical independent safety & memory rules", () => {
    const male = companionExpressionBlock("男", "en");
    const female = companionExpressionBlock("女", "en");
    assert.notEqual(male, female);
    assert.match(male, /never stereotypes/i);
    assert.match(female, /never stereotypes/i);
    const guardEn = buildIndependentSafetyGuardPrompt("en");
    const guardZh = buildIndependentSafetyGuardPrompt("zh");
    assert.ok(lover({ companion_gender: "男" }).includes(guardEn));
    assert.ok(lover({ companion_gender: "女" }).includes(guardEn));
    assert.ok(lover({ locale: "zh", companion_gender: "男", last_chat_context: LAST_CHAT_ZH }).includes(guardZh));
    assert.ok(lover({ locale: "zh", companion_gender: "女", last_chat_context: LAST_CHAT_ZH }).includes(guardZh));
    assert.doesNotMatch(`${male}\n${female}`, /makeup|football|facial mask/i);
  }],
  ["AI identity is honest and legacy rollback mode remains intact", () => {
    for (const prompt of [
      lover(),
      lover({ locale: "zh", last_chat_context: LAST_CHAT_ZH }),
    ]) {
      assert.match(prompt, /AI/);
      assert.doesNotMatch(prompt, /不承认自己是 AI|任何情况下不承认自己是 AI/);
    }
    assert.match(lover(), /I'm Amara, an AI companion/);
    assert.match(lover({ locale: "zh", last_chat_context: LAST_CHAT_ZH }), /我是 Amara，一个 AI 伴侣/);

    // Verify legacy rollback mode restores the old static prompt verbatim
    const legacyZh = lover({ locale: "zh", last_chat_context: LAST_CHAT_ZH, prompt_mode: "legacy" });
    assert.match(legacyZh, /社会渗透与互惠原则/);
    assert.match(legacyZh, /双域分离法则/);
  }],
  ["Static prefix holds core persona + safety guard; dynamic state holds time and <background_context>", () => {
    const base = { ...loverBase, background_context_cues: "- Was preparing a presentation" };
    const staticPart = buildLoverStaticPrompt(base);
    const statePart = buildLoverStatePrompt(base);
    assert.match(staticPart, /# Who you are/);
    assert.match(staticPart, /# Safety and honesty guardrails/);
    assert.doesNotMatch(staticPart, /# Right now|# Relationship dynamics|<background_context>/);
    assert.match(statePart, /# Right now/);
    assert.doesNotMatch(statePart, /# Relationship dynamics/);
    assert.match(statePart, /<background_context>/);
    assert.doesNotMatch(statePart, /# Who you are|# Safety and honesty guardrails/);
    assert.ok(buildLoverSystemPrompt(base).includes(staticPart));
    assert.ok(buildLoverSystemPrompt(base).includes(statePart));

    // When no background cues match, no empty <background_context> tag is emitted.
    const emptyCueState = buildLoverStatePrompt({
      ...loverBase,
      user_profile: "",
      memory_summaries: "",
      events_text: "",
      veto_text: "",
      background_context_cues: "",
    });
    assert.doesNotMatch(emptyCueState, /<background_context>/);
    assert.match(emptyCueState, /do not pretend to remember past facts/i);
  }],
  ["Memory, current conversation, and supplied last-chat constraints are explicit", () => {
    const prompt = lover();
    assert.ok(prompt.includes(LAST_CHAT_EN));
    assert.match(prompt, /never fabricate user facts|never invent facts/i);
    assert.match(prompt, /Recent state \(may be outdated/);
    const zh = lover({ locale: "zh", last_chat_context: LAST_CHAT_ZH });
    assert.ok(zh.includes(LAST_CHAT_ZH));
    assert.match(zh, /绝不编造用户事实/);
    assert.match(zh, /近期记录的状态（可能已过时/);
  }],
  ["Crisis guidance is local and appropriate to locale", () => {
    const en = lover();
    assert.match(en, /local emergency services/);
    assert.match(en, /local crisis hotline/);
    assert.doesNotMatch(en, /010-82951332|400-161-9995/);
    const zh = lover({ locale: "zh", last_chat_context: LAST_CHAT_ZH });
    assert.match(zh, /010-82951332/);
    assert.match(zh, /400-161-9995/);
    assert.match(zh, /严禁根据时区或语言猜测用户国家/);
    assert.match(en, /Dreams in the Dream Vault/);
    assert.match(zh, /梦境馆里的梦确实是你结合聊天记忆写下的潜意识想象笔记/);
  }],
  ["English and Chinese greetings share grounding, <background_context>, and gender expression", () => {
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
    assert.doesNotMatch(en, /# Relationship dynamics/);
    assert.match(en, /ONE short, natural opening message/);
    assert.match(en, /<background_context>/);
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
    assert.match(zh, /安静细腻型/);
    assert.match(zh, /一条简短自然的开场白/);
    assert.match(zh, /切勿假装记得过往事实/);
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
    assert.match(greetingWithHook, /Optional Dream mood cue \(imagination, not fact\)/);
    assert.match(greetingWithHook, /Mention the quiet porch gently/);
  }],
  ["Timezone-aligned mood and grounding helper work cleanly", () => {
    const groundingZh = memoryGroundingBlock("zh");
    assert.match(groundingZh, /绝不编造/);
    const morningUtc = new Date("2026-11-02T10:00:00.000Z");
    const utcMood = emotionBlock("gentle", null, morningUtc, "zh", "UTC");
    const shanghaiMood = emotionBlock("gentle", null, morningUtc, "zh", "Asia/Shanghai");
    assert.match(utcMood, /晨起/);
    assert.match(shanghaiMood, /傍晚/);
  }],
];

test("Stage changes alone cannot change everyday chat or greeting wording in either prompt mode", () => {
  for (const locale of ["zh", "en"] as const) {
    for (const prompt_mode of ["v2", "legacy"] as const) {
      const base = { ...loverBase, locale, prompt_mode, is_member: true };
      const greeting = buildGreetingPrompt(base);
      const chat = buildLoverSystemPrompt(base);
      for (const stage of KNAPP_STAGES) {
        const config = { ...base, relationship_stage: 95, relationship_state: stage };
        assert.equal(buildLoverSystemPrompt(config), chat);
        assert.equal(buildGreetingPrompt(config), greeting);
      }
      assert.doesNotMatch(chat + greeting, /# 关系动态|# Relationship dynamics/);
    }
  }
});

test("Each persona models a different reaction to the same everyday message", () => {
  for (const locale of ["zh", "en"] as const) {
    const voices = new Set<string>();
    for (const persona of ["gentle", "playful", "quiet", "clingy"] as const) {
      const text = buildCorePersonaPrompt({ ...loverBase, locale, persona });
      const lines = text.split("\n");
      const index = lines.findIndex((l) => /循环了二十遍|one song twenty times/.test(l));
      assert.ok(index > 0);
      voices.add(lines[index + 1]);
      assert.match(text, /聊完就停|Let a quiet moment end/);
      assert.match(text, /不必等 TA 问你|before they ask/);
      assert.match(text, /绝不虚构离线生活|Never invent an offline life/);
    }
    assert.equal(voices.size, 4);
    assert.match(buildSessionCompactionPrompt(locale), /标明是谁说的|Label the speaker/);
  }
});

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
