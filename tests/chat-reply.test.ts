import test from "node:test";
import assert from "node:assert/strict";
import {
  isNearDuplicateReply,
  normalizeChatReply,
  replyBubbleDelay,
  splitChatReply,
} from "../lib/chat-reply";

test("chat replies split on blank lines and discard empty bubbles", () => {
  assert.deepEqual(
    splitChatReply("  第一条。  \n\n\r\n 第二条。\n\n\n\n第三条。  "),
    ["第一条。", "第二条。", "第三条。"],
  );
  assert.deepEqual(splitChatReply("\n\n \n\n"), []);
});

test("reply normalization caps bubbles by merging the overflow into the last one", () => {
  const normalized = normalizeChatReply("一\n\n二\n\n三\n\n四");
  assert.equal(normalized, "一\n\n二\n\n三\n四");
  assert.deepEqual(splitChatReply(normalized), ["一", "二", "三\n四"]);
  assert.equal(normalizeChatReply("早\n\n昨晚梦到你了\n\n想听听你的事", 2), "早\n\n昨晚梦到你了\n想听听你的事");
});

test("near-identical bubbles are removed without merging meaningful number changes", () => {
  assert.equal(normalizeChatReply("我在这儿呢！\n\n我在这儿呢。\n\n接着说。"), "我在这儿呢！\n\n接着说。");
  assert.equal(isNearDuplicateReply("我买了三本书", "我买了三本书。"), true);
  assert.equal(isNearDuplicateReply("我买了三本书", "我买了四本书"), false);
  assert.equal(normalizeChatReply("我买了三本书\n\n我买了四本书"), "我买了三本书\n\n我买了四本书");
});

test("whole-reply repetition is available for the single regeneration guard", () => {
  assert.equal(isNearDuplicateReply("你回来啦，这会儿感觉怎么样？", "你回来啦，这会儿感觉怎么样？"), true);
  assert.equal(isNearDuplicateReply("你回来啦，这会儿感觉怎么样？", "刚才那件事后来怎么样了？"), false);
});

test("inter-bubble pauses stay within the intended 0.6–1.5 second range", () => {
  assert.equal(replyBubbleDelay(""), 600);
  assert.equal(replyBubbleDelay("短"), 624);
  assert.equal(replyBubbleDelay("很长的消息".repeat(30)), 1500);
});
