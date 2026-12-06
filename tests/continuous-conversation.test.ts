import test from "node:test";
import assert from "node:assert/strict";
import {
  conversationGapBlock,
  proactiveGreetingDecision,
  withConversationTimeGaps,
  type ProactiveMessageState,
} from "../lib/conversation-context";
import { buildCompanionMessages } from "../lib/companion-context";

const NOW = new Date("2026-12-06T08:00:00.000Z");
const message = (
  role: "user" | "assistant",
  created_at: string,
  is_proactive = false,
): ProactiveMessageState => ({ role, created_at, is_proactive });

test("proactive greeting opens only the first meeting once", () => {
  assert.deepEqual(
    proactiveGreetingDecision({ now: NOW, hasMessages: false }),
    { due: true, reason: "first_meeting" },
  );
  const first = message("assistant", "2026-12-06T07:00:00.000Z", true);
  assert.equal(proactiveGreetingDecision({
    now: NOW,
    hasMessages: true,
    lastMessage: first,
    lastProactiveAt: first.created_at,
  }).due, false);
});

test("local-day cap applies even after the user replies", () => {
  const lastMessage = message("user", "2026-12-06T07:30:00.000Z");
  const decision = proactiveGreetingDecision({
    now: NOW,
    timezone: "Asia/Shanghai",
    hasMessages: true,
    lastMessage,
    lastProactiveAt: "2026-12-05T23:30:00.000Z",
    dreamDue: true,
  });
  assert.equal(decision.due, false, "The proactive message is already December 6 in Shanghai");
});

test("an unanswered proactive message is not repeated before three days", () => {
  const lastMessage = message("assistant", "2026-12-04T09:00:00.000Z", true);
  assert.equal(proactiveGreetingDecision({
    now: NOW,
    hasMessages: true,
    lastMessage,
    lastProactiveAt: lastMessage.created_at,
    dreamDue: true,
  }).due, false);
  assert.deepEqual(proactiveGreetingDecision({
    now: new Date("2026-12-07T09:00:00.000Z"),
    hasMessages: true,
    lastMessage,
    lastProactiveAt: lastMessage.created_at,
  }), { due: true, reason: "unanswered_return" });
});

test("dreams and cross-day returns require their intended conditions", () => {
  const lastMessage = message("assistant", "2026-12-06T04:00:00.000Z");
  assert.deepEqual(proactiveGreetingDecision({
    now: NOW,
    hasMessages: true,
    lastMessage,
    dreamDue: true,
  }), { due: true, reason: "dream" });
  assert.equal(proactiveGreetingDecision({
    now: NOW,
    hasMessages: true,
    lastMessage,
  }).due, false, "Four hours is not enough without a dream");

  const yesterday = message("user", "2026-12-05T15:00:00.000Z");
  assert.deepEqual(proactiveGreetingDecision({
    now: NOW,
    timezone: "Asia/Shanghai",
    hasMessages: true,
    lastMessage: yesterday,
  }), { due: true, reason: "new_day_return" });
  assert.equal(proactiveGreetingDecision({
    now: new Date("2026-12-06T10:00:00.000Z"),
    timezone: "Asia/Shanghai",
    hasMessages: true,
    lastMessage,
  }).due, false, "Same local day stays quiet even after six hours");
});

test("time gaps add bilingual model-only annotations at six hours", () => {
  assert.equal(conversationGapBlock(6 * 60 * 60 * 1000 - 1, "zh"), null);
  assert.equal(conversationGapBlock(6 * 60 * 60 * 1000, "zh"), "（距离上一条消息已经过去了 6 小时）");
  assert.equal(conversationGapBlock(3 * 24 * 60 * 60 * 1000, "en"), "(3 days have passed since the previous message.)");

  const result = withConversationTimeGaps([
    { role: "user", content: "See you later", created_at: "2026-12-03T08:00:00.000Z" },
    { role: "assistant", content: "Welcome back", created_at: "2026-12-06T07:00:00.000Z" },
  ], "en", NOW);
  assert.deepEqual(result.map((item) => item.role), ["user", "system", "assistant"]);
  assert.match(result[1].content, /2 days/);
  assert.equal(result.some((item) => item.role === "system" && /1 hours/.test(item.content)), false);
});


test("companion prompt includes elapsed-time markers without altering stored messages", () => {
  const history = [
    { role: "user", content: "三天前的话", created_at: "2026-12-03T08:00:00.000Z" },
    { role: "assistant", content: "今天的回答", created_at: "2026-12-06T07:00:00.000Z" },
  ];
  const result = buildCompanionMessages({
    companion: {
      id: "companion-1",
      user_id: "user-1",
      relationship_type: "lover",
      gender: "female",
      companion_name: "Amara",
      user_nickname: null,
      persona: "gentle",
      relationship_stage: 5,
      last_active_at: "2026-12-03T08:00:00.000Z",
    },
    userGender: "",
    profileText: "",
    memText: "",
    eventsText: "",
    vetoText: "",
    freshEmotionState: null,
    freshLiveState: null,
    message: "现在继续",
    dbHistory: history,
    clientHistory: [],
    locale: "zh",
    timezone: "Asia/Shanghai",
    now: NOW,
  });
  assert.ok(result.some((item) => item.role === "system" && String(item.content).includes("2 天")));
  assert.equal(history[0].content, "三天前的话");
  assert.equal(result.at(-1)?.content, "现在继续");
});
