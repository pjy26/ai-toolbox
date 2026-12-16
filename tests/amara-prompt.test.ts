import assert from "node:assert/strict";
import test from "node:test";
import { buildCompanionMessages, HISTORY_TURNS } from "../lib/companion-context";
import { buildIndependentSafetyGuardPrompt } from "../lib/safety-policy";
import { readChatInput } from "../lib/chat-input";
import { generateCompanionText } from "../lib/companion-model";

test("Ordinary chat has only the safety boundary and verbatim messages", async () => {
  for (const locale of ["zh", "en"] as const) {
    const safety = buildIndependentSafetyGuardPrompt(locale);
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
      assert.deepEqual(messages, [{ role: "system", content: safety }, { role: "user", content: message }]);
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
