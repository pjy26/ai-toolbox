import test from "node:test";
import assert from "node:assert/strict";
import {
  initialSuggestionLatch,
  lastNonEmptyAssistantIsQuestion,
  normalizeChatSuggestions,
  suggestionLatchReducer,
  visibleChatSuggestions,
} from "../lib/chat-suggestions-view";

const suggestions = [
  { id: "dream", text: "聊聊这个梦", dream_id: "dream-1" },
  { id: "letter", text: "继续那封信", letter_id: "letter-1" },
];

test("only an unanswered latest assistant question suppresses suggestions", () => {
  assert.equal(lastNonEmptyAssistantIsQuestion([{ role: "assistant", content: "How are you?  \n" }]), true);
  assert.equal(lastNonEmptyAssistantIsQuestion([{ role: "assistant", content: "你还好吗？" }]), true);
  assert.equal(lastNonEmptyAssistantIsQuestion([{ role: "assistant", content: "I'm here." }]), false);
  assert.equal(lastNonEmptyAssistantIsQuestion([
    { role: "assistant", content: "Earlier?" },
    { role: "assistant", content: "   " },
  ]), true);
  assert.equal(lastNonEmptyAssistantIsQuestion([
    { role: "assistant", content: "How are you?" },
    { role: "user", content: "Much better today." },
  ]), false);
});

test("input and sending latch suggestions off without a reset path", () => {
  const afterInput = suggestionLatchReducer(initialSuggestionLatch, { type: "input" });
  assert.deepEqual(afterInput, { latched: true });
  assert.equal(suggestionLatchReducer(afterInput, { type: "send" }), afterInput);
  assert.deepEqual(suggestionLatchReducer(initialSuggestionLatch, { type: "send" }), { latched: true });
});

test("visibility also respects greetings and assistant questions", () => {
  assert.equal(visibleChatSuggestions({
    greetingPresent: false,
    latched: false,
    messages: [],
    suggestions,
  }).length, 2);
  assert.deepEqual(visibleChatSuggestions({
    greetingPresent: true,
    latched: false,
    messages: [],
    suggestions,
  }), []);
  assert.deepEqual(visibleChatSuggestions({
    greetingPresent: false,
    latched: false,
    messages: [{ role: "assistant", content: "Ready?" }],
    suggestions,
  }), []);
  assert.deepEqual(visibleChatSuggestions({
    greetingPresent: false,
    latched: true,
    messages: [],
    suggestions,
  }), []);
});

test("suggestions are trimmed, ID-deduplicated, capped at three and retain references", () => {
  const normalized = normalizeChatSuggestions([
    { id: " one ", text: " First ", dream_id: "dream-1" },
    { id: "one", text: "duplicate" },
    { id: "blank", text: "  " },
    { id: "two", text: "Second", letter_id: "letter-1" },
    { id: "three", text: "Third" },
    { id: "four", text: "Fourth" },
  ]);
  assert.deepEqual(normalized.map((item) => item.id), ["one", "two", "three"]);
  assert.equal(normalized[0].text, "First");
  assert.equal(normalized[0].dream_id, "dream-1");
  assert.equal(normalized[1].letter_id, "letter-1");
});
