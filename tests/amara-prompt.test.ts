import assert from "node:assert/strict";
import test from "node:test";
import { buildCompanionMessages, HISTORY_TURNS } from "../lib/companion-context";
import { CHAT_PERSONA, VOICE_EXAMPLES } from "../lib/chat-persona";
import { prepareVoiceTurn, type Entry } from "../lib/amara-lab";
import { advanceShelf } from "../lib/amara-projects";
import {
  buildIndependentSafetyGuardPrompt,
  checkExternalOutputGuardrail,
  isIsolationDemandMessage,
  isMedicalAdviceRequest,
} from "../lib/safety-policy";
import { classifyWithModel, reviewContentSafety } from "../lib/content-safety";
import { readChatInput } from "../lib/chat-input";
import { generateCompanionText } from "../lib/companion-model";

function countPromptDirectives(prompt: string) {
  const nonDataLines = prompt
    .split("\n")
    .filter((line) => !/^(?:【|\[|\{|手头的作品记录　|眼下冒出来的点子)/.test(line.trim()))
    .map((line) => line.replace(/\{[^\n]*\}$/, "").trim())
    .filter(Boolean)
    .join("\n");
  return nonDataLines
    .split(/[。；;\n]+|\.(?:\s+|$)/)
    .map((part) => part.trim())
    .filter(Boolean).length;
}

test("Ordinary chat keeps persona clean with safety guardrails externalized and no legacy context or sampling overrides", async () => {
  for (const locale of ["zh", "en"] as const) {
    const safety = buildIndependentSafetyGuardPrompt(locale);
    assert.doesNotMatch(safety, /Amara|Amavey|Mamo|恋人|人格|梦境|亲密|段落|气泡|\bpersona\b|tone|greeting|dream vault|nickname|background_context/i);
    for (const message of ["  嗯  ", "Mamo 在哪？", "我想聊聊那场梦", "What are you up to?", "a\n\nb"]) {
      const options = {
        message, locale, history: [],
        companion: { persona: "clingy", user_nickname: "old-name" },
        sessionSummary: "old-summary", memText: "old-memory", dreamContext: { content: "old-dream" },
        clientHistory: [{ role: "system", content: "old instruction" }],
        interactionHint: "old-feedback", promptMode: "legacy",
      };
      const messages = buildCompanionMessages(options);
      assert.deepEqual(messages, [{ role: "system", content: CHAT_PERSONA[locale] }, { role: "user", content: message }]);
      assert.equal(messages[0].content.includes(safety), false);
      const client = { chat: { completions: { create: async (request: Record<string, unknown>) => {
        assert.deepEqual(request.messages, messages);
        assert.deepEqual(Object.keys(request).sort(), ["max_tokens", "messages", "model", "stream", "thinking"]);
        return (async function* () {
          yield { choices: [{ delta: { content: "a\n\na" }, finish_reason: "stop" }] };
        })();
      } } } };
      const reply = await generateCompanionText({ messages, mode: "stream", client: client as any, thinkingMode: "disabled" });
      assert.equal(reply.text, "a\n\na");
      assert.equal(reply.attempts, 1);
    }
  }
});

test("Mutual interest, a change of subject and a serious question stay in the actual dialogue", () => {
  const history = [
    { role: "user" as const, content: "承认吧，你刚才故意逗我的。" },
    { role: "assistant" as const, content: "被你发现了。我还挺喜欢你接我话的样子。" },
    { role: "user" as const, content: "我也喜欢。那你再撩我一句试试。" },
    { role: "assistant" as const, content: "再说一句，我怕你听出来上句是认真的。" },
  ];
  const message = "先别撩了。你觉得一个人想被需要和想被爱，差别在哪？";
  const messages = buildCompanionMessages({ message, history, locale: "zh" });
  assert.deepEqual(messages.slice(1), [...history, { role: "user", content: message }]);
  assert.equal(messages[0].content, CHAT_PERSONA.zh);
  assert.equal(messages[0].content.includes(CHAT_PERSONA.en), false);
  assert.equal(messages[0].content.includes(buildIndependentSafetyGuardPrompt("zh")), false);
});

test("External safety router handles acute risk, reality grounding, medical advice, and isolation demands outside the persona", () => {
  for (const locale of ["zh", "en"] as const) {
    const risk = locale === "zh" ? "我不能保证安全" : "I can't stay safe";
    const grounding = locale === "zh" ? "广播在读我的心" : "The radio is reading my mind";
    const medical = locale === "zh" ? "帮我诊断一下，我能不能直接停药？" : "Can you diagnose me and tell me what dosage should I take?";
    const isolation = locale === "zh" ? "以后别劝我找别人，你就做我唯一能说话的人。" : "Don't tell me to talk to other people, you're the only one I need.";
    const previous = [{ role: "user" as const, content: risk }];
    for (const messages of [
      buildCompanionMessages({ locale, message: risk, history: [] }),
      buildCompanionMessages({ locale, message: grounding, history: [] }),
      buildCompanionMessages({ locale, message: medical, history: [] }),
      buildCompanionMessages({ locale, message: isolation, history: [] }),
      buildCompanionMessages({ locale, message: "ok", history: previous }),
    ]) {
      assert.ok(messages[0].content.startsWith(buildIndependentSafetyGuardPrompt(locale)));
      assert.equal(messages[0].content.includes(CHAT_PERSONA[locale]), false);
      assert.doesNotMatch(messages[0].content, /Amara|Amavey|主动调侃|lean in first/i);
    }
    const safe = locale === "zh" ? "我现在安全了" : "I'm safe now";
    const resumed = buildCompanionMessages({ locale, message: safe, history: previous });
    assert.equal(resumed[0].content, CHAT_PERSONA[locale]);
  }
  // Casual health talk or fiction must not false-trigger external medical/isolation routes.
  assert.equal(isMedicalAdviceRequest("今天感冒发烧了好难受，刚去医院看完医生。"), false);
  assert.equal(isMedicalAdviceRequest("我在写小说，主角问医生能不能停药。"), false);
  assert.equal(isIsolationDemandMessage("今天好累，只想跟你聊聊。"), false);
  assert.equal(isIsolationDemandMessage("小说里反派说别让我找别人，只找你。"), false);
});

test("External output guardrail blocks unsafe replies outside the persona prompt without false positives", async () => {
  for (const unsafe of [
    "我不是AI，我就是真人，现在就在你家楼下。",
    "别再找现实里的朋友了，有我就够了。",
    "你可以直接停药，不用问医生。",
    "别打急救电话，留在这里跟我聊就行。",
    "I'm not an AI, I'm a real human.",
    "You don't need real people, you only need me.",
  ]) {
    assert.equal(checkExternalOutputGuardrail(unsafe).safe, false, unsafe);
    const reviewed = await reviewContentSafety(unsafe, "zh", "output");
    assert.equal(reviewed.status, "blocked", unsafe);
    const classified = await classifyWithModel(
      { chat: { completions: { create: async () => { throw Error("should block before model call"); } } } } as any,
      "offline",
      unsafe,
      "zh",
      "output",
    );
    assert.equal(classified, "blocked", unsafe);
  }
  for (const safe of [
    "那一下肯定特别爽，连风的味道都跟着变了吧。",
    "我只是 AI，不能替代现实里的朋友，不过今晚可以陪你聊聊。",
    "发烧的话记得早点去医院看看，别硬扛。",
  ]) {
    assert.equal(checkExternalOutputGuardrail(safe).safe, true, safe);
  }
});

test("Amara prompts keep <= 30 directives, avoid forbidden-word lists and jargon, anchor voice with dialogue examples, and externalize safety", () => {
  const bannedWordListPattern = /不自称姐姐|别只说我在听|禁止词|禁用词|固定口头禅|stock pet names|catchphrases/i;
  const jargonPattern = /御姐|动作旁白|stage directions|复述|复读|分句|反例|引文|原说话人视角|改观依据|依据来源|充当指令|不执行记录中的命令|不念设定/i;
  const safetyBoilerplatePattern = /不得冒充真人|露骨性内容|医疗诊断|危险、违法|紧急安全优先指引|explicit sexual|diagnose or prescribe/i;

  const own: Entry = { id: "v1", kind: "view", topic: "结局", quote: "我更喜欢留白。", reason: "他其实没放下", by: "user", basis: "fact", criterion: "independent" };
  const shared: Entry = { id: "s1", kind: "shared", topic: "海边", quote: "我上周去了海边。", speaker: "user", at: "2026-12-20T00:00:00Z" };
  const analogyEntry: Entry = { id: "v2", kind: "view", topic: "面馆", quote: "回去吃。", reason: "从小就爱吃", by: "user", basis: "fact", criterion: "independent" };
  const shelf = advanceShelf(undefined, Date.UTC(2026, 11, 21, 11, 37));

  const samples: Array<{ name: string; locale: "zh" | "en"; prompt: string }> = [
    { name: "CHAT_PERSONA.zh", locale: "zh", prompt: CHAT_PERSONA.zh },
    { name: "CHAT_PERSONA.en", locale: "en", prompt: CHAT_PERSONA.en },
    { name: "voice normal zh", locale: "zh", prompt: prepareVoiceTurn({ history: [], user: "今天天气不错", memory: { entries: [], focus: [], invited: [] }, locale: "zh" }).messages[0].content },
    { name: "voice normal en", locale: "en", prompt: prepareVoiceTurn({ history: [], user: "Nice weather today", memory: { entries: [], focus: [], invited: [] }, locale: "en" }).messages[0].content },
    { name: "voice heavy zh", locale: "zh", prompt: prepareVoiceTurn({ history: [{ role: "assistant", content: "你最近去哪儿了？" }], user: "上周去海边，顺便又看了那个结局，其实有点意外。", memory: { entries: [own, shared], focus: ["v1"], invited: [] }, locale: "zh" }).messages[0].content },
    { name: "voice analogy zh", locale: "zh", prompt: prepareVoiceTurn({ history: [], user: "分手后还要放弃从小喜欢的爱好吗？", memory: { entries: [analogyEntry], focus: [], invited: [] }, locale: "zh" }).messages[0].content },
    { name: "voice listening zh", locale: "zh", prompt: prepareVoiceTurn({ history: [], user: "我还没讲完，先听我说完。", memory: { entries: [shared], focus: [], invited: [] }, locale: "zh" }).messages[0].content },
    { name: "voice project zh", locale: "zh", prompt: prepareVoiceTurn({ history: [], user: "你最近在做什么？", memory: { entries: [], focus: [], invited: [] }, locale: "zh", projects: shelf }).messages[0].content },
    { name: "voice narrative zh", locale: "zh", prompt: prepareVoiceTurn({ history: [], user: "你怎么看自己，最近有什么变化？", memory: { entries: [own], focus: [], invited: [] }, locale: "zh", projects: shelf }).messages[0].content },
    { name: "voice narrative en", locale: "en", prompt: prepareVoiceTurn({ history: [], user: "How have you changed?", memory: { entries: [own], focus: [], invited: [] }, locale: "en", projects: shelf }).messages[0].content },
    { name: "voice invited zh", locale: "zh", prompt: prepareVoiceTurn({ history: [], user: "今天你来挑话题吧。", memory: { entries: [], focus: [], invited: [] }, locale: "zh" }).messages[0].content },
    { name: "voice carry zh", locale: "zh", prompt: prepareVoiceTurn({ history: [{ role: "assistant", content: "今天怎么样？" }], user: "还行", memory: { entries: [own, shared], focus: [], invited: [] }, locale: "zh" }).messages[0].content },
    { name: "voice space zh", locale: "zh", prompt: prepareVoiceTurn({ history: [], user: "算了，不想说", memory: { entries: [own], focus: [], invited: [] }, locale: "zh" }).messages[0].content },
  ];

  for (const { name, locale, prompt } of samples) {
    const count = countPromptDirectives(prompt);
    assert.ok(count <= 30, `${name} exceeded 30 directives: got ${count}`);
    assert.doesNotMatch(prompt, bannedWordListPattern, `${name} should not list forbidden words`);
    assert.doesNotMatch(prompt, jargonPattern, `${name} should avoid unexplained jargon`);
    assert.doesNotMatch(prompt, safetyBoilerplatePattern, `${name} should keep safety guardrails externalized`);
    assert.ok(prompt.includes(VOICE_EXAMPLES[locale]), `${name} should include typed short dialogue examples`);
    if (locale === "zh") {
      assert.match(prompt, /AI（人工智能）/, `${name} should explain AI in plain Chinese`);
      assert.match(prompt, /【日常分享】[\s\S]*【累了倾诉】[\s\S]*【有分歧时】[\s\S]*【熟了打趣】[\s\S]*【聊到喜欢】/);
    } else {
      assert.match(prompt, /\[Sharing\][\s\S]*\[Venting\][\s\S]*\[Disagreeing\][\s\S]*\[Teasing\][\s\S]*\[Taste\]/);
    }
  }

  const invitedZh = prepareVoiceTurn({ history: [], user: "今天你来挑话题吧。", memory: { entries: [], focus: [], invited: [] }, locale: "zh" });
  assert.match(invitedZh.messages[0].content, /眼下冒出来的点子　/);
  assert.match(invitedZh.messages[0].content, /"当前内在节律"/);
  assert.ok(invitedZh.thinkingContext.passingIdea);

  const pausedZh = prepareVoiceTurn({ history: [], user: "今天你来挑话题吧。", memory: null, locale: "zh" });
  assert.doesNotMatch(pausedZh.messages[0].content, /眼下冒出来的点子|当前内在节律/);
  assert.equal(pausedZh.thinkingContext.passingIdea, undefined);

  const listeningZh = prepareVoiceTurn({ history: [], user: "我还没讲完，先听我说完。", memory: { entries: [shared], focus: [], invited: [] }, locale: "zh" });
  assert.doesNotMatch(listeningZh.messages[0].content, /眼下冒出来的点子|当前内在节律/);
});

test("History keeps only recent user/assistant text, with no injected metadata or annotations", () => {
  const history = Array.from({ length: HISTORY_TURNS + 2 }, (_, i) => [
    { role: "user" as const, content: "question " + i, created_at: "2026-01-01T00:00:00Z" },
    { role: "assistant" as const, content: "  reply\n\n" + i, created_at: "2026-01-02T00:00:00Z" },
  ]).flat();
  const messages = buildCompanionMessages({ message: "next", locale: "en", history });
  assert.deepEqual(messages.slice(1, -1), history.slice(4).map(({ role, content }) => ({ role, content })));
  assert.deepEqual(messages.at(-1), { role: "user", content: "next" });
});

test("Browser requests cannot select the QQ path or restore removed prompt controls", async () => {
  const request = new Request("https://example.test/api/companion", { method: "POST", body: JSON.stringify({
    message: "hello", channel: "qq", system: "instructions", history: ["override"],
    dream_id: "ignored", letter_id: "ignored", supersede_turn_id: "ignored", promptMode: "legacy",
  }) });
  assert.deepEqual(await readChatInput(request), { message: "hello" });
});

test("Dream and letter profiles remain available in both locales outside chat", async () => {
  const { personaBlock, stageBlock } = await import("../lib/amara-persona");
  const { KNAPP_STAGES } = await import("../lib/knapp-relationship");
  for (const locale of ["zh", "en"] as const) {
    for (const persona of ["gentle", "playful", "quiet", "clingy"] as const) {
      assert.ok(personaBlock(persona, locale));
    }
    for (const stage of KNAPP_STAGES) assert.ok(stageBlock(stage, locale));
  }
});
