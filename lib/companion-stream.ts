import { contentSafetyMessage, contentSafetyUnavailableMessage, type ContentReview } from "@/lib/content-safety";
import type { CompanionGenerationResult } from "@/lib/companion-model";
import type { MamoPresentation } from "./pet";
import { normalizeChatReply } from "@/lib/chat-reply";

const KNOWN_MODEL_ERROR_CODES = new Set([
  "MODEL_DEADLINE_EXCEEDED",
  "MODEL_STREAM_IDLE",
  "MODEL_CLIENT_ABORTED",
  "MODEL_INCOMPLETE",
  "MODEL_TRUNCATED",
  "UPSTREAM_CONTENT_FILTER",
  "UPSTREAM_AUTH_ERROR",
  "UPSTREAM_BILLING_ERROR",
  "UPSTREAM_RATE_LIMIT",
  "UPSTREAM_SERVER_ERROR",
  "UPSTREAM_REQUEST_ERROR",
  "UPSTREAM_ERROR",
]);

interface CompanionStreamOptions {
  locale: "en" | "zh";
  requestId: string;
  generate: () => Promise<Pick<CompanionGenerationResult, "text">>;
  regenerate?: (instruction?: string) => Promise<CompanionGenerationResult>;
  /** Reuse the single retry budget. An invalid interpretation must never be replayed on timeout. */
  correction?: (text: string) => { instruction: string; fallback: string } | null;
  formatReply?: (text: string) => string;
  /** Hard near-exact duplicate check: fails closed if retry is still a duplicate. */
  isRepeated?: (text: string) => boolean;
  /** Soft catchphrase repeat check: tries regenerating once, falls back cleanly on timeout/soft-repeat instead of failing the turn. */
  isSoftRepeated?: (text: string) => boolean;
  review: (text: string) => Promise<ContentReview>;
  onPersist: (text: string) => Promise<void | MamoPresentation>;
  onError?: (reason: string) => Promise<void>;
  heartbeatIntervalMs?: number;
}

function localizedStreamErrorMessage(locale: "en" | "zh", code: string): string {
  if (code === "MODEL_DEADLINE_EXCEEDED" || code === "MODEL_STREAM_IDLE") {
    return locale === "zh"
      ? "这次思考有点久，连接超时了，请再发一次或稍候片刻。"
      : "That took a bit too long to finish. Please send again in a moment.";
  }
  if (code === "UPSTREAM_CONTENT_FILTER") {
    return contentSafetyMessage(locale, "output");
  }
  if (code === "UPSTREAM_RATE_LIMIT") {
    return locale === "zh"
      ? "当前消息有点拥挤，稍等几秒再试一下吧。"
      : "Things are a little busy right now. Please try again in a few seconds.";
  }
  return locale === "zh"
    ? "回复生成暂时失败，请稍后再试。"
    : "I couldn’t generate a response just now. Please try again shortly.";
}

/** Model text is never emitted or persisted before the complete output review. */
export function createCompanionStream({
  locale,
  requestId,
  generate,
  regenerate,
  correction,
  formatReply = (text) => normalizeChatReply(text),
  isRepeated,
  isSoftRepeated,
  review,
  onPersist,
  onError,
  heartbeatIntervalMs = 4000,
}: CompanionStreamOptions) {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (value: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(value)}\n\n`));
      controller.enqueue(encoder.encode(": heartbeat\n\n"));
      let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
      if (heartbeatIntervalMs > 0) {
        heartbeatTimer = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(": heartbeat\n\n"));
          } catch {
            if (heartbeatTimer) clearInterval(heartbeatTimer);
            heartbeatTimer = null;
          }
        }, heartbeatIntervalMs);
      }
      const stopHeartbeat = () => {
        if (heartbeatTimer) {
          clearInterval(heartbeatTimer);
          heartbeatTimer = null;
        }
      };

      let phase: "generate" | "review" | "persist" = "generate";
      try {
        const generation = await generate();
        let assistantFull = formatReply(generation.text);
        if (!assistantFull) {
          await onError?.("EMPTY_MODEL_RESPONSE");
          send({
            error: locale === "zh" ? "我这次没能组织好语言，请再发一次。" : "I couldn’t put my thoughts into words. Please send that again.",
            code: "EMPTY_MODEL_RESPONSE",
          });
          controller.close();
          return;
        }

        const repair = correction?.(assistantFull);
        if (regenerate && !repair && isRepeated?.(assistantFull)) {
          const replacement = await regenerate();
          assistantFull = formatReply(replacement.text);
          if (!assistantFull || isRepeated(assistantFull)) {
            await onError?.("REPEATED_MODEL_RESPONSE");
            send({
              error: locale === "zh" ? "我还在整理这句话，请再发一次。" : "I’m still finding the right words. Please send that again.",
              code: "REPEATED_MODEL_RESPONSE",
            });
            controller.close();
            return;
          }
        } else if (regenerate && (repair || isSoftRepeated?.(assistantFull))) {
          try {
            const replacement = await regenerate(repair?.instruction);
            const candidate = formatReply(replacement.text);
            if (candidate && !isRepeated?.(candidate)) {
              assistantFull = candidate;
            }
          } catch {
            // Keep the primary reply for the final check below.
          }
        }

        // Check the selected candidate, including a failed retry, before review and storage.
        assistantFull = correction?.(assistantFull)?.fallback ?? assistantFull;
        phase = "review";
        const outputReview = await review(assistantFull);
        if (outputReview.status !== "allowed") {
          const reason = outputReview.status === "unavailable" ? "OUTPUT_REVIEW_UNAVAILABLE" : "OUTPUT_REVIEW_BLOCKED";
          await onError?.(reason);
          send({
            error: outputReview.status === "unavailable" ? contentSafetyUnavailableMessage(locale) : contentSafetyMessage(locale, "output"),
            code: reason,
          });
          controller.close();
          return;
        }

        phase = "persist";
        const mamo = await onPersist(assistantFull);
        stopHeartbeat();
        for (let offset = 0; offset < assistantFull.length; offset += 24) {
          send({ choices: [{ delta: { content: assistantFull.slice(offset, offset + 24) } }] });
        }
        if (mamo) send({ mamo });
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      } catch (error) {
        stopHeartbeat();
        const err = error as any;
        const rawCode = typeof err?.code === "string" && KNOWN_MODEL_ERROR_CODES.has(err.code) ? err.code : null;
        const wireCode = rawCode || "STREAM_ERROR";
        const diagnosticReason = rawCode || (phase === "persist" ? "PERSIST_ERROR" : "STREAM_ERROR");
        console.error("[companion stream] Request failed", {
          requestId,
          phase,
          name: err instanceof Error ? err.name : "UnknownError",
          status: err?.status ?? null,
          code: diagnosticReason,
        });
        await onError?.(diagnosticReason);
        send({
          error: localizedStreamErrorMessage(locale, wireCode),
          code: wireCode,
        });
        controller.close();
      } finally {
        stopHeartbeat();
      }
    },
  });
}
