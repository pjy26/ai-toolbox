import { getChatRhythmConfig, type ArchMode } from "./amara-config";

const PROTECTED_FENCE_RE = /```[\s\S]*?```|~~~[\s\S]*?~~~/g;
const PROTECTED_PLACEHOLDER_PREFIX = "\uE000PROTECTED_BLOCK_";
const PROTECTED_PLACEHOLDER_SUFFIX = "\uE001";

export interface ProtectedTextSegment {
  type: "prose" | "protected";
  text: string;
}

/**
 * Identifies fenced code blocks, multi-line quote blocks, long unsplit quotes/drafts,
 * markdown tables, and structured lists that must remain intact for copy/paste.
 */
export function hasProtectedCopyableContent(text: string): boolean {
  const clean = (text || "").trim();
  if (!clean) return false;
  if (/```[\s\S]*?```|~~~[\s\S]*?~~~/.test(clean)) return true;
  if (/^>\s+.+(?:\r?\n>\s*.*)+$/m.test(clean)) return true;
  if (/^\|.+\|\r?\n\|[\s:|-]+\|/m.test(clean)) return true;
  // Multi-item numbered/bulleted draft or recipe/checklist (>= 3 items).
  const listItems = clean.match(/^(?:[-*+]\s+|\d{1,2}[.)、]\s+).+/gm);
  if (listItems && listItems.length >= 3) return true;
  // Multi-paragraph literal quote wrapped in Chinese/English quotation marks.
  if (/(?:「[\s\S]*?\r?\n\s*\r?\n[\s\S]*?」|“[\s\S]*?\r?\n\s*\r?\n[\s\S]*?”)/.test(clean)) {
    return true;
  }
  return false;
}

/**
 * Splits a reply into bubbles while NEVER splitting inside fenced code blocks,
 * multi-line blockquotes, multi-paragraph literal quotes, markdown tables, or
 * contiguous URL + explanation lines.
 */
export function splitChatReplyProtected(text: string): string[] {
  const raw = (text || "").trim();
  if (!raw) return [];

  const protectedBlocks: string[] = [];
  let masked = raw.replace(PROTECTED_FENCE_RE, (match) => {
    const idx = protectedBlocks.length;
    protectedBlocks.push(match.trim());
    return `${PROTECTED_PLACEHOLDER_PREFIX}${idx}${PROTECTED_PLACEHOLDER_SUFFIX}`;
  });

  // Protect multi-paragraph Chinese/English literal quotes (`「...\n\n...」` / `“...\n\n...”`).
  masked = masked.replace(/(?:「[^」]{6,}」|“[^”]{6,}”)/g, (match) => {
    if (!/\r?\n\s*\r?\n/.test(match)) return match;
    const idx = protectedBlocks.length;
    protectedBlocks.push(match.trim());
    return `${PROTECTED_PLACEHOLDER_PREFIX}${idx}${PROTECTED_PLACEHOLDER_SUFFIX}`;
  });

  // Protect multi-paragraph blockquotes (`> ... \n\n > ...`).
  masked = masked.replace(/(?:^>[^\r\n]*(?:\r?\n(?:\s*\r?\n)*>[^\r\n]*)+)/gm, (match) => {
    const idx = protectedBlocks.length;
    protectedBlocks.push(match.trim());
    return `${PROTECTED_PLACEHOLDER_PREFIX}${idx}${PROTECTED_PLACEHOLDER_SUFFIX}`;
  });

  // Protect numbered/bulleted drafts with blank lines between items (e.g., 1. ...\n\n2. ...).
  masked = masked.replace(/(?:^(?:[-*+]\s+|\d{1,2}[.)、]\s+)[^\r\n]+(?:\r?\n(?:\s*\r?\n)*(?:[-*+]\s+|\d{1,2}[.)、]\s+)[^\r\n]+){2,})/gm, (match) => {
    const idx = protectedBlocks.length;
    protectedBlocks.push(match.trim());
    return `${PROTECTED_PLACEHOLDER_PREFIX}${idx}${PROTECTED_PLACEHOLDER_SUFFIX}`;
  });

  const restore = (chunk: string) =>
    chunk.replace(
      new RegExp(`${PROTECTED_PLACEHOLDER_PREFIX}(\\d+)${PROTECTED_PLACEHOLDER_SUFFIX}`, "g"),
      (_m, i) => protectedBlocks[Number(i)] || "",
    );

  const rawParts = masked
    .split(/\r?\n\s*\r?\n+/)
    .map((part) => restore(part).trim())
    .filter(Boolean);

  // Keep a bare URL bubble attached to its preceding explanatory bubble so a link isn't stranded.
  const merged: string[] = [];
  for (const part of rawParts) {
    const isBareUrl = /^(?:https?:\/\/\S+|\[[^\]]+\]\(https?:\/\/[^)]+\))$/i.test(part);
    if (isBareUrl && merged.length > 0) {
      merged[merged.length - 1] = `${merged[merged.length - 1]}\n${part}`;
    } else {
      merged.push(part);
    }
  }
  return merged;
}

const CJK_SENTENCE_BREAK_RE = /(?<=[。！？…~～?!])(?=(?:[^「」“”"()（）]*$|(?:[^「」“”"()（）]*[「“"(（][^」”")）]*[」”")）])*[^「」“”"()（）]*$))/;

/**
 * Splits a single long prose paragraph into 2..maxBubbles semantic beats at natural
 * sentence boundaries outside quotes/brackets/code/links.
 */
export function splitLongProseIntoBubbles(
  text: string,
  locale: "en" | "zh",
  maxBubbles: 1 | 2 | 3 | 4,
): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (maxBubbles <= 1 || hasProtectedCopyableContent(clean) || /https?:\/\/\S+/i.test(clean)) {
    return [clean];
  }

  // Short replies stay as 1 bubble naturally.
  if (locale === "zh" && clean.length <= 34) return [clean];
  if (locale === "en" && clean.length <= 95) return [clean];

  const sentences = locale === "zh"
    ? clean
        .split(CJK_SENTENCE_BREAK_RE)
        .map((s) => s.trim())
        .filter(Boolean)
    : clean
        .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(\[])/)
        .map((s) => s.trim())
        .filter(Boolean);

  if (sentences.length <= 1) return [clean];

  // Medium-length single beat (2 short sentences <= 48 zh chars / 130 en chars) stays 1 bubble.
  const totalLen = clean.length;
  if (
    sentences.length === 2 &&
    ((locale === "zh" && totalLen <= 48) || (locale === "en" && totalLen <= 130))
  ) {
    return [clean];
  }

  const targetCount = Math.min(
    maxBubbles,
    sentences.length >= 4 && ((locale === "zh" && totalLen >= 80) || (locale === "en" && totalLen >= 210))
      ? Math.min(4, maxBubbles)
      : sentences.length >= 3 && ((locale === "zh" && totalLen >= 52) || (locale === "en" && totalLen >= 140))
        ? Math.min(3, maxBubbles)
        : 2,
  );

  if (targetCount <= 1) return [clean];

  // Greedily group sentences into `targetCount` balanced semantic bubbles.
  const bubbles: string[] = [];
  const idealPerBubble = totalLen / targetCount;
  let current: string[] = [];
  let currentLen = 0;

  for (let i = 0; i < sentences.length; i += 1) {
    const sentence = sentences[i];
    const remainingSentences = sentences.length - i;
    const remainingSlots = targetCount - bubbles.length;
    current.push(sentence);
    currentLen += sentence.length;

    const mustFlush = remainingSentences === remainingSlots;
    const canFlush =
      remainingSlots > 1 &&
      currentLen >= idealPerBubble * 0.72 &&
      remainingSentences - 1 >= remainingSlots - 1;

    if (mustFlush || canFlush) {
      bubbles.push(current.join(locale === "en" ? " " : ""));
      current = [];
      currentLen = 0;
    }
  }
  if (current.length > 0) {
    bubbles.push(current.join(locale === "en" ? " " : ""));
  }
  return bubbles.filter(Boolean);
}

/**
 * Initial typing pause before Amara's first bubble appears: 800-2500ms configurable,
 * subtracting any elapsed network/generation wait so real-time responsiveness stays snappy.
 */
export function computeInitialReplyPauseMs(
  firstBubble: string,
  options?: {
    elapsedMs?: number;
    minMs?: number;
    maxMs?: number;
  },
): number {
  const cfg = getChatRhythmConfig();
  const minMs = options?.minMs ?? cfg.initialPauseMinMs;
  const maxMs = Math.max(minMs, options?.maxMs ?? cfg.initialPauseMaxMs);
  const len = (firstBubble || "").trim().length;
  const targetMs = Math.min(maxMs, Math.max(minMs, Math.round(minMs + len * 28)));
  const elapsed = Math.max(0, options?.elapsedMs ?? 0);
  return Math.max(0, targetMs - elapsed);
}

/**
 * Dynamic inter-bubble pause based on the next bubble's content length and clauses.
 */
export function computeInterBubblePauseMs(
  nextBubble: string,
  options?: {
    minMs?: number;
    maxMs?: number;
    mode?: ArchMode;
  },
): number {
  const cfg = getChatRhythmConfig();
  const mode = options?.mode ?? cfg.mode;
  if (mode === "legacy") {
    return Math.min(1500, Math.max(600, 600 + nextBubble.trim().length * 24));
  }
  const minMs = options?.minMs ?? cfg.bubblePauseMinMs;
  const maxMs = Math.max(minMs, options?.maxMs ?? cfg.bubblePauseMaxMs);
  const trimmed = (nextBubble || "").trim();
  const clauses = (trimmed.match(/[，,；;。！？!?]/g) || []).length;
  const raw = minMs + trimmed.length * 26 + clauses * 70;
  return Math.min(maxMs, Math.max(minMs, Math.round(raw)));
}

export interface MidReplyInterruptionState {
  inFlightTurnId: string | null;
  inFlightUserText: string | null;
  pendingRevealReplyId: string | null;
  revealedBubbleCount: number;
  totalRevealBubbles: number;
}

export interface MidReplyInterruptionPlan {
  abortInFlightRequest: boolean;
  cancelPendingReveal: boolean;
  discardUnshownReply: boolean;
  freezeAlreadyShownBubbles: boolean;
  mergePreviousInFlightText: string | null;
  supersedeTurnId: string | null;
}

/**
 * Pure state-transition planner when the user sends a follow-up message while
 * Amara is still generating, waiting in initial pause, or revealing bubbles.
 */
export function planMidReplyInterruption(
  state: MidReplyInterruptionState,
): MidReplyInterruptionPlan {
  // Case 1: Model request is still in-flight (no bubbles rendered yet).
  if (state.inFlightTurnId) {
    return {
      abortInFlightRequest: true,
      cancelPendingReveal: false,
      discardUnshownReply: true,
      freezeAlreadyShownBubbles: false,
      mergePreviousInFlightText: state.inFlightUserText,
      supersedeTurnId: state.inFlightTurnId,
    };
  }

  // Case 2: Reply arrived, currently inside initial pause (0 bubbles shown) or mid-reveal (>0 bubbles shown).
  if (state.pendingRevealReplyId) {
    const nothingShownYet = state.revealedBubbleCount <= 0;
    return {
      abortInFlightRequest: false,
      cancelPendingReveal: true,
      discardUnshownReply: nothingShownYet,
      freezeAlreadyShownBubbles: !nothingShownYet,
      mergePreviousInFlightText: nothingShownYet ? state.inFlightUserText : null,
      supersedeTurnId: nothingShownYet ? state.pendingRevealReplyId : null,
    };
  }

  return {
    abortInFlightRequest: false,
    cancelPendingReveal: false,
    discardUnshownReply: false,
    freezeAlreadyShownBubbles: false,
    mergePreviousInFlightText: null,
    supersedeTurnId: null,
  };
}
