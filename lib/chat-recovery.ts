import type { MamoPresentation } from "./pet";
import { readSavedReply } from "./chat-reply";

export interface RecoveredReply {
  reply: string;
  sessionId: string | null;
  userMessageId?: string;
  replyId?: string;
  mamo?: MamoPresentation;
}

export interface RecoverPersistedReplyOptions {
  fetchImpl: typeof fetch;
  requestPayload: string;
  networkError: string;
  isCancelled: () => boolean;
  maxBusyPolls?: number;
  pollDelayMs?: number;
  attemptTimeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Idempotent stream-drop / timeout recovery (P2-02):
 * When an SSE connection drops or times out while the server may have already
 * persisted the reply under `client_turn_id`, re-sending the EXACT same
 * `client_turn_id` hits `begin_companion_turn`'s `state = 'complete'` replay
 * branch (or polls briefly through `409 busy`), delivering the saved reply
 * without duplicating messages and without requiring a manual page refresh.
 */
export async function recoverPersistedReply({
  fetchImpl,
  requestPayload,
  networkError,
  isCancelled,
  maxBusyPolls = 2,
  pollDelayMs = 2000,
  attemptTimeoutMs = 15_000,
  sleep = defaultSleep,
}: RecoverPersistedReplyOptions): Promise<RecoveredReply | null> {
  if (isCancelled()) return null;

  const callOnce = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), attemptTimeoutMs);
    try {
      return await fetchImpl("/api/companion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: requestPayload,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    await sleep(Math.min(1200, pollDelayMs));
    if (isCancelled()) return null;

    let response = await callOnce();
    let polls = 0;
    while (response.status === 409 && polls < maxBusyPolls) {
      const problem = await response.json().catch(() => ({})) as { code?: string };
      if (problem.code !== "busy") return null;
      polls += 1;
      await sleep(pollDelayMs);
      if (isCancelled()) return null;
      response = await callOnce();
    }

    if (isCancelled() || !response.ok || !response.body) return null;
    let mamo: MamoPresentation | undefined;
    const reply = await readSavedReply(response, networkError, undefined, event => { mamo = event; });
    if (isCancelled() || !reply.trim()) return null;

    return {
      reply,
      ...(mamo ? { mamo } : {}),
      sessionId: response.headers.get("x-session-id"),
      userMessageId: response.headers.get("x-user-message-id") || undefined,
      replyId: response.headers.get("x-reply-message-id") || undefined,
    };
  } catch {
    return null;
  }
}
