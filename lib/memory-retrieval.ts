// 语义检索与自然记忆调用预算门控：
// - 高频聊天优先关注当前上下文（少召回或 0 召回）
// - 间隔较长时适当扩大长期记忆检索范围
// - 默认最多检索 3 条，硬上限 5 条，总注入严格 <= 400 tokens
// - 失败/超时静默降级为 null，不拖垮聊天首 token

import { embedText } from "./embedding";
import { getMemoryRetrievalConfig } from "./amara-config";
import { dedupeMemoryEntries, isExpiredTransientMemory, isUserScopedMemoryText } from "./memory-reliability";

export const RETRIEVAL_PARAMS = {
  wImportance: 0.3,
  wCosine: 0.5,
  wRecency: 0.2,
  halfLifeDays: 30,
  memoryTopK: 5,
  defaultTopK: 3,
  hardMaxTopK: 5,
  maxInjectionTokens: 400,
  eventTopK: 3,
};

export const SHORT_MESSAGE_THRESHOLD = 4;

const PURE_FILLER_PATTERN =
  /^(?:嗯+|哦+|噢+|啊+|好+|好的|好呀|好哒|行|行吧|可以|知道了|明白|收到|哈哈+|呵呵+|嘿嘿+|嗯嗯|ok+|okay|yep|yeah|yes|no|nope|haha+|lol|thx|thanks|谢谢)[。！!~～.…\s]*$/i;

export function isPureFillerMessage(message: string): boolean {
  const clean = (message || "").trim();
  return clean.length > 0 && PURE_FILLER_PATTERN.test(clean);
}

/**
 * Conservative token estimator for mixed Chinese/English memory cues:
 * - CJK chars ~ 1.5 tokens each
 * - ASCII words/chars ~ 0.35 tokens per char
 * Keeps injected <background_context> safely within the 400-token ceiling.
 */
export function estimateMemoryTokens(text: string): number {
  const clean = (text || "").trim();
  if (!clean) return 0;
  const cjk = (clean.match(/[\u3400-\u9fff]/g) || []).length;
  const nonCjk = clean.length - cjk;
  return Math.ceil(cjk * 1.45 + nonCjk * 0.35);
}

export interface AdaptiveMemoryBudget {
  windowType: "high_frequency" | "normal" | "long_gap";
  maxItems: number;
  halfLifeDays: number;
  minRelevanceScore: number;
  maxTokens: number;
}

/**
 * Determines how much long-term memory to retrieve based on chat cadence:
 * - High-frequency (< 15 min & active thread): prioritize current context (0-2 cues max)
 * - Normal chat: default max 3 cues
 * - Long absence (>= 24h): expand range up to hard max 5 cues
 */
export function computeAdaptiveMemoryBudget(input: {
  lastActiveAt?: string | null;
  historyCount?: number;
  now?: Date;
  isPureFiller?: boolean;
  crisisMode?: boolean;
}): AdaptiveMemoryBudget {
  const cfg = getMemoryRetrievalConfig();
  const nowMs = (input.now || new Date()).getTime();
  const lastMs = input.lastActiveAt ? Date.parse(input.lastActiveAt) : NaN;
  const gapMs = Number.isFinite(lastMs) ? Math.max(0, nowMs - lastMs) : Infinity;

  if (input.crisisMode || input.isPureFiller) {
    return {
      windowType: "high_frequency",
      maxItems: 0,
      halfLifeDays: 14,
      minRelevanceScore: 0.7,
      maxTokens: cfg.maxInjectionTokens,
    };
  }

  const highFreqMs = cfg.highFreqGapMinutes * 60_000;
  const longGapMs = cfg.longAbsenceHours * 3_600_000;

  if (gapMs < highFreqMs && (input.historyCount ?? 0) >= 4) {
    return {
      windowType: "high_frequency",
      maxItems: Math.min(cfg.hardMaxTopK, cfg.highFreqTopK),
      halfLifeDays: 14,
      minRelevanceScore: 0.52,
      maxTokens: cfg.maxInjectionTokens,
    };
  }

  if (Number.isFinite(gapMs) && gapMs >= longGapMs) {
    return {
      windowType: "long_gap",
      maxItems: Math.min(cfg.hardMaxTopK, 5),
      halfLifeDays: 90,
      minRelevanceScore: 0.34,
      maxTokens: cfg.maxInjectionTokens,
    };
  }

  return {
    windowType: "normal",
    maxItems: Math.min(cfg.hardMaxTopK, cfg.defaultTopK),
    halfLifeDays: 30,
    minRelevanceScore: 0.42,
    maxTokens: cfg.maxInjectionTokens,
  };
}

/**
 * Builds a context-aware query for semantic recall.
 * Pure acknowledgement fillers skip embedding; short topical replies borrow the
 * previous assistant message so vector search still sees the active topic.
 */
export function buildRecallQuery(
  message: string,
  recentHistory: Array<{ role: string; content: string }> = [],
): string {
  const clean = (message || "").trim();
  if (!clean) return "";
  if (PURE_FILLER_PATTERN.test(clean)) return "";
  if (clean.length >= 24) return clean;
  const previousTurn = [...recentHistory]
    .reverse()
    .find((item) => item.role === "assistant" && typeof item.content === "string" && item.content.trim());
  if (!previousTurn) return clean;
  const contextSnippet = previousTurn.content.trim().slice(0, 120);
  return `${contextSnippet}\n${clean}`;
}

export const MAIN_TIMEOUT_MS = 2000;

export interface MemoryHit {
  id: string;
  summary: string;
  importance: number;
  updated_at: string;
  effective_at?: string | null;
  is_pinned?: boolean | null;
  event_date?: string | null;
  valid_until?: string | null;
  score: number;
}

export interface EventHit {
  id: string;
  description: string;
  event_type: string | null;
  importance: number;
  occurred_at: string;
  score: number;
}

export interface RecallResult {
  memories: MemoryHit[];
  events: EventHit[];
}

export interface SemanticRecallOptions {
  now?: Date;
  halfLifeDays?: number;
  limit?: number;
  embed?: typeof embedText;
}

function byRank<T extends { score: number; importance: number }>(a: T, b: T): number {
  const scoreDelta = (Number.isFinite(b.score) ? b.score : -Infinity) -
    (Number.isFinite(a.score) ? a.score : -Infinity);
  return scoreDelta || (Number(b.importance) || 0) - (Number(a.importance) || 0);
}

/**
 * Semantic memory retrieval with adaptive window support and silent fallback.
 */
export async function semanticRecall(
  supabase: any,
  companionId: string,
  queryText: string,
  options: SemanticRecallOptions = {},
): Promise<RecallResult | null> {
  if (!queryText || queryText.trim().length < SHORT_MESSAGE_THRESHOLD) {
    console.info("[memory-recall]", { companionId, path: "fallback", reason: "short_message" });
    return null;
  }

  let embedding: number[] | null;
  try {
    embedding = await (options.embed || embedText)(queryText, MAIN_TIMEOUT_MS);
  } catch {
    embedding = null;
  }
  if (!embedding) {
    console.info("[memory-recall]", { companionId, path: "fallback", reason: "embedding_unavailable" });
    return null;
  }

  const limit = Math.max(1, Math.min(RETRIEVAL_PARAMS.hardMaxTopK, options.limit ?? RETRIEVAL_PARAMS.hardMaxTopK));
  const common = {
    p_companion_id: companionId,
    p_query_embedding: embedding,
    p_w_importance: RETRIEVAL_PARAMS.wImportance,
    p_w_cosine: RETRIEVAL_PARAMS.wCosine,
    p_w_recency: RETRIEVAL_PARAMS.wRecency,
    p_half_life_days: options.halfLifeDays ?? RETRIEVAL_PARAMS.halfLifeDays,
  };

  const queryMemories = async () => {
    try {
      const v2 = await supabase.rpc("match_memory_summaries_v2", {
        ...common,
        p_limit: limit * 3,
      });
      if (!v2?.error && Array.isArray(v2?.data)) return v2;
      if (
        v2?.error &&
        v2.error.code !== "42883" &&
        v2.error.code !== "PGRST202" &&
        !/does not exist|schema cache|unexpected rpc/i.test(String(v2.error.message || ""))
      ) {
        return v2;
      }
    } catch {
      // Fallback to legacy RPC on pre-v5 DBs or unit test mocks.
    }
    return supabase.rpc("match_memory_summaries", {
      ...common,
      p_limit: limit * 3,
    });
  };
  const [memResult, eventResult] = await Promise.allSettled([
    queryMemories(),
    Promise.resolve().then(() => supabase.rpc("match_relationship_events", {
      ...common,
      p_limit: RETRIEVAL_PARAMS.eventTopK * 3,
    })),
  ]);
  const mem = memResult.status === "fulfilled"
    ? memResult.value
    : { data: null, error: memResult.reason };
  const ev = eventResult.status === "fulfilled"
    ? eventResult.value
    : { data: null, error: eventResult.reason };

  if (mem.error) console.error("match_memory_summaries 检索失败:", mem.error.message || "unknown");
  if (ev.error) console.error("match_relationship_events 检索失败:", ev.error.message || "unknown");
  if (mem.error && ev.error) return null;

  const now = options.now || new Date();
  const rankedMemories = ((mem.data as MemoryHit[] | null) || []).slice().sort(byRank);
  const rankedEvents = ((ev.data as EventHit[] | null) || []).slice().sort(byRank);
  const memories = dedupeMemoryEntries(
    rankedMemories,
    (memory) => memory.summary,
    (memory) =>
      !isUserScopedMemoryText(memory.summary) ||
      (!memory.is_pinned &&
        isExpiredTransientMemory(memory.summary, memory.effective_at || memory.updated_at, now, undefined, {
          eventDate: memory.event_date,
          validUntil: memory.valid_until,
        })),
  ).slice(0, limit);
  const events = dedupeMemoryEntries(rankedEvents, (event) => event.description)
    .slice(0, RETRIEVAL_PARAMS.eventTopK);

  console.info("[memory-recall]", {
    companionId,
    path: "semantic",
    queryLength: queryText.trim().length,
    memories: memories.map((m) => ({ id: m.id, score: m.score })),
    events: events.map((e) => ({ id: e.id, score: e.score })),
  });

  return { memories, events };
}
