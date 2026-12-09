import test from "node:test";
import assert from "node:assert/strict";
import {
  isGroundedEvidence,
  isValidMomentPerspective,
  validatedExtraction,
} from "../lib/trusted-extraction";
import {
  classifyMemoryPair,
  isExpiredTransientMemory,
} from "../lib/memory-reliability";
import { classifyMemoryCategory } from "../lib/memory-categories";
import {
  isDuplicateMoment,
  resolveDeduplicatedFactKey,
} from "../lib/memory-worker";
import { findRepeatedPhraseInRecentReplies } from "../lib/chat-reply";
import {
  conversationTimeBlock,
  formatMemoryDateTag,
} from "../lib/conversation-context";
import { buildLoverStaticPrompt } from "../lib/amara-prompt";
import { selectDreamMemories } from "../lib/dream-materials";
import { buildGentleRhythmBand } from "../lib/chronicles";

test("isGroundedEvidence accepts declarative clauses joined by coordinating conjunctions while blocking negation and hypotheticals", () => {
  const en = "My shoulders felt stiff so I stretched for ten minutes and I skipped dessert today.";
  assert.equal(isGroundedEvidence("My shoulders felt stiff", en), true);
  assert.equal(isGroundedEvidence("I stretched for ten minutes", en), true);
  assert.equal(isGroundedEvidence("I skipped dessert today", en), true);

  const zh = "今天肩膀很紧而且跳过甜点了，所以回家后拉伸了一会儿。";
  assert.equal(isGroundedEvidence("今天肩膀很紧", zh), true);
  assert.equal(isGroundedEvidence("跳过甜点了", zh), true);

  // Negated and hypothetical lead-ins must still be rejected.
  assert.equal(isGroundedEvidence("I live in Boston", "I never said I live in Boston."), false);
  assert.equal(isGroundedEvidence("I quit my job", "Suppose I quit my job and moved away?"), false);
});

test("validatedExtraction rejects ungrounded relational qualifiers in summaries and validates supersede_keys", () => {
  const user = "Crowded, loud dinners drain my energy fast. I finally rehearsed the intro standing up.";
  const out = validatedExtraction(
    {
      facts: [
        {
          key: "care.loud_dinners",
          evidence: "Crowded, loud dinners drain my energy fast.",
          summary: "Finds crowded, loud family dinners draining",
          importance: 4,
        },
        {
          key: "ongoing.rehearsal_done",
          evidence: "I finally rehearsed the intro standing up.",
          summary: "Rehearsed the intro standing up",
          importance: 3,
        },
      ],
      supersede_keys: ["ongoing.not_rehearsed_yet", "nonexistent.key", "ongoing.rehearsal_done"],
    },
    user,
    {
      existingFactKeys: ["ongoing.not_rehearsed_yet", "ongoing.rehearsal_done"],
    },
  );

  assert.equal(out.facts.length, 2);
  // Ungrounded "family" qualifier must be stripped by falling back (summary = undefined -> worker uses verbatim evidence).
  assert.equal(out.facts[0].summary, undefined);
  assert.equal(out.facts[0].quote, "Crowded, loud dinners drain my energy fast.");
  assert.equal(out.facts[1].summary, "Rehearsed the intro standing up");
  // Only valid existing keys not already written in facts[] may be superseded.
  assert.deepEqual(out.supersede_keys, ["ongoing.not_rehearsed_yet"]);

  // When the qualifier IS grounded in user text or recent context, it passes normally.
  const grounded = validatedExtraction(
    {
      facts: [
        {
          key: "care.dinner_noise",
          evidence: "Crowded dinners drain my energy.",
          summary: "Finds crowded coworker dinners draining",
          importance: 4,
        },
      ],
    },
    "Crowded dinners drain my energy.",
    { recentContextText: "How was the dinner with your coworkers?" },
  );
  assert.equal(grounded.facts[0].summary, "Finds crowded coworker dinners draining");
});

test("Moments perspective guard blocks third-person user references and misattributed actions", () => {
  assert.equal(
    isValidMomentPerspective(
      "I completed her morning loop with her phone left at home.",
      "I completed my morning loop with my phone left at home.",
    ),
    false,
  );
  assert.equal(
    isValidMomentPerspective(
      "I did the standing-up practice of her opening line.",
      "I did the standing-up practice of my opening line.",
    ),
    false,
  );
  assert.equal(
    isValidMomentPerspective(
      "You told me you finished your morning walk without your phone and felt calmer afterward.",
      "I completed my morning loop with my phone left at home.",
    ),
    true,
  );
  // Third-person pronouns ARE allowed when the user themselves was talking about a third person.
  assert.equal(
    isValidMomentPerspective(
      "You were relieved to hear her sister finally settled in.",
      "I'm glad her sister finally settled in.",
    ),
    true,
  );
});

test("resolveDeduplicatedFactKey remaps semantic and polarity-conflict facts onto existing keys and isDuplicateMoment blocks near-duplicate events", () => {
  const existing = [
    {
      key: "lifestyle.morning_walk",
      summary: "Takes a quiet walk in the morning without a phone",
      embedding: [0.95, 0.31, 0, 0],
    },
    {
      key: "ongoing.rehearsal_status",
      summary: "Has not tried rehearsing the intro out loud",
      embedding: [0, 0, 1, 0],
    },
  ];

  // Synonym key with high cosine similarity -> remaps to existing key.
  assert.equal(
    resolveDeduplicatedFactKey(
      {
        key: "lifestyle.daily_loop_stroll",
        summary: "Walks a quiet morning route leaving the phone behind",
        embedding: [0.96, 0.28, 0, 0],
      },
      existing,
    ),
    "lifestyle.morning_walk",
  );

  // Distinct topic keeps its own key.
  assert.equal(
    resolveDeduplicatedFactKey(
      {
        key: "interests.jazz",
        summary: "Enjoys late-night piano jazz",
        embedding: [0, 0, 0, 1],
      },
      existing,
    ),
    "interests.jazz",
  );

  // English polarity flip is detected as conflict instead of silent duplicate.
  assert.equal(
    classifyMemoryPair(
      "Has tried rehearsing the intro out loud",
      "Has not tried rehearsing the intro out loud",
    ),
    "conflict",
  );

  // Moments semantic dedup rejects near-duplicate events.
  assert.equal(
    isDuplicateMoment(
      { description: "You shared how light you felt after the morning walk", embedding: [0.98, 0.2, 0, 0] },
      [{ description: "You felt lighter after finishing your morning loop", embedding: [0.97, 0.24, 0, 0] }],
    ),
    true,
  );
});

test("short same-day transient memories expire after 36h and sleep plans do not fall into interests", () => {
  const now = new Date("2026-12-10T12:00:00.000Z");
  // Recorded 48h ago with "today" -> expired (> 36h)
  assert.equal(
    isExpiredTransientMemory("The presentation is today.", "2026-12-08T10:00:00.000Z", now),
    true,
  );
  // Recorded 12h ago with "tonight" -> still fresh
  assert.equal(
    isExpiredTransientMemory("Planning to rest early tonight.", "2026-12-10T00:00:00.000Z", now),
    false,
  );
  // Broader "this week" transient memory keeps 14d window
  assert.equal(
    isExpiredTransientMemory("Busy with interviews this week.", "2026-12-05T10:00:00.000Z", now),
    false,
  );

  assert.notEqual(
    classifyMemoryCategory({ summary: "Tonight Sleep Plan: put away the book early" }),
    "interests",
  );
  assert.equal(
    classifyMemoryCategory({ summary: "Bedtime routine: read a book before sleep", memory_key: "preference.sleep" }),
    "lifestyle",
  );
});

test("findRepeatedPhraseInRecentReplies catches multi-turn phrase loops across arbitrary wording", () => {
  const recentEn = [
    "Alright, head off to bed before it gets any later.",
    "Seriously, head off to bed and get some rest.",
    "Go on, head off to bed now.",
  ];
  assert.equal(
    findRepeatedPhraseInRecentReplies("Okay, head off to bed and we can talk tomorrow.", recentEn, "en"),
    "head off to bed",
  );
  assert.equal(
    findRepeatedPhraseInRecentReplies("That sounds like a nice way to unwind.", recentEn, "en"),
    null,
  );

  const recentZh = [
    "好啦快去睡吧，明天还要早起呢。",
    "别刷手机了，快去睡吧早点休息。",
  ];
  assert.ok(
    findRepeatedPhraseInRecentReplies("真的快去睡吧别熬夜了。", recentZh, "zh"),
  );
  assert.equal(
    findRepeatedPhraseInRecentReplies("那你今天工作还顺利吗？", recentZh, "zh"),
    null,
  );
});

test("calendar anchor and memory date tags provide unambiguous weekday grounding and persona blocks forbid physical claims", () => {
  const wed = new Date("2026-12-09T01:30:00.000Z"); // Wed 09:30 Asia/Shanghai
  const enBlock = conversationTimeBlock(wed, "Asia/Shanghai", "en");
  assert.match(enBlock, /yesterday was Tuesday \(2026-12-08\)/);
  assert.match(enBlock, /today is Wednesday \(2026-12-09\)/);
  assert.match(enBlock, /tomorrow is Thursday \(2026-12-10\)/);

  const tag = formatMemoryDateTag("2026-12-08T05:00:00.000Z", "en", "Asia/Shanghai", wed);
  assert.match(tag, /Tue Dec 8 · yesterday/);

  const staticEn = buildLoverStaticPrompt({
    locale: "en",
    persona: "gentle",
    companion_gender: "female",
    companion_name: "Amara",
  });
  assert.match(staticEn, /NEVER claim you literally went on physical-world outings/);
  assert.match(staticEn, /Pushback honesty rule/);
  assert.match(staticEn, /never keep repeating send-offs/i);
});

test("Dream age calculation uses created_at over updated_at and enforces cooldown on recently used memories", () => {
  const now = new Date("2026-12-09T19:00:00.000Z");
  const candidates = [
    {
      id: "m-used-today",
      summary: "Used yesterday in a dream",
      importance: 5,
      created_at: "2026-12-09T08:00:00.000Z",
      updated_at: "2026-12-09T08:00:00.000Z",
    },
    {
      id: "m-fresh-today",
      summary: "Fresh detail from today",
      importance: 3,
      created_at: "2026-12-09T09:00:00.000Z",
      updated_at: "2026-12-09T09:00:00.000Z",
    },
    {
      // Created 6 days ago (Dream-Lag window), even though updated_at was bumped today!
      id: "m-lag-updated-today",
      summary: "Six days ago mentioned a quiet harbor",
      importance: 4,
      created_at: "2026-12-03T12:00:00.000Z",
      updated_at: "2026-12-09T10:00:00.000Z",
    },
  ];

  const picked = selectDreamMemories({
    candidates,
    dayResidueEmbedding: null,
    recentlyUsedMemoryIds: new Set(["m-used-today"]),
    now,
  });

  // Unused today memory wins over recently used higher-importance memory.
  assert.deepEqual(picked.dayResidue.map((m) => m.id), ["m-fresh-today"]);
  // Created 6 days ago lands in dreamLag despite today's updated_at!
  assert.deepEqual(picked.dreamLag.map((m) => m.id), ["m-lag-updated-today"]);
});

test("Chronicles Gentle Rhythm Band clamps to companion creation date and never mislabels rolling window as 'this month'", () => {
  const now = new Date("2026-12-08T12:00:00.000Z");
  const companionCreatedAt = "2026-12-05T08:00:00.000Z"; // 4 days old (Dec 5, 6, 7, 8)
  const timestamps = [
    "2026-12-05T10:00:00.000Z",
    "2026-12-07T10:00:00.000Z",
    "2026-12-08T10:00:00.000Z",
  ];
  const rhythm = buildGentleRhythmBand(timestamps, new Map(), "UTC", "en", 30, now, companionCreatedAt);
  assert.equal(rhythm.days.length, 4);
  assert.equal(rhythm.activeDaysCount, 3);
  assert.equal(rhythm.quietDaysCount, 1);
  assert.doesNotMatch(rhythm.summary, /this month/i);
  assert.match(rhythm.summary, /past 4 days/i);
});
