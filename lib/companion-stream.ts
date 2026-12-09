import { contentSafetyMessage, contentSafetyUnavailableMessage, type ContentReview } from "@/lib/content-safety";
import type { CompanionGenerationResult } from "@/lib/companion-model";
import { normalizeChatReply } from "@/lib/chat-reply";

interface CompanionStreamOptions {
  locale: "en" | "zh";
  requestId: string;
  generate: () => Promise<CompanionGenerationResult>;
  regenerate?: () => Promise<CompanionGenerationResult>;
  formatReply?: (text: string) => string;
  isRepeated?: (text: string) => boolean;
  review: (text: string) => Promise<ContentReview>;
  onPersist: (text: string) => Promise<void>;
  onError?: (reason: string) => Promise<void>;
}

/** Model text is never emitted or persisted before the complete output review. */
export function createCompanionStream({
  locale,
  requestId,
  generate,
  regenerate,
  formatReply = (text) => normalizeChatReply(text),
  isRepeated,
  review,
  onPersist,
  onError,
}: CompanionStreamOptions) {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (value: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(value)}\n\n`));
      controller.enqueue(encoder.encode(": heartbeat\n\n"));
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

        if (regenerate && isRepeated?.(assistantFull)) {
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
        }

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

        await onPersist(assistantFull);
        for (let offset = 0; offset < assistantFull.length; offset += 24) {
          send({ choices: [{ delta: { content: assistantFull.slice(offset, offset + 24) } }] });
        }
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      } catch (error) {
        const err = error as any;
        console.error("[companion stream] Request failed", {
          requestId,
          name: err instanceof Error ? err.name : "UnknownError",
          status: err?.status ?? null,
          code: err?.code ?? null,
        });
        await onError?.("STREAM_ERROR");
        send({
          error: locale === "zh" ? "回复生成暂时失败，请稍后再试。" : "I couldn’t generate a response just now. Please try again shortly.",
          code: "STREAM_ERROR",
        });
        controller.close();
      }
    },
  });
}
