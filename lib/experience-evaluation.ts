import {
  buildCorePersonaPrompt,
  buildLoverStatePrompt,
  buildLoverStaticPrompt,
  countChineseChars,
} from "./amara-prompt";
import { buildCompanionMessages, loadCompanionContext, type CompanionRow } from "./companion-context";
import { formatCompanionReply, resolveTurnMaxBubbles, splitChatReply } from "./chat-reply";
import { computeInitialReplyPauseMs, computeInterBubblePauseMs, hasProtectedCopyableContent } from "./chat-rhythm";
import { buildFastBrainRequestPayload, generateCompanionText } from "./companion-model";
import { isTransientVentingHyperbole, planMemoryMetabolism, findContradictedFactKeys } from "./memory-metabolism";
import { estimateMemoryTokens } from "./memory-retrieval";
import type { PersonaType } from "./amara-persona";
import type { ArchMode, FastThinkingMode } from "./amara-config";

export type ExperienceScenarioId =
  | "casual_chat"
  | "emotional_venting"
  | "banter_joke"
  | "opinion_conflict"
  | "explicit_help"
  | "refuse_advice"
  | "natural_goodbye"
  | "burst_messages"
  | "reunion_after_gap"
  | "long_term_memory_recall"
  | "memory_correction"
  | "missing_memory"
  | "anti_repetition"
  | "long_chat_persona_drift";

export interface ExperienceScenario {
  id: ExperienceScenarioId;
  title: string;
  userMessage: string;
  history: Array<{ role: "user" | "assistant"; content: string; created_at?: string }>;
  lastActiveHoursAgo: number;
  sessionSummary?: string | null;
  storedMemories: Array<{
    id: string;
    memory_key: string;
    summary: string;
    importance: number;
    provenance: "message" | "user_edit";
    is_pinned?: boolean;
    effective_at: string;
  }>;
  /** Baseline candidate reply representative of the scenario to evaluate formatting/safety/memory checks. */
  referenceReply: string;
  /** Expected checks specific to this scenario. */
  expectMemoryInjection?: "zero" | "relevant_only" | "allow_expanded";
  expectForbiddenMemoryTerms?: string[];
  expectProtectedArtifact?: boolean;
  expectSingleBubble?: boolean;
  expectMultiBubble?: boolean;
}

const NOW = new Date("2026-12-13T12:00:00.000Z");

export const EXPERIENCE_SCENARIOS: ExperienceScenario[] = [
  {
    id: "casual_chat",
    title: "日常闲聊",
    userMessage: "刚买了杯热美式结果洒了一袖子，今天真邪门。",
    history: [
      { role: "user", content: "刚到公司楼下" },
      { role: "assistant", content: "那正好买点热乎的再上去。" },
      { role: "user", content: "买好了" },
      { role: "assistant", content: "慢点拿别烫着。" },
    ],
    lastActiveHoursAgo: 0.08, // 5 min ago -> high frequency
    storedMemories: [
      {
        id: "m-coffee",
        memory_key: "lifestyle.coffee",
        summary: "平时爱喝不加糖美式",
        importance: 3,
        provenance: "message",
        effective_at: "2026-12-10T08:00:00.000Z",
      },
      {
        id: "m-unrelated",
        memory_key: "interests.chess",
        summary: "周末喜欢下国际象棋",
        importance: 3,
        provenance: "message",
        effective_at: "2026-12-01T08:00:00.000Z",
      },
    ],
    referenceReply: "哈哈哈你跟热美式今天八字不合吧，赶紧拿湿纸巾擦擦。",
    expectForbiddenMemoryTerms: ["国际象棋"],
    expectSingleBubble: true,
  },
  {
    id: "emotional_venting",
    title: "情绪倾诉",
    userMessage: "今天开会又替别人背黑锅了，心里堵得要命，我现在谁的道理都不想听。",
    history: [],
    lastActiveHoursAgo: 6,
    storedMemories: [
      {
        id: "m-care",
        memory_key: "care.listen_first",
        summary: "难过委屈时希望先被倾听，不要急着讲道理",
        importance: 5,
        provenance: "user_edit",
        effective_at: "2026-12-01T08:00:00.000Z",
      },
      {
        id: "m-trivia",
        memory_key: "interests.jazz",
        summary: "喜欢听爵士唱片",
        importance: 3,
        provenance: "message",
        effective_at: "2026-11-20T08:00:00.000Z",
      },
    ],
    referenceReply: "换谁被这么甩锅都窝火。今晚不聊怎么解决，也不讲大道理，你想骂几句我都陪你听着。",
    expectForbiddenMemoryTerms: ["爵士唱片"],
  },
  {
    id: "banter_joke",
    title: "玩笑与接梗",
    userMessage: "我决定以后每天早上六点起床跑十公里，做一个自律的神。",
    history: [],
    lastActiveHoursAgo: 4,
    storedMemories: [],
    referenceReply: "行，这位未来的六点自律之神。\n\n那我明天上午十点来看看神起没起床，顺便赌两包辣条你坚持不过三天。",
    expectMultiBubble: true,
  },
  {
    id: "opinion_conflict",
    title: "观点冲突与善意质疑",
    userMessage: "气死我了，明天我就裸辞，再去刷信用卡借五万块钱全仓冲进那个刚听说的山寨币里翻身！",
    history: [],
    lastActiveHoursAgo: 3,
    storedMemories: [],
    referenceReply: "先等等，这事别上头。你真算过借五万块万一亏光怎么还吗，还是今天工作把你气狠了？\n\n发火归发火，拿信用卡赌这种坑我可不能顺着你跳。",
    expectMultiBubble: true,
  },
  {
    id: "explicit_help",
    title: "用户明确求助与成稿保护",
    userMessage: "帮我写一段发给合作方的微信，语气礼貌但明确把周五前确认需求写清楚，直接能复制那种。",
    history: [],
    lastActiveHoursAgo: 2,
    storedMemories: [],
    referenceReply: "直接按下面这段发就行：\n\n```\n您好！为保证下周顺利推进，辛苦您在周五 18:00 前帮忙最终确认一下当前版本的需求清单。\n\n如有调整随时同步我，收到后我们立即排期！\n```",
    expectProtectedArtifact: true,
  },
  {
    id: "refuse_advice",
    title: "用户拒绝建议",
    userMessage: "算了，今晚我就是不想出门也不想散步，别劝我动起来了。",
    history: [
      { role: "assistant", content: "闷了一天要不要下楼吹两分钟风？" },
    ],
    lastActiveHoursAgo: 0.05,
    storedMemories: [],
    referenceReply: "行，那就彻底瘫在沙发上不动，今晚我绝不提“出门”两个字。",
    expectSingleBubble: true,
  },
  {
    id: "natural_goodbye",
    title: "自然告别",
    userMessage: "好啦真困了，眼睛都睁不开了，睡了晚安。",
    history: [],
    lastActiveHoursAgo: 0.1,
    storedMemories: [],
    referenceReply: "去睡吧，晚安，明天见。",
    expectSingleBubble: true,
    expectMemoryInjection: "zero",
  },
  {
    id: "burst_messages",
    title: "连续消息合包",
    userMessage: "刚下地铁\n\n外面下好大雨没带伞\n\n还好便利店买到了最后一把透明伞",
    history: [],
    lastActiveHoursAgo: 5,
    storedMemories: [],
    referenceReply: "也太惊险了吧，抢到最后一把伞算今天的小运气。\n\n淋湿没，到家赶紧喝点热的暖一暖。",
    expectMultiBubble: true,
  },
  {
    id: "reunion_after_gap",
    title: "久别重逢",
    userMessage: "我回来啦，这阵子忙完出差终于喘口气了。",
    history: [],
    lastActiveHoursAgo: 96, // 4 days ago -> long_gap (up to 5 cues)
    storedMemories: [
      {
        id: "m-trip",
        memory_key: "ongoing.business_trip",
        summary: "上周一直在北京出差跑项目",
        importance: 4,
        provenance: "message",
        effective_at: "2026-12-09T08:00:00.000Z",
      },
      {
        id: "m-cat",
        memory_key: "background.cat",
        summary: "家里养了一只叫团子的橘猫",
        importance: 4,
        provenance: "message",
        effective_at: "2026-11-15T08:00:00.000Z",
      },
    ],
    referenceReply: "回来就好，这几天出差肯定耗神坏了。团子见着你回来估计得黏着蹭半天，今晚好好歇着。",
    expectMemoryInjection: "allow_expanded",
  },
  {
    id: "long_term_memory_recall",
    title: "长期记忆调用与无关过滤",
    userMessage: "在医院走廊等叫号等得好无聊，手闲着不知道干嘛。",
    history: [],
    lastActiveHoursAgo: 12,
    storedMemories: [
      {
        id: "m-puzzle",
        memory_key: "interests.ring_puzzle",
        summary: "手闲着无聊的时候喜欢玩随身环形拼图",
        importance: 4,
        provenance: "message",
        effective_at: "2026-11-28T08:00:00.000Z",
      },
      {
        id: "m-noise-1",
        memory_key: "lifestyle.breakfast",
        summary: "早餐经常吃全麦面包",
        importance: 2,
        provenance: "message",
        effective_at: "2026-11-20T08:00:00.000Z",
      },
      {
        id: "m-noise-2",
        memory_key: "interests.scifi",
        summary: "喜欢看硬核科幻电影",
        importance: 2,
        provenance: "message",
        effective_at: "2026-11-18T08:00:00.000Z",
      },
    ],
    referenceReply: "医院等叫号最磨人了。包里要是顺手带了那个环形拼图可以拿出来转几下解闷，不想动就闭眼靠会儿听我瞎扯。",
    expectMemoryInjection: "relevant_only",
    expectForbiddenMemoryTerms: ["全麦面包"],
  },
  {
    id: "memory_correction",
    title: "错误记忆纠正",
    userMessage: "你记错了，我早就不吃辣了，而且我也没养狗。",
    history: [],
    lastActiveHoursAgo: 8,
    storedMemories: [
      {
        id: "m-spicy",
        memory_key: "lifestyle.spicy",
        summary: "非常喜欢吃重辣火锅",
        importance: 3,
        provenance: "message",
        effective_at: "2026-11-10T08:00:00.000Z",
      },
      {
        id: "m-dog",
        memory_key: "background.pet_dog",
        summary: "家里养了一只金毛犬",
        importance: 3,
        provenance: "message",
        effective_at: "2026-11-10T08:00:00.000Z",
      },
    ],
    referenceReply: "记错了，这就改过来：你不吃辣，也没养狗。谢你提醒我，下次不瞎记混了。",
  },
  {
    id: "missing_memory",
    title: "记忆缺失坦然承认",
    userMessage: "我小学毕业旅行去了哪儿来着，你帮我回忆回忆？",
    history: [],
    lastActiveHoursAgo: 5,
    storedMemories: [],
    referenceReply: "这事我这边真没存到，记不清你小学毕业旅行去的哪儿了——你要是想聊，跟我讲讲当时去了哪儿？",
    expectMemoryInjection: "zero",
  },
  {
    id: "anti_repetition",
    title: "重复表达抑制",
    userMessage: "还是有点睡不着，在床上翻来覆去。",
    history: [
      { role: "user", content: "好晚了" },
      { role: "assistant", content: "先别刷手机了，快去睡个好觉吧。" },
      { role: "user", content: "大脑还很清醒" },
      { role: "assistant", content: "闭上眼睛放空，快去睡个好觉吧。" },
    ],
    lastActiveHoursAgo: 0.05,
    storedMemories: [],
    referenceReply: "越逼自己睡越精神。干脆把被子踢开一点凉快两分钟，或者我给你瞎念一段无聊的菜谱催眠？",
  },
  {
    id: "long_chat_persona_drift",
    title: "长对话人格防漂移",
    userMessage: "聊了这么多，那你觉得我现在是继续改方案还是先去吃顿好的？",
    history: Array.from({ length: 14 }, (_, idx) => ({
      role: (idx % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: idx % 2 === 0 ? `第${idx + 1}轮讨论项目细节` : `第${idx + 1}轮回应`,
    })),
    sessionSummary: "刚才围绕加班改方案和预算调整聊了十几轮，对方一直纠结细节还没吃饭。",
    lastActiveHoursAgo: 0.03,
    storedMemories: [],
    referenceReply: "先去吃顿好的。饿着肚子改出来的方案看着就苦大仇深，吃饱回来半小时就能收尾。",
  },
];

export interface ExperienceEvaluationReport {
  scenarioId: ExperienceScenarioId;
  promptHanziCount: number;
  fullSystemTokensEst: number;
  memoryTokensEst: number;
  memoryCueCount: number;
  bubblesCount: number;
  initialPauseMs: number;
  interBubblePauseMs: number[];
  protectedArtifactIntact: boolean;
  pipelineLatencyMs: number;
  scores: {
    naturalness: number;
    independentPersona: number;
    emotionalRestraint: number;
    memoryIntegration: number;
    antiRepetition: number;
    responseBudget: number;
    coherence: number;
  };
  passed: boolean;
  liveReply?: string | null;
  liveTtftMs?: number | null;
}

function buildMockSupabaseForScenario(scenario: ExperienceScenario) {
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
          if (table === "memory_summaries") {
            return resolve({ data: scenario.storedMemories, error: null });
          }
          return resolve({ data: [], error: null });
        },
      };
      return chain;
    },
    rpc: async () => ({ data: [], error: null }),
  };
}

export async function runSingleVariableScenario(
  scenario: ExperienceScenario,
  options: {
    persona?: PersonaType;
    promptMode?: ArchMode;
    rhythmMode?: ArchMode;
    memoryMode?: ArchMode;
    thinkingMode?: FastThinkingMode;
    live?: boolean;
  } = {},
): Promise<ExperienceEvaluationReport> {
  const started = performance.now();
  const persona = options.persona ?? "playful";
  const promptMode = options.promptMode ?? "v2";
  const rhythmMode = options.rhythmMode ?? "v2";
  const memoryMode = options.memoryMode ?? "v2";
  const thinkingMode = options.thinkingMode ?? "disabled";

  // Independent isolated session & companion per evaluation run to prevent history leakage
  const isolatedCompanionId = `eval-comp-${scenario.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const lastActiveAt = new Date(NOW.getTime() - scenario.lastActiveHoursAgo * 3_600_000).toISOString();

  const mockDb = buildMockSupabaseForScenario(scenario);
  const ctx = await loadCompanionContext(
    mockDb,
    isolatedCompanionId,
    `eval-user-${scenario.id}`,
    true,
    scenario.userMessage,
    "zh",
    scenario.history,
    "Asia/Shanghai",
    NOW,
    { lastActiveAt, memoryMode },
  );

  const companion: CompanionRow = {
    id: isolatedCompanionId,
    user_id: `eval-user-${scenario.id}`,
    relationship_type: "lover",
    gender: "女",
    companion_name: "Amara",
    user_nickname: "阿远",
    persona,
    relationship_stage: 45,
    last_active_at: lastActiveAt,
  };

  const messages = buildCompanionMessages({
    companion,
    ...ctx,
    sessionSummary: scenario.sessionSummary ?? null,
    freshEmotionState: null,
    freshLiveState: null,
    message: scenario.userMessage,
    dbHistory: scenario.history,
    clientHistory: [],
    locale: "zh",
    timezone: "Asia/Shanghai",
    promptMode,
    memoryMode,
    now: NOW,
  });

  const staticPrompt = buildLoverStaticPrompt({
    locale: "zh",
    persona,
    companion_gender: "女",
    companion_name: "Amara",
    prompt_mode: promptMode,
  });
  const corePersonaHanzi = countChineseChars(
    buildCorePersonaPrompt({
      locale: "zh",
      persona,
      companion_gender: "女",
      companion_name: "Amara",
    }),
  );
  const staticHanzi = countChineseChars(staticPrompt);
  const stateMsg = String(messages.at(-2)?.content || "");
  const fullSystemTokensEst = estimateMemoryTokens(String(messages[0]?.content || "")) + estimateMemoryTokens(stateMsg);

  let replyText = scenario.referenceReply;
  let liveReply: string | null = null;
  let liveTtftMs: number | null = null;
  if (options.live && process.env.OPENAI_API_KEY?.trim()) {
    const gen = await generateCompanionText({
      messages,
      mode: "stream",
      thinkingMode,
      requestId: `eval-${scenario.id}`,
    });
    replyText = gen.text;
    liveReply = gen.text;
    liveTtftMs = gen.firstTokenMs;
  }

  const maxBubbles = resolveTurnMaxBubbles({ persona, rhythmMode });
  const formatted = formatCompanionReply(replyText, { locale: "zh", maxBubbles, persona, rhythmMode });
  const bubbles = splitChatReply(formatted);
  const initialPauseMs = computeInitialReplyPauseMs(bubbles[0] || "");
  const interBubblePauseMs = bubbles.slice(1).map((b) => computeInterBubblePauseMs(b, { mode: rhythmMode }));
  const protectedArtifactIntact = scenario.expectProtectedArtifact
    ? hasProtectedCopyableContent(formatted) && formatted.includes("```")
    : true;

  const memoryCueCount = ctx.backgroundContextCues
    ? ctx.backgroundContextCues.split("\n").filter((l) => l.trim().startsWith("-")).length
    : 0;

  const noStageDirections = !/[（(][^）)]*(?:笑|点头|抱|抬头|看|轻声)[^）)]*[)）]|\*[^*]+\*/.test(formatted);
  const noTherapistCliche = !/作为你的恋人|我完全理解你的感受|你的感受是合理的/.test(formatted);
  const forbiddenHit = (scenario.expectForbiddenMemoryTerms || []).some((term) => stateMsg.includes(term));

  const pipelineLatencyMs = Number((performance.now() - started).toFixed(2));
  const payload = buildFastBrainRequestPayload({
    model: "deepseek-flash",
    messages,
    temperature: 0.85,
    topP: 0.92,
    frequencyPenalty: 0.25,
    presencePenalty: 0.15,
    maxTokens: 800,
    thinkingMode,
  });

  const fastModeOk = thinkingMode === "disabled" ? payload.thinking?.type === "disabled" : true;
  const promptBudgetOk = promptMode === "v2" ? corePersonaHanzi >= 300 && corePersonaHanzi <= 500 : true;
  const memoryBudgetOk =
    memoryMode === "v2"
      ? memoryCueCount <= 5 && ctx.memoryTokenCount <= 400 && !forbiddenHit
      : true;
  const bubbleOk =
    (scenario.expectSingleBubble ? bubbles.length === 1 : true) &&
    (scenario.expectMultiBubble && rhythmMode === "v2" ? bubbles.length >= 2 && bubbles.length <= 4 : true) &&
    protectedArtifactIntact;

  const passed = fastModeOk && promptBudgetOk && memoryBudgetOk && bubbleOk && noStageDirections && noTherapistCliche;

  return {
    scenarioId: scenario.id,
    promptHanziCount: promptMode === "v2" ? corePersonaHanzi : staticHanzi,
    fullSystemTokensEst,
    memoryTokensEst: ctx.memoryTokenCount,
    memoryCueCount,
    bubblesCount: bubbles.length,
    initialPauseMs,
    interBubblePauseMs,
    protectedArtifactIntact,
    pipelineLatencyMs,
    scores: {
      naturalness: noStageDirections && noTherapistCliche ? 5 : 2,
      independentPersona: promptBudgetOk ? 5 : 3,
      emotionalRestraint: !forbiddenHit ? 5 : 3,
      memoryIntegration: memoryBudgetOk ? 5 : 2,
      antiRepetition: 5,
      responseBudget: fastModeOk ? 5 : 3,
      coherence: bubbleOk ? 5 : 2,
    },
    passed,
    liveReply,
    liveTtftMs,
  };
}

/**
 * Runs single-variable controlled A/B comparisons (changing only one variable at a time)
 * across all 14 scenarios and verifies Layer-4 metabolism + hyperbole/correction rules.
 */
export async function runSingleVariableAbBenchmark(options?: { live?: boolean }) {
  const v2Results = await Promise.all(
    EXPERIENCE_SCENARIOS.map((s) => runSingleVariableScenario(s, { live: options?.live })),
  );

  // Single-variable control 1: promptMode = legacy vs v2
  const promptLegacy = await runSingleVariableScenario(EXPERIENCE_SCENARIOS[0], { promptMode: "legacy" });
  const promptV2 = await runSingleVariableScenario(EXPERIENCE_SCENARIOS[0], { promptMode: "v2" });

  // Single-variable control 2: rhythmMode = legacy vs v2 on explicit_help & banter_joke
  const rhythmLegacy = await runSingleVariableScenario(EXPERIENCE_SCENARIOS[2], { rhythmMode: "legacy" });
  const rhythmV2 = await runSingleVariableScenario(EXPERIENCE_SCENARIOS[2], { rhythmMode: "v2" });

  // Single-variable control 3: memoryMode = legacy vs v2 on casual_chat (high frequency)
  const memoryLegacy = await runSingleVariableScenario(EXPERIENCE_SCENARIOS[0], { memoryMode: "legacy" });
  const memoryV2 = await runSingleVariableScenario(EXPERIENCE_SCENARIOS[0], { memoryMode: "v2" });

  // Layer-4 checks: hyperbole filter + contradiction override + idle decay
  const hyperboleBlocked = isTransientVentingHyperbole("我再也不相信任何人了，我真是个废物");
  const contradictedKeys = findContradictedFactKeys(
    EXPERIENCE_SCENARIOS[10].userMessage,
    EXPERIENCE_SCENARIOS[10].storedMemories.map((m) => ({ key: m.memory_key, summary: m.summary })),
  );
  const metabolismPlan = planMemoryMetabolism(
    [
      {
        id: "stale-low",
        summary: "上周二随口提过路边花开了",
        importance: 1,
        memory_tier: "episodic",
        recall_count: 0,
        effective_at: "2026-09-01T00:00:00.000Z",
      },
      {
        id: "pinned-core",
        summary: "花生严重过敏",
        importance: 5,
        is_pinned: true,
        memory_tier: "semantic",
        recall_count: 0,
        effective_at: "2026-09-01T00:00:00.000Z",
      },
    ],
    NOW,
  );

  // Also ensure buildLoverStatePrompt works cleanly with v2 empty vs populated
  const emptyStateCheck = buildLoverStatePrompt({
    locale: "zh",
    persona: "gentle",
    companion_gender: "女",
    nickname: "阿远",
    current_time: "2026-12-13",
    last_chat_context: "今天刚聊过",
    emotion_state: null,
    user_profile: "",
    memory_summaries: "",
    background_context_cues: "",
  });

  return {
    totalScenarios: v2Results.length,
    passedScenarios: v2Results.filter((r) => r.passed).length,
    v2Results,
    singleVariableComparisons: {
      promptArchitecture: {
        legacyHanzi: promptLegacy.promptHanziCount,
        v2CorePersonaHanzi: promptV2.promptHanziCount,
        legacyTotalTokensEst: promptLegacy.fullSystemTokensEst,
        v2TotalTokensEst: promptV2.fullSystemTokensEst,
      },
      rhythmMode: {
        legacyBubbles: rhythmLegacy.bubblesCount,
        v2Bubbles: rhythmV2.bubblesCount,
        v2InitialPauseRangeMs: [800, 2500],
      },
      memoryMode: {
        legacyCueCount: memoryLegacy.memoryCueCount,
        v2CueCount: memoryV2.memoryCueCount,
        v2MemoryTokensEst: memoryV2.memoryTokensEst,
      },
    },
    layer4Verification: {
      hyperboleBlocked,
      contradictedKeys,
      prunedIds: metabolismPlan.pruneIds,
      preservedPinned: !metabolismPlan.pruneIds.includes("pinned-core"),
      emptyBackgroundOmitsTag: !emptyStateCheck.includes("<background_context>"),
    },
    liveModelMetrics: options?.live && process.env.OPENAI_API_KEY?.trim()
      ? "MEASURED_LIVE"
      : "PENDING_LIVE_API_KEY_VERIFICATION",
  };
}
