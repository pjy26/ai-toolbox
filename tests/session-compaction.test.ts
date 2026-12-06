import test from "node:test";
import assert from "node:assert/strict";
import {
  filterUnsummarizedHistory,
  loadSessionCompactionState,
  maybeCompactSessionHistory,
  planSessionCompaction,
  SESSION_COMPACT_TRIGGER,
  SESSION_KEEP_RECENT,
  type CompactionCandidateMessage,
} from "../lib/session-compaction";

function buildMessages(count: number): CompactionCandidateMessage[] {
  const baseMs = Date.parse("2026-12-06T08:00:00.000Z");
  return Array.from({ length: count }, (_, i) => ({
    id: `msg-${String(i + 1).padStart(3, "0")}`,
    role: i % 2 === 0 ? "user" : "assistant",
    content: i % 2 === 0 ? `用户第 ${i + 1} 句消息` : `Amara 第 ${i + 1} 句回复`,
    created_at: new Date(baseMs + i * 30_000).toISOString(),
  }));
}

type StoredSummaryRow = {
  session_id: string;
  companion_id: string;
  user_id: string;
  rolling_summary: string;
  summary_through_at: string;
  summary_through_id: string;
  summarized_count: number;
};

function createCompactionMock(
  messages: Array<CompactionCandidateMessage & { companion_id?: string; user_id?: string; session_id?: string }>,
  options: {
    summaryError?: { code?: string; message?: string } | null;
    messageError?: { code?: string; message?: string } | null;
    sessionError?: { code?: string; message?: string } | null;
    commitResult?: string;
  } = {},
) {
  let storedSummary: StoredSummaryRow | null = null;
  const commitPayloads: any[] = [];
  const memoryFilters: Array<[string, string]> = [];
  const readStored = () => storedSummary;
  const setStored = (value: StoredSummaryRow | null) => { storedSummary = value; };

  const mockAdmin: any = {
    rpc: async (name: string, payload: any) => {
      if (name === "acquire_generation_slot") return { data: { allowed: true }, error: null };
      if (name === "release_generation_slot") return { data: null, error: null };
      if (name !== "commit_session_compaction") return { data: null, error: null };
      commitPayloads.push(payload);
      if (options.commitResult) return { data: options.commitResult, error: null };
      if (!storedSummary && payload.p_previous_at !== null) return { data: "conflict", error: null };
      if (storedSummary && (
        storedSummary.summary_through_at !== payload.p_previous_at ||
        storedSummary.summary_through_id !== payload.p_previous_id
      )) {
        return { data: "conflict", error: null };
      }
      storedSummary = {
        session_id: payload.p_session,
        companion_id: payload.p_companion,
        user_id: payload.p_user,
        rolling_summary: payload.p_summary,
        summary_through_at: payload.p_anchor_at,
        summary_through_id: payload.p_anchor_id,
        summarized_count: payload.p_summarized_count,
      };
      return { data: "compacted", error: null };
    },
    from(table: string) {
      const filters = new Map<string, string>();
      let afterCutoff = false;
      const chain: any = {
        select: () => chain,
        eq: (field: string, value: string) => {
          filters.set(field, value);
          if (table === "memory_eligible_messages") memoryFilters.push([field, value]);
          return chain;
        },
        or: () => {
          afterCutoff = true;
          return chain;
        },
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => {
          if (table === "user_settings") return { data: { memory_enabled: true }, error: null };
          if (table === "chat_sessions") {
            return {
              data: { companion_id: "comp-1", user_id: "user-1" },
              error: options.sessionError || null,
            };
          }
          if (table === "chat_session_summaries") {
            return { data: storedSummary, error: options.summaryError || null };
          }
          return { data: null, error: null };
        },
        then: (resolve: (val: any) => unknown) => {
          if (table === "memory_eligible_messages") {
            let data = messages.filter((message) =>
              [...filters].every(([field, value]) =>
                field === "companion_id" || field === "user_id"
                  ? (message[field] || (field === "companion_id" ? "comp-1" : "user-1")) === value
                  : true,
              ),
            );
            if (afterCutoff && storedSummary) {
              const cutoffMs = Date.parse(storedSummary.summary_through_at);
              data = data.filter((message) => {
                const messageMs = Date.parse(message.created_at);
                return messageMs > cutoffMs ||
                  (messageMs === cutoffMs && message.id > storedSummary!.summary_through_id);
              });
            }
            return resolve({ data, error: options.messageError || null });
          }
          return resolve({ data: [], error: null });
        },
      };
      return chain;
    },
  };
  return { mockAdmin, readStored, setStored, commitPayloads, memoryFilters };
}

test("planSessionCompaction waits until threshold and snaps split to assistant turn boundary", () => {
  assert.equal(planSessionCompaction(buildMessages(SESSION_COMPACT_TRIGGER - 1)), null);

  // 24 messages (12 pairs) -> summarizes oldest 10 (5 pairs), keeps latest 14 (7 pairs) verbatim
  const evenPlan = planSessionCompaction(buildMessages(24))!;
  assert.ok(evenPlan);
  assert.equal(evenPlan.chunkToSummarize.length, 24 - SESSION_KEEP_RECENT);
  assert.equal(evenPlan.anchorMessage.role, "assistant");
  assert.equal(evenPlan.remainingVerbatim.length, SESSION_KEEP_RECENT);
  assert.equal(evenPlan.remainingVerbatim[0].role, "user");

  // 25 messages (ends on user) -> snaps back 1 so anchorMessage is still assistant, never splitting a pair
  const oddPlan = planSessionCompaction(buildMessages(25))!;
  assert.ok(oddPlan);
  assert.equal(oddPlan.anchorMessage.role, "assistant");
  assert.equal(oddPlan.remainingVerbatim[0].role, "user");
});

test("filterUnsummarizedHistory drops already-compacted prefix and keeps unsummarized tail", () => {
  const all = buildMessages(20);
  const cutoff = all[9].created_at; // first 10 summarized
  const tail = filterUnsummarizedHistory(all, cutoff);
  assert.equal(tail.length, 10);
  assert.equal(tail[0].content, all[10].content);
  assert.deepEqual(filterUnsummarizedHistory(all, null), all);
});

test("summary cutoff uses (created_at,id) so equal timestamps neither repeat nor disappear", () => {
  const created_at = "2026-12-06T08:00:00.000Z";
  const all = buildMessages(12).map((message, index) => ({
    ...message,
    id: `00000000-0000-0000-0000-${String(index + 1).padStart(12, "0")}`,
    created_at,
  }));
  const anchor = all[4];
  const objectTail = filterUnsummarizedHistory(all, {
    summaryThroughAt: anchor.created_at,
    summaryThroughId: anchor.id,
  }, 1);
  const argumentTail = filterUnsummarizedHistory(all, anchor.created_at, 1, anchor.id);
  assert.deepEqual(objectTail.map((message) => message.id), all.slice(5).map((message) => message.id));
  assert.deepEqual(argumentTail, objectTail);
});

test("maybeCompactSessionHistory compacts once at 24 messages and stays idle afterward", async () => {
  const messages = buildMessages(26).map((message, index) => ({
    ...message,
    session_id: index < 13 ? "old-session" : "primary-session",
  }));
  const { mockAdmin, readStored, memoryFilters } = createCompactionMock(messages);
  let llmCalls = 0;

  const firstRun = await maybeCompactSessionHistory({
    admin: mockAdmin,
    userId: "user-1",
    companionId: "comp-1",
    sessionId: "primary-session",
    locale: "zh",
    generate: async () => {
      llmCalls += 1;
      return "前段对话里用户吐槽加班淋雨，Amara 泡了热麦茶陪他放松下来，约好等会儿挑一部老电影看。";
    },
  });

  assert.equal(firstRun, "compacted");
  assert.equal(llmCalls, 1);
  const committed = readStored();
  assert.ok(committed);
  assert.equal(committed.summarized_count, 12);
  assert.equal(committed.summary_through_id, messages[11].id);
  assert.equal(memoryFilters.some(([field]) => field === "session_id"), false);
  assert.deepEqual(memoryFilters.filter(([field]) => field === "companion_id"), [["companion_id", "comp-1"]]);

  // Immediately running on the next turn (only 14 unsummarized left) does NOT call LLM again -> Prefix Cache stays warm!
  const secondRun = await maybeCompactSessionHistory({
    admin: mockAdmin,
    userId: "user-1",
    companionId: "comp-1",
    sessionId: "primary-session",
    locale: "zh",
    generate: async () => {
      llmCalls += 1;
      return "should not run";
    },
  });
  assert.equal(secondRun, "not_needed");
  assert.equal(llmCalls, 1);
});

test("relationship summary loads through any owned session and includes its exact cutoff", async () => {
  const messages = buildMessages(2);
  const { mockAdmin, setStored } = createCompactionMock(messages);
  setStored({
    session_id: "primary-session",
    companion_id: "comp-1",
    user_id: "user-1",
    rolling_summary: "跨旧会话的前情提要",
    summary_through_at: messages[0].created_at,
    summary_through_id: messages[0].id,
    summarized_count: 12,
  });
  const state = await loadSessionCompactionState(mockAdmin, "old-session");
  assert.equal(state?.rollingSummary, "跨旧会话的前情提要");
  assert.equal(state?.summaryThroughId, messages[0].id);
});

test("summary and source query failures fail closed without generation or writes", async () => {
  for (const options of [
    { summaryError: { message: "read failed" } },
    { messageError: { message: "source failed" } },
  ]) {
    const { mockAdmin, commitPayloads } = createCompactionMock(buildMessages(26), options);
    let generations = 0;
    const result = await maybeCompactSessionHistory({
      admin: mockAdmin,
      userId: "user-1",
      companionId: "comp-1",
      sessionId: "primary-session",
      locale: "zh",
      generate: async () => { generations += 1; return "不应生成"; },
    });
    assert.equal(result, "skipped");
    assert.equal(generations, 0);
    assert.equal(commitPayloads.length, 0);
  }
  const { mockAdmin } = createCompactionMock(buildMessages(2), {
    sessionError: { message: "ownership lookup failed" },
  });
  assert.equal(await loadSessionCompactionState(mockAdmin, "primary-session"), null);
});

test("a CAS conflict discards the generated summary instead of overwriting a newer cutoff", async () => {
  const { mockAdmin, readStored, commitPayloads } = createCompactionMock(buildMessages(26), {
    commitResult: "conflict",
  });
  const result = await maybeCompactSessionHistory({
    admin: mockAdmin,
    userId: "user-1",
    companionId: "comp-1",
    sessionId: "primary-session",
    locale: "zh",
    generate: async () => "并发生成但后来已经过期的摘要",
  });
  assert.equal(result, "skipped");
  assert.equal(commitPayloads.length, 1);
  assert.equal(readStored(), null);
});
