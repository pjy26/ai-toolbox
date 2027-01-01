import { SEMANTIC_MATCH_THRESHOLD, skipVoiceExtraction, terms, type LabTurn } from "./amara-lab";
import { recallAliases } from "./amara-recall";
import type { ChatMessage } from "./companion-context";
import type { VoiceScope } from "./companion-voice";

// Only a missing column signals a pre-migration database. An outage must
// never silently cause a second write to a stale live_state index.
export async function voiceCompanion(db: any, scope: { userId: string; companionId: string }) {
  const get = (columns: string) => db.from("companions").select(columns)
    .eq("id", scope.companionId).eq("user_id", scope.userId).maybeSingle();
  const result = await get("id,live_state,voice_memory_version");
  return ["42703","PGRST204"].includes(result.error?.code) ? get("id,live_state") : result;
}

const searchTerms = (message:string) => [...new Set([...recallAliases(message), ...terms(message)])].slice(0,96);

export async function searchWebNoteIds(db: any, scope: VoiceScope, message: string): Promise<string[] | null> {
  try {
    const {data,error} = await db.rpc("search_web_note_ids", {
      p_user:scope.userId,p_companion:scope.companionId,p_terms:searchTerms(message),
    }).abortSignal(AbortSignal.timeout(900));
    if (error || !Array.isArray(data)) return null;
    return data.flatMap(row => typeof row?.id === "string" ? [row.id] : []);
  } catch { return null; }
}

export async function recallVoiceIndex(db: any, scope: VoiceScope, message: string, vector?: number[] | null) {
  const { data, error } = await db.rpc("recall_voice_memory", {
    p_user: scope.userId, p_companion: scope.companionId, p_session: scope.sessionId,
    p_terms: searchTerms(message),
    p_vector: vector?.length === 1024 ? JSON.stringify(vector) : null,
  }).abortSignal(AbortSignal.timeout(2200));
  if (error || !Array.isArray(data?.refs) || !Array.isArray(data?.focus)) throw Error("Voice recall unavailable");
  return data;
}

export async function matchSummaryVectors(
  db: any,
  companionId: string,
  vector?: number[] | null,
  limit = 12,
): Promise<Record<string, number>> {
  if (!vector || vector.length !== 1024) return {};
  try {
    const { data, error } = await db.rpc("match_memory_summaries_v2", {
      p_companion_id: companionId,
      p_query_embedding: vector,
      p_limit: limit,
      p_w_importance: 0,
      p_w_cosine: 1,
      p_w_recency: 0,
    }).abortSignal(AbortSignal.timeout(900));
    if (error || !Array.isArray(data)) return {};
    const scores: Record<string, number> = {};
    for (const row of data as Array<{ id?: unknown; score?: unknown }>) {
      if (
        typeof row?.id === "string" &&
        typeof row?.score === "number" &&
        Number.isFinite(row.score) &&
        row.score >= SEMANTIC_MATCH_THRESHOLD
      ) {
        scores["note:" + row.id] = row.score;
      }
    }
    return scores;
  } catch {
    return {};
  }
}

export async function archivedPointers(db: any, scope: Pick<VoiceScope,"userId"|"companionId"> & { sessionId?: string },
  priorIds?: string[], limit?: number, since?: string) {
  if (priorIds?.length === 0) return [];
  const refs = [];
  const pageSize = Math.min(limit || 200,200);
  for (let offset = 0;; offset += pageSize) {
    let query = db.from("voice_memory_entries").select("pointer,fact_key")
      .eq("user_id", scope.userId).eq("companion_id", scope.companionId);
    if (scope.sessionId && !priorIds) query = query.eq("session_id", scope.sessionId);
    if (since) query = query.gte("occurred_at", since);
    // A correction can name a now-superseded prior. Only the worker is
    // allowed to resolve that ID. The inspector and chat see current rows.
    query = priorIds ? query.in("id",priorIds) : query.eq("active",true);
    const {data,error} = await query.order("occurred_at",{ascending:false}).order("id")
      .range(offset,offset+pageSize-1).abortSignal(AbortSignal.timeout(2500));
    if (error || !data) throw Error("Voice archive unavailable");
    for (const row of data) refs.push({...row.pointer, factKey:row.fact_key});
    if (data.length < pageSize || limit && refs.length >= limit) return refs;
  }
}

// Retain the exact exclusion rule for psychology echoes across after() and
// cron, without storing the model's hypotheses. Offsets use UTF-16 units.
function protectedSpans(turn: LabTurn, reply: string) {
  const spans: NonNullable<LabTurn["protectedSpans"]> = [];
  for (const module of turn.thinking?.modules ?? []) {
    if (module.module !== "psychology") continue;
    for (const guess of module.items) {
      if (!guess) continue;
      const whole = reply.indexOf(guess);
      if (whole >= 0) {
        spans.push([whole,guess.length,true]);
        continue;
      }
      for (let i = 0; i+3 <= guess.length; i++) {
        let length = 3;
        let start = reply.indexOf(guess.slice(i,i+length));
        if (start < 0) continue;
        while (i+length < guess.length) {
          const match = reply.indexOf(guess.slice(i,i+length+1));
          if (match < 0) break;
          start = match;
          length++;
        }
        spans.push([start,length,false]);
      }
    }
  }
  return spans;
}

export function voiceJobContext(turn: LabTurn, reply: string, history: readonly ChatMessage[] = []) {
  if (!reply || turn.mode === "paused" || turn.mode === "safety") return null;
  return {
    mode:turn.mode, decision:turn.decision, listening:turn.listening,
    // Capture the visible turn IDs, never their text. The worker rechecks
    // eligibility so a later retry cannot see new, private or withdrawn turns.
    recentIds: history.filter(m => m.role === "user" && m.id).slice(-2).map(m => m.id!),
    used:turn.used.filter(id => !id.startsWith("note:")),
    closed:turn.changes.flatMap(e => e.kind === "done" && e.prior ? [e.prior] : []),
    skip:skipVoiceExtraction(turn), protectedSpans:protectedSpans(turn,reply),
  };
}

export type VoiceJob = VoiceScope & {
  context: NonNullable<ReturnType<typeof voiceJobContext>>;
  lease: string;
  unembedded?: string[];
  recent?: Array<{question:string;answer:string}>;
};

