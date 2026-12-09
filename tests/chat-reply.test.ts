import test from "node:test";
import assert from "node:assert/strict";
import {
  formatCompanionReply,
  isNearDuplicateReply,
  joinBubblesIntoOne,
  normalizeChatReply,
  replyBubbleDelay,
  resolveTurnMaxBubbles,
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

test("joinBubblesIntoOne merges bubbles cleanly across Chinese and English", () => {
  assert.equal(
    joinBubblesIntoOne(["刚忙完手头一点事。", "你午饭吃了没？"], "zh"),
    "刚忙完手头一点事。你午饭吃了没？",
  );
  assert.equal(
    joinBubblesIntoOne(["早", "昨晚梦到你了。"], "zh"),
    "早，昨晚梦到你了。",
  );
  assert.equal(
    joinBubblesIntoOne(["I just wrapped up.", "Did you get lunch yet?"], "en"),
    "I just wrapped up. Did you get lunch yet?",
  );
});

test("resolveTurnMaxBubbles enforces single bubble on quiet, single rhythm, distress, ephemeral, filler, and anti-streak", () => {
  assert.equal(resolveTurnMaxBubbles({ persona: "quiet" }), 1);
  assert.equal(resolveTurnMaxBubbles({ persona: "gentle", bubbleSplit: "single" }), 1);
  assert.equal(resolveTurnMaxBubbles({ persona: "playful", distressMode: true }), 1);
  assert.equal(resolveTurnMaxBubbles({ persona: "playful", ephemeralMode: true }), 1);
  assert.equal(resolveTurnMaxBubbles({ persona: "playful", isPureFiller: true }), 1);
  assert.equal(
    resolveTurnMaxBubbles({
      persona: "gentle",
      previousAssistantReply: "哈哈\n\n这也有点太巧了吧。",
    }),
    1,
  );
  assert.equal(
    resolveTurnMaxBubbles({
      persona: "gentle",
      previousAssistantReply: "刚才那条是一整句。",
    }),
    2,
  );
});

test("formatCompanionReply collapses disconnected two-paragraph outputs while keeping genuine micro-reactions", () => {
  // Two full Chinese sentences / abrupt "对了..." pivot collapse into one smooth bubble even when maxBubbles is 2.
  assert.equal(
    formatCompanionReply(
      "刚忙完手头一点事，正捧着杯热的东西坐一会儿。\n\n对了，你午饭吃了没？昨晚说有点累，今天感觉好些了吗？",
      { locale: "zh", maxBubbles: 2, persona: "gentle" },
    ),
    "刚忙完手头一点事，正捧着杯热的东西坐一会儿。对了，你午饭吃了没？昨晚说有点累，今天感觉好些了吗？",
  );

  // Two full Chinese sentences with internal clause break collapse cleanly.
  assert.equal(
    formatCompanionReply(
      "嗯，那就快去，别饿着。\n\n我这边也准备弄点吃的，还没想好吃什么。",
      { locale: "zh", maxBubbles: 2, persona: "gentle" },
    ),
    "嗯，那就快去，别饿着。我这边也准备弄点吃的，还没想好吃什么。",
  );

  // Genuine short micro-reaction + direct follow-up is preserved when allowed.
  assert.equal(
    formatCompanionReply(
      "哈哈真的假的！\n\n那你当时岂不是直接笑场了？",
      { locale: "zh", maxBubbles: 2, persona: "playful" },
    ),
    "哈哈真的假的！\n\n那你当时岂不是直接笑场了？",
  );

  // Even a genuine short micro-reaction collapses when maxBubbles is 1 (e.g., anti-streak or greeting) or quiet persona.
  assert.equal(
    formatCompanionReply(
      "哈哈真的假的！\n\n那你当时岂不是直接笑场了？",
      { locale: "zh", maxBubbles: 1, persona: "playful" },
    ),
    "哈哈真的假的！那你当时岂不是直接笑场了？",
  );
  assert.equal(
    formatCompanionReply(
      "Wait what??\n\nYou actually pulled that off on the first try?",
      { locale: "en", maxBubbles: 2, persona: "playful" },
    ),
    "Wait what??\n\nYou actually pulled that off on the first try?",
  );
  assert.equal(
    formatCompanionReply(
      "I just finished a few things.\n\nBy the way, did you end up eating lunch?",
      { locale: "en", maxBubbles: 2, persona: "gentle" },
    ),
    "I just finished a few things. By the way, did you end up eating lunch?",
  );
});
