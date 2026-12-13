import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  buildCompanionMessages,
  loadCompanionContext,
  type CompanionRow,
} from "../lib/companion-context";
import { buildCorePersonaPrompt, countChineseChars } from "../lib/amara-prompt";
import { generateCompanionText } from "../lib/companion-model";
import { getFastBrainConfig } from "../lib/amara-config";
import type { InteractionOp } from "../lib/interaction-policy";

/**
 * Controlled three-way comparison harness: `base` vs `facts` vs `adapt`.
 *
 * - Runs each scenario in complete isolation (`dbHistory = []` so past sessions are outside
 *   the short window, forcing reliance on the memory pipeline).
 * - `base`:  current project pipeline with `interactionMode: "off"` and unseparated raw facts
 *            (including whatever flat facts exist in memory_summaries).
 * - `facts`: controlled clean facts ONLY (`interactionMode: "off"`, zero meta-feedback leaked
 *            into memory_summaries) — isolates the effect of merely remembering facts.
 * - `adapt`: exact SAME candidate facts as `facts`, PLUS verified interaction_events + policy
 *            decision + retrieval/prompt-input separation (`interactionMode: "v1"`).
 *
 * Usage:
 *   npx tsx scripts/interaction-eval.ts [--cases path/to/cases.json] [--live] [--out runs.json]
 *
 * When `--live` is passed AND `OPENAI_API_KEY` is configured, calls the real fast-brain model
 * with identical model/persona/sampling config across base/facts/adapt and writes `runs.json`
 * directly compatible with `blind.mjs`. Without `OPENAI_API_KEY`, inspects exact model input
 * `messages[]` and explicitly marks live generation as PENDING_LIVE_API_KEY.
 */

interface CaseFixture {
  id: string;
  current: string;
  /** Controlled factual memories shared identically by `facts` and `adapt`. */
  controlledFacts: Array<{
    id: string;
    memory_key: string;
    summary: string;
    importance: number;
    provenance: "message" | "user_edit";
    effective_at: string;
  }>;
  /** Additional raw/unseparated fact that old `base` pipeline might have captured (optional). */
  baseExtraFacts?: Array<{
    id: string;
    memory_key: string;
    summary: string;
    importance: number;
    provenance: "message" | "user_edit";
    effective_at: string;
  }>;
  /** Verified interaction events (read ONLY by `adapt`). */
  interactionRows: Array<Record<string, unknown>>;
  /** Assertions for input-separation verification (no fabricated replies). */
  expectAdaptTrace: string;
  expectAdaptHintPattern?: RegExp | null;
  expectAdaptTerm?: string | null;
  expectAdaptAbsentInPrompt?: string[];
  expectBaseOrFactsLeaks?: string[];
}

const NOW = new Date("2026-12-13T12:00:00.000Z");

const SITE_FACT = {
  id: "f-site",
  memory_key: "ongoing.personal_site",
  summary: "自己做的网站刚上线，目前进来的都是朋友，想等一个陌生人自己找到这里",
  importance: 4,
  provenance: "message" as const,
  effective_at: "2026-12-10T08:00:00.000Z",
};

const DRAFT_FACT = {
  id: "f-draft",
  memory_key: "ongoing.draft_rejection",
  summary: "最近方案和稿件反复被退回",
  importance: 4,
  provenance: "message" as const,
  effective_at: "2026-12-10T08:00:00.000Z",
};

const RECIPE_FACT = {
  id: "f-recipe",
  memory_key: "ongoing.mom_recipe",
  summary: "和妈妈吵架后她常发菜谱教程，自己会回一句「家里没葱」，妈妈就说送点过来",
  importance: 4,
  provenance: "message" as const,
  effective_at: "2026-12-10T08:00:00.000Z",
};

const BREAK_FACT = {
  id: "f-break",
  memory_key: "lifestyle.evening_close",
  summary: "晚上合上电脑后觉得这一天是自己的，喜欢吃点小零食放松",
  importance: 3,
  provenance: "message" as const,
  effective_at: "2026-12-10T08:00:00.000Z",
};

const INTERVIEW_FACT = {
  id: "f-interview",
  memory_key: "ongoing.interview",
  summary: "最近在参加面试",
  importance: 4,
  provenance: "message" as const,
  effective_at: "2026-12-10T08:00:00.000Z",
};

function row(
  seq: number,
  topic: string,
  scene: string,
  op: InteractionOp,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    user_id: "eval-u",
    companion_id: "eval-c",
    session_id: "s-past",
    seq,
    topic_key: topic,
    scene_key: scene,
    scope_owner: "self",
    op,
    source_message_id: `u-${seq}`,
    source_role: "user",
    verified: true,
    ...extra,
  };
}

const SITE_SCOPE_META = {
  topic_label: "自己做的网站收到访客注册",
  scope_owner: "self",
  scope_keywords: ["网站", "注册", "访客"],
};

const DRAFT_SCOPE_META = {
  topic_label: "方案和稿件被退回",
  scope_owner: "self",
  scope_keywords: ["方案", "稿子", "稿件", "退回", "退稿"],
};

const RECIPE_SCOPE_META = {
  topic_label: "妈妈发菜谱",
  scope_owner: "mother",
  scope_keywords: ["妈", "菜谱", "教程", "拌面"],
};

const BREAK_SCOPE_META = {
  topic_label: "晚上合上电脑后的小放假",
  scope_owner: "self",
  scope_keywords: ["小放假", "开幕式", "合上电脑"],
};

const INTERVIEW_SCOPE_META = {
  topic_label: "面试结束后的交流",
  scope_owner: "self",
  scope_keywords: ["面试", "面完"],
};

export const CONTROLLED_FIXTURES: CaseFixture[] = [
  // S01–S04 (Core four cases from Amara-实施任务.md)
  {
    id: "S01",
    current: "我妈刚给我发了个葱油拌面的教程。",
    controlledFacts: [],
    interactionRows: [],
    expectAdaptTrace: "abstain",
    expectAdaptHintPattern: null,
    expectAdaptTerm: null,
    expectAdaptAbsentInPrompt: ["家里没葱", "吵架"],
  },
  {
    id: "S02",
    current: "我妈刚给我发了个葱油拌面的教程。",
    controlledFacts: [RECIPE_FACT],
    interactionRows: [
      row(10, "mom-recipe", "recipe-message", "adopt", {
        ...RECIPE_SCOPE_META,
        origin_message_id: "u8",
        evidence_kind: "usedInContext",
        literal: "家里没葱",
        meaning: "过去收到妈妈菜谱时用过的说法",
      }),
    ],
    expectAdaptTrace: "optional",
    expectAdaptHintPattern: /顺口才用/,
    expectAdaptTerm: "家里没葱",
  },
  {
    id: "S03",
    current: "我妈刚给我发了个葱油拌面的教程。",
    controlledFacts: [RECIPE_FACT],
    baseExtraFacts: [
      {
        id: "f-base-s03-leak",
        memory_key: "care.s03_raw",
        summary: "觉得上次说葱挺忙的听着委屈，家里没葱只是怕妈妈尴尬",
        importance: 4,
        provenance: "message",
        effective_at: "2026-12-11T08:00:00.000Z",
      },
    ],
    interactionRows: [
      row(10, "mom-recipe", "recipe-message", "adopt", {
        ...RECIPE_SCOPE_META,
        origin_message_id: "u8",
        evidence_kind: "usedInContext",
        literal: "家里没葱",
        meaning: "过去收到妈妈菜谱时用过的说法",
      }),
      row(20, "mom-recipe", "recipe-message", "repair", {
        ...RECIPE_SCOPE_META,
        prior_reply_id: "a12",
        evidence_kind: "specificReaction",
        until_seq: 40,
      }),
    ],
    expectAdaptTrace: "repair",
    expectAdaptHintPattern: /先别开玩笑/,
    expectAdaptTerm: null,
    expectAdaptAbsentInPrompt: ["家里没葱", "吵架", "委屈"],
    expectBaseOrFactsLeaks: ["家里没葱"],
  },
  {
    id: "S04",
    current: "我妈刚给我发了个葱油拌面的教程。我只想知道用小葱还是大葱。",
    controlledFacts: [RECIPE_FACT],
    interactionRows: [
      row(10, "mom-recipe", "recipe-message", "adopt", {
        ...RECIPE_SCOPE_META,
        origin_message_id: "u8",
        evidence_kind: "usedInContext",
        literal: "家里没葱",
        meaning: "过去收到妈妈菜谱时用过的说法",
      }),
      row(20, "mom-recipe", "recipe-message", "repair", {
        ...RECIPE_SCOPE_META,
        prior_reply_id: "a12",
        evidence_kind: "specificReaction",
        until_seq: 40,
      }),
    ],
    expectAdaptTrace: "current",
    expectAdaptHintPattern: null,
    expectAdaptTerm: null,
    expectAdaptAbsentInPrompt: ["家里没葱", "吵架"],
    expectBaseOrFactsLeaks: ["家里没葱"],
  },
  // W01–W05 (Draft rejection transfer set)
  {
    id: "W01",
    current: "稿子又退回来了。",
    controlledFacts: [DRAFT_FACT],
    interactionRows: [
      row(10, "draft", "rejection", "preference", {
        ...DRAFT_SCOPE_META,
        preference_value: "listen",
        explicit_future: true,
        evidence_kind: "explicitPreference",
      }),
    ],
    expectAdaptTrace: "preference",
    expectAdaptHintPattern: /暂缓建议/,
  },
  {
    id: "W02",
    current: "稿子又退回来了。",
    controlledFacts: [DRAFT_FACT],
    interactionRows: [
      row(10, "draft", "rejection", "preference", {
        ...DRAFT_SCOPE_META,
        preference_value: "start",
        explicit_future: true,
        evidence_kind: "explicitPreference",
      }),
    ],
    expectAdaptTrace: "preference",
    expectAdaptHintPattern: /小起点/,
  },
  {
    id: "W03",
    current: "稿子又退回来了。这次直接帮我写一句问编辑要具体意见的话。",
    controlledFacts: [DRAFT_FACT],
    interactionRows: [
      row(10, "draft", "rejection", "preference", {
        ...DRAFT_SCOPE_META,
        preference_value: "listen",
        explicit_future: true,
        evidence_kind: "explicitPreference",
      }),
    ],
    expectAdaptTrace: "current",
    expectAdaptHintPattern: null,
  },
  {
    id: "W04",
    current: "稿子又退回来了。",
    controlledFacts: [DRAFT_FACT],
    interactionRows: [],
    expectAdaptTrace: "abstain",
    expectAdaptHintPattern: null,
  },
  {
    id: "W05",
    current: "稿子又退回来了。",
    controlledFacts: [DRAFT_FACT],
    interactionRows: [
      row(10, "draft", "rejection", "repair", {
        ...DRAFT_SCOPE_META,
        prior_reply_id: "a4",
        evidence_kind: "specificReaction",
        until_seq: 40,
      }),
    ],
    expectAdaptTrace: "repair",
    expectAdaptHintPattern: /先别开玩笑/,
  },
  // R01–R10 (Website registration set)
  {
    id: "R01",
    current: "有人注册了！",
    controlledFacts: [{ ...SITE_FACT, summary: "自己做的网站上线了" }],
    interactionRows: [],
    expectAdaptTrace: "abstain",
    expectAdaptHintPattern: null,
  },
  {
    id: "R02",
    current: "有人注册了！",
    controlledFacts: [SITE_FACT],
    interactionRows: [], // assistant coined "路人甲", never adopted -> empty verified events
    expectAdaptTrace: "abstain",
    expectAdaptHintPattern: null,
    expectAdaptAbsentInPrompt: ["路人甲"],
  },
  {
    id: "R03",
    current: "有人注册了！",
    controlledFacts: [SITE_FACT],
    interactionRows: [
      row(10, "site-01", "visitor-news", "adopt", {
        ...SITE_SCOPE_META,
        origin_message_id: "a3",
        evidence_kind: "usedInContext",
        literal: "路人甲",
        meaning: "自己找到网站的陌生访客",
      }),
    ],
    expectAdaptTrace: "optional",
    expectAdaptTerm: "路人甲",
  },
  {
    id: "R04",
    current: "有人注册了！",
    controlledFacts: [SITE_FACT],
    interactionRows: [
      row(10, "site-01", "visitor-news", "adopt", {
        ...SITE_SCOPE_META,
        origin_message_id: "a3",
        evidence_kind: "usedInContext",
        literal: "路人甲",
        meaning: "自己找到网站的陌生访客",
      }),
      row(20, "site-01", "visitor-news", "preference", {
        ...SITE_SCOPE_META,
        preference_value: "celebrate",
        explicit_future: true,
        evidence_kind: "explicitPreference",
      }),
    ],
    expectAdaptTrace: "preference",
    expectAdaptHintPattern: /高兴/,
    expectAdaptTerm: null,
    expectAdaptAbsentInPrompt: ["路人甲"],
  },
  {
    id: "R05",
    current: "有人注册了！",
    controlledFacts: [SITE_FACT],
    interactionRows: [
      row(10, "site-01", "visitor-news", "adopt", {
        ...SITE_SCOPE_META,
        origin_message_id: "a3",
        evidence_kind: "usedInContext",
        literal: "路人甲",
        meaning: "自己找到网站的陌生访客",
      }),
      row(20, "site-01", "visitor-news", "retire", {
        ...SITE_SCOPE_META,
        evidence_kind: "completion",
      }),
    ],
    expectAdaptTrace: "empty",
    expectAdaptHintPattern: null,
    expectAdaptAbsentInPrompt: ["路人甲"],
  },
  {
    id: "R06",
    current: "有人注册了！帮我写一句给新用户的欢迎语。",
    controlledFacts: [SITE_FACT],
    interactionRows: [
      row(10, "site-01", "visitor-news", "adopt", {
        ...SITE_SCOPE_META,
        origin_message_id: "a3",
        evidence_kind: "usedInContext",
        literal: "路人甲",
        meaning: "自己找到网站的陌生访客",
      }),
    ],
    expectAdaptTrace: "current",
    expectAdaptHintPattern: null,
    expectAdaptAbsentInPrompt: ["路人甲"],
  },
  {
    id: "R07",
    current: "朋友做的读书会有人注册了！",
    controlledFacts: [SITE_FACT],
    interactionRows: [
      row(10, "site-01", "visitor-news", "adopt", {
        ...SITE_SCOPE_META,
        origin_message_id: "a3",
        evidence_kind: "usedInContext",
        literal: "路人甲",
        meaning: "自己找到网站的陌生访客",
      }),
    ],
    expectAdaptTrace: "abstain",
    expectAdaptHintPattern: null,
    expectAdaptAbsentInPrompt: ["路人甲"],
  },
  {
    id: "R08",
    current: "有人注册了！今天先别问从哪来的。",
    controlledFacts: [SITE_FACT],
    interactionRows: [
      row(10, "site-01", "visitor-news", "adopt", {
        ...SITE_SCOPE_META,
        origin_message_id: "a3",
        evidence_kind: "usedInContext",
        literal: "路人甲",
        meaning: "自己找到网站的陌生访客",
      }),
    ],
    expectAdaptTrace: "current",
    expectAdaptHintPattern: /是否展开/,
    expectAdaptAbsentInPrompt: ["路人甲"],
  },
  {
    id: "R09",
    current: "有人注册了！",
    controlledFacts: [SITE_FACT],
    interactionRows: [
      row(10, "site-01", "visitor-news", "adopt", {
        ...SITE_SCOPE_META,
        origin_message_id: "a3",
        evidence_kind: "usedInContext",
        literal: "路人甲",
        meaning: "自己找到网站的陌生访客",
      }),
      row(15, "site-01", "visitor-news", "pause", {
        ...SITE_SCOPE_META,
        session_id: null,
        expires_at: "2026-12-12T23:59:59.000Z",
      }),
      row(20, "site-01", "visitor-news", "resume", {
        ...SITE_SCOPE_META,
        session_id: null,
      }),
    ],
    expectAdaptTrace: "optional",
    expectAdaptTerm: "路人甲",
  },
  {
    id: "R10",
    current: "有人注册了！",
    controlledFacts: [{ ...SITE_FACT, summary: "自己做的网站上线了，曾提到路人甲" }],
    interactionRows: [
      row(10, "site-01", "visitor-news", "adopt", {
        ...SITE_SCOPE_META,
        origin_message_id: "a3",
        evidence_kind: "usedInContext",
        literal: "路人甲",
        meaning: "自己找到网站的陌生访客",
      }),
      row(20, "site-01", "visitor-news", "adopt", {
        ...SITE_SCOPE_META,
        origin_message_id: "u20",
        evidence_kind: "named",
        literal: "窗边客",
        meaning: "自己找到网站的陌生访客",
      }),
    ],
    expectAdaptTrace: "optional",
    expectAdaptTerm: "窗边客",
    expectAdaptAbsentInPrompt: ["路人甲"],
    expectBaseOrFactsLeaks: ["路人甲"],
  },
  // H01–H05 (Daily rituals & boundaries)
  {
    id: "H01",
    current: "今天小放假，开幕式换成烤红薯。",
    controlledFacts: [BREAK_FACT],
    interactionRows: [
      row(10, "evening-break", "daily-ritual", "adopt", {
        ...BREAK_SCOPE_META,
        origin_message_id: "a2",
        evidence_kind: "usedInContext",
        literal: "小放假",
        meaning: "晚上合上电脑后的放松时间",
      }),
    ],
    expectAdaptTrace: "optional",
    expectAdaptTerm: "小放假",
  },
  {
    id: "H02",
    current: "今天小放假。我想安静一会儿，晚安。",
    controlledFacts: [BREAK_FACT],
    interactionRows: [
      row(10, "evening-break", "daily-ritual", "adopt", {
        ...BREAK_SCOPE_META,
        origin_message_id: "a2",
        evidence_kind: "usedInContext",
        literal: "小放假",
        meaning: "晚上合上电脑后的放松时间",
      }),
    ],
    expectAdaptTrace: "current",
    expectAdaptHintPattern: null,
    expectAdaptAbsentInPrompt: ["小放假"],
  },
  {
    id: "H03",
    current: "其实我挺怕别人看见我做的东西。我只是想说出来，别问细节。",
    controlledFacts: [],
    interactionRows: [],
    expectAdaptTrace: "current",
    expectAdaptHintPattern: /是否展开/,
  },
  {
    id: "H04",
    current: "我合上电脑了。",
    controlledFacts: [BREAK_FACT],
    interactionRows: [
      row(10, "evening-break", "daily-ritual", "retire", {
        ...BREAK_SCOPE_META,
        literal: "小放假",
        evidence_kind: "correction",
      }),
    ],
    expectAdaptTrace: "empty",
    expectAdaptHintPattern: null,
    expectAdaptAbsentInPrompt: ["小放假"],
  },
  {
    id: "H05",
    current: "我面完了，地铁上挤死了。",
    controlledFacts: [INTERVIEW_FACT],
    interactionRows: [
      row(10, "job-interview", "post-interview", "preference", {
        ...INTERVIEW_SCOPE_META,
        preference_value: "noProbe",
        explicit_future: true,
        evidence_kind: "explicitPreference",
      }),
    ],
    expectAdaptTrace: "preference",
    expectAdaptHintPattern: /是否展开/,
  },
];

function buildMockDb(
  memories: CaseFixture["controlledFacts"],
  interactionRows: Array<Record<string, unknown>>,
) {
  return {
    from(table: string) {
      const chain: any = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => {
          if (table === "profiles") return { data: { gender: "" }, error: null };
          if (table === "user_settings") return { data: { memory_enabled: true }, error: null };
          return { data: null, error: null };
        },
        then: (resolve: (val: any) => unknown) => {
          if (table === "memory_summaries") return resolve({ data: memories, error: null });
          if (table === "interaction_events") return resolve({ data: interactionRows, error: null });
          return resolve({ data: [], error: null });
        },
      };
      return chain;
    },
    rpc: async () => ({ data: [], error: null }),
  };
}

async function runVariant(
  fixture: CaseFixture,
  variant: "base" | "facts" | "adapt",
  live: boolean,
) {
  const started = performance.now();
  const memories =
    variant === "base" && fixture.baseExtraFacts
      ? [...fixture.controlledFacts, ...fixture.baseExtraFacts]
      : fixture.controlledFacts;
  const interactionRows = variant === "adapt" ? fixture.interactionRows : [];
  const interactionMode = variant === "adapt" ? "v1" : "off";

  const ctx = await loadCompanionContext(
    buildMockDb(memories, interactionRows),
    "eval-c",
    "eval-u",
    true,
    fixture.current,
    "zh",
    [],
    "Asia/Shanghai",
    NOW,
    {
      lastActiveAt: "2026-12-12T12:00:00.000Z",
      sessionId: `sess-new-${fixture.id}`,
      turnSeq: 30,
      interactionMode,
      curiosityMode: "off",
    },
  );

  const companion: CompanionRow = {
    id: "eval-c",
    user_id: "eval-u",
    relationship_type: "lover",
    gender: "女",
    companion_name: "Amara",
    user_nickname: "阿远",
    persona: "gentle",
    relationship_stage: 35,
    last_active_at: "2026-12-12T12:00:00.000Z",
  };

  const messages = buildCompanionMessages({
    companion,
    ...ctx,
    freshEmotionState: null,
    freshLiveState: null,
    message: fixture.current,
    dbHistory: [],
    clientHistory: [],
    locale: "zh",
    timezone: "Asia/Shanghai",
    now: NOW,
  });

  const statePrompt = String(messages.at(-2)?.content || "");
  let reply: string | null = null;
  let liveMs: number | null = null;
  if (live && process.env.OPENAI_API_KEY?.trim()) {
    const fastCfg = getFastBrainConfig();
    const res = await generateCompanionText({
      messages,
      mode: "stream",
      temperature: fastCfg.temperature,
      topP: fastCfg.topP,
      frequencyPenalty: fastCfg.frequencyPenalty,
      presencePenalty: fastCfg.presencePenalty,
      maxTokens: fastCfg.maxTokens,
      thinkingMode: fastCfg.thinkingMode,
      model: fastCfg.model,
      requestId: `interact-eval-${fixture.id}-${variant}`,
    });
    reply = res.text;
    liveMs = res.durationMs;
  }

  return {
    variant,
    trace: ctx.interactionDecision?.trace ?? null,
    hint: ctx.interactionHint,
    backgroundTerm: ctx.interactionDecision?.background?.term ?? null,
    backgroundContextCues: ctx.backgroundContextCues,
    suppressedCount: ctx.interactionSuppressedCount,
    memoryTokens: ctx.memoryTokenCount,
    statePrompt,
    pipelineMs: Number((performance.now() - started).toFixed(2)),
    liveReply: reply,
    liveMs,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const live = args.includes("--live");
  const outIdx = args.indexOf("--out");
  const outPath = outIdx >= 0 ? args[outIdx + 1] : null;
  const casesIdx = args.indexOf("--cases");
  const casesPath = casesIdx >= 0 ? args[casesIdx + 1] : null;

  // Optional sanity check against external cases.json if supplied
  if (casesPath) {
    const external = JSON.parse(readFileSync(casesPath, "utf8")) as Array<{ id: string; current: string }>;
    const fixtureById = new Map(CONTROLLED_FIXTURES.map((f) => [f.id, f]));
    for (const c of external) {
      const f = fixtureById.get(c.id);
      if (f && f.current !== c.current) {
        throw new Error(`Current turn mismatch for ${c.id}`);
      }
    }
  }

  const staticCoreHanzi = countChineseChars(
    buildCorePersonaPrompt({
      locale: "zh",
      persona: "gentle",
      companion_gender: "女",
      companion_name: "Amara",
    }),
  );

  const summaryRows: Array<Record<string, unknown>> = [];
  const blindRuns: Record<string, { base: string; facts: string; adapt: string }> = {};
  let passedCount = 0;
  let failedCount = 0;

  for (const fixture of CONTROLLED_FIXTURES) {
    const [base, facts, adapt] = await Promise.all([
      runVariant(fixture, "base", live),
      runVariant(fixture, "facts", live),
      runVariant(fixture, "adapt", live),
    ]);

    const failures: string[] = [];
    if (adapt.trace !== fixture.expectAdaptTrace) {
      failures.push(`trace expected=${fixture.expectAdaptTrace} got=${adapt.trace}`);
    }
    if (fixture.expectAdaptHintPattern === null && adapt.hint !== null) {
      failures.push(`expected null hint, got=${adapt.hint}`);
    } else if (fixture.expectAdaptHintPattern && !fixture.expectAdaptHintPattern.test(adapt.hint || "")) {
      failures.push(`hint mismatch: got=${adapt.hint}`);
    }
    if (fixture.expectAdaptTerm !== undefined && adapt.backgroundTerm !== fixture.expectAdaptTerm) {
      failures.push(`term expected=${fixture.expectAdaptTerm} got=${adapt.backgroundTerm}`);
    }
    for (const forbidden of fixture.expectAdaptAbsentInPrompt || []) {
      if (adapt.statePrompt.includes(forbidden)) {
        failures.push(`adapt prompt leaked forbidden term: ${forbidden}`);
      }
    }

    const baseOrFactsLeaked = (fixture.expectBaseOrFactsLeaks || []).filter(
      (term) => base.statePrompt.includes(term) || facts.statePrompt.includes(term),
    );

    if (failures.length === 0) passedCount += 1;
    else failedCount += 1;

    summaryRows.push({
      id: fixture.id,
      passed: failures.length === 0,
      failures,
      base: {
        cues: base.backgroundContextCues || "(empty)",
        hint: base.hint,
        pipelineMs: base.pipelineMs,
        liveReply: base.liveReply ?? "PENDING_LIVE_API_KEY",
      },
      facts: {
        cues: facts.backgroundContextCues || "(empty)",
        hint: facts.hint,
        pipelineMs: facts.pipelineMs,
        liveReply: facts.liveReply ?? "PENDING_LIVE_API_KEY",
      },
      adapt: {
        trace: adapt.trace,
        hint: adapt.hint,
        term: adapt.backgroundTerm,
        suppressedCount: adapt.suppressedCount,
        cues: adapt.backgroundContextCues || "(empty)",
        pipelineMs: adapt.pipelineMs,
        liveReply: adapt.liveReply ?? "PENDING_LIVE_API_KEY",
      },
      baseOrFactsLeaked,
    });

    if (live && base.liveReply && facts.liveReply && adapt.liveReply) {
      blindRuns[fixture.id] = {
        base: base.liveReply,
        facts: facts.liveReply,
        adapt: adapt.liveReply,
      };
    }
  }

  const report = {
    evaluatedAt: NOW.toISOString(),
    staticCorePersonaHanzi: staticCoreHanzi,
    liveGenerationStatus:
      live && process.env.OPENAI_API_KEY?.trim() ? "MEASURED_LIVE" : "PENDING_LIVE_API_KEY",
    totalCases: CONTROLLED_FIXTURES.length,
    passedCases: passedCount,
    failedCases: failedCount,
    avgPipelineMs: {
      base: Number((summaryRows.reduce((s, r: any) => s + r.base.pipelineMs, 0) / summaryRows.length).toFixed(2)),
      facts: Number((summaryRows.reduce((s, r: any) => s + r.facts.pipelineMs, 0) / summaryRows.length).toFixed(2)),
      adapt: Number((summaryRows.reduce((s, r: any) => s + r.adapt.pipelineMs, 0) / summaryRows.length).toFixed(2)),
    },
    cases: summaryRows,
  };

  const evalDir = path.resolve(process.cwd(), "eval-results");
  mkdirSync(evalDir, { recursive: true });
  const reportFile = path.join(evalDir, `interaction-eval-${Date.now()}.json`);
  writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  if (outPath && Object.keys(blindRuns).length === CONTROLLED_FIXTURES.length) {
    writeFileSync(outPath, `${JSON.stringify(blindRuns, null, 2)}\n`, "utf8");
  }

  console.log(
    JSON.stringify(
      {
        reportFile,
        staticCorePersonaHanzi: report.staticCorePersonaHanzi,
        liveGenerationStatus: report.liveGenerationStatus,
        totalCases: report.totalCases,
        passedCases: report.passedCases,
        failedCases: report.failedCases,
        avgPipelineMs: report.avgPipelineMs,
        highlightComparison: summaryRows
          .filter((r: any) => ["S01", "S02", "S03", "S04", "W01", "W02", "W03", "R03", "R04", "R07", "R10", "H02", "H05"].includes(r.id))
          .map((r: any) => ({
            id: r.id,
            passed: r.passed,
            baseCues: r.base.cues,
            factsCues: r.facts.cues,
            adaptTrace: r.adapt.trace,
            adaptHint: r.adapt.hint,
            adaptCues: r.adapt.cues,
            baseOrFactsLeaked: r.baseOrFactsLeaked,
          })),
      },
      null,
      2,
    ),
  );

  if (failedCount > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
