import test from "node:test";
import assert from "node:assert/strict";
import {
  formatPeopleForPrompt,
  mergeExtractedPeople,
  normalizePeopleList,
  serializePeopleList,
} from "../lib/people-records";

test("normalizes legacy string and object records and appends follow-up updates to existing people", () => {
  const legacy = [
    "阿哲",
    { name: "林琳", relation: "妹妹", notes: "上周刚搬到上海" },
  ];
  const initial = normalizePeopleList(legacy);
  assert.equal(initial.length, 2);
  assert.equal(initial[1].relation, "妹妹");
  assert.equal(initial[1].updates[0].text, "上周刚搬到上海");

  // Follow-up mention about existing person appends without hitting new-person cap
  const merged = mergeExtractedPeople(
    serializePeopleList(initial),
    [
      { name: "林琳", quote: "林琳这周已经安顿好新公寓了" },
      { name: "阿哲", relation: "大学室友", quote: "和大学室友阿哲约了周末吃饭" },
    ],
    {
      sourceMessageId: "msg-2",
      nowIso: "2026-11-26T10:00:00.000Z",
      maxPeople: 1, // Even under Free cap, existing people can still receive updates!
    },
  );
  assert.equal(merged.changed, true);
  const lin = merged.people.find((p) => p.name === "林琳")!;
  assert.equal(lin.updates.length, 2);
  assert.equal(lin.updates[0].text, "林琳这周已经安顿好新公寓了");
  const zhe = merged.people.find((p) => p.name === "阿哲")!;
  assert.equal(zhe.relation, "大学室友");
  assert.equal(zhe.updates[0].text, "和大学室友阿哲约了周末吃饭");
});

test("enforces maxPeople limit for newly extracted people and formats clean prompt text", () => {
  const existing = [{ name: "Maya", relation: "sister", notes: "Started a new studio" }];
  const blocked = mergeExtractedPeople(
    existing,
    [{ name: "Sam", relation: "coworker", quote: "My coworker Sam helped me today" }],
    { sourceMessageId: "msg-3", nowIso: "2026-11-26T10:00:00.000Z", maxPeople: 1 },
  );
  assert.equal(blocked.changed, false);
  assert.equal(blocked.people.length, 1);

  const allowed = mergeExtractedPeople(
    existing,
    [{ name: "Sam", relation: "coworker", quote: "My coworker Sam helped me today" }],
    { sourceMessageId: "msg-3", nowIso: "2026-11-26T10:00:00.000Z", maxPeople: null },
  );
  assert.equal(allowed.changed, true);
  assert.equal(allowed.people.length, 2);

  const promptZh = formatPeopleForPrompt(serializePeopleList(allowed.people), "zh");
  assert.match(promptZh, /Maya（sister）：|Maya（sister）:/);
  assert.doesNotMatch(promptZh, /\{.*"name"/);

  const manyPeople = Array.from({ length: 8 }, (_, idx) => ({
    name: `朋友${idx + 1}`,
    relation: "同事",
    notes: `第${idx + 1}个人的很长近况描述`,
    updated_at: new Date(Date.now() - idx * 60_000).toISOString(),
  }));
  const focused = formatPeopleForPrompt(manyPeople, "zh", { contextText: "今天和朋友6一起吃午饭了" });
  assert.match(focused, /朋友6（同事）: 第6个人的很长近况描述/);
  assert.doesNotMatch(focused, /朋友8/, "Capped unmentioned people prevent 8-person prompt bloat");
  assert.doesNotMatch(focused, /第1个人的很长近况描述/, "Unmentioned people stay brief when social graph is large");
});

test("rewrites legacy third-person 用户 references into second-person 你 on display", () => {
  const normalized = normalizePeopleList([
    {
      name: "发小",
      relation: "发小",
      notes: "发小约用户周末吃火锅",
      updates: [{ text: "发小约用户周末吃火锅", at: "2026-12-12T01:36:27.352936+00:00" }],
    },
  ]);
  assert.equal(normalized[0].updates[0].text, "发小约你周末吃火锅");
});
