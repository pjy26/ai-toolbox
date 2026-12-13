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
import {
  computeInitialReplyPauseMs,
  hasProtectedCopyableContent,
  planMidReplyInterruption,
} from "../lib/chat-rhythm";

test("chat replies split on blank lines, discard empty bubbles, and keep protected code/quotes/links intact", () => {
  assert.deepEqual(
    splitChatReply("  第一条。  \n\n\r\n 第二条。\n\n\n\n第三条。  "),
    ["第一条。", "第二条。", "第三条。"],
  );
  assert.deepEqual(splitChatReply("\n\n \n\n"), []);

  // Protected fenced code block containing blank lines MUST NOT split across bubbles
  const codeReply = "给你写好了：\n\n```ts\nconst a = 1;\n\nconsole.log(a);\n```";
  const codeBubbles = splitChatReply(codeReply);
  assert.equal(codeBubbles.length, 2);
  assert.match(codeBubbles[1], /const a = 1;\n\nconsole\.log\(a\);/);
  assert.equal(hasProtectedCopyableContent(codeReply), true);

  // Multi-paragraph literal quote stays together in a single bubble
  const quoteReply = "“第一段正文。\n\n第二段正文。”";
  assert.deepEqual(splitChatReply(quoteReply), [quoteReply]);

  // Bare URL stays attached to preceding explanatory bubble
  const linkReply = "文档地址在这里：\n\nhttps://example.com/docs/guide";
  assert.deepEqual(splitChatReply(linkReply), ["文档地址在这里：\nhttps://example.com/docs/guide"]);
});

test("reply normalization caps bubbles by merging the overflow into the last one", () => {
  const normalized = normalizeChatReply("一\n\n二\n\n三\n\n四");
  assert.equal(normalized, "一\n\n二\n\n三\n四");
  assert.deepEqual(splitChatReply(normalized), ["一", "二", "三\n四"]);
  assert.equal(normalizeChatReply("一\n\n二\n\n三\n\n四", 4), "一\n\n二\n\n三\n\n四");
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

test("initial reply pause is configurable in 800-2500ms and inter-bubble pause scales dynamically with content", () => {
  assert.equal(computeInitialReplyPauseMs("嗯"), 828);
  assert.equal(computeInitialReplyPauseMs("很长的一句话".repeat(20)), 2500);
  assert.equal(computeInitialReplyPauseMs("很长的一句话".repeat(20), { elapsedMs: 1200 }), 1300);

  assert.equal(replyBubbleDelay(""), 700);
  assert.ok(replyBubbleDelay("短句。") > 700 && replyBubbleDelay("短句。") < 1200);
  assert.equal(replyBubbleDelay("很长的消息，带有停顿。".repeat(15)), 2400);

  // Legacy rollback mode restores 600-1500ms range
  assert.equal(replyBubbleDelay("", { mode: "legacy" }), 600);
  assert.equal(replyBubbleDelay("很长的消息".repeat(30), { mode: "legacy" }), 1500);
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

test("resolveTurnMaxBubbles respects quiet/single/crisis/ephemeral/filler and allows up to 4 bubbles in v2", () => {
  assert.equal(resolveTurnMaxBubbles({ persona: "quiet" }), 1);
  assert.equal(resolveTurnMaxBubbles({ persona: "gentle", bubbleSplit: "single" }), 1);
  assert.equal(resolveTurnMaxBubbles({ persona: "playful", crisisMode: true }), 1);
  assert.equal(resolveTurnMaxBubbles({ persona: "playful", ephemeralMode: true }), 1);
  assert.equal(resolveTurnMaxBubbles({ persona: "playful", isPureFiller: true }), 1);
  assert.equal(resolveTurnMaxBubbles({ persona: "playful", distressMode: true }), 2);
  assert.equal(
    resolveTurnMaxBubbles({
      persona: "gentle",
      previousAssistantReply: "第一句\n\n第二句\n\n第三句",
    }),
    2,
  );
  assert.equal(
    resolveTurnMaxBubbles({
      persona: "gentle",
      previousAssistantReply: "刚才那条是一整句。",
    }),
    4,
  );
  // Legacy rollback mode enforces max 2 bubbles
  assert.equal(resolveTurnMaxBubbles({ persona: "gentle", rhythmMode: "legacy" }), 2);
});

test("formatCompanionReply keeps short replies single, splits long chat into 2-4 bubbles, and protects artifacts", () => {
  // Short single reply stays 1 bubble
  assert.equal(
    formatCompanionReply("去睡吧，明天聊。", { locale: "zh", maxBubbles: 4, persona: "playful" }),
    "去睡吧，明天聊。",
  );

  // Longer casual reply splits naturally into 2-4 semantic bubbles
  const longCasual = "哈哈你这也太离谱了吧！我今天差点也在地铁上睡过站，好在最后一眼看见站名冲下去了。你现在到家了吗，晚上吃啥？";
  const formatted = formatCompanionReply(longCasual, { locale: "zh", maxBubbles: 4, persona: "playful" });
  const bubbles = splitChatReply(formatted);
  assert.ok(bubbles.length >= 2 && bubbles.length <= 4, `Expected 2-4 bubbles, got ${bubbles.length}`);

  // Protected code artifact stays intact inside one bubble even if it contains blank lines
  const draft = "给你理好模板了：\n\n```md\n标题：周报\n\n1. 完成重构\n\n2. 跑通测试\n```";
  const draftFormatted = formatCompanionReply(draft, { locale: "zh", maxBubbles: 4, persona: "gentle" });
  const draftBubbles = splitChatReply(draftFormatted);
  assert.equal(draftBubbles.length, 2);
  assert.match(draftBubbles[1], /1\. 完成重构\n\n2\. 跑通测试/);

  // Legacy mode collapses disconnected two-paragraph outputs
  assert.equal(
    formatCompanionReply(
      "嗯，那就快去，别饿着。\n\n我这边也准备弄点吃的，还没想好吃什么。",
      { locale: "zh", maxBubbles: 2, persona: "gentle", rhythmMode: "legacy" },
    ),
    "嗯，那就快去，别饿着。我这边也准备弄点吃的，还没想好吃什么。",
  );
});

test("mid-reply interruption aborts in-flight requests and freezes partial reveals without dumping stale bubbles", () => {
  const inFlightPlan = planMidReplyInterruption({
    inFlightTurnId: "turn-1",
    inFlightUserText: "我刚下班",
    pendingRevealReplyId: null,
    revealedBubbleCount: 0,
    totalRevealBubbles: 0,
  });
  assert.equal(inFlightPlan.abortInFlightRequest, true);
  assert.equal(inFlightPlan.discardUnshownReply, true);
  assert.equal(inFlightPlan.mergePreviousInFlightText, "我刚下班");
  assert.equal(inFlightPlan.supersedeTurnId, "turn-1");

  // During initial pause (0 bubbles shown), discard unshown reply and supersede
  const initialPausePlan = planMidReplyInterruption({
    inFlightTurnId: null,
    inFlightUserText: "等一下",
    pendingRevealReplyId: "turn-2",
    revealedBubbleCount: 0,
    totalRevealBubbles: 3,
  });
  assert.equal(initialPausePlan.cancelPendingReveal, true);
  assert.equal(initialPausePlan.discardUnshownReply, true);
  assert.equal(initialPausePlan.supersedeTurnId, "turn-2");

  // After 1st bubble is shown out of 3, freeze shown bubble and never dump remaining 2
  const midRevealPlan = planMidReplyInterruption({
    inFlightTurnId: null,
    inFlightUserText: null,
    pendingRevealReplyId: "turn-3",
    revealedBubbleCount: 1,
    totalRevealBubbles: 3,
  });
  assert.equal(midRevealPlan.cancelPendingReveal, true);
  assert.equal(midRevealPlan.freezeAlreadyShownBubbles, true);
  assert.equal(midRevealPlan.discardUnshownReply, false);
});
