import { readMamoPresentation, type MamoPresentation } from "./pet";
import { memoryTextSimilarity, normalizeMemoryText } from "./memory-reliability";
import { getChatRhythmConfig, type ArchMode } from "./amara-config";
import {
  computeInterBubblePauseMs,
  hasProtectedCopyableContent,
  splitChatReplyProtected,
  splitLongProseIntoBubbles,
} from "./chat-rhythm";

/** Blank lines separate companion bubbles while preserving protected code/quotes/links/drafts. */
export function splitChatReply(text: string): string[] {
  return splitChatReplyProtected(text);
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

const EN_STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "but", "by", "for", "from", "have",
  "i", "if", "in", "is", "it", "its", "me", "my", "of", "on", "or", "so", "that",
  "the", "this", "to", "was", "we", "with", "you", "your", "i'm", "you're", "it's",
]);

function extractEnglishPhrases(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9'\s]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const phrases = new Set<string>();
  for (const n of [5, 4]) {
    for (let i = 0; i <= tokens.length - n; i += 1) {
      const slice = tokens.slice(i, i + n);
      const contentCount = slice.filter((w) => !EN_STOP_WORDS.has(w) && w.length >= 2).length;
      const joined = slice.join(" ");
      if (contentCount >= 3 && joined.length >= 14) {
        phrases.add(joined);
      }
    }
  }
  return phrases;
}

const ZH_COMMON_PHRASE_STOP_PATTERN =
  /^(?:今天晚上|昨天晚上|明天晚上|今天下午|今天早上|我在这边|我也觉得|其实我也|你的感受|不用着急|慢慢来吧|没关系的|你可以先|现在怎么|什么时候|如果觉得|有没有想|不是故意|确实挺|我能理解|听起来挺|先别着急|我一直都|就在这边)$/;

function extractChinesePhrases(text: string): Set<string> {
  // Catch 6–8 char repeated clauses plus specific 4–5 char non-generic catchphrase loops
  // (like "快去睡吧"), while ignoring everyday 4-char conversational connectors.
  const segments = text.match(/[\u4e00-\u9fff]{4,}/g) || [];
  const phrases = new Set<string>();
  for (const seg of segments) {
    for (const n of [8, 7, 6, 5, 4]) {
      for (let i = 0; i <= seg.length - n; i += 1) {
        const sub = seg.slice(i, i + n);
        if (n <= 5 && ZH_COMMON_PHRASE_STOP_PATTERN.test(sub)) continue;
        phrases.add(sub);
      }
    }
  }
  return phrases;
}

function overlapsUserTopic(phrase: string, userTopicLower: string, locale: "en" | "zh"): boolean {
  if (!userTopicLower) return false;
  const lower = phrase.toLowerCase();
  if (userTopicLower.includes(lower)) return true;
  if (locale === "zh" && lower.length >= 4) {
    const coreLen = lower.length >= 5 ? 4 : 3;
    for (let i = 0; i <= lower.length - coreLen; i += 1) {
      if (userTopicLower.includes(lower.slice(i, i + coreLen))) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Detects genuine phrase-level repetition loops across recent assistant turns (e.g., repeating
 * the same catchphrase or send-off across 3+ turns even when surrounding wording varies).
 * Ignores topic terms echoed from the current user message so multi-turn focus on the same
 * subject does not false-trigger.
 */
export function findRepeatedPhraseInRecentReplies(
  candidate: string,
  recentAssistantReplies: string[],
  locale: "en" | "zh",
  currentUserMessage = "",
): string | null {
  const cleanCandidate = (candidate || "").trim();
  const window = recentAssistantReplies
    .map((r) => (r || "").trim())
    .filter(Boolean)
    .slice(-5);
  if (!cleanCandidate || window.length < 2) return null;

  const extract = locale === "zh" ? extractChinesePhrases : extractEnglishPhrases;
  const candidatePhrases = extract(cleanCandidate);
  if (candidatePhrases.size === 0) return null;

  const userTopicLower = (currentUserMessage || "").toLowerCase();
  const historySets = window.map((reply) => extract(reply));
  let bestPhrase: string | null = null;
  let bestHits = 0;

  for (const phrase of candidatePhrases) {
    if (overlapsUserTopic(phrase, userTopicLower, locale)) continue;
    let hits = 0;
    for (const set of historySets) {
      if (set.has(phrase)) hits += 1;
    }
    if (hits >= 2 && (hits > bestHits || (hits === bestHits && phrase.length > (bestPhrase?.length || 0)))) {
      bestHits = hits;
      bestPhrase = phrase;
    }
  }
  return bestPhrase;
}

/** Remove empty/repeated bubbles and cap a reply without splitting protected blocks. */
export function normalizeChatReply(text: string, maxBubbles = 3): string {
  const limit = Math.max(1, Math.min(4, Math.floor(maxBubbles)));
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

  if (cleaned.some((b) => hasProtectedCopyableContent(b))) {
    return cleaned.join("\n\n");
  }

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
  crisisMode?: boolean;
  distressMode?: boolean;
  ephemeralMode?: boolean;
  isPureFiller?: boolean;
  rhythmMode?: ArchMode;
}

/**
 * Decides the maximum bubble count for an assistant turn:
 * - 1 for quiet, single rhythm, crisis, ephemeral, or pure filler.
 * - Up to 2 during distress or immediately after a multi-bubble (>=3) streak.
 * - Up to 4 (configurable) for natural v2 multi-beat replies.
 */
export function resolveTurnMaxBubbles(input: TurnBubblePolicyInput): 1 | 2 | 3 | 4 {
  const cfg = getChatRhythmConfig();
  const mode = input.rhythmMode ?? cfg.mode;
  if (input.persona === "quiet") return 1;
  if (input.bubbleSplit === "single") return 1;
  if (input.crisisMode || input.ephemeralMode || input.isPureFiller) return 1;
  if (input.distressMode) return mode === "legacy" ? 1 : 2;

  const prevCount = input.previousAssistantReply
    ? splitChatReply(input.previousAssistantReply).length
    : 0;

  if (mode === "legacy") {
    return prevCount > 1 ? 1 : 2;
  }

  if (prevCount >= 3) return 2;
  return cfg.maxBubbles;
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
  maxBubbles?: 1 | 2 | 3 | 4;
  persona?: string | null;
  rhythmMode?: ArchMode;
}

/**
 * Deduplicates and shapes companion bubbles naturally:
 * - Preserves intact copyable code blocks, quotes, links, and structured drafts.
 * - Short replies stay 1 bubble.
 * - Longer casual replies flow naturally into 2-4 semantic bubbles (respecting maxBubbles).
 */
export function formatCompanionReply(
  text: string,
  { locale, maxBubbles, persona, rhythmMode }: FormatCompanionReplyOptions,
): string {
  const cfg = getChatRhythmConfig();
  const mode = rhythmMode ?? cfg.mode;
  const rawLimit = maxBubbles ?? (mode === "legacy" ? 1 : cfg.maxBubbles);
  const effectiveLimit = (persona === "quiet" ? 1 : Math.max(1, Math.min(4, rawLimit))) as 1 | 2 | 3 | 4;

  const kept: string[] = [];
  for (const part of splitChatReply(text)) {
    if (kept.some((existing) => isNearDuplicateReply(part, existing))) continue;
    kept.push(part);
  }
  if (kept.length === 0) return "";

  const containsProtected = kept.some((part) => hasProtectedCopyableContent(part));
  if (containsProtected) {
    // Keep at most 1 conversational lead-in + 1 intact protected artifact bubble (or 1 single bubble).
    if (kept.length <= 2) return kept.join("\n\n");
    const firstProtectedIdx = kept.findIndex((p) => hasProtectedCopyableContent(p));
    if (firstProtectedIdx === 0) {
      return kept.join("\n\n");
    }
    const lead = joinBubblesIntoOne(kept.slice(0, firstProtectedIdx), locale);
    const body = kept.slice(firstProtectedIdx).join("\n\n");
    return lead ? `${lead}\n\n${body}` : body;
  }

  if (mode === "legacy") {
    if (kept.length === 1) return kept[0];
    if (effectiveLimit <= 1) return joinBubblesIntoOne(kept, locale);
    const first = kept[0];
    const rest = joinBubblesIntoOne(kept.slice(1), locale);
    if (isShortMicroReactionBubble(first, locale) && rest && !ABRUPT_PIVOT_PREFIX.test(rest)) {
      return `${first}\n\n${rest}`;
    }
    return joinBubblesIntoOne(kept, locale);
  }

  // v2 natural rhythm
  if (effectiveLimit <= 1) {
    return joinBubblesIntoOne(kept, locale);
  }

  if (kept.length === 1) {
    const split = splitLongProseIntoBubbles(kept[0], locale, effectiveLimit);
    return split.join("\n\n");
  }

  // Filter abrupt pivot splits only when merging two tiny disconnected fragments isn't desired;
  // otherwise keep natural 2..effectiveLimit beats, merging overflow into the last bubble.
  if (kept.length <= effectiveLimit) {
    // Merge isolated abrupt-pivot 2nd bubble only if first bubble is long and pivot starts with "对了..."
    if (kept.length === 2 && ABRUPT_PIVOT_PREFIX.test(kept[1]) && !isShortMicroReactionBubble(kept[0], locale)) {
      return joinBubblesIntoOne(kept, locale);
    }
    return kept.join("\n\n");
  }

  const head = kept.slice(0, effectiveLimit - 1);
  const tail = joinBubblesIntoOne(kept.slice(effectiveLimit - 1), locale);
  return [...head, tail].filter(Boolean).join("\n\n");
}

export function replyBubbleDelay(nextBubble: string, options?: { mode?: ArchMode }): number {
  return computeInterBubblePauseMs(nextBubble, options);
}

/** A dropped connection before DONE is retryable using the same turn ID. */
export async function readSavedReply(
  response: Response,
  fallback: string,
  onChunk?: (delta: string, fullText: string) => void,
  onMamo?: (mamo: MamoPresentation) => void,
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
    const mamo = readMamoPresentation(event.mamo);
    if (mamo) onMamo?.(mamo);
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
