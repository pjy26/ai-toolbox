import { getChatRhythmConfig } from "./amara-config";

/**
 * User burst batching helpers for WeChat-like multi-message sending.
 * Users can fire off several short messages in a row without waiting for a reply;
 * messages sent within the debounce window are combined into one turn separated by
 * blank lines so storage, history rendering, and memory extraction stay aligned.
 */

export const USER_BURST_DEBOUNCE_MS = 2000;
export const USER_BURST_TYPING_EXTENSION_MS = 1800;
export const USER_BURST_MAX_WAIT_MS = 5000;
export const USER_BURST_MAX_BUBBLES = 5;

export interface UserBurstReferences {
  dream_id?: string;
  letter_id?: string;
  ephemeral?: boolean;
}

export interface UserBurstDraft {
  localId: string;
  parts: string[];
  createdAt: string;
  lastAddedAt: number;
  references: UserBurstReferences;
}

export function joinUserBurst(parts: string[]): string {
  return parts
    .map((part) => part.trim())
    .filter(Boolean)
    .join("\n\n");
}

export function appendToUserBurst(
  draft: UserBurstDraft | null,
  input: {
    text: string;
    nowMs: number;
    nowIso: string;
    createLocalId: () => string;
    references?: UserBurstReferences;
  },
): UserBurstDraft | null {
  const clean = input.text.trim();
  if (!clean) return draft;
  if (!draft) {
    return {
      localId: input.createLocalId(),
      parts: [clean],
      createdAt: input.nowIso,
      lastAddedAt: input.nowMs,
      references: {
        ...(input.references?.dream_id ? { dream_id: input.references.dream_id } : {}),
        ...(input.references?.letter_id ? { letter_id: input.references.letter_id } : {}),
        ...(input.references?.ephemeral ? { ephemeral: true } : {}),
      },
    };
  }
  const nextEphemeral = Boolean(draft.references.ephemeral || input.references?.ephemeral);
  return {
    ...draft,
    parts: [...draft.parts, clean],
    lastAddedAt: input.nowMs,
    references: {
      dream_id: draft.references.dream_id || input.references?.dream_id,
      letter_id: draft.references.letter_id || input.references?.letter_id,
      ...(nextEphemeral ? { ephemeral: true } : {}),
    },
  };
}

/**
 * Computes when a pending user burst should flush to the server.
 * Returns 0 when the burst should flush immediately (e.g. suggestion click or bubble cap).
 */
export function nextUserBurstDelayMs(
  draft: UserBurstDraft,
  options: {
    nowMs: number;
    immediate?: boolean;
    hasDraftInput?: boolean;
    maxBubbles?: number;
    debounceMs?: number;
    typingExtensionMs?: number;
    maxWaitMs?: number;
  },
): number {
  const cfg = getChatRhythmConfig();
  const debounceMs = options.debounceMs ?? cfg.burstDebounceMs;
  const typingExtensionMs = options.typingExtensionMs ?? cfg.burstTypingExtensionMs;
  const maxWaitMs = options.maxWaitMs ?? cfg.burstMaxWaitMs;
  const maxBubbles = options.maxBubbles ?? USER_BURST_MAX_BUBBLES;
  if (options.immediate || draft.parts.length >= maxBubbles) return 0;

  const elapsed = Math.max(0, options.nowMs - draft.lastAddedAt);
  if (elapsed >= maxWaitMs) return 0;

  if (options.hasDraftInput) {
    const remainingCap = maxWaitMs - elapsed;
    return Math.min(typingExtensionMs, Math.max(0, remainingCap));
  }

  return Math.max(0, debounceMs - elapsed);
}
