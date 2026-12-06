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
