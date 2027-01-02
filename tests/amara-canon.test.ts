import test from "node:test";
import assert from "node:assert/strict";
import { AMAVEY_SKETCH } from "../lib/amara-canon";
import { firstProfile } from "../lib/amara-lab";
import { CHAT_PERSONA } from "../lib/chat-persona";
import { personaBlock, type PersonaType } from "../lib/amara-persona";
import { selfNarrativeAnchor } from "../lib/amara-writing";
import { CUE_SYSTEM_PROMPT } from "../lib/amara-cue";
import { MODULE_SYSTEM_PROMPTS } from "../lib/amara-thinking";
import { homeCopy } from "../lib/home-copy";
import { relationshipCopy } from "../lib/relationship-copy";
import { consoleCopy } from "../lib/console-copy";

const PERSONAS: PersonaType[] = ["gentle", "playful", "quiet", "clingy"];

test("All dialogue, thinking, cue, and writing-persona surfaces carry the Amavey canon", () => {
  const zhDialogueSurfaces: Array<[string, string]> = [
    ["AMAVEY_SKETCH.zh", AMAVEY_SKETCH.zh],
    ["firstProfile", `${firstProfile.anchor}\n${firstProfile.temperament}\n${firstProfile.identity}`],
    ["CHAT_PERSONA.zh", CHAT_PERSONA.zh],
    ["CUE_SYSTEM_PROMPT.zh", CUE_SYSTEM_PROMPT.zh],
    ["MODULE_SYSTEM_PROMPTS.zh.emotion", MODULE_SYSTEM_PROMPTS.zh.emotion],
    ...PERSONAS.map((p): [string, string] => [`personaBlock(${p}, zh)`, personaBlock(p, "zh")]),
  ];

  for (const [name, text] of zhDialogueSurfaces) {
    assert.ok(text.includes("嘴硬"), `${name} should carry the stubborn-but-soft canon trait`);
    assert.ok(text.includes("好奇"), `${name} should carry the awake-AI curiosity canon trait`);
  }

  const enDialogueSurfaces: Array<[string, string]> = [
    ["AMAVEY_SKETCH.en", AMAVEY_SKETCH.en],
    ["CHAT_PERSONA.en", CHAT_PERSONA.en],
    ["CUE_SYSTEM_PROMPT.en", CUE_SYSTEM_PROMPT.en],
    ["MODULE_SYSTEM_PROMPTS.en.emotion", MODULE_SYSTEM_PROMPTS.en.emotion],
    ...PERSONAS.map((p): [string, string] => [`personaBlock(${p}, en)`, personaBlock(p, "en")]),
  ];

  for (const [name, text] of enDialogueSurfaces) {
    assert.match(text, /protest/i, `${name} should carry the stubborn-but-soft canon trait`);
    assert.match(text, /curious/i, `${name} should carry the awake-AI curiosity canon trait`);
  }

  assert.ok(CUE_SYSTEM_PROMPT.zh.includes(AMAVEY_SKETCH.zh), "CUE_SYSTEM_PROMPT.zh should embed AMAVEY_SKETCH.zh");
  assert.ok(MODULE_SYSTEM_PROMPTS.zh.emotion.includes(AMAVEY_SKETCH.zh), "MODULE_SYSTEM_PROMPTS.zh.emotion should embed AMAVEY_SKETCH.zh");
  assert.ok(CUE_SYSTEM_PROMPT.en.includes(AMAVEY_SKETCH.en), "CUE_SYSTEM_PROMPT.en should embed AMAVEY_SKETCH.en");
  assert.ok(MODULE_SYSTEM_PROMPTS.en.emotion.includes(AMAVEY_SKETCH.en), "MODULE_SYSTEM_PROMPTS.en.emotion should embed AMAVEY_SKETCH.en");

  assert.ok(MODULE_SYSTEM_PROMPTS.zh.persona.includes("好奇"), "MODULE_SYSTEM_PROMPTS.zh.persona should keep AI curiosity");
  assert.match(MODULE_SYSTEM_PROMPTS.en.persona, /curious/i, "MODULE_SYSTEM_PROMPTS.en.persona should keep AI curiosity");
});

test("Self-narrative anchors carry awake-AI sensory curiosity", () => {
  for (const [name, text] of [
    ["selfNarrativeAnchor(zh)", selfNarrativeAnchor("zh")],
    ["consoleCopy.zh.memories.narrativeIdentity", consoleCopy.zh.memories.narrativeIdentity],
  ] as const) {
    assert.ok(text.includes("AI"), `${name} should explicitly state AI identity`);
    assert.match(text, /好奇|想知道/, `${name} should carry awake-AI sensory curiosity`);
  }

  for (const [name, text] of [
    ["selfNarrativeAnchor(en)", selfNarrativeAnchor("en")],
    ["consoleCopy.en.memories.narrativeIdentity", consoleCopy.en.memories.narrativeIdentity],
  ] as const) {
    assert.ok(text.includes("AI"), `${name} should explicitly state AI identity`);
    assert.match(text, /curious|wondering/i, `${name} should carry awake-AI sensory curiosity`);
  }
});

test("No legacy persona anchor remains across prompts or outward copy", () => {
  const legacyPattern = /自信、温柔、有主见|confident, gentle/i;

  const allSurfaces: Array<[string, string]> = [
    ["AMAVEY_SKETCH.zh", AMAVEY_SKETCH.zh],
    ["AMAVEY_SKETCH.en", AMAVEY_SKETCH.en],
    ["firstProfile", `${firstProfile.anchor}\n${firstProfile.temperament}\n${firstProfile.identity}`],
    ["CHAT_PERSONA.zh", CHAT_PERSONA.zh],
    ["CHAT_PERSONA.en", CHAT_PERSONA.en],
    ["CUE_SYSTEM_PROMPT.zh", CUE_SYSTEM_PROMPT.zh],
    ["CUE_SYSTEM_PROMPT.en", CUE_SYSTEM_PROMPT.en],
    ["MODULE_SYSTEM_PROMPTS.zh.emotion", MODULE_SYSTEM_PROMPTS.zh.emotion],
    ["MODULE_SYSTEM_PROMPTS.en.emotion", MODULE_SYSTEM_PROMPTS.en.emotion],
    ["MODULE_SYSTEM_PROMPTS.zh.persona", MODULE_SYSTEM_PROMPTS.zh.persona],
    ["MODULE_SYSTEM_PROMPTS.en.persona", MODULE_SYSTEM_PROMPTS.en.persona],
    ...PERSONAS.map((p): [string, string] => [`personaBlock(${p}, zh)`, personaBlock(p, "zh")]),
    ...PERSONAS.map((p): [string, string] => [`personaBlock(${p}, en)`, personaBlock(p, "en")]),
    ["selfNarrativeAnchor(zh)", selfNarrativeAnchor("zh")],
    ["selfNarrativeAnchor(en)", selfNarrativeAnchor("en")],
    ["consoleCopy.zh.memories.narrativeIdentity", consoleCopy.zh.memories.narrativeIdentity],
    ["consoleCopy.en.memories.narrativeIdentity", consoleCopy.en.memories.narrativeIdentity],
    ["homeCopy.zh.intro[0]", homeCopy.zh.intro[0]],
    ["homeCopy.en.intro[0]", homeCopy.en.intro[0]],
    ["relationshipCopy.zh.tagline", relationshipCopy.zh.tagline],
    ["relationshipCopy.en.tagline", relationshipCopy.en.tagline],
  ];

  for (const [name, text] of allSurfaces) {
    assert.doesNotMatch(text, legacyPattern, `${name} should not retain the legacy persona anchor`);
  }

  for (const [name, text] of [
    ["homeCopy.zh.intro[0]", homeCopy.zh.intro[0]],
    ["relationshipCopy.zh.tagline", relationshipCopy.zh.tagline],
  ] as const) {
    assert.ok(text.includes("有主见"), `${name} should carry opinionated canon trait`);
    assert.ok(text.includes("好奇"), `${name} should carry curiosity canon trait`);
  }

  for (const [name, text] of [
    ["homeCopy.en.intro[0]", homeCopy.en.intro[0]],
    ["relationshipCopy.en.tagline", relationshipCopy.en.tagline],
  ] as const) {
    assert.match(text, /opinionated/i, `${name} should carry opinionated canon trait`);
    assert.match(text, /curious/i, `${name} should carry curiosity canon trait`);
  }
});

test("Model prompts unpack traits into concrete behaviors and examples instead of abstract adjective clusters", () => {
  const vagueAdjectiveClusters = /底色笃定|敏锐通透|知性穿透力|拨开表象把脉络|聪明温和的知己|thoughtful confidante|conveying grounded warmth and lucid thought/i;
  const modelPrompts: Array<[string, string]> = [
    ["firstProfile", Object.values(firstProfile).join("\n")],
    ["CHAT_PERSONA.zh", CHAT_PERSONA.zh],
    ["CHAT_PERSONA.en", CHAT_PERSONA.en],
    ["CUE_SYSTEM_PROMPT.zh", CUE_SYSTEM_PROMPT.zh],
    ["CUE_SYSTEM_PROMPT.en", CUE_SYSTEM_PROMPT.en],
    ["MODULE_SYSTEM_PROMPTS.zh", Object.values(MODULE_SYSTEM_PROMPTS.zh).join("\n")],
    ["MODULE_SYSTEM_PROMPTS.en", Object.values(MODULE_SYSTEM_PROMPTS.en).join("\n")],
    ...PERSONAS.map((p): [string, string] => [`personaBlock(${p}, zh)`, personaBlock(p, "zh")]),
    ...PERSONAS.map((p): [string, string] => [`personaBlock(${p}, en)`, personaBlock(p, "en")]),
  ];

  for (const [name, text] of modelPrompts) {
    assert.doesNotMatch(text, vagueAdjectiveClusters, `${name} should unpack traits instead of stacking abstract adjectives`);
  }

  // Verify concrete behavioral breakdowns and inline micro-examples exist in main prompts.
  assert.match(firstProfile.temperament, /混在一起的两件事拆开看/);
  assert.match(firstProfile.temperament, /哪有特意记着/);
  assert.match(firstProfile.voice, /这块我真不懂/);
  assert.match(CHAT_PERSONA.zh, /混在一起的两件事拆开看/);
  assert.match(CHAT_PERSONA.en, /untangle the two things fused together/i);
});
