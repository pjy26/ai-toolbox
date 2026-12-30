import type OpenAI from "openai";
import type { CompanionGenerationResult, CompanionUsage } from "@/lib/companion-model";

/**
 * Prompt debug recorder (developer tool, OFF by default).
 *
 * When `COMPANION_PROMPT_DEBUG` is enabled, every chat turn for an allowed user stores the
 * exact `messages` array sent to DeepSeek, each raw model attempt, the final reply shown to
 * the user, and the request locale and history count into `companion_prompt_debug`. View it at /admin/prompt-debug.
 *
 * Modes:
 *   - unset / "0" / "off"   → disabled (default)
 *   - "1" / "on" / "admin"  → only users in COMPANION_PROMPT_DEBUG_USER_IDS (falls back to ADMIN_USER_IDS)
 *   - "all"                 → every user, but ONLY outside production (NODE_ENV !== "production");
 *                              in production "all" behaves like "admin".
 *
 * Ephemeral (无痕倾诉) turns are never recorded. Rows older than PROMPT_DEBUG_RETENTION_DAYS are
 * deleted opportunistically on each insert. Recording failures never affect the chat.
 */

export const PROMPT_DEBUG_RETENTION_DAYS = 3;
export const PROMPT_DEBUG_MAX_MESSAGE_CHARS = 60_000;
export const PROMPT_DEBUG_MAX_REPLY_CHARS = 20_000;

type Env = Record<string, string | undefined>;

function listEnv(value: string | undefined): string[] {
  return (value || "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

export type PromptDebugMode = "off" | "admin" | "all";

export function resolvePromptDebugMode(env: Env = process.env): PromptDebugMode {
  const flag = (env.COMPANION_PROMPT_DEBUG || "").trim().toLowerCase();
  if (flag === "all") return env.NODE_ENV === "production" ? "admin" : "all";
  if (flag === "1" || flag === "true" || flag === "on" || flag === "admin") return "admin";
  return "off";
}

export function isPromptDebugEnabled(
  userId: string,
  options: { ephemeral?: boolean; env?: Env } = {},
): boolean {
  if (options.ephemeral) return false;
  const env = options.env || process.env;
  const mode = resolvePromptDebugMode(env);
  if (mode === "off") return false;
  if (mode === "all") return true;
  const allowed = listEnv(env.COMPANION_PROMPT_DEBUG_USER_IDS);
  const fallback = allowed.length > 0 ? allowed : listEnv(env.ADMIN_USER_IDS);
  return fallback.includes((userId || "").toLowerCase());
}

export function countPromptLines(text: string | null | undefined): number {
  if (typeof text !== "string") return 0;
  return text.split("\n").filter((line) => line.trim()).length;
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n…[truncated ${text.length - max} chars]` : text;
}

function contentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part: any) => (typeof part?.text === "string" ? part.text : JSON.stringify(part)))
      .join("\n");
  }
  return content == null ? "" : JSON.stringify(content);
}

export interface PromptMessageStat {
  index: number;
  role: string;
  chars: number;
}

/** Plain-text snapshot of the messages array plus per-message character counts. */
export function snapshotPromptMessages(messages: OpenAI.ChatCompletionMessageParam[]): {
  messages: Array<{ role: string; content: string }>;
  stats: { total_chars: number; count: number; items: PromptMessageStat[] };
} {
  const snapshot = messages.map((message) => ({
    role: String(message.role),
    content: clip(contentToText((message as any).content), PROMPT_DEBUG_MAX_MESSAGE_CHARS),
  }));
  const items = snapshot.map((message, index) => ({
    index,
    role: message.role,
    chars: message.content.length,
  }));
  return {
    messages: snapshot,
    stats: {
      total_chars: items.reduce((sum, item) => sum + item.chars, 0),
      count: items.length,
      items,
    },
  };
}

export interface PromptDebugAttempt {
  kind: "primary" | "regenerate";
  temperature: number | null;
  extra_system: string | null;
  text: string | null;
  finish_reason: string | null;
  fallback_used: boolean;
  attempts: number;
  duration_ms: number | null;
  saw_reasoning: boolean;
  usage: CompanionUsage | null;
  error: string | null;
}

export interface PromptDebugBase {
  userId: string;
  companionId: string;
  sessionId: string | null;
  turnId: string;
  requestId: string;
  model: string;
  messages: OpenAI.ChatCompletionMessageParam[];
  meta: Record<string, unknown>;
}

export interface PromptDebugRecorder {
  readonly enabled: boolean;
  setMessages(messages: OpenAI.ChatCompletionMessageParam[]): void;
  setModel(model: string): void;
  setMeta(patch: Record<string, unknown>): void;
  recordAttempt(input: {
    kind: "primary" | "regenerate";
    temperature: number | null;
    extraSystem?: string | null;
    result?: CompanionGenerationResult;
    error?: unknown;
  }): void;
  finish(status: string, finalReply: string | null): Promise<void>;
}

const noopRecorder: PromptDebugRecorder = {
  enabled: false,
  setMessages() {},
  setModel() {},
  setMeta() {},
  recordAttempt() {},
  async finish() {},
};

let warnedUnavailable = false;

export function createPromptDebugRecorder({
  enabled,
  admin,
  base,
}: {
  enabled: boolean;
  admin: any;
  base: PromptDebugBase;
}): PromptDebugRecorder {
  if (!enabled) return noopRecorder;

  const attempts: PromptDebugAttempt[] = [];
  let finished = false;
  const startedAt = Date.now();
  let currentMessages = base.messages;
  let currentModel = base.model;
  let currentMeta: Record<string, unknown> = { ...base.meta };

  return {
    enabled: true,
    setMessages(messages) {
      currentMessages = messages;
    },
    setModel(model) {
      currentModel = model;
    },
    setMeta(patch) {
      currentMeta = { ...currentMeta, ...patch };
    },
    recordAttempt({ kind, temperature, extraSystem = null, result, error }) {
      const err = error as { code?: string; message?: string } | undefined;
      attempts.push({
        kind,
        temperature,
        extra_system: extraSystem,
        text: result ? clip(result.text, PROMPT_DEBUG_MAX_REPLY_CHARS) : null,
        finish_reason: result?.finishReason ?? null,
        fallback_used: Boolean(result?.fallbackUsed),
        attempts: result?.attempts ?? 0,
        duration_ms: result?.durationMs ?? null,
        saw_reasoning: Boolean(result?.sawReasoning),
        usage: result?.usage ?? null,
        error: error ? String(err?.code || err?.message || "UNKNOWN_ERROR") : null,
      });
    },
    async finish(status, finalReply) {
      if (finished) return;
      finished = true;
      try {
        const snapshot = snapshotPromptMessages(currentMessages);
        const lastUser = [...snapshot.messages].reverse().find((message) => message.role === "user");
        const { error } = await admin.from("companion_prompt_debug").insert({
          user_id: base.userId,
          companion_id: base.companionId,
          session_id: base.sessionId,
          turn_id: base.turnId,
          request_id: base.requestId,
          model: currentModel,
          status,
          user_message: lastUser ? clip(lastUser.content, 4_000) : null,
          messages: snapshot.messages,
          message_stats: snapshot.stats,
          attempts,
          final_reply: finalReply ? clip(finalReply, PROMPT_DEBUG_MAX_REPLY_CHARS) : null,
          meta: { ...currentMeta, total_ms: Date.now() - startedAt },
        });
        if (error) throw error;
        const cutoff = new Date(Date.now() - PROMPT_DEBUG_RETENTION_DAYS * 86_400_000).toISOString();
        await admin
          .from("companion_prompt_debug")
          .delete()
          .lt("created_at", cutoff)
          .then(() => undefined, () => undefined);
      } catch (cause) {
        if (!warnedUnavailable) {
          warnedUnavailable = true;
          const err = cause as { code?: string; message?: string };
          console.warn("[prompt-debug] recording unavailable (run migrations/prompt_debug_v1.sql?)", {
            code: err?.code ?? null,
            message: err?.message ?? "unknown",
          });
        }
      }
    },
  };
}
