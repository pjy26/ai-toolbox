export type ArchMode = "v2" | "legacy";
export type InteractionLearningMode = "v1" | "off";
export type FastThinkingMode = "disabled" | "low" | "auto";
export type SlowThinkingMode = "disabled" | "low" | "enabled";

export interface FastBrainConfig {
  model: string;
  thinkingMode: FastThinkingMode;
  maxTokens: number;
}

export interface ThinkingModuleConfig {
  enabled: boolean;
  model: string;
  thinkingMode: "disabled";
  maxTokens: number;
  timeoutMs: number;
}

export interface ExpressionBrainConfig {
  model: string;
  thinkingMode: FastThinkingMode;
  maxTokens: number;
}

export interface SlowBrainConfig {
  model: string;
  thinkingMode: SlowThinkingMode;
  temperature: number;
  maxTokens: number;
}

export interface MemoryRetrievalConfig {
  mode: ArchMode;
  defaultTopK: number;
  hardMaxTopK: number;
  highFreqTopK: number;
  maxInjectionTokens: number;
  highFreqGapMinutes: number;
  longAbsenceHours: number;
}

function readNumEnv(keys: string[], fallback: number, min: number, max: number): number {
  for (const key of keys) {
    const raw = process.env[key]?.trim();
    if (!raw) continue;
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      return Math.min(max, Math.max(min, parsed));
    }
  }
  return fallback;
}

export function getFastBrainConfig(): FastBrainConfig {
  const model =
    process.env.COMPANION_FAST_MODEL?.trim() ||
    process.env.OPENAI_MODEL?.trim() ||
    "deepseek-flash";
  const rawThinking = process.env.COMPANION_FAST_THINKING_MODE?.trim().toLowerCase();
  const thinkingMode: FastThinkingMode =
    rawThinking === "low" || rawThinking === "auto" || rawThinking === "disabled"
      ? rawThinking
      : "disabled";
  const defaultMaxTokens = thinkingMode === "disabled" ? 800 : 1600;
  return {
    model,
    thinkingMode,
    maxTokens: Math.round(readNumEnv(["COMPANION_FAST_MAX_TOKENS"], defaultMaxTokens, 100, 4096)),
  };
}

export function getThinkingModuleConfig(
  env: Record<string, string | undefined> = process.env,
): ThinkingModuleConfig {
  const flag = (env.AMARA_THINKING_ENABLED || "").trim().toLowerCase();
  const enabled = flag !== "0" && flag !== "false" && flag !== "off";
  const model =
    env.COMPANION_ANALYSIS_MODEL?.trim() ||
    env.COMPANION_FAST_MODEL?.trim() ||
    env.OPENAI_MODEL?.trim() ||
    "deepseek-flash";
  const readLocalNum = (key: string, fallback: number, min: number, max: number) => {
    const raw = env[key]?.trim();
    if (!raw) return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
  };
  return {
    enabled,
    model,
    thinkingMode: "disabled",
    maxTokens: Math.round(readLocalNum("COMPANION_ANALYSIS_MAX_TOKENS", 260, 80, 1024)),
    timeoutMs: Math.round(readLocalNum("COMPANION_ANALYSIS_TIMEOUT_MS", 5500, 1500, 15000)),
  };
}

export function getExpressionBrainConfig(
  env: Record<string, string | undefined> = process.env,
): ExpressionBrainConfig {
  const model =
    env.COMPANION_PRO_MODEL?.trim() ||
    env.COMPANION_EXPRESSION_MODEL?.trim() ||
    "deepseek-v4-pro";
  const rawThinking = env.COMPANION_PRO_THINKING_MODE?.trim().toLowerCase();
  const thinkingMode: FastThinkingMode =
    rawThinking === "low" || rawThinking === "auto" || rawThinking === "disabled"
      ? rawThinking
      : "disabled";
  const defaultMaxTokens = thinkingMode === "disabled" ? 1000 : 1800;
  const rawMax = env.COMPANION_PRO_MAX_TOKENS?.trim();
  const parsedMax = rawMax ? Number(rawMax) : Number.NaN;
  const maxTokens = Number.isFinite(parsedMax)
    ? Math.round(Math.min(4096, Math.max(100, parsedMax)))
    : defaultMaxTokens;
  return {
    model,
    thinkingMode,
    maxTokens,
  };
}

export function getSlowBrainConfig(): SlowBrainConfig {
  const model =
    process.env.COMPANION_SLOW_MODEL?.trim() ||
    process.env.OPENAI_MODEL?.trim() ||
    "deepseek-flash";
  const rawThinking = process.env.COMPANION_SLOW_THINKING_MODE?.trim().toLowerCase();
  const thinkingMode: SlowThinkingMode =
    rawThinking === "disabled" || rawThinking === "low" || rawThinking === "enabled"
      ? rawThinking
      : "low";
  return {
    model,
    thinkingMode,
    temperature: readNumEnv(["COMPANION_SLOW_TEMPERATURE"], 0.15, 0, 1),
    maxTokens: Math.round(readNumEnv(["COMPANION_SLOW_MAX_TOKENS"], 2400, 200, 8192)),
  };
}

export function getMemoryRetrievalConfig(): MemoryRetrievalConfig {
  const mode: ArchMode =
    process.env.AMARA_MEMORY_MODE?.trim().toLowerCase() === "legacy" ? "legacy" : "v2";
  const hardMaxTopK = Math.round(readNumEnv(["AMARA_MEMORY_HARD_MAX"], 5, 1, 10));
  const defaultTopK = Math.round(readNumEnv(["AMARA_MEMORY_DEFAULT_TOP_K"], 3, 1, hardMaxTopK));
  return {
    mode,
    defaultTopK,
    hardMaxTopK,
    highFreqTopK: Math.round(readNumEnv(["AMARA_MEMORY_HIGH_FREQ_TOP_K"], 2, 0, defaultTopK)),
    maxInjectionTokens: Math.round(readNumEnv(["AMARA_MEMORY_MAX_TOKENS"], 400, 80, 1200)),
    highFreqGapMinutes: readNumEnv(["AMARA_MEMORY_HIGH_FREQ_GAP_MIN"], 15, 1, 180),
    longAbsenceHours: readNumEnv(["AMARA_MEMORY_LONG_ABSENCE_HOURS"], 24, 2, 720),
  };
}

// Applies to the background worker for previously queued turns.
export function getInteractionLearningMode(): InteractionLearningMode {
  const raw = process.env.AMARA_INTERACTION_LEARNING_MODE?.trim().toLowerCase();
  if (raw === "off" || raw === "0" || raw === "false" || raw === "disabled") {
    return "off";
  }
  return "v1";
}
