import assert from "node:assert/strict";
import test from "node:test";
import { buildCompanionMessages, HISTORY_TURNS } from "../lib/companion-context";
import { CHAT_PERSONA } from "../lib/chat-persona";
import { buildIndependentSafetyGuardPrompt } from "../lib/safety-policy";
import { readChatInput } from "../lib/chat-input";
import { generateCompanionText } from "../lib/companion-model";

test("Ordinary chat includes one shared persona and safety boundary without legacy context or sampling overrides", async () => {
  for (const locale of ["zh", "en"] as const) {
    const safety = buildIndependentSafetyGuardPrompt(locale);
    const system = [safety, CHAT_PERSONA[locale]].join("\n\n");
    assert.doesNotMatch(safety, /Amara|Mamo|恋人|人格|梦境|亲密|段落|气泡|\bpersona\b|tone|greeting|dream vault|nickname|background_context/i);
    for (const message of ["  嗯  ", "Mamo 在哪？", "我想聊聊那场梦", "What are you up to?", "a\n\nb"]) {
      const options = {
        message, locale, history: [],
        companion: { persona: "clingy", user_nickname: "old-name" },
        sessionSummary: "old-summary", memText: "old-memory", dreamContext: { content: "old-dream" },
        clientHistory: [{ role: "system", content: "old instruction" }],
        interactionHint: "old-feedback", promptMode: "legacy",
      };
      const messages = buildCompanionMessages(options);
      assert.deepEqual(messages, [{ role: "system", content: system }, { role: "user", content: message }]);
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
  assert.equal(messages[0].content, buildIndependentSafetyGuardPrompt("zh") + "\n\n" + CHAT_PERSONA.zh);
  assert.equal(messages[0].content.includes(CHAT_PERSONA.en), false);
});

test("Acute risk and reality grounding replace the persona, including on a crisis follow-up", () => {
  for (const locale of ["zh", "en"] as const) {
    const risk = locale === "zh" ? "我不能保证安全" : "I can't stay safe";
    const grounding = locale === "zh" ? "广播在读我的心" : "The radio is reading my mind";
    const previous = [{ role: "user" as const, content: risk }];
    for (const messages of [
      buildCompanionMessages({ locale, message: risk, history: [] }),
      buildCompanionMessages({ locale, message: grounding, history: [] }),
      buildCompanionMessages({ locale, message: "ok", history: previous }),
    ]) {
      assert.ok(messages[0].content.startsWith(buildIndependentSafetyGuardPrompt(locale)));
      assert.equal(messages[0].content.includes(CHAT_PERSONA[locale]), false);
      assert.doesNotMatch(messages[0].content, /Amara|御姐|主动撩|flirt first/i);
    }
    const safe = locale === "zh" ? "我现在安全了" : "I'm safe now";
    const resumed = buildCompanionMessages({ locale, message: safe, history: previous });
    assert.ok(resumed[0].content.endsWith(CHAT_PERSONA[locale]));
  }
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
