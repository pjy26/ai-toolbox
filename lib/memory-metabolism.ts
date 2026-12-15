import { classifyMemoryCategory } from "./memory-categories";
import {
  classifyMemoryPair,
  haveDistinctEntityQualifiers,
  isExpiredTransientMemory,
  memoryTextSimilarity,
} from "./memory-reliability";

/**
 * 4-Layer Memory Architecture & Layer-4 Metabolism Engine:
 *
 * Layer 1 (Working Memory): recent raw turns (`turn_history`) + rolling session summary (`chat_session_summaries`).
 * Layer 2 (Episodic Buffer): short-lived daily interactions, temporary rules, dated plans (`memory_tier = 'episodic'`).
 * Layer 3 (Long-Term Semantic): durable preferences, stable background, important people, emotional care boundaries (`memory_tier = 'semantic'`).
 * Layer 4 (Memory Metabolism): automatic deduplication, contradiction override, vitality decay, pruning,
 *   expiry/invalidation marking, hyperbole filtering, and idle-time consolidation.
 */

export type MemoryTier = "episodic" | "semantic";
export type MemoryLifecycleState = "active" | "expired" | "superseded" | "pruned";

export interface MetabolizableMemoryRow {
  id: string;
  companion_id?: string;
  memory_key?: string | null;
  summary: string;
  importance?: number | null;
  provenance?: string | null;
  revision?: number | null;
  is_pinned?: boolean | null;
  memory_tier?: MemoryTier | null;
  lifecycle_state?: MemoryLifecycleState | null;
  effective_at?: string | null;
  event_date?: string | null;
  valid_until?: string | null;
  last_recalled_at?: string | null;
  recall_count?: number | null;
  created_at?: string | null;
  updated_at?: string | null;
}

const VENTING_HYPERBOLE_PATTERN =
  /再也不(?:相信|理|爱|交|找|看|工作|上班|出门|谈恋爱)(?:任何)?人|全世界都(?:讨厌|针对|抛弃)我|我是(?:个)?(?:彻头彻尾的)?(?:废物|垃圾|蠢货|灾星|失败者|累赘)|我这辈子就这样了|彻底完蛋了|毁灭吧|摆烂到底|把(?:所有人|大家都)(?:拉黑|删了)|谁也不想理|永远不想再说话|觉得自己就是这样的人|改不了了|越想越没劲|什么都做不好|让家里失望|怀疑自己是不是真的不行|别人都在往前走.{0,8}(?:只有)?自己卡着|感觉什么事都让我搞砸|我真没用|一无是处|\b(?:i(?:'m|\s+am)\s+(?:a\s+total\s+)?(?:loser|worthless|garbage|failure)|never\s+trust(?:ing)?\s+anyone\s+again|everyone\s+hates\s+me|done\s+with\s+everyone|quit\s+everything\s+forever|feel(?:s|ing)?\s+like\s+(?:i'm|they're|you're)\s+(?:really\s+)?not\s+good\s+enough|everyone\s+else\s+is\s+moving\s+forward|i\s+can't\s+change|ruin\s+everything|can't\s+do\s+anything\s+right)\b/i;

const CONFLICT_PRESSURE_ALLEGIANCE_PATTERN =
  /需要明确听到.{0,10}错了|站(?:在)?(?:自己|我)这边.{0,12}不然|连你也不站(?:我|自己)这边|非要(?:说|听)(?:她|他|他们)错了|\b(?:say\s+it\s+plainly.{0,24}(?:rude|wrong)|are\s+you\s+even\s+on\s+my\s+side|prove\s+you're\s+on\s+my\s+side|take\s+my\s+side\s+or)\b/i;

const EPHEMERAL_MOOD_OR_META_PATTERN =
  /^(?:新来的|刚加入|刚注册)(?:（刚加入）)?$|^(?:new\s+user|just\s+joined|new\s+here)$|^(?:\d{4}年\d{1,2}月\d{1,2}日|今天|今日)?(?:有点|有些|好)?(?:累|丧|低落|烦)[，,、\s]*(?:不想说话|不想聊|少说话)[。！!.]*$|^(?:\d{4}年\d{1,2}月\d{1,2}日|今天|今日)?情绪缓过来(?:一点|了|一些)[。！!.]*$|^(?:on\s+\d{4}-\d{2}-\d{2}\s+)?(?:doesn't|don't)\s+(?:really\s+)?want\s+to\s+talk\s+much\.?$|^feeling\s+flat\s+and\s+grey(?:\s+again)?(?:\s+(?:today|on\s+\d{4}-\d{2}-\d{2}))?(?:,?\s+and\s+tired)?\.?$|^(?:i\s+)?(?:can't|cannot)\s+remember\s+if\s+i\s+actually\b|记不清(?:自己)?有没有|因为刚才情绪急|刚才语气冲.{0,12}(?:道了歉|道歉)/i;

const TRIVIAL_CHITCHAT_PATTERN =
  /^(?:我)?(?:刚)?(?:吃(?:过|完|了)?(?:饭|午饭|晚饭|早饭)?|喝(?:了)?水|下班了|到家了|醒了|起床了|在摸鱼|刷手机|有点无聊|今天挺忙的|今天还行|哈哈+|嗯嗯+|好的|行吧)[。.!！~～]*$/i;

/**
 * Blocks fleeting angry venting or self-deprecating hyperbole from crystallizing into
 * permanent personality labels or care.* constraints.
 */
export function isTransientVentingHyperbole(text: unknown): boolean {
  if (typeof text !== "string") return false;
  const clean = text.trim();
  if (!clean) return false;
  return VENTING_HYPERBOLE_PATTERN.test(clean);
}

/**
 * Blocks one-off interpersonal conflict pressure / forced side-taking demands
 * (e.g. "需要明确听到‘她错了’") from solidifying into permanent memories or Moments.
 */
export function isConflictPressureOrAllegianceDemand(text: unknown): boolean {
  if (typeof text !== "string") return false;
  const clean = text.trim();
  if (!clean) return false;
  return CONFLICT_PRESSURE_ALLEGIANCE_PATTERN.test(clean);
}

/**
 * Filters onboarding meta-labels ("新来的（刚加入）"), fleeting single-turn mood/quietness
 * pings ("有点累，不想说话"), and non-factual uncertainty fragments from durable storage.
 */
export function isEphemeralMoodOrMetaFact(text: unknown): boolean {
  if (typeof text !== "string") return false;
  const clean = text.trim();
  if (!clean) return false;
  return EPHEMERAL_MOOD_OR_META_PATTERN.test(clean);
}

/** Filters trivial ephemeral chitchat lines from entering L2/L3 durable tables. */
export function isTrivialChitchatFact(text: unknown): boolean {
  if (typeof text !== "string") return false;
  const clean = text.trim();
  if (!clean) return true;
  if (clean.length <= 3) return true;
  return TRIVIAL_CHITCHAT_PATTERN.test(clean);
}

/** Assigns new extracted facts to L2 Episodic Buffer vs L3 Long-Term Semantic Memory. */
export function classifyMemoryTier(input: {
  summary: string;
  memory_key?: string | null;
  event_date?: string | null;
  valid_until?: string | null;
  importance?: number | null;
}): MemoryTier {
  if (input.valid_until || input.event_date) return "episodic";
  const category = classifyMemoryCategory({
    summary: input.summary,
    memory_key: input.memory_key,
  });
  if (category === "ongoing") return "episodic";
  if ((input.importance ?? 3) <= 2 && category === "lifestyle") return "episodic";
  return "semantic";
}

const USER_CORRECTION_LEAD_PATTERN =
  /记错了|弄错了|搞错了|不是这样|其实不(?:是|爱|喜欢|吃|喝|养|住|在|去)|早就不|早就没|已经不(?:爱|喜欢|吃|喝|养|住|在)|现在不(?:爱|喜欢|吃|喝|养|住|在)|早就改|已经改|别再提|不再(?:爱|喜欢|吃|喝|养|住|在|用|抽|熬)|没养|没有养|不吃|没住|不是周|\b(?:you\s+(?:remembered|got)\s+(?:that|it)\s+wrong|actually\s+(?:i\s+)?(?:don't|do\s+not|no\s+longer|never|stopped|quit)\s+(?:eat|drink|like|love|have|own|live|work|use|go)|correction:|i\s+no\s+longer\s+(?:work|live|eat|drink|have|own|use)|not\s+anymore)\b/i;

const CORRECTION_TOPIC_STOP = new Set([
  // Chinese fillers, pronouns & temporal noise
  "其实", "不是", "已经", "现在", "以前", "之前", "记错", "搞错", "弄错", "没有", "不再", "喜欢", "讨厌",
  "用户", "真的", "非常", "那个", "这个", "什么", "怎么", "因为", "所以", "如果", "但是", "不过",
  "今天", "今晚", "昨天", "昨晚", "明天", "周末", "最近", "刚才", "时候", "一下", "一点", "还是",
  "觉得", "感觉", "可能", "应该", "一直", "有点", "挺好", "还好", "那样", "这样",
  // English articles, pronouns, auxiliaries, prepositions, adverbs & common temporal fillers
  "the", "and", "for", "with", "that", "this", "from", "have", "had", "has", "was", "were", "been",
  "are", "not", "but", "you", "your", "she", "her", "hers", "him", "his", "they", "them", "their",
  "our", "out", "all", "just", "about", "like", "can", "could", "will", "would", "should", "did", "does",
  "don", "didn", "doesn", "isn", "wasn", "aren", "today", "tonight", "yesterday", "tomorrow", "morning",
  "evening", "night", "week", "weekend", "day", "days", "time", "still", "back", "after", "before",
  "here", "there", "when", "what", "where", "which", "who", "why", "how", "then", "than", "some", "more",
  "most", "very", "much", "really", "actually", "again", "right", "little", "quiet", "good", "bad",
  "well", "also", "only", "even", "ever", "never", "remember", "memory", "anymore", "wrong", "meant",
  "tried", "went", "got", "one", "two", "into", "over", "onto", "around", "things", "thing",
]);

function extractTopicCues(text: string): string[] {
  const cues = new Set<string>();
  // Chinese 2-4 char chunks + English words >= 3 chars
  const zhRuns = text.match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const run of zhRuns) {
    for (let len = 2; len <= Math.min(4, run.length); len += 1) {
      for (let i = 0; i <= run.length - len; i += 1) {
        const sub = run.slice(i, i + len);
        if (!CORRECTION_TOPIC_STOP.has(sub)) cues.add(sub);
      }
    }
  }
  const enWords = text.toLowerCase().match(/[a-z]{3,}/g) || [];
  for (const w of enWords) {
    if (!CORRECTION_TOPIC_STOP.has(w)) cues.add(w);
  }
  return Array.from(cues);
}

const NEGATION_TARGET_PATTERN =
  /(?:不再?|没(?:有)?)(?:爱|喜欢|是|在|吃|喝|养|住|用|抽|熬|去|开|学|玩|看|买|穿|带)?([^\s，,。；;!！了过]{1,6})/gu;

const NEGATION_SYNONYM_MAP: Record<string, string[]> = {
  狗: ["犬", "金毛", "柯基", "泰迪", "柴犬", "哈士奇", "拉布拉多", "边牧", "博美"],
  猫: ["猫咪", "英短", "美短", "布偶", "橘猫", "暹罗"],
  辣: ["麻辣", "重辣", "辣椒", "火锅"],
  咖啡: ["美式", "拿铁", "卡布奇诺", "摩卡"],
  酒: ["啤酒", "红酒", "白酒", "威士忌", "鸡尾酒"],
  烟: ["香烟", "电子烟"],
};

function extractNegatedEntityCues(text: string): { exactTerms: string[]; mappedSynonyms: string[] } {
  const exactTerms = new Set<string>();
  const mappedSynonyms = new Set<string>();
  for (const match of text.matchAll(NEGATION_TARGET_PATTERN)) {
    const fragment = (match[1] || "").trim();
    if (!fragment) continue;
    if (fragment.length >= 2) exactTerms.add(fragment);
    for (const [term, synonyms] of Object.entries(NEGATION_SYNONYM_MAP)) {
      if (fragment.includes(term)) {
        exactTerms.add(term);
        for (const syn of synonyms) mappedSynonyms.add(syn);
      }
    }
  }
  return {
    exactTerms: Array.from(exactTerms),
    mappedSynonyms: Array.from(mappedSynonyms),
  };
}

/**
 * Deterministic verbal correction detector: when the user explicitly says
 * "你记错了，我不吃辣 / 我没养猫 / I no longer work at Google", finds contradicted
 * existing keys so pure-negation corrections retire the old memory even if no new
 * replacement fact is added. Guards strictly against stopword collisions.
 */
export function findContradictedFactKeys(
  userText: string,
  existingFacts: Array<{ key: string; summary: string }>,
): string[] {
  const clean = (userText || "").trim();
  if (!clean || existingFacts.length === 0) return [];
  const hasCorrectionSignal = USER_CORRECTION_LEAD_PATTERN.test(clean);
  if (!hasCorrectionSignal) return [];

  const userCues = extractTopicCues(clean);
  const { exactTerms, mappedSynonyms } = extractNegatedEntityCues(clean);
  const contradicted: string[] = [];

  for (const fact of existingFacts) {
    if (!fact.key || !fact.summary) continue;
    if (haveDistinctEntityQualifiers(clean, fact.summary)) continue;
    const relation = classifyMemoryPair(clean, fact.summary);
    if (relation === "conflict") {
      contradicted.push(fact.key);
      continue;
    }
    const factLower = fact.summary.toLowerCase();
    // Explicit negated entity or its known synonym (e.g. "不养狗了" -> "金毛", "不吃辣" -> "麻辣火锅")
    const hitsNegatedTerm =
      exactTerms.some((term) => fact.summary.includes(term)) ||
      mappedSynonyms.some((syn) => fact.summary.includes(syn));
    if (hitsNegatedTerm) {
      contradicted.push(fact.key);
      continue;
    }
    // Otherwise require >= 2 distinct non-stopword topic cues to prevent accidental single-word wipes
    const matchedCues = userCues.filter((cue) => cue.length >= 2 && factLower.includes(cue.toLowerCase()));
    if (matchedCues.length >= 2) {
      contradicted.push(fact.key);
    }
  }
  return Array.from(new Set(contradicted)).slice(0, 3);
}

/**
 * Computes Layer-4 memory vitality in [0, 1].
 * - Pinned and user-edited memories never decay below 1.0.
 * - L2 episodic memories decay faster (10-day half-life) than L3 semantic memories (60-day half-life).
 * - Recall count & importance reinforce vitality.
 */
export function computeMemoryVitality(
  row: Pick<
    MetabolizableMemoryRow,
    "importance" | "provenance" | "is_pinned" | "memory_tier" | "effective_at" | "last_recalled_at" | "recall_count" | "created_at" | "updated_at"
  >,
  now: Date = new Date(),
): number {
  if (row.is_pinned || row.provenance === "user_edit") return 1;
  const importance = Math.max(1, Math.min(5, Number(row.importance) || 3));
  const tier: MemoryTier = row.memory_tier || "semantic";
  const halfLifeDays = tier === "episodic" ? 10 : 60;
  const anchorIso = row.last_recalled_at || row.effective_at || row.updated_at || row.created_at;
  const anchorMs = anchorIso ? Date.parse(anchorIso) : now.getTime();
  const ageDays = Number.isFinite(anchorMs)
    ? Math.max(0, (now.getTime() - anchorMs) / 86_400_000)
    : 0;
  const recencyDecay = Math.pow(0.5, ageDays / halfLifeDays);
  const importanceBoost = importance / 5;
  const recallBoost = Math.min(0.25, Math.max(0, Number(row.recall_count) || 0) * 0.05);
  return Number(Math.min(1, Math.max(0, 0.55 * recencyDecay + 0.35 * importanceBoost + recallBoost)).toFixed(4));
}

export interface MetabolismPlan {
  expireIds: string[];
  supersedeIds: string[];
  pruneIds: string[];
  promoteIds: string[];
}

/**
 * Pure Layer-4 metabolism planner:
 * - Marks expired transient/dated memories as `expired`
 * - Marks older near-duplicate or same-entity conflicting versions as `superseded`
 * - Prunes stale low-importance (<= 2) never-recalled fragments with vitality < 0.22
 * - Promotes frequently recalled or durable high-importance episodic records to `semantic`
 */
export function planMemoryMetabolism(
  rows: MetabolizableMemoryRow[],
  now: Date = new Date(),
): MetabolismPlan {
  const active = rows
    .filter((r) => !r.lifecycle_state || r.lifecycle_state === "active")
    .slice()
    .sort((a, b) => {
      const ta = Date.parse(a.effective_at || a.updated_at || a.created_at || "") || 0;
      const tb = Date.parse(b.effective_at || b.updated_at || b.created_at || "") || 0;
      return tb - ta;
    });

  const expireIds: string[] = [];
  const supersedeIds: string[] = [];
  const pruneIds: string[] = [];
  const promoteIds: string[] = [];
  const kept: MetabolizableMemoryRow[] = [];

  for (const row of active) {
    // The adoption stays valid until rename, deletion or explicit forgetting.
    if (row.provenance === "pet_event" && row.memory_key === "mamo.identity") continue;
    const clean = (row.summary || "").trim();
    if (
      !clean ||
      isTransientVentingHyperbole(clean) ||
      isConflictPressureOrAllegianceDemand(clean) ||
      isEphemeralMoodOrMetaFact(clean) ||
      isTrivialChitchatFact(clean)
    ) {
      pruneIds.push(row.id);
      continue;
    }

    const ts = row.effective_at || row.created_at || row.updated_at;
    if (
      !row.is_pinned &&
      row.provenance !== "user_edit" &&
      isExpiredTransientMemory(clean, ts, now, undefined, {
        eventDate: row.event_date,
        validUntil: row.valid_until,
      })
    ) {
      expireIds.push(row.id);
      continue;
    }

    // Check against newer kept memories for duplicates or resolved conflicts
    const newerMatch = kept.find((existing) => {
      if (haveDistinctEntityQualifiers(clean, existing.summary)) return false;
      const rel = classifyMemoryPair(clean, existing.summary);
      if (rel === "exact" || rel === "near") return true;
      if (rel === "conflict") {
        // Newer explicit record supersedes older conflicting value on the same topic
        const sim = memoryTextSimilarity(clean, existing.summary);
        return sim >= 0.62;
      }
      return false;
    });

    if (newerMatch && !row.is_pinned && row.provenance !== "user_edit") {
      supersedeIds.push(row.id);
      continue;
    }

    const vitality = computeMemoryVitality(row, now);
    const imp = Number(row.importance) || 3;
    const recalls = Number(row.recall_count) || 0;
    if (
      !row.is_pinned &&
      row.provenance !== "user_edit" &&
      imp <= 2 &&
      recalls === 0 &&
      vitality < 0.22
    ) {
      pruneIds.push(row.id);
      continue;
    }

    if (
      row.memory_tier === "episodic" &&
      !row.valid_until &&
      !row.event_date &&
      (recalls >= 2 || (imp >= 4 && vitality >= 0.6))
    ) {
      promoteIds.push(row.id);
    }

    kept.push(row);
  }

  return { expireIds, supersedeIds, pruneIds, promoteIds };
}

/**
 * Executes Layer-4 idle-time memory consolidation & pruning against the DB.
 * Gracefully degrades on pre-v7 schemas where lifecycle columns do not exist yet.
 */
export async function runIdleMemoryMetabolism(
  db: any,
  companionId: string,
  now: Date = new Date(),
): Promise<{
  expired: number;
  superseded: number;
  pruned: number;
  promoted: number;
  skipped?: boolean;
}> {
  const { data: rows, error } = await db
    .from("memory_summaries")
    .select(
      "id, companion_id, memory_key, summary, importance, provenance, revision, is_pinned, memory_tier, lifecycle_state, effective_at, event_date, valid_until, last_recalled_at, recall_count, created_at, updated_at",
    )
    .eq("companion_id", companionId)
    .eq("lifecycle_state", "active")
    .order("effective_at", { ascending: false })
    .limit(150);

  if (error) {
    if (error.code === "42703" || error.code === "PGRST204") {
      return { expired: 0, superseded: 0, pruned: 0, promoted: 0, skipped: true };
    }
    throw new Error(error.message || "Memory metabolism read failed");
  }

  const list = (rows || []) as MetabolizableMemoryRow[];
  if (list.length === 0) {
    return { expired: 0, superseded: 0, pruned: 0, promoted: 0 };
  }

  const plan = planMemoryMetabolism(list, now);
  const nowIso = now.toISOString();

  const markState = async (ids: string[], state: MemoryLifecycleState) => {
    if (ids.length === 0) return;
    await db
      .from("memory_summaries")
      .update({ lifecycle_state: state, last_consolidated_at: nowIso })
      .eq("companion_id", companionId)
      .in("id", ids);
  };

  await Promise.all([
    markState(plan.expireIds, "expired"),
    markState(plan.supersedeIds, "superseded"),
    markState(plan.pruneIds, "pruned"),
    plan.promoteIds.length > 0
      ? db
          .from("memory_summaries")
          .update({ memory_tier: "semantic", last_consolidated_at: nowIso })
          .eq("companion_id", companionId)
          .in("id", plan.promoteIds)
      : Promise.resolve(),
  ]);

  return {
    expired: plan.expireIds.length,
    superseded: plan.supersedeIds.length,
    pruned: plan.pruneIds.length,
    promoted: plan.promoteIds.length,
  };
}
