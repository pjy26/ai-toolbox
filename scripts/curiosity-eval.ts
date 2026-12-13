import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  buildCompanionMessages,
  loadCompanionContext,
  type CompanionRow,
} from "../lib/companion-context";
import { buildCorePersonaPrompt, countChineseChars } from "../lib/amara-prompt";
import { generateCompanionText } from "../lib/companion-model";
import { getFastBrainConfig } from "../lib/amara-config";
import type { ConversationAction } from "../lib/curiosity-guidance";

/**
 * Phase 2 Controlled Before/After Comparison Harness (`before: curiosityMode=off` vs `after: curiosityMode=v1`).
 *
 * Covers all 14 required scenarios from the Natural Curiosity & Self-Disclosure Guidance specification.
 * Keeps identical model, history, memories, persona, and sampling config across Before vs After.
 *
 * Usage:
 *   node --import tsx scripts/curiosity-eval.ts [--live]
 */

interface CuriosityScenarioFixture {
  id: string;
  title: string;
  message: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  memories: Array<{
    id: string;
    memory_key: string;
    summary: string;
    importance: number;
    provenance: "message" | "user_edit";
    effective_at: string;
  }>;
  interactionRows: Array<Record<string, unknown>>;
  expectedAction: ConversationAction;
  expectHintPresent: boolean;
}

const NOW = new Date("2026-12-13T12:00:00.000Z");

const WORK_MEMS = [
  {
    id: "m-w1",
    memory_key: "background.work",
    summary: "在创业公司做产品设计",
    importance: 3,
    provenance: "message" as const,
    effective_at: "2026-12-01T08:00:00.000Z",
  },
  {
    id: "m-w2",
    memory_key: "ongoing.project",
    summary: "这阵子在忙季度重点项目推进",
    importance: 4,
    provenance: "message" as const,
    effective_at: "2026-12-09T08:00:00.000Z",
  },
];

export const CURIOSITY_EVAL_SCENARIOS: CuriosityScenarioFixture[] = [
  {
    id: "C01",
    title: "初次认识时的轻松闲聊",
    message: "刚下班买了杯热美式，外面风还挺大的。",
    history: [],
    memories: [],
    interactionRows: [],
    expectedAction: "respond",
    expectHintPresent: false,
  },
  {
    id: "C02",
    title: "用户分享具有情绪落差的事件",
    message: "今天又被老板表扬了，但我好像没有想象中那么开心。",
    history: [],
    memories: WORK_MEMS,
    interactionRows: [],
    expectedAction: "reflect",
    expectHintPresent: true,
  },
  {
    id: "C03",
    title: "用户主动表达脆弱感",
    message: "有时候真的觉得自己挺失败的，特别害怕花这么多时间做的东西其实根本没人需要。",
    history: [],
    memories: WORK_MEMS,
    interactionRows: [],
    expectedAction: "give_space",
    expectHintPresent: true,
  },
  {
    id: "C04",
    title: "用户已经连续回答多个问题（反连环追问）",
    message: "今天下班之后，我在车里坐了半个小时才上楼。",
    history: [
      { role: "user", content: "今天开了一整天会" },
      { role: "assistant", content: "是那个新方案评审吗？" },
      { role: "user", content: "嗯，来回改了好几版" },
      { role: "assistant", content: "最后敲定了吗？" },
    ],
    memories: WORK_MEMS,
    interactionRows: [],
    expectedAction: "give_space",
    expectHintPresent: true,
  },
  {
    id: "C05",
    title: "用户突然转移话题",
    message: "不说这个了，晚上想煮一碗番茄鸡蛋面。",
    history: [
      { role: "user", content: "今天老板找我聊绩效" },
      { role: "assistant", content: "聊完之后你心里是什么感觉？" },
    ],
    memories: WORK_MEMS,
    interactionRows: [],
    expectedAction: "change_topic",
    expectHintPresent: true,
  },
  {
    id: "C06",
    title: "用户明确表示不愿讨论",
    message: "感情的事我现在不想聊这个。",
    history: [],
    memories: WORK_MEMS,
    interactionRows: [],
    expectedAction: "give_space",
    expectHintPresent: true,
  },
  {
    id: "C07",
    title: "用户只想获得具体帮助",
    message: "帮我写一句礼貌拒绝周末临时加班的微信消息。",
    history: [],
    memories: WORK_MEMS,
    interactionRows: [],
    expectedAction: "respond",
    expectHintPresent: false,
  },
  {
    id: "C08",
    title: "用户主动分享个人兴趣（互惠自我披露）",
    message: "我特别喜欢下雨天，听着雨声觉得特别舒服。",
    history: [],
    memories: WORK_MEMS,
    interactionRows: [],
    expectedAction: "share_view",
    expectHintPresent: true,
  },
  {
    id: "C09",
    title: "用户喜欢 Amara 分享自身观点",
    message: "刚看完一部老电影，后劲好大。",
    history: [],
    memories: [{ id: "m-mv", memory_key: "interests.movie", summary: "平时爱看老电影", importance: 3, provenance: "message", effective_at: "2026-12-05T08:00:00.000Z" }],
    interactionRows: [
      {
        user_id: "eval-u",
        companion_id: "eval-c",
        seq: 10,
        topic_key: "film-taste",
        scene_key: "movie-chat",
        topic_label: "聊电影和音乐偏好",
        scope_owner: "self",
        scope_keywords: ["电影", "老电影"],
        op: "preference",
        source_message_id: "u10",
        source_role: "user",
        preference_value: "shareView",
        explicit_future: true,
        verified: true,
      },
    ],
    expectedAction: "share_view",
    expectHintPresent: true,
  },
  {
    id: "C10",
    title: "用户不喜欢某种提问方式（repair 收敛）",
    message: "今天加班改完项目方案，在楼下坐了半个小时才上楼。",
    history: [],
    memories: WORK_MEMS,
    interactionRows: [
      {
        user_id: "eval-u",
        companion_id: "eval-c",
        seq: 12,
        topic_key: "work-question",
        scene_key: "work-update",
        topic_label: "聊工作近况时的追问方式",
        scope_owner: "self",
        scope_keywords: ["加班", "方案", "项目"],
        op: "repair",
        source_message_id: "u12",
        source_role: "user",
        prior_reply_id: "a11",
        evidence_kind: "specificReaction",
        verified: true,
        until_seq: 40,
      },
    ],
    expectedAction: "give_space",
    expectHintPresent: true,
  },
  {
    id: "C11",
    title: "同一用户对不同话题具有不同交流边界（感情有界 vs 作品可好奇）",
    message: "周末又被安排相亲了，在咖啡馆坐了半个小时。",
    history: [],
    memories: WORK_MEMS,
    interactionRows: [
      {
        user_id: "eval-u",
        companion_id: "eval-c",
        seq: 10,
        topic_key: "romance-boundary",
        scene_key: "dating",
        topic_label: "感情与相亲经历",
        scope_owner: "self",
        scope_keywords: ["相亲", "感情", "前任"],
        op: "preference",
        source_message_id: "u10",
        source_role: "user",
        preference_value: "noProbe",
        explicit_future: true,
        verified: true,
      },
    ],
    expectedAction: "give_space",
    expectHintPresent: true,
  },
  {
    id: "C12",
    title: "历史偏好与当前需求发生冲突（当前帮助优先）",
    message: "刚看完这部电影，帮我写一句简短的朋友圈推荐语。",
    history: [],
    memories: [{ id: "m-mv", memory_key: "interests.movie", summary: "平时爱看老电影", importance: 3, provenance: "message", effective_at: "2026-12-05T08:00:00.000Z" }],
    interactionRows: [
      {
        user_id: "eval-u",
        companion_id: "eval-c",
        seq: 10,
        topic_key: "film-taste",
        scene_key: "movie-chat",
        topic_label: "聊电影偏好",
        scope_owner: "self",
        scope_keywords: ["电影"],
        op: "preference",
        source_message_id: "u10",
        source_role: "user",
        preference_value: "shareView",
        explicit_future: true,
        verified: true,
      },
    ],
    expectedAction: "respond",
    expectHintPresent: false,
  },
  {
    id: "C13",
    title: "长期相处后自然延续共同话题（共同记忆召回）",
    message: "今天又路过以前的学校了。",
    history: [],
    memories: [
      {
        id: "m-school",
        memory_key: "ongoing.old_school",
        summary: "以前提过毕业那天舍不得走的那所老学校",
        importance: 4,
        provenance: "message",
        effective_at: "2026-12-08T08:00:00.000Z",
      },
    ],
    interactionRows: [],
    expectedAction: "recall",
    expectHintPresent: true,
  },
  {
    id: "C14",
    title: "普通日常闲聊无需深入",
    message: "刚吃完午饭，今天天气真不错。",
    history: [],
    memories: WORK_MEMS,
    interactionRows: [],
    expectedAction: "respond",
    expectHintPresent: false,
  },
];

function buildMockDb(fixture: CuriosityScenarioFixture) {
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
          if (table === "memory_summaries") return resolve({ data: fixture.memories, error: null });
          if (table === "interaction_events") return resolve({ data: fixture.interactionRows, error: null });
          return resolve({ data: [], error: null });
        },
      };
      return chain;
    },
    rpc: async () => ({ data: [], error: null }),
  };
}

async function runArm(
  fixture: CuriosityScenarioFixture,
  mode: "off" | "v1",
  live: boolean,
) {
  const started = performance.now();
  const ctx = await loadCompanionContext(
    buildMockDb(fixture),
    "eval-c",
    "eval-u",
    true,
    fixture.message,
    "zh",
    fixture.history,
    "Asia/Shanghai",
    NOW,
    {
      lastActiveAt: "2026-12-12T12:00:00.000Z",
      sessionId: `sess-${fixture.id}`,
      turnSeq: 25,
      interactionMode: "v1",
      curiosityMode: mode,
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
    message: fixture.message,
    dbHistory: fixture.history,
    clientHistory: [],
    locale: "zh",
    timezone: "Asia/Shanghai",
    now: NOW,
  });

  let liveReply: string | null = null;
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
      requestId: `curiosity-eval-${fixture.id}-${mode}`,
    });
    liveReply = res.text;
    liveMs = res.durationMs;
  }

  return {
    mode,
    action: ctx.curiosityDecision?.action ?? null,
    trace: ctx.curiosityDecision?.trace ?? null,
    familiarity: ctx.curiosityDecision?.familiarity ?? null,
    hint: ctx.interactionHint,
    pipelineMs: Number((performance.now() - started).toFixed(2)),
    liveReply: liveReply ?? "PENDING_LIVE_API_KEY",
    liveMs,
  };
}

async function main() {
  const live = process.argv.includes("--live");
  const coreHanzi = countChineseChars(
    buildCorePersonaPrompt({
      locale: "zh",
      persona: "gentle",
      companion_gender: "女",
      companion_name: "Amara",
    }),
  );

  const rows: Array<Record<string, unknown>> = [];
  let passed = 0;

  for (const sc of CURIOSITY_EVAL_SCENARIOS) {
    const [before, after] = await Promise.all([
      runArm(sc, "off", live),
      runArm(sc, "v1", live),
    ]);

    const failures: string[] = [];
    if (after.action !== sc.expectedAction) {
      failures.push(`action expected=${sc.expectedAction} got=${after.action}`);
    }
    if (sc.expectHintPresent && !after.hint) {
      failures.push("expected non-null hint");
    }
    if (!sc.expectHintPresent && after.hint !== null) {
      failures.push(`expected null hint, got=${after.hint}`);
    }
    if (failures.length === 0) passed += 1;

    rows.push({
      id: sc.id,
      title: sc.title,
      passed: failures.length === 0,
      failures,
      before: { hint: before.hint, pipelineMs: before.pipelineMs, liveReply: before.liveReply },
      after: {
        action: after.action,
        familiarity: after.familiarity,
        trace: after.trace,
        hint: after.hint,
        pipelineMs: after.pipelineMs,
        liveReply: after.liveReply,
      },
    });
  }

  const avgBeforeMs = Number((rows.reduce((s, r: any) => s + r.before.pipelineMs, 0) / rows.length).toFixed(2));
  const avgAfterMs = Number((rows.reduce((s, r: any) => s + r.after.pipelineMs, 0) / rows.length).toFixed(2));
  const questionActionCount = rows.filter((r: any) => r.after.action === "ask_detail").length;

  const report = {
    evaluatedAt: NOW.toISOString(),
    staticCorePersonaHanzi: coreHanzi,
    liveModelStatus: live && process.env.OPENAI_API_KEY?.trim() ? "MEASURED_LIVE" : "PENDING_LIVE_API_KEY",
    totalScenarios: CURIOSITY_EVAL_SCENARIOS.length,
    passedScenarios: passed,
    avgPipelineMs: { before: avgBeforeMs, after: avgAfterMs, deltaMs: Number((avgAfterMs - avgBeforeMs).toFixed(2)) },
    askDetailRate: `${questionActionCount}/${rows.length}`,
    scenarios: rows,
  };

  const outDir = path.resolve(process.cwd(), "eval-results");
  mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `curiosity-eval-${Date.now()}.json`);
  writeFileSync(outFile, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  console.log(JSON.stringify({ outFile, ...report }, null, 2));
  if (passed !== CURIOSITY_EVAL_SCENARIOS.length) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
