import { createHash } from "node:crypto";
import { classifyMemoryPair, normalizeMemoryText } from "./memory-reliability";

const GENERIC_ZH_TOKENS = new Set([
  "喜欢", "讨厌", "希望", "不要", "最近", "今天", "明天", "昨天", "晚上", "早上",
  "植物", "东西", "事情", "名字", "时候", "朋友", "家人", "同事", "工作", "学习",
  "休息", "睡觉", "吃饭", "喝水", "咖啡", "时间", "地方", "感觉", "心情", "开心",
  "难过", "聊天", "说话", "回复", "提醒", "课程", "安排", "计划",
]);

const GENERIC_EN_TOKENS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "have", "been", "were",
  "today", "tomorrow", "yesterday", "always", "never", "really", "very", "just",
  "like", "love", "hate", "want", "need", "plant", "class", "friend", "work",
  "time", "name", "call", "chat", "talk", "reply", "sleep", "coffee",
]);

/**
 * Extracts distinctive entity identifiers from a memory summary (e.g., quoted names
 * like 「松针九号」, numbered/coded names like 银铃三号 / 松针九号 / B12, or proper nouns)
 * so deleting a memory can also clean up derivative cards and prevent resurrection
 * under synonym keys without storing raw deleted PII.
 */
export function extractDistinctiveEntityTokens(text: string): string[] {
  const clean = (text || "").trim();
  if (!clean) return [];
  const tokens = new Set<string>();

  // 1) Quoted / parenthesized names: 「松针九号」, “银铃三号”, （松针九号）, (Pine9)
  const quotedPattern = /[「『“"（(《]([^」』”"）)》]{2,24})[」』”"）)》]/g;
  for (const match of clean.matchAll(quotedPattern)) {
    const candidate = normalizeMemoryText(match[1] || "");
    if (candidate.length >= 2 && !GENERIC_ZH_TOKENS.has(candidate) && !GENERIC_EN_TOKENS.has(candidate)) {
      tokens.add(candidate);
    }
  }

  // 2) Chinese numbered / coded entity names (e.g., 松针九号, 银铃三号, 蓝鲸2号, 3号楼).
  // Split first on common Chinese predicate/measure boundaries so "植物名字叫松针九号" extracts "松针九号".
  const boundarySplit = clean.split(/(?:叫做|名字叫|名为|叫做|叫|是|有|把|将|给|送给|送|买|带|一盆|一株|一只|一个|这盆|这株|那盆|那株|的|[，。！？、,;；:：\s])+/);
  const zhCodedPattern = /([\u4e00-\u9fff]{1,4}[零一二三四五六七八九十百千万两\d]{1,4}[号楼室层线站]|第[一二三四五六七八九十\d]{1,3}[\u4e00-\u9fff]{1,3})/g;
  for (const piece of boundarySplit) {
    for (const match of piece.matchAll(zhCodedPattern)) {
      const candidate = normalizeMemoryText(match[1] || "");
      if (candidate.length >= 3 && !GENERIC_ZH_TOKENS.has(candidate)) {
        tokens.add(candidate);
      }
    }
  }

  // 3) Alphanumeric codes or capitalized multi-char English identifiers (e.g., Pine9, StudioB)
  const codePattern = /\b(?:[A-Z][a-z]{2,}(?:\d+)?|[A-Za-z]{2,}\d+|\d+[A-Za-z]{2,})\b/g;
  for (const match of clean.matchAll(codePattern)) {
    const candidate = normalizeMemoryText(match[0] || "");
    if (candidate.length >= 3 && !GENERIC_EN_TOKENS.has(candidate)) {
      tokens.add(candidate);
    }
  }

  // 4) Short self-contained label (e.g., manual card whose whole text is "松针九号" or "银铃三号")
  const whole = normalizeMemoryText(clean);
  if (
    whole.length >= 2 &&
    whole.length <= 12 &&
    !GENERIC_ZH_TOKENS.has(whole) &&
    !GENERIC_EN_TOKENS.has(whole) &&
    !/[，。！？,;?!]/.test(clean)
  ) {
    tokens.add(whole);
  }

  return Array.from(tokens);
}

export function hashRetractionToken(token: string): string {
  const normalized = normalizeMemoryText(token);
  if (!normalized) return "";
  return createHash("sha256").update(normalized).digest("hex").slice(0, 32);
}

/**
 * Builds privacy-preserving SHA-256 fingerprints (full normalized summary + distinctive entity tokens)
 * for persisting into `memory_retractions`.
 */
export function buildRetractionHashes(text: string): string[] {
  const hashes = new Set<string>();
  const whole = normalizeMemoryText(text || "");
  if (whole.length >= 2) {
    hashes.add(hashRetractionToken(whole));
  }
  for (const token of extractDistinctiveEntityTokens(text)) {
    const h = hashRetractionToken(token);
    if (h) hashes.add(h);
  }
  return Array.from(hashes);
}

/**
 * Returns true if `candidateText` matches a previously retracted memory fingerprint
 * (exact normalized text or shared distinctive entity token).
 */
export function matchesRetractionHashes(
  candidateText: string,
  retractedHashes: ReadonlySet<string>,
): boolean {
  if (!candidateText || retractedHashes.size === 0) return false;
  const wholeHash = hashRetractionToken(candidateText);
  if (wholeHash && retractedHashes.has(wholeHash)) return true;

  for (const token of extractDistinctiveEntityTokens(candidateText)) {
    if (retractedHashes.has(hashRetractionToken(token))) {
      return true;
    }
  }
  // Also check if a retracted short entity token appears as a substring of candidateText
  // via sliding distinctive token extraction is already covered above; for raw substrings
  // of length 2..12 without punctuation, extractDistinctiveEntityTokens on both sides matches.
  return false;
}

/**
 * Finds sibling memories in `candidates` that are duplicates or entity-level derivatives
 * of `deletedSummary` (e.g., deleting manual card "松针九号" also finds auto-extracted
 * derivative card containing "松针九号").
 */
export function findSiblingDerivativeMemories<T extends { id: string; summary: string }>(
  deletedSummary: string,
  candidates: T[],
  excludeId?: string,
): T[] {
  const deletedNorm = normalizeMemoryText(deletedSummary);
  if (!deletedNorm) return [];
  const entityTokens = extractDistinctiveEntityTokens(deletedSummary).filter((t) => t.length >= 3);

  const matched: T[] = [];
  for (const candidate of candidates) {
    if (excludeId && candidate.id === excludeId) continue;
    const candSummary = (candidate.summary || "").trim();
    if (!candSummary) continue;
    const relation = classifyMemoryPair(deletedSummary, candSummary);
    if (relation === "exact" || relation === "near") {
      matched.push(candidate);
      continue;
    }
    if (entityTokens.length > 0) {
      const candNorm = normalizeMemoryText(candSummary);
      if (entityTokens.some((tok) => candNorm.includes(tok))) {
        matched.push(candidate);
      }
    }
  }
  return matched;
}
