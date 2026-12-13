import OpenAI from "openai";
import { getSlowBrainConfig, type SlowThinkingMode } from "./amara-config";

/**
 * Slow-brain engine dedicated to deep asynchronous background cognition:
 * - Long-term memory extraction & L2/L3 classification
 * - Timeline normalization & conflict resolution
 * - Deduplication, retraction & correction consolidation
 * - Long-term preference synthesis, session compaction & Knapp evaluation
 * - Idle memory metabolism (decay, pruning, promotion)
 *
 * Runs strictly asynchronously in background workers/jobs so foreground chat stays fast.
 */

export function getSlowBrainModel(): string {
  return getSlowBrainConfig().model;
}

export function createSlowBrainClient(): OpenAI {
  return new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
    baseURL: process.env.OPENAI_BASE_URL || "https://api.deepseek.com",
    timeout: 35_000,
    maxRetries: 0,
  });
}

export function buildSlowBrainRequestPayload(options: {
  model: string;
  messages: OpenAI.ChatCompletionMessageParam[];
  temperature: number;
  maxTokens: number;
  thinkingMode: SlowThinkingMode;
  jsonMode?: boolean;
}): Record<string, any> {
  const {
    model,
    messages,
    temperature,
    maxTokens,
    thinkingMode,
    jsonMode = true,
  } = options;

  const payload: Record<string, any> = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens,
    ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
  };

  if (thinkingMode === "disabled") {
    payload.thinking = { type: "disabled" };
  } else if (thinkingMode === "low") {
    payload.reasoning_effort = "low";
  } else if (thinkingMode === "enabled") {
    payload.thinking = { type: "enabled" };
  }
  return payload;
}

export async function runSlowBrainCompletion(options: {
  messages: OpenAI.ChatCompletionMessageParam[];
  temperature?: number;
  maxTokens?: number;
  thinkingMode?: SlowThinkingMode;
  jsonMode?: boolean;
  client?: OpenAI;
}): Promise<string> {
  const cfg = getSlowBrainConfig();
  const client = options.client || createSlowBrainClient();
  const model = cfg.model;
  const temperature = options.temperature ?? cfg.temperature;
  const maxTokens = options.maxTokens ?? cfg.maxTokens;
  const thinkingMode = options.thinkingMode ?? cfg.thinkingMode;
  const jsonMode = options.jsonMode ?? true;

  const firstPayload = buildSlowBrainRequestPayload({
    model,
    messages: options.messages,
    temperature,
    maxTokens,
    thinkingMode,
    jsonMode,
  });

  const first = await client.chat.completions.create(firstPayload as any);
  let text = first.choices?.[0]?.message?.content?.trim() || "";
  const finish = first.choices?.[0]?.finish_reason;

  if (finish === "stop" && text) {
    return text;
  }

  // Fallback once with thinking disabled if reasoning consumed max_tokens budget.
  if (thinkingMode !== "disabled") {
    const fallbackPayload = buildSlowBrainRequestPayload({
      model,
      messages: options.messages,
      temperature,
      maxTokens: Math.min(maxTokens, 1400),
      thinkingMode: "disabled",
      jsonMode,
    });
    const fallback = await client.chat.completions.create(fallbackPayload as any);
    text = fallback.choices?.[0]?.message?.content?.trim() || "";
    if (fallback.choices?.[0]?.finish_reason === "stop" && text) {
      return text;
    }
  }

  throw new Error("Incomplete slow-brain response");
}

/** Schedules an asynchronous background slow-brain task without blocking foreground chat. */
export function scheduleBackgroundSlowBrain(label: string, task: () => Promise<unknown>): void {
  Promise.resolve()
    .then(task)
    .catch((err) => {
      console.warn(`[slow-brain] ${label} degraded`, err instanceof Error ? err.message : "unknown");
    });
}
