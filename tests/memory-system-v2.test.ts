import test from "node:test";
import assert from "node:assert/strict";
import {
  isGroundedEvidence,
  resolveFactImportance,
  validatedExtraction,
} from "../lib/trusted-extraction";
import { buildRecallQuery } from "../lib/memory-retrieval";

test("compound sentence with trailing question extracts declarative care clause and rejects trailing question", () => {
  const user = "我难过时不想听大道理，顺便问下你吃晚饭了吗？";
  assert.equal(isGroundedEvidence("我难过时不想听大道理", user), true);
  assert.equal(isGroundedEvidence("顺便问下你吃晚饭了吗", user), false);

  const out = validatedExtraction(
    {
      facts: [
        {
          key: "care.comfort_style",
          evidence: "我难过时不想听大道理",
          summary: "难过时不希望听大道理",
          importance: 5,
        },
        {
          key: "lifestyle.dinner",
          evidence: "顺便问下你吃晚饭了吗",
          summary: "问了晚饭",
          importance: 2,
        },
      ],
    },
    user,
  );
  assert.equal(out.facts.length, 1);
  assert.equal(out.facts[0].key, "care.comfort_style");
  assert.equal(out.facts[0].summary, "难过时不希望听大道理");
  assert.equal(out.facts[0].importance, 5);
});

test("preserves negation, blocks hypotheticals, and blocks polarity-flipped summaries", () => {
  assert.equal(
    isGroundedEvidence("我搬去北京了", "如果我搬去北京了，你会想我吗？"),
    false,
  );
  assert.equal(
    isGroundedEvidence("I live in Shanghai", "I never said I live in Shanghai."),
    false,
  );

  // If the model accidentally flips a negative user quote into a positive summary, discard the bad summary and fall back safely.
  const out = validatedExtraction(
    {
      facts: [
        {
          key: "lifestyle.cilantro",
          evidence: "我真的完全受不了香菜。",
          summary: "很喜欢吃香菜",
          importance: 4,
        },
      ],
    },
    "我真的完全受不了香菜。",
  );
  assert.equal(out.facts.length, 1);
  assert.equal(out.facts[0].summary, undefined);
  assert.equal(out.facts[0].quote, "我真的完全受不了香菜。");
  assert.equal(resolveFactImportance({ key: "care.sleep", quote: "睡不好" }), 5);
  assert.equal(resolveFactImportance({ key: "ongoing.exam", quote: "在备考" }), 4);
  assert.equal(resolveFactImportance({ key: "lifestyle.tea", quote: "爱喝乌龙茶" }), 3);
});

test("resolves updates for known people from recent context while still blocking unknown names", () => {
  const user = "安顿好了，这周刚开始上班。";
  const out = validatedExtraction(
    {
      facts: [],
      people: [
        {
          name: "林琳",
          quote: "安顿好了，这周刚开始上班。",
          summary: "林琳已经安顿好，这周刚开始上班",
        },
        {
          name: "王小明",
          quote: "安顿好了，这周刚开始上班。",
          summary: "王小明开始上班",
        },
      ],
    },
    user,
    {
      existingPeopleNames: ["林琳"],
      recentContextText: "你妹妹林琳最近搬完家还适应吗？",
    },
  );
  assert.equal(out.people.length, 1);
  assert.equal(out.people[0].name, "林琳");
  assert.equal(out.people[0].summary, "林琳已经安顿好，这周刚开始上班");
});

test("buildRecallQuery skips pure fillers but enriches short topical replies with previous turn context", () => {
  const history = [
    { role: "assistant", content: "今晚想吃点什么呀？要不要点个清淡的？" },
  ];
  assert.equal(buildRecallQuery("嗯", history), "");
  assert.equal(buildRecallQuery("好的！", history), "");
  assert.equal(buildRecallQuery("ok", history), "");

  const enriched = buildRecallQuery("饿了", history);
  assert.match(enriched, /今晚想吃点什么/);
  assert.match(enriched, /饿了/);
  assert.ok(enriched.length >= 8);
});
