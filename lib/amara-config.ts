/**
 * Centralized, testable, rollback-friendly runtime configuration for Amara's
 * prompt architecture, fast/slow brain split, chat rhythm, and memory recall.
 */

export type ArchMode = "v2" | "legacy";
export type InteractionLearningMode = "v1" | "off";
export type CuriosityGuidanceMode = "v1" | "off";
export type DigitalInnerLifeMode = "v1" | "off";
export type FastThinkingMode = "disabled" | "low" | "auto";
export type SlowThinkingMode = "disabled" | "low" | "enabled";

export interface FastBrainConfig {
  model: string;
  thinkingMode: FastThinkingMode;
  temperature: number;
  regenerateTemperature: number;
  topP: number;
  frequencyPenalty: number;
  presencePenalty: number;
  maxTokens: number;
}

export interface SlowBrainConfig {
  model: string;
  thinkingMode: SlowThinkingMode;
  temperature: number;
  maxTokens: number;
}

export interface ChatRhythmConfig {
  mode: ArchMode;
  initialPauseMinMs: number;
  initialPauseMaxMs: number;
  bubblePauseMinMs: number;
  bubblePauseMaxMs: number;
  maxBubbles: 1 | 2 | 3 | 4;
  burstDebounceMs: number;
  burstTypingExtensionMs: number;
  burstMaxWaitMs: number;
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

export function getPromptArchMode(): ArchMode {
  return process.env.AMARA_PROMPT_MODE?.trim().toLowerCase() === "legacy" ? "legacy" : "v2";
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
    temperature: readNumEnv(["COMPANION_FAST_TEMPERATURE"], 0.85, 0, 1.5),
    regenerateTemperature: readNumEnv(["COMPANION_FAST_REGEN_TEMPERATURE"], 0.92, 0, 1.5),
    topP: readNumEnv(["COMPANION_FAST_TOP_P"], 0.92, 0.1, 1),
    frequencyPenalty: readNumEnv(["COMPANION_FAST_FREQUENCY_PENALTY"], 0.25, -2, 2),
    presencePenalty: readNumEnv(["COMPANION_FAST_PRESENCE_PENALTY"], 0.15, -2, 2),
    maxTokens: Math.round(readNumEnv(["COMPANION_FAST_MAX_TOKENS"], defaultMaxTokens, 100, 4096)),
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

export function getChatRhythmConfig(): ChatRhythmConfig {
  const rawMode =
    process.env.AMARA_RHYTHM_MODE?.trim().toLowerCase() ||
    process.env.NEXT_PUBLIC_AMARA_RHYTHM_MODE?.trim().toLowerCase();
  const mode: ArchMode = rawMode === "legacy" ? "legacy" : "v2";
  const initialPauseMinMs = Math.round(
    readNumEnv(["NEXT_PUBLIC_AMARA_INITIAL_PAUSE_MIN_MS", "AMARA_INITIAL_PAUSE_MIN_MS"], 800, 0, 10000),
  );
  const initialPauseMaxMs = Math.round(
    readNumEnv(
      ["NEXT_PUBLIC_AMARA_INITIAL_PAUSE_MAX_MS", "AMARA_INITIAL_PAUSE_MAX_MS"],
      Math.max(2500, initialPauseMinMs),
      initialPauseMinMs,
      15000,
    ),
  );
  const bubblePauseMinMs = Math.round(
    readNumEnv(["NEXT_PUBLIC_AMARA_BUBBLE_PAUSE_MIN_MS", "AMARA_BUBBLE_PAUSE_MIN_MS"], 700, 0, 10000),
  );
  const bubblePauseMaxMs = Math.round(
    readNumEnv(
      ["NEXT_PUBLIC_AMARA_BUBBLE_PAUSE_MAX_MS", "AMARA_BUBBLE_PAUSE_MAX_MS"],
      Math.max(2400, bubblePauseMinMs),
      bubblePauseMinMs,
      15000,
    ),
  );
  const rawMaxBubbles = Math.round(
    readNumEnv(["NEXT_PUBLIC_AMARA_MAX_BUBBLES", "AMARA_MAX_BUBBLES"], mode === "legacy" ? 2 : 4, 1, 4),
  );
  const maxBubbles = (rawMaxBubbles <= 1 ? 1 : rawMaxBubbles === 2 ? 2 : rawMaxBubbles === 3 ? 3 : 4) as 1 | 2 | 3 | 4;
  return {
    mode,
    initialPauseMinMs,
    initialPauseMaxMs,
    bubblePauseMinMs,
    bubblePauseMaxMs,
    maxBubbles,
    burstDebounceMs: Math.round(
      readNumEnv(["NEXT_PUBLIC_AMARA_BURST_DEBOUNCE_MS", "AMARA_BURST_DEBOUNCE_MS"], 2000, 200, 8000),
    ),
    burstTypingExtensionMs: Math.round(
      readNumEnv(["NEXT_PUBLIC_AMARA_BURST_EXTENSION_MS", "AMARA_BURST_EXTENSION_MS"], 1800, 200, 8000),
    ),
    burstMaxWaitMs: Math.round(
      readNumEnv(["NEXT_PUBLIC_AMARA_BURST_MAX_WAIT_MS", "AMARA_BURST_MAX_WAIT_MS"], 5000, 1000, 15000),
    ),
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

/**
 * Rollback switch for interaction-feedback learning:
 * - "v1" (default): read verified interaction events, run deterministic policy, separate retrieval from prompt input.
 * - "off": instant zero-downtime rollback to pre-change behavior.
 */
export function getInteractionLearningMode(): InteractionLearningMode {
  const raw = process.env.AMARA_INTERACTION_LEARNING_MODE?.trim().toLowerCase();
  if (raw === "off" || raw === "0" || raw === "false" || raw === "disabled") {
    return "off";
  }
  return "v1";
}

export function getInteractionReadTimeoutMs(): number {
  return Math.round(readNumEnv(["AMARA_INTERACTION_READ_TIMEOUT_MS"], 500, 50, 3000));
}

/**
 * Rollback switch for Phase 2 natural curiosity & self-disclosure guidance:
 * - "v1" (default): lightweight zero-LLM conversation guidance (detail curiosity,
 *   reciprocal self-disclosure, contrast reflection, memory continuation, leaving space,
 *   anti-interview question pacing, and per-topic familiarity/boundary isolation).
 * - "off": instant zero-downtime rollback to Phase 1 behavior.
 */
export function getCuriosityGuidanceMode(): CuriosityGuidanceMode {
  const raw = process.env.AMARA_CURIOSITY_GUIDANCE_MODE?.trim().toLowerCase();
  if (raw === "off" || raw === "0" || raw === "false" || raw === "disabled") {
    return "off";
  }
  return "v1";
}

/**
 * Rollback switch for legitimate digital endogenous inner-life injection:
 * - "v1" (default): dynamic time-aware & persona-matched digital inner-moment cues
 *   (`foreground` when handed the floor / asked what Amara is up to; `ambient` on casual
 *   turns with anti-echo cooldown; `off` on crisis/distress/tasks/boundaries/handoffs).
 * - "off": instant zero-downtime rollback to zero inner-life injection.
 */
export function getDigitalInnerLifeMode(): DigitalInnerLifeMode {
  const raw = process.env.AMARA_INNER_LIFE_MODE?.trim().toLowerCase();
  if (raw === "off" || raw === "0" || raw === "false" || raw === "disabled") {
    return "off";
  }
  return "v1";
}
