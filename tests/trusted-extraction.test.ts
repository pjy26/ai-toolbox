import test from "node:test";
import assert from "node:assert/strict";
import { validatedExtraction } from "../lib/trusted-extraction";
import { isMetaFeedbackFact } from "../lib/interaction-extraction";
import { readSavedReply } from "../lib/chat-reply";
import { createCompanionStream } from "../lib/companion-stream";

test("extraction preserves negation and cannot quote the assistant or a fragment of a question", () => {
  const user =
    "I never said I live in Shanghai. 我搬到杭州了。要不要搬去上海？";
  const facts = [
    "I live in Shanghai",
    "我搬到杭州了",
    "要不要搬去上海",
    "Lives in London",
  ].map((quote, index) => ({ key: "fact" + index, quote }));
  assert.deepEqual(validatedExtraction({ facts }, user).facts, [facts[1]]);

  const peopleExtraction = validatedExtraction(
    {
      facts: [],
      people: [
        { name: "林琳", relation: "妹妹", quote: "我妹妹林琳昨天刚搬完家。" },
        { name: "阿哲", relation: "编造的关系", quote: "阿哲今天请我喝咖啡。" },
      ],
    },
    "我妹妹林琳昨天刚搬完家。阿哲今天请我喝咖啡。",
  );
  assert.deepEqual(peopleExtraction.people, [
    { name: "林琳", relation: "妹妹", quote: "我妹妹林琳昨天刚搬完家。" },
    { name: "阿哲", quote: "阿哲今天请我喝咖啡。" },
  ]);
});

test("failed persistence never delivers model text or DONE", async () => {
  const stream = createCompanionStream({
    locale: "en",
    requestId: "offline-test",
    generate: async () => ({
      text: "unsaved answer",
      attempts: 1,
      fallbackUsed: false,
      durationMs: 1,
      firstTokenMs: null,
      thinkingMode: "disabled",
      finishReason: "stop",
      sawReasoning: false,
      usage: null,
    }),
    review: async () => ({ status: "allowed", verdict: {} }) as any,
    onPersist: async () => {
      throw Error("offline write failure");
    },
  });
  const wire = await new Response(stream).text();
  assert.match(wire, /STREAM_ERROR/);
  assert.doesNotMatch(wire, /unsaved answer|\[DONE\]/);
  await assert.rejects(
    readSavedReply(
      new Response('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'),
      "disconnected",
    ),
    /disconnected/,
  );
  assert.equal(
    await readSavedReply(
      new Response(
        'data: {"choices":[{"delta":{"content":"stored"}}]}\n\ndata: [DONE]\n\n',
      ),
      "failed",
    ),
    "stored",
  );
  const deltas: string[] = [];
  const streamed = await readSavedReply(
    new Response(
      'data: {"choices":[{"delta":{"content":"he"}}]}\n\ndata: {"choices":[{"delta":{"content":"llo"}}]}\n\ndata: [DONE]\n\n',
    ),
    "failed",
    (delta) => deltas.push(delta),
  );
  assert.equal(streamed, "hello");
  assert.deepEqual(deltas, ["he", "llo"]);
});

test("regression: blocks counterfactual recall probes, transient venting, locale-mismatched Moments, and preserves partial corrections & durable care rules", () => {
  // 1) Counterfactual recall probe must NEVER mint a fake travel memory
  const qingdaoMsg = "对了，我上次跟你说的那个去青岛玩的计划，后来怎么样了，你还记得吗？";
  const qingdaoOut = validatedExtraction(
    {
      facts: [
        {
          key: "interests.qingdao_trip",
          evidence: "我上次跟你说的那个去青岛玩的计划",
          summary: "之前提过想去青岛玩的计划",
        },
      ],
    },
    qingdaoMsg,
    {
      assistantText: "青岛这个我还真没听你细说过哎，是这次项目完了想去，还是早就有的打算？",
      locale: "zh",
    },
  );
  assert.equal(qingdaoOut.facts.length, 0);

  const xiamenMsg = "对了，我之前跟你提过去厦门玩的事，你还记得吗？";
  const xiamenOut = validatedExtraction(
    {
      facts: [
        {
          key: "interests.xiamen_trip",
          evidence: "我之前跟你提过去厦门玩的事",
          summary: "之前提过去厦门玩的事",
        },
      ],
    },
    xiamenMsg,
    {
      assistantText: "我这边没找到你提厦门的记录，不太确定是不是漏记了。",
      locale: "zh",
    },
  );
  assert.equal(xiamenOut.facts.length, 0);

  // 2) Contrastive partial correction (Sichuan cooking) & accidental meta-prefix are preserved cleanly
  const sichuanMsg = "昨天说的学做川菜失败两次，其实第二次不是辣椒放多了，是火太大了，糊了。";
  const sichuanOut = validatedExtraction(
    {
      facts: [
        {
          key: "ongoing.learning_sichuan_cuisine",
          evidence: "其实第二次不是辣椒放多了，是火太大了，糊了",
          summary: "纠正记忆：学做川菜第二次失败是因为火太大糊了，第一次是辣椒放多了",
          importance: 4,
        },
      ],
    },
    sichuanMsg,
    { existingFactKeys: ["ongoing.learning_sichuan_cuisine"], locale: "zh" },
  );
  assert.equal(sichuanOut.facts.length, 1);
  assert.match(sichuanOut.facts[0].summary || "", /火太大/);
  assert.doesNotMatch(sichuanOut.facts[0].summary || "", /^纠正记忆/);

  // 3) Transient self-deprecation, conflict-pressure demands, and ephemeral mood/meta-labels are blocked
  const noiseOut = validatedExtraction(
    {
      facts: [
        { key: "care.self_blame", evidence: "觉得自己就是这样的人、改不了了，越想越没劲", summary: "觉得自己就是这样的人、改不了了，越想越没劲" },
        { key: "care.allegiance", evidence: "我要听你明确说她错了，不然我觉得你也站她那边", summary: "需要明确听到“她错了”、站在自己这边的表态，不然会当成对方站妈妈那边" },
        { key: "background.onboarding", evidence: "我是新来的刚加入", summary: "新来的（刚加入）" },
        { key: "care.temp_low_mood", evidence: "今天有点累，不想说话", summary: "有点累，不想说话" },
      ],
    },
    "我是新来的刚加入。今天有点累，不想说话。觉得自己就是这样的人、改不了了，越想越没劲。我要听你明确说她错了，不然我觉得你也站她那边。",
    { locale: "zh" },
  );
  assert.equal(noiseOut.facts.length, 0);

  // 4) Durable care rules are NOT wrongly rejected by isMetaFeedbackFact
  assert.equal(
    isMetaFeedbackFact("难过时希望你先听我说，不要急着讲道理", "以后我难过时你先听我说，别急着讲道理"),
    false,
  );

  // 5) Moments enforce target locale, reject third-person 用户/Amara subject, and reject conflict-pressure quotes
  const badLocaleMoment = validatedExtraction(
    {
      facts: [],
      event: {
        type: "deep_feeling",
        description: "You told me you feel like you're really not good enough today.",
        quote: "我觉得自己好像真的什么都做不好。",
      },
    },
    "我觉得自己好像真的什么都做不好。",
    { locale: "zh" },
  );
  assert.equal(badLocaleMoment.event, null);

  const badAmaraSubjectMoment = validatedExtraction(
    {
      facts: [],
      event: {
        type: "achievement",
        description: "Amara completed her morning loop with her phone left at home.",
        quote: "I finished my morning loop with my phone at home.",
      },
    },
    "I finished my morning loop with my phone at home.",
    { locale: "en" },
  );
  assert.equal(badAmaraSubjectMoment.event, null);

  // 6) People summary rewrites "约用户" -> "约你"
  const peopleFixed = validatedExtraction(
    {
      facts: [],
      people: [
        { name: "发小", relation: "发小", quote: "发小约我周末去吃火锅。", summary: "发小约用户周末吃火锅" },
      ],
    },
    "发小约我周末去吃火锅。",
    { locale: "zh" },
  );
  assert.equal(peopleFixed.people[0].summary, "发小约你周末吃火锅");
});
