import { extractVoiceChanges, prepareVoiceTurn, type Entry, type LabTurn, type VoiceMemory } from "./amara-lab";
import type { Action, Activity } from "./amara-agency";
import { listeningMode } from "./amara-listening";
import { declinesQuestions } from "./amara-dialogue";
import { projectRequest } from "./amara-project-talk";
import { readProjects } from "./amara-project-store";
import { safetyDirective, type ChatMessage } from "./companion-context";
import { createCompanionClient, getCompanionModel } from "./companion-model";
import { cosineSimilarity, embedTexts } from "./embedding";
import { isMemoryEnabled } from "./user-settings";

// The server-owned live_state contains pointers only. Every quote is read
// again from its original, still-eligible turn. No copied chat text survives
// a deletion, exclusion, or moving to a different QQ chat.
export type VoiceScope = {
  userId: string; companionId: string; sessionId: string; turnId: string; messageId: string;
};
export type VoiceMemoryItem = {
  id: string;
  kind: Exclude<Entry["kind"], "done">;
  topic: string;
  quote: string;
  speaker: "user" | "amara";
  reason?: string; by?: "user" | "amara";
  at: string;
  session: string;
};
type Pointer = {
  id: string; kind: Exclude<Entry["kind"], "done">; source: string; session: string;
  start: number; length: number; topicStart: number; topicLength: number; userTopic: boolean;
  userQuote?: boolean;
  evidence?: { start: number; length: number; user: boolean };
  at: string;
};
type Focus = { action?: Action; messageId: string; used: string[]; invited: boolean; at: string; session: string };
type Index = { refs: Pointer[]; focus: Focus[] };
const MAX_ACTIVE = 64;
const MAX_TOTAL = 160;
const VALID_POINTER_KINDS = new Set<Exclude<Entry["kind"], "done">>(["plan", "view", "interest", "shared"]);
const VECTOR_CACHE_LIMIT = 512;
const vectorCache = new Map<string, number[]>();

function entryCacheKey(entry: Pick<Entry, "topic" | "quote">) {
  return `${entry.topic}\n${entry.quote}`;
}
function rememberVector(key: string, vec: number[]) {
  if (vectorCache.has(key)) vectorCache.delete(key);
  vectorCache.set(key, vec);
  if (vectorCache.size > VECTOR_CACHE_LIMIT) {
    const oldest = vectorCache.keys().next().value;
    if (oldest !== undefined) vectorCache.delete(oldest);
  }
}

export async function scoreVoiceEntries(
  query: string,
  entries: Entry[],
  embedBatch: (texts: string[], timeoutMs?: number) => Promise<Array<number[] | null>> = embedTexts,
  timeoutMs = 900,
): Promise<Record<string, number>> {
  const cleanQuery = query.trim();
  if (!cleanQuery || !entries.length) return {};
  if (embedBatch === embedTexts && !process.env.EMBEDDING_API_KEY) return {};
  const uncached: Array<{ key: string; text: string }> = [];
  const seenKeys = new Set<string>();
  for (const entry of entries) {
    const key = entryCacheKey(entry);
    if (!vectorCache.has(key) && !seenKeys.has(key)) {
      seenKeys.add(key);
      uncached.push({ key, text: `${entry.topic}：${entry.quote}` });
      if (uncached.length >= 32) break;
    }
  }
  try {
    const vectors = await embedBatch([cleanQuery, ...uncached.map((u) => u.text)], timeoutMs);
    const queryVec = vectors[0];
    if (!queryVec?.length) return {};
    uncached.forEach((item, idx) => {
      const vec = vectors[idx + 1];
      if (vec?.length) rememberVector(item.key, vec);
    });
    const scores: Record<string, number> = {};
    for (const entry of entries) {
      const vec = vectorCache.get(entryCacheKey(entry));
      if (vec?.length === queryVec.length) {
        scores[entry.id] = cosineSimilarity(queryVec, vec);
      }
    }
    return scores;
  } catch {
    return {};
  }
}

function indexOfState(live: any): Index {
  const data = live?.amara_v1;
  return {
    refs: Array.isArray(data?.refs) ? data.refs.slice(0, MAX_TOTAL) : [],
    focus: Array.isArray(data?.focus) ? data.focus.slice(0, 24) : [],
  };
}

function sources(db: any, scope: { userId: string; companionId: string; sessionId?: string }) {
  let query = db.from("chat_turns")
    .select("id,created_at,user_message_id,question:chat_messages!user_message_id(session_id,role,content),answer:chat_messages!assistant_message_id(session_id,role,content)")
    .eq("user_id", scope.userId).eq("companion_id", scope.companionId);
  if (scope.sessionId) query = query.eq("session_id", scope.sessionId);
  return query.eq("excluded", false)
    .eq("is_ephemeral", false).eq("allow_memory", false).not("assistant_message_id", "is", null);
}

type Source = {
  id: string; created_at: string; user_message_id: string;
  question: { session_id: string; role: string; content: string };
  answer: { session_id: string; role: string; content: string };
};
function eligible(row: Source, session: string) {
  return row.question?.role === "user" && row.answer?.role === "assistant" &&
    row.question.session_id === session && row.answer.session_id === session;
}

function resolvePointer(ref: Pointer, row: Source): VoiceMemoryItem | null {
  if (!eligible(row, ref.session) || !VALID_POINTER_KINDS.has(ref.kind)) return null;
  const quoteSource = ref.userQuote ? row.question.content : row.answer.content;
  const quote = quoteSource.slice(ref.start, ref.start + ref.length);
  const topic = (ref.userTopic ? row.question : row.answer).content.slice(ref.topicStart, ref.topicStart + ref.topicLength);
  if (!topic || topic.length > 18 || !quote || quote.length > 180) return null;
  const proof = ref.kind === "view" && ref.evidence;
  const reason = proof && proof.start >= 0 && proof.length >= 3 && proof.length <= 120 &&
    (proof.user ? row.question : row.answer).content.slice(proof.start, proof.start + proof.length);
  return {
    ...(reason && { reason, by: proof.user ? "user" as const : "amara" as const }),
    id: ref.id,
    kind: ref.kind,
    topic,
    quote,
    speaker: ref.userQuote ? "user" : "amara",
    at: ref.at || row.created_at,
    session: ref.session,
  };
}

async function resolveMemory(db: any, scope: VoiceScope, live: unknown, history: ChatMessage[]): Promise<VoiceMemory> {
  const index = indexOfState(live);
  const refs = index.refs.filter(p => p.session === scope.sessionId).slice(0, MAX_ACTIVE);
  const entries: Entry[] = [];
  if (refs.length) {
    const ids = [...new Set(refs.map(p => p.source))];
    const { data, error } = await sources(db, scope).in("id", ids).abortSignal(AbortSignal.timeout(2200));
    if (error || !Array.isArray(data)) throw Error("Voice sources unavailable");
    const pairs = new Map<string, Source>(data.map((r: Source) => [r.id, r]));
    for (const ref of refs) {
      const row = pairs.get(ref.source);
      if (!row) continue;
      const item = resolvePointer(ref, row);
      if (!item) continue;
      entries.push({
        id: item.id,
        topic: item.topic,
        quote: item.quote, at: item.at,
        ...(item.reason && { reason: item.reason, by: item.by }),
        kind: item.kind,
        ...(item.kind === "shared" ? { speaker: item.speaker } : {}),
      });
    }
  }
  // Reuse only decisions tied to visible messages in this isolated history.
  const ids = history.filter(t => t.role === "user" && t.id).map(t => t.id).reverse();
  const focus = index.focus.filter(f => f.session === scope.sessionId && ids.includes(f.messageId));
  const usable = new Set(entries.map(e => e.id));
  const activity = (f?: Focus): Activity | undefined => f?.action && (!f.action.ref || usable.has(f.action.ref))
    ? { ...f.action, at: f.at } : undefined;
  const last = focus.find(f => f.messageId === ids[0]);
  return {
    entries, focus: last?.used || [], previous: activity(last),
    events: focus.flatMap(f => activity(f) ?? []),
    invited: focus.filter(f => ids.slice(0, 3).includes(f.messageId) && f.invited).flatMap(f => f.used),
  };
}

export async function prepareCompanionVoice(db: any, scope: VoiceScope, options: {
  history: ChatMessage[]; message: string; locale: "zh" | "en"; enabled: boolean; ephemeral: boolean;
  liveState: unknown;
  embedBatch?: (texts: string[], timeoutMs?: number) => Promise<Array<number[] | null>>;
}) {
  const { history, message, locale, enabled, ephemeral, liveState, embedBatch = embedTexts } = options;
  const now = new Date();
  let memory: VoiceMemory | null = null;
  let projects;
  if (enabled && !ephemeral && !safetyDirective({ history, message, locale, now }).urgent) {
    try {
      memory = await resolveMemory(db, scope, liveState, history);
      const listening = listeningMode(message, history, now.getTime());
      if (!listening && projectRequest(message, memory.previous)) {
        projects = await readProjects(db);
      } else if (memory.entries.length && !listening && !declinesQuestions(message)) {
        const semanticScores = await scoreVoiceEntries(message, memory.entries, embedBatch);
        if (Object.keys(semanticScores).length) memory.semanticScores = semanticScores;
      }
    } catch {
      console.warn("[companion voice] index unavailable for this turn");
    }
  }
  return { ...prepareVoiceTurn({ history, user: message, memory, locale, now, seed: scope.messageId, projects }), memory };
}

function makePointer(e: Entry, row: Source, session: string): Pointer | null {
  if (e.kind === "done") return null;
  const answer = row.answer.content;
  const question = row.question.content;
  let userQuote = false;
  let start = -1;
  if (e.kind === "shared") {
    if (e.speaker === "user" && question.includes(e.quote)) {
      userQuote = true;
      start = question.indexOf(e.quote);
    } else if (e.speaker === "amara" && answer.includes(e.quote)) {
      start = answer.indexOf(e.quote);
    } else if (question.includes(e.quote)) {
      userQuote = true;
      start = question.indexOf(e.quote);
    } else {
      start = answer.indexOf(e.quote);
    }
  } else {
    start = answer.indexOf(e.quote);
  }
  if (start < 0) return null;
  // A revised opinion can inherit an older topic absent from both new texts.
  // Keep the replacement self-contained even if the original is later deleted.
  let topic = e.topic;
  if (!answer.includes(topic) && !question.includes(topic)) topic = e.quote.slice(0, 16);
  const userTopic = userQuote ? question.includes(topic) : !answer.includes(topic);
  const topicSource = userTopic ? question : answer;
  const topicStart = topicSource.indexOf(topic);
  if (topicStart < 0) return null;
  const reason = e.kind === "view" ? e.reason : undefined;
  const user = e.by === "user";
  const offset = reason ? (user ? question : answer).indexOf(reason) : -1;
  return {
    id: e.id, kind: e.kind, source: row.id, session, at: row.created_at, start, length: e.quote.length,
    ...(reason && offset >= 0 && { evidence: { start: offset, length: reason.length, user } }),
    topicStart, topicLength: topic.length, userTopic, ...(userQuote ? { userQuote: true } : {}),
  };
}

function merge(index: Index, row: Source, scope: VoiceScope, turn: LabTurn): Index {
  const refs = index.refs.slice();
  const fresh: Pointer[] = [];
  for (const e of turn.changes) {
    if (e.prior) {
      const old = refs.findIndex(p => p.session === scope.sessionId && p.id === e.prior);
      if (old < 0) continue; // A concurrent update already closed/replaced it.
      refs.splice(old, 1);
    }
    const pointer = makePointer(e, row, scope.sessionId);
    if (pointer) fresh.push(pointer);
  }
  const focus = {
    ...(turn.decision && { action: turn.decision.action }),
    session: scope.sessionId, messageId: row.user_message_id, at: row.created_at,
    used: [...turn.used, ...fresh.map(e => e.id)], invited: turn.mode === "invited",
  };
  const newest = (a: {at:string}, b: {at:string}) => b.at.localeCompare(a.at);
  let count = 0;
  return {
    refs: [...fresh, ...refs].sort(newest)
      .filter(p => p.session !== scope.sessionId || ++count <= MAX_ACTIVE).slice(0, MAX_TOTAL),
    focus: [focus, ...index.focus].sort(newest).slice(0, 24),
  };
}

// Invoked by Next after() only once the reviewed answer has been committed.
// Failure here cannot charge the user a second turn or overwrite a newer index.
export async function saveCompanionVoice(db: any, scope: VoiceScope,
  prepared: Awaited<ReturnType<typeof prepareCompanionVoice>>, reply: string,
  extract = extractVoiceChanges, makeClient = createCompanionClient) {
  const { memory, turn, used } = prepared;
  if (!memory || !reply || turn.mode === "safety" || turn.mode === "paused") return;
  const { data: row, error } = await sources(db, scope).eq("id", scope.turnId).maybeSingle();
  if (error || !row || !eligible(row, scope.sessionId) || row.user_message_id !== scope.messageId ||
      row.question.content !== turn.user || row.answer.content !== reply) return;
  if (!await isMemoryEnabled(db, scope.userId)) return;
  turn.reply = reply;
  if (turn.mode !== "stop") {
    turn.changes = await extract(makeClient(), getCompanionModel(), turn, used, memory.entries, AbortSignal.timeout(9000));
  }
  const action = turn.decision?.action;
  if (!turn.changes.length && !turn.used.length &&
      (!action || (action.move === "respond" && !action.strand))) return;
  for (let attempt = 0; attempt < 3; attempt++) {
    const [result, enabled] = await Promise.all([
      db.from("companions").select("live_state,updated_at").eq("user_id", scope.userId).eq("id", scope.companionId).single(),
      isMemoryEnabled(db, scope.userId),
    ]);
    if (!enabled) return;
    if (result.error || !result.data?.updated_at) throw Error("Cannot read companion state");
    const { live_state, updated_at } = result.data;
    const index = indexOfState(live_state);
    if (index.focus.some(f => f.messageId === scope.messageId) || index.refs.some(p => p.source === row.id)) return;
    const next = merge(index, row, scope, turn);
    const saved = await db.from("companions").update({ live_state: { ...live_state, amara_v1: next } })
      .eq("user_id", scope.userId).eq("id", scope.companionId).eq("updated_at", updated_at).select("id");
    if (saved.error) throw Error("Cannot save companion state");
    if (saved.data?.length) {
      // Warm vector cache asynchronously for newly saved entries (best-effort).
      const freshEntries = turn.changes.filter((c) => c.kind !== "done");
      if (freshEntries.length && process.env.EMBEDDING_API_KEY) {
        const texts = freshEntries.map((e) => `${e.topic}：${e.quote}`);
        void embedTexts(texts, 1200).then((vecs) => {
          freshEntries.forEach((e, i) => {
            if (vecs[i]?.length) rememberVector(entryCacheKey(e), vecs[i]!);
          });
        }).catch(() => undefined);
      }
      return;
    }
  }
  throw Error("Concurrent update");
}

export async function listCompanionVoiceEntries(
  db: any,
  scope: { userId: string; companionId: string; sessionId?: string },
): Promise<VoiceMemoryItem[]> {
  const { data: companion, error: compError } = await db
    .from("companions")
    .select("live_state")
    .eq("user_id", scope.userId)
    .eq("id", scope.companionId)
    .maybeSingle();
  if (compError || !companion) return [];
  const index = indexOfState(companion.live_state);
  const refs = scope.sessionId
    ? index.refs.filter((p) => p.session === scope.sessionId)
    : index.refs;
  if (!refs.length) return [];
  const ids = [...new Set(refs.map((p) => p.source))];
  const { data, error } = await sources(db, scope).in("id", ids).abortSignal(AbortSignal.timeout(2500));
  if (error || !Array.isArray(data)) throw Error("Voice sources unavailable");
  const pairs = new Map<string, Source>(data.map((r: Source) => [r.id, r]));
  const items: VoiceMemoryItem[] = [];
  for (const ref of refs) {
    const row = pairs.get(ref.source);
    if (!row) continue;
    const item = resolvePointer(ref, row);
    if (item) items.push(item);
  }
  return items.sort((a, b) => b.at.localeCompare(a.at));
}

export async function deleteCompanionVoiceEntry(
  db: any,
  scope: { userId: string; companionId: string; entryId: string },
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await db
      .from("companions")
      .select("live_state,updated_at")
      .eq("user_id", scope.userId)
      .eq("id", scope.companionId)
      .maybeSingle();
    if (result.error) return { ok: false, status: 503, error: "读取对话记忆失败" };
    if (!result.data?.updated_at) return { ok: false, status: 404, error: "角色不存在" };
    const { live_state, updated_at } = result.data;
    const index = indexOfState(live_state);
    const nextRefs = index.refs.filter((p) => p.id !== scope.entryId);
    if (nextRefs.length === index.refs.length) {
      return { ok: false, status: 404, error: "这条对话记忆不存在或已被删除" };
    }
    const nextFocus = index.focus.map((f) => ({
      ...f,
      used: f.used.filter((id) => id !== scope.entryId),
      ...(f.action?.ref === scope.entryId && { action: undefined }),
    }));
    const saved = await db
      .from("companions")
      .update({ live_state: { ...(live_state || {}), amara_v1: { refs: nextRefs, focus: nextFocus } } })
      .eq("user_id", scope.userId)
      .eq("id", scope.companionId)
      .eq("updated_at", updated_at)
      .select("id");
    if (saved.error) return { ok: false, status: 503, error: "删除对话记忆失败" };
    if (saved.data?.length) return { ok: true };
  }
  return { ok: false, status: 409, error: "记录刚刚发生更新，请刷新后重试" };
}
