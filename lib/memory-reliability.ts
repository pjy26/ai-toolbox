// 纯文本记忆可靠性规则：不依赖数据库、embedding 或模型，便于本地回归测试。
// 冲突时宁可少记，也不拼接、调和或编造第三条“新事实”。

export const TRANSIENT_MEMORY_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const SHORT_TRANSIENT_MEMORY_TTL_MS = 36 * 60 * 60 * 1000;
export const NEAR_DUPLICATE_THRESHOLD = 0.86;

export type MemoryTextRelation = "exact" | "near" | "conflict" | "distinct";

// About You 只承载用户自身的事实。明显涉及陪伴体、助手推测或记忆纠正的
// 元互动应进入 relationship_events 或直接丢弃，不能成为用户事实记忆。
const NON_USER_SCOPED_MEMORY_PATTERN =
  /陪伴(?:角色|体|者)|\bAI\b|\bamara\b|\bassistant\b|\bcompanion\b|(?:觉得|认为|猜测|怀疑)用户|纠正.*记忆|修正.*记忆|显示|表明|暗示|展露|通过.{0,30}互动|互动氛围|亲密互动|双方|互称|\bcorrect(?:ed|ing)?\b.*\bmemory\b/i;

export function isUserScopedMemoryText(value: unknown): value is string {
  return typeof value === "string" && Boolean(value.trim()) && !NON_USER_SCOPED_MEMORY_PATTERN.test(value);
}

export interface MemoryTextMatch {
  index: number;
  relation: Exclude<MemoryTextRelation, "distinct">;
}

// 动态构造以兼容项目默认 ES5 target；运行环境仍使用 Unicode 属性匹配。
const MEMORY_NOISE_PATTERN = new RegExp("[\\p{P}\\p{Z}\\s]+", "gu");

/** 用于完全重复判断；保留否定词、数字和实体，避免把不同事实合并。 */
export function normalizeMemoryText(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(MEMORY_NOISE_PATTERN, "")
    .trim();
}

// 去掉显式日期/星期标签（包含不带年份的中文月日），避免同一周内毫不相干的两条短记忆因为共享日期或数字撞出高相似度或误判冲突。
const DATE_ANCHOR_NOISE_PATTERN =
  /(?:\d{4}\s*年\s*)?\d{1,2}\s*月\s*\d{1,2}\s*[日号]|\d{4}-\d{2}-\d{2}|(?:星期|周)[一二三四五六日天]|\b(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b|\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:,?\s*\d{4})?\b/gi;

function stripDateAnchors(value: string): string {
  return value.replace(DATE_ANCHOR_NOISE_PATTERN, " ").trim();
}

// 只去掉明显的语气/程度修饰和日期前缀，不去掉会改变事实含义的词。
function comparisonText(value: string): string {
  return normalizeMemoryText(stripDateAnchors(value)).replace(/非常|特别|比较|真的|有点|有些|很|挺/g, "");
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length];
}

function bigramDice(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const counts = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i += 1) {
    const gram = a.slice(i, i + 2);
    counts.set(gram, (counts.get(gram) || 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const gram = b.slice(i, i + 2);
    const count = counts.get(gram) || 0;
    if (count > 0) {
      overlap += 1;
      counts.set(gram, count - 1);
    }
  }
  return (2 * overlap) / (a.length + b.length - 2);
}

export function memoryTextSimilarity(a: string, b: string): number {
  const left = comparisonText(a);
  const right = comparisonText(b);
  if (!left || !right) return 0;
  if (left === right) return 1;
  const dice = bigramDice(left, right);
  // 避免长摘要的二次方编辑距离开销；bigram 仍可进行保守近似判断。
  if (Math.max(left.length, right.length) > 400) return dice;
  const edit = 1 - levenshteinDistance(left, right) / Math.max(left.length, right.length);
  return Math.max(dice, edit);
}

function numericSignature(value: string): string[] {
  return normalizeMemoryText(stripDateAnchors(value)).match(/\d+(?:\.\d+)?/g) || [];
}

const ZH_NEGATIVE_OR_ENDED_PATTERN =
  /不再|不喜欢|不|没有|没|无|讨厌|拒绝|戒掉|停止|结束|已完成|完成了/;
const EN_NEGATIVE_OR_ENDED_PATTERN =
  /\b(?:not|never|no\s+longer|don't|doesn't|didn't|won't|can't|cannot|hasn't|haven't|hadn't|dislike|hate|avoid|stopped|quit|ended|finished|done|completed|skipped|already)\b/i;

function hasNegativeOrEndedPolarity(value: string): boolean {
  return (
    ZH_NEGATIVE_OR_ENDED_PATTERN.test(normalizeMemoryText(value)) ||
    EN_NEGATIVE_OR_ENDED_PATTERN.test(value)
  );
}

/**
 * 保守比较两条记忆。near 只用于明显复述；同一主题下数字或否定/结束状态
 * 发生变化时归为 conflict，调用方不得据此生成折中文本。
 * 并列的短句喜好（如「喜欢猫」与「喜欢狗」）互不冲突，保持 distinct。
 */
export function classifyMemoryPair(candidate: string, existing: string): MemoryTextRelation {
  const normalizedCandidate = normalizeMemoryText(candidate);
  const normalizedExisting = normalizeMemoryText(existing);
  if (!normalizedCandidate || !normalizedExisting) return "distinct";
  if (normalizedCandidate === normalizedExisting) return "exact";
  if (comparisonText(candidate) === comparisonText(existing)) return "near";

  const similarity = memoryTextSimilarity(candidate, existing);
  const candidateNumbers = numericSignature(candidate);
  const existingNumbers = numericSignature(existing);
  const numbersDiffer =
    candidateNumbers.length > 0 &&
    existingNumbers.length > 0 &&
    candidateNumbers.join("|") !== existingNumbers.join("|");
  if (similarity >= 0.5 && numbersDiffer) return "conflict";
  if (
    similarity >= 0.5 &&
    hasNegativeOrEndedPolarity(candidate) !== hasNegativeOrEndedPolarity(existing)
  ) {
    return "conflict";
  }
  return similarity >= NEAR_DUPLICATE_THRESHOLD ? "near" : "distinct";
}

/** exact 优先；冲突优先于近似重复，避免用过期记录覆盖一条冲突的新陈述。 */
export function findMemoryTextMatch(
  candidate: string,
  existing: string[],
  options?: { ignoreConflicts?: boolean },
): MemoryTextMatch | null {
  let nearMatch: MemoryTextMatch | null = null;
  for (let index = 0; index < existing.length; index += 1) {
    const relation = classifyMemoryPair(candidate, existing[index]);
    if (relation === "exact") return { index, relation };
    if (relation === "conflict") {
      if (!options?.ignoreConflicts) return { index, relation };
      continue;
    }
    if (relation === "near" && !nearMatch) nearMatch = { index, relation };
  }
  return nearMatch;
}

/** 输入顺序就是排序优先级；每组只保留排名最高的一条，不改写正文或分数。 */
export function dedupeMemoryEntries<T>(
  entries: T[],
  textOf: (entry: T) => string,
  shouldExclude: (entry: T) => boolean = () => false,
  options?: { keepConflicts?: boolean },
): T[] {
  const kept: T[] = [];
  for (const entry of entries) {
    const text = typeof textOf(entry) === "string" ? textOf(entry).trim() : "";
    if (!text || shouldExclude(entry)) continue;
    if (
      !findMemoryTextMatch(text, kept.map(textOf), {
        ignoreConflicts: Boolean(options?.keepConflicts),
      })
    ) {
      kept.push(entry);
    }
  }
  return kept;
}

// Only forward-looking / same-day scheduled items expire on the 36h short TTL;
// retrospective mentions ("yesterday", "this morning") keep the standard 14-day window.
const SHORT_TRANSIENT_MEMORY_PATTERN =
  /今天是|今天要|今晚|明早|明晚|明天要|\b(?:is\s+today|is\s+tomorrow|tonight|today's\s+plan|this\s+evening)\b/i;

const TRANSIENT_MEMORY_PATTERN =
  /最近|这几天|这周|本周|今天|今晚|昨天|昨晚|明天|目前|现在|正在|在忙|在赶|准备|打算|加班|考试|失眠|睡眠差|生病|感冒|发烧|咳嗽|生理期|月经|例假|\b(?:recently|these days|this week|today|tonight|yesterday|tomorrow|currently|right now|busy|preparing|planning|overtime|exams?|insomnia|sleep deprived|sleeping poorly|sick|ill|fever|cough|menstru\w*|on (?:my|their) period)\b/i;

const RECURRING_OR_PERMANENT_DATE_PATTERN =
  /生日|出生|纪念日|周年|每年|每逢|结婚日|入职日|\b(?:birthday|born|anniversary|every\s+year|annually)\b/i;

const SCHEDULED_EVENT_CUE_PATTERN =
  /去|面试|复查|体检|看牙|牙医|看展|看病|开会|答辩|出差|约了|预约|演出|演唱会|航班|火车|高铁|考试|比赛|聚餐|见面|上线|截止|提交|\b(?:interview|checkup|appointment|dentist|exam|defense|flight|train|meeting|deadline|presentation|trip|visit|concert|gallery)\b/i;

const EN_MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
  apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

/** Extracts an explicit calendar date (YYYY-MM-DD) from a scheduled/one-off memory summary if present. */
export function extractScheduledEventDate(
  text: string,
  anchorTimestamp?: string | null,
): string | null {
  if (!text || RECURRING_OR_PERMANENT_DATE_PATTERN.test(text)) return null;
  if (!SCHEDULED_EVENT_CUE_PATTERN.test(text)) return null;

  const anchorMs = anchorTimestamp ? Date.parse(anchorTimestamp) : NaN;
  const anchorYear = Number.isFinite(anchorMs) ? new Date(anchorMs).getUTCFullYear() : null;

  const isoMatch = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (isoMatch) {
    const y = Number(isoMatch[1]), m = Number(isoMatch[2]), d = Number(isoMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }

  const zhMatch = text.match(/(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/);
  if (zhMatch) {
    const y = zhMatch[1] ? Number(zhMatch[1]) : anchorYear;
    const m = Number(zhMatch[2]), d = Number(zhMatch[3]);
    if (y && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      let resolvedYear = y;
      // Handle Dec anchor talking about Jan event of next year when year was omitted.
      if (!zhMatch[1] && Number.isFinite(anchorMs)) {
        const anchorMonth = new Date(anchorMs).getUTCMonth() + 1;
        if (anchorMonth >= 11 && m <= 2) resolvedYear = y + 1;
      }
      return `${resolvedYear}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
  }

  const enMatch = text.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:,?\s*(\d{4}))?\b/i);
  if (enMatch) {
    const m = EN_MONTH_MAP[enMatch[1].toLowerCase()];
    const d = Number(enMatch[2]);
    const y = enMatch[3] ? Number(enMatch[3]) : anchorYear;
    if (y && m && d >= 1 && d <= 31) {
      let resolvedYear = y;
      if (!enMatch[3] && Number.isFinite(anchorMs)) {
        const anchorMonth = new Date(anchorMs).getUTCMonth() + 1;
        if (anchorMonth >= 11 && m <= 2) resolvedYear = y + 1;
      }
      return `${resolvedYear}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
  }
  return null;
}

export interface TransientExpiryOptions {
  eventDate?: string | null;
  validUntil?: string | null;
}

/** 过期临时记忆只在召回/展示时隐藏，不做硬删除；支持结构化 valid_until/event_date 与日期解析。 */
export function isExpiredTransientMemory(
  text: string,
  timestamp: string | null | undefined,
  now = new Date(),
  ttlMs?: number,
  options?: TransientExpiryOptions,
): boolean {
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)) return false;

  if (options?.validUntil) {
    const untilMs = Date.parse(options.validUntil);
    if (Number.isFinite(untilMs)) {
      return nowMs > untilMs;
    }
  }

  const resolvedEventDate =
    (options?.eventDate && /^\d{4}-\d{2}-\d{2}$/.test(options.eventDate) ? options.eventDate : null) ||
    extractScheduledEventDate(text, timestamp);
  if (resolvedEventDate) {
    // Expire once now is strictly past event_date + 1 day (grace window across timezones).
    const eventGraceEndMs = Date.parse(`${resolvedEventDate}T23:59:59.999Z`) + 24 * 60 * 60 * 1000;
    if (Number.isFinite(eventGraceEndMs) && nowMs > eventGraceEndMs) {
      return true;
    }
  }

  if (!TRANSIENT_MEMORY_PATTERN.test(text) || !timestamp) return false;
  const updatedAt = Date.parse(timestamp);
  if (!Number.isFinite(updatedAt) || updatedAt > nowMs) return false;
  const effectiveTtl =
    ttlMs !== undefined
      ? ttlMs
      : SHORT_TRANSIENT_MEMORY_PATTERN.test(text)
        ? SHORT_TRANSIENT_MEMORY_TTL_MS
        : TRANSIENT_MEMORY_TTL_MS;
  return nowMs - updatedAt > effectiveTtl;
}

/** 数组合并也遵守文本去重/冲突规则；非字符串值仅做稳定的 JSON 完全去重。 */
export function mergeMemoryArrays(oldValue: unknown, newValue: unknown, replace = false): unknown[] {
  const oldArray = Array.isArray(oldValue) ? oldValue : [];
  const newArray = Array.isArray(newValue) ? newValue : [];
  const result: unknown[] = [];
  for (const value of replace ? newArray : [...oldArray, ...newArray]) {
    if (typeof value === "string") {
      const text = value.trim();
      if (!text) continue;
      const existingStrings = result.filter((entry): entry is string => typeof entry === "string");
      if (!findMemoryTextMatch(text, existingStrings)) result.push(text);
      continue;
    }
    const serialized = JSON.stringify(value);
    if (!result.some((entry) => JSON.stringify(entry) === serialized)) result.push(value);
  }
  return result;
}
