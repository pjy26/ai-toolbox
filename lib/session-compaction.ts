import OpenAI from "openai";
import { createCompanionClient, getCompanionModel } from "@/lib/companion-model";
import { withGenerationGuard } from "@/lib/generation-guard";
import { isMemoryEnabled } from "@/lib/user-settings";

export const SESSION_COMPACT_TRIGGER = 24;
export const SESSION_KEEP_RECENT = 14;
export const MAX_ROLLING_SUMMARY_CHARS = 420;

export interface SessionHistoryMessage {
  id?: string;
  role: string;
  content: string;
  created_at?: string | null;
}

export interface CompactionCandidateMessage {
  id: string;
  role: string;
  content: string;
  created_at: string;
}

export interface SessionCompactionState {
  rollingSummary: string;
  summaryThroughAt: string;
  summaryThroughId: string;
  summarizedCount: number;
}

export interface SessionCompactionCutoff {
  summaryThroughAt: string;
  summaryThroughId: string;
}

function isMissingSummaryTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "42703" ||
    error.code === "42883" ||
    error.code === "PGRST202" ||
    error.code === "PGRST204" ||
    error.code === "PGRST205" ||
    /does not exist|schema cache/i.test(error.message || "")
  );
}

function compareMessageOrder(
  left: { id?: string; created_at?: string | null },
  rightAtMs: number,
  rightId: string | null,
): number {
  const leftAtMs = Date.parse(left.created_at || "");
  if (!Number.isFinite(leftAtMs)) return 1;
  if (leftAtMs !== rightAtMs) return leftAtMs < rightAtMs ? -1 : 1;
  if (!rightId || !left.id) return 0;
  return left.id < rightId ? -1 : left.id > rightId ? 1 : 0;
}

/**
 * Filters relationship-wide `turn_history` messages after the exact summary
 * cutoff. Passing both timestamp and id is essential when several messages
 * share a timestamp. The object form accepts SessionCompactionState directly;
 * the optional fourth argument preserves compatibility with existing callers.
 */
export function filterUnsummarizedHistory<T extends SessionHistoryMessage>(
  history: T[],
  cutoff: string | SessionCompactionCutoff | null | undefined,
  minKeepVerbatim = 6,
  summaryThroughId?: string | null,
): T[] {
  const summaryThroughAt = typeof cutoff === "string" ? cutoff : cutoff?.summaryThroughAt;
  const cutoffId = typeof cutoff === "object" && cutoff !== null
    ? cutoff.summaryThroughId
    : summaryThroughId;
  if (!summaryThroughAt || history.length === 0) return history;
  const cutoffMs = Date.parse(summaryThroughAt);
  if (!Number.isFinite(cutoffMs)) return history;

  const afterCutoff = history.filter(
    (item) => compareMessageOrder(item, cutoffMs, cutoffId || null) > 0,
  );

  if (afterCutoff.length >= Math.min(minKeepVerbatim, history.length)) {
    return afterCutoff;
  }
  return history.slice(-Math.min(minKeepVerbatim, history.length));
}

/**
 * Pure chunk planner: triggers ONLY when unsummarized messages reach `trigger` (default 24),
 * leaving `keepRecent` (default 14) verbatim so compaction runs once every ~10-12 messages
 * instead of every turn (preserving DeepSeek Prefix Cache).
 */
export function planSessionCompaction<T extends CompactionCandidateMessage>(
  unsummarizedMessages: T[],
  trigger = SESSION_COMPACT_TRIGGER,
  keepRecent = SESSION_KEEP_RECENT,
): {
  chunkToSummarize: T[];
  anchorMessage: T;
  remainingVerbatim: T[];
} | null {
  if (unsummarizedMessages.length < trigger) return null;

  let splitIndex = unsummarizedMessages.length - keepRecent;
  if (splitIndex < 4) return null;

  // Snap split boundary to end on an assistant reply so a user->assistant exchange is never cut in half.
  if (
    unsummarizedMessages[splitIndex - 1]?.role === "user" &&
    splitIndex - 1 >= 4
  ) {
    splitIndex -= 1;
  }

  const chunkToSummarize = unsummarizedMessages.slice(0, splitIndex);
  const anchorMessage = chunkToSummarize[chunkToSummarize.length - 1];
  if (!anchorMessage) return null;

  return {
    chunkToSummarize,
    anchorMessage,
    remainingVerbatim: unsummarizedMessages.slice(splitIndex),
  };
}

export function buildSessionCompactionPrompt(locale: "en" | "zh"): string {
  if (locale === "en") {
    return `Compress the earlier part of this ongoing conversation with Amara into one concise paragraph (50–100 words, plain text, no headings or bullet lists).
Capture ONLY:
1) Emotional progression and main topics discussed so far in this session;
2) Concrete user-shared facts, plans, or small agreements mentioned in this session (e.g., "agreed to keep tonight quiet", "skipped the pastry") so future replies stay consistent—never invent physical activities for Amara;
3) Any open thread not yet resolved.
Strictly summarize supplied lines; never invent facts or add commentary.`;
  }
  return `请将本场正在进行的对话前段压缩为一段精炼连贯的纯文本《前情提要》（80–160 字，不要标题、不要分点列表）。
只保留三件事：
1）本场对话的情绪变化脉络与聊过的主线；
2）本场对话里用户提到的具体事实、计划或小约定（如“说好今晚安静待着”“跳过了糕点”），供后续保持前后一致——绝不替 Amara 编造现实物理动作；
3）还没收尾的话头。
严格忠于提供的对话原文，绝不编造未出现的事实，不加评价。`;
}

/**
 * The caller still supplies a session id, but it is used only to resolve the
 * owning relationship. Every summary read is relationship-wide and fails
 * closed if either ownership lookup or summary lookup errors.
 */
export async function loadSessionCompactionState(
  admin: any,
  sessionId: string | null | undefined,
): Promise<SessionCompactionState | null> {
  if (!sessionId) return null;
  try {
    const { data: session, error: sessionError } = await admin
      .from("chat_sessions")
      .select("companion_id, user_id")
      .eq("id", sessionId)
      .maybeSingle();
    if (sessionError || !session?.companion_id || !session?.user_id) return null;

    const { data, error } = await admin
      .from("chat_session_summaries")
      .select("rolling_summary, summary_through_at, summary_through_id, summarized_count")
      .eq("companion_id", session.companion_id)
      .eq("user_id", session.user_id)
      .maybeSingle();
    if (
      error ||
      !data?.rolling_summary ||
      !data?.summary_through_at ||
      !data?.summary_through_id
    ) {
      return null;
    }
    return {
      rollingSummary: String(data.rolling_summary).trim(),
      summaryThroughAt: String(data.summary_through_at),
      summaryThroughId: String(data.summary_through_id),
      summarizedCount: Number(data.summarized_count) || 0,
    };
  } catch {
    return null;
  }
}

async function defaultSummarizeGenerator(
  messages: OpenAI.ChatCompletionMessageParam[],
): Promise<string> {
  const client = createCompanionClient();
  const model = getCompanionModel();
  // DeepSeek v4 shares max_tokens with reasoning_content (CLAUDE.md Rule #3).
  const first = await client.chat.completions.create({
    model,
    temperature: 0.2,
    max_tokens: 1200,
    messages,
  });
  let text = first.choices?.[0]?.message?.content?.trim() || "";
  if (!text) {
    const fallback = await client.chat.completions.create({
      model,
      temperature: 0.2,
      max_tokens: 600,
      messages,
      ...({ thinking: { type: "disabled" } } as Record<string, unknown>),
    });
    text = fallback.choices?.[0]?.message?.content?.trim() || "";
  }
  return text;
}

/**
 * Background relationship compactor. The final RPC rechecks source eligibility
 * and compares the previous (created_at,id) cutoff under the companion row lock;
 * a stale worker can therefore never overwrite a newer or invalidated summary.
 */
export async function maybeCompactSessionHistory({
  admin,
  userId,
  companionId,
  sessionId,
  locale,
  generate = defaultSummarizeGenerator,
}: {
  admin: any;
  userId: string;
  companionId: string;
  sessionId: string;
  locale: "en" | "zh";
  generate?: (messages: OpenAI.ChatCompletionMessageParam[]) => Promise<string>;
}): Promise<"compacted" | "not_needed" | "skipped" | "unavailable"> {
  if (!(await isMemoryEnabled(admin, userId))) {
    return "skipped";
  }

  const existingRes = await admin
    .from("chat_session_summaries")
    .select("rolling_summary, summary_through_at, summary_through_id, summarized_count")
    .eq("companion_id", companionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (existingRes.error) {
    if (isMissingSummaryTable(existingRes.error)) return "unavailable";
    return "skipped";
  }

  const priorSummary: string = existingRes.data?.rolling_summary?.trim() || "";
  const priorThroughAt: string | null = existingRes.data?.summary_through_at || null;
  const priorThroughId: string | null = existingRes.data?.summary_through_id || null;
  const priorCount: number = Number(existingRes.data?.summarized_count) || 0;
  // A partial/legacy cutoff is not safe to extend or overwrite.
  if (Boolean(priorThroughAt) !== Boolean(priorThroughId)) return "skipped";

  let query = admin
    .from("memory_eligible_messages")
    .select("id, role, content, created_at, companion_id, user_id")
    .eq("companion_id", companionId)
    .eq("user_id", userId);
  if (priorThroughAt && priorThroughId) {
    query = query.or(
      `created_at.gt.${priorThroughAt},and(created_at.eq.${priorThroughAt},id.gt.${priorThroughId})`,
    );
  }
  // R5: When rebuilding from scratch (fresh or after a deletion invalidation),
  // anchor from the MOST RECENT 60 eligible messages rather than Day-1 history.
  const isInitialRebuild = !(priorThroughAt && priorThroughId);
  const { data: msgRows, error: msgErr } = await query
    .order("created_at", { ascending: !isInitialRebuild })
    .order("id", { ascending: !isInitialRebuild })
    .limit(60);
  if (msgErr || !Array.isArray(msgRows)) return "skipped";

  const eligible = (msgRows as CompactionCandidateMessage[])
    .filter((m) => (m.role === "user" || m.role === "assistant") && Boolean(m.content?.trim()))
    .sort((a, b) => {
      const timeDelta = Date.parse(a.created_at) - Date.parse(b.created_at);
      if (Number.isFinite(timeDelta) && timeDelta !== 0) return timeDelta;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  const plan = planSessionCompaction(eligible);
  if (!plan) return "not_needed";

  let nextSummary = "";
  const guarded = await withGenerationGuard(
    userId,
    async () => {
      const payload = JSON.stringify({
        previous_summary: priorSummary || null,
        new_dialogue_segment: plan.chunkToSummarize.map((m) => ({
          role: m.role,
          text: m.content.slice(0, 400),
        })),
      });
      nextSummary = (await generate([
        { role: "system", content: buildSessionCompactionPrompt(locale) },
        { role: "user", content: payload },
      ])).trim();
      return new Response(null, { status: 204 });
    },
    admin,
    "background",
  );
  if (!guarded.ok || !nextSummary) return "skipped";

  const cleaned = nextSummary.replace(/\s+/g, " ").trim().slice(0, MAX_ROLLING_SUMMARY_CHARS);
  if (!cleaned) return "skipped";

  const { data: committed, error: commitError } = await admin.rpc(
    "commit_session_compaction",
    {
      p_user: userId,
      p_companion: companionId,
      p_session: sessionId,
      p_previous_at: priorThroughAt,
      p_previous_id: priorThroughId,
      p_summary: cleaned,
      p_anchor_at: plan.anchorMessage.created_at,
      p_anchor_id: plan.anchorMessage.id,
      p_summarized_count: priorCount + plan.chunkToSummarize.length,
      p_message_ids: plan.chunkToSummarize.map((message) => message.id),
    },
  );
  if (commitError) {
    return isMissingSummaryTable(commitError) ? "unavailable" : "skipped";
  }
  return committed === "compacted" ? "compacted" : "skipped";
}
