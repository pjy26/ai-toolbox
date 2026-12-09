import { memoryTextSimilarity, normalizeMemoryText } from "./memory-reliability";

/** Blank lines separate companion bubbles in storage and in model history. */
export function splitChatReply(text: string): string[] {
  return text
    .split(/\r?\n\s*\r?\n+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Conservative repetition detection: changed numbers always remain distinct. */
export function isNearDuplicateReply(candidate: string, previous: string): boolean {
  const left = normalizeMemoryText(candidate);
  const right = normalizeMemoryText(previous);
  if (!left || !right) return false;
  if (left === right) return true;
  if (Math.min(left.length, right.length) < 4) return false;
  const numbers = (value: string) => value.match(/\d+(?:\.\d+)?/g)?.join("|") || "";
  if (numbers(left) !== numbers(right)) return false;
  return memoryTextSimilarity(left, right) >= 0.9;
}

/** Remove empty/repeated bubbles and cap a reply without increasing its length. */
export function normalizeChatReply(text: string, maxBubbles = 3): string {
  const limit = Math.max(1, Math.min(3, Math.floor(maxBubbles)));
  const kept: string[] = [];
  for (const part of splitChatReply(text)) {
    if (kept.some((existing) => isNearDuplicateReply(part, existing))) continue;
    kept.push(part);
  }
  if (kept.length > limit) {
    const tail = kept.splice(limit - 1).join("\n");
    kept.push(tail);
  }
  return kept.join("\n\n");
}

const ZH_TERMINAL_PUNCT = /[。！？…~～，,；;：:?!.、]$/;
const CJK_TAIL_CHAR = /[\u4e00-\u9fff]$/;
const INTERNAL_CLAUSE_PUNCT = /[，。；！？,;?!]/;
const ABRUPT_PIVOT_PREFIX = /^(?:对了|顺便|还有|话说|不过话说|说到这个|by the way\b|btw\b|anyway\b|also,)/i;

/** Smoothly merge multiple blank-line-separated bubbles into one cohesive message. */
export function joinBubblesIntoOne(bubbles: string[], locale: "en" | "zh"): string {
  const cleaned = bubbles.map((part) => part.trim()).filter(Boolean);
  if (cleaned.length === 0) return "";
  if (cleaned.length === 1) return cleaned[0];

  let merged = cleaned[0];
  for (let i = 1; i < cleaned.length; i += 1) {
    const next = cleaned[i];
    if (locale === "zh") {
      if (ZH_TERMINAL_PUNCT.test(merged)) {
        merged = `${merged}${next}`;
      } else if (CJK_TAIL_CHAR.test(merged)) {
        merged = `${merged}，${next}`;
      } else {
        merged = `${merged} ${next}`;
      }
    } else {
      merged = `${merged} ${next}`;
    }
  }
  return merged;
}

export interface TurnBubblePolicyInput {
  persona?: string | null;
  bubbleSplit?: "single" | "natural" | null;
  previousAssistantReply?: string | null;
  distressMode?: boolean;
  ephemeralMode?: boolean;
  isPureFiller?: boolean;
}

/**
 * Decides the maximum bubble count for an assistant turn.
 * Enforces single-bubble replies for quiet persona, calibrated single-bubble rhythm,
 * distress/ephemeral/filler turns, and prevents back-to-back multi-bubble streaks.
 */
export function resolveTurnMaxBubbles(input: TurnBubblePolicyInput): 1 | 2 {
  if (input.persona === "quiet") return 1;
  if (input.bubbleSplit === "single") return 1;
  if (input.distressMode || input.ephemeralMode || input.isPureFiller) return 1;
  if (
    input.previousAssistantReply &&
    splitChatReply(input.previousAssistantReply).length > 1
  ) {
    return 1;
  }
  return 2;
}

function isShortMicroReactionBubble(bubble: string, locale: "en" | "zh"): boolean {
  const trimmed = bubble.trim();
  if (!trimmed || trimmed.includes("\n")) return false;
  const inner = trimmed.replace(/[。！？…~～?!.]+$/, "");
  if (INTERNAL_CLAUSE_PUNCT.test(inner)) return false;

  if (locale === "zh") {
    return trimmed.length <= 8;
  }
  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
  return trimmed.length <= 22 && wordCount <= 4;
}

export interface FormatCompanionReplyOptions {
  locale: "en" | "zh";
  maxBubbles?: 1 | 2;
  persona?: string | null;
}

/**
 * Deduplicates and formats a companion reply so single cohesive bubbles are the default
 * and accidental multi-paragraph LLM outputs collapse cleanly instead of sending
 * disconnected double-bubbles every turn.
 */
export function formatCompanionReply(
  text: string,
  { locale, maxBubbles = 1, persona }: FormatCompanionReplyOptions,
): string {
  const kept: string[] = [];
  for (const part of splitChatReply(text)) {
    if (kept.some((existing) => isNearDuplicateReply(part, existing))) continue;
    kept.push(part);
  }
  if (kept.length === 0) return "";
  if (kept.length === 1) return kept[0];

  const effectiveLimit = persona === "quiet" ? 1 : maxBubbles;
  if (effectiveLimit <= 1) {
    return joinBubblesIntoOne(kept, locale);
  }

  const first = kept[0];
  const rest = joinBubblesIntoOne(kept.slice(1), locale);
  if (
    isShortMicroReactionBubble(first, locale) &&
    rest &&
    !ABRUPT_PIVOT_PREFIX.test(rest)
  ) {
    return `${first}\n\n${rest}`;
  }

  return joinBubblesIntoOne(kept, locale);
}

export function replyBubbleDelay(nextBubble: string): number {
  return Math.min(1500, Math.max(600, 600 + nextBubble.trim().length * 24));
}

/** A dropped connection before DONE is retryable using the same turn ID. */
export async function readSavedReply(
  response: Response,
  fallback: string,
  onChunk?: (delta: string, fullText: string) => void,
): Promise<string> {
  let text = "";
  let sawDone = false;

  const parseLine = (line: string) => {
    if (!line.startsWith("data: ")) return;
    const raw = line.slice(6).trim();
    if (raw === "[DONE]") {
      sawDone = true;
      return;
    }
    const event = JSON.parse(raw);
    if (event.error) throw Error(event.error);
    const delta = event.choices?.[0]?.delta?.content || "";
    if (delta) {
      text += delta;
      onChunk?.(delta, text);
    }
  };

  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          parseLine(line);
          if (sawDone && text) return text;
        }
      }
      buffer += decoder.decode();
      if (buffer) {
        for (const line of buffer.split(/\r?\n/)) {
          parseLine(line);
          if (sawDone && text) return text;
        }
      }
    } finally {
      reader.releaseLock();
    }
  } else {
    const body = await response.text();
    for (const line of body.split(/\r?\n/)) {
      parseLine(line);
      if (sawDone && text) return text;
    }
  }

  if (sawDone && text) return text;
  throw Error(fallback);
}
