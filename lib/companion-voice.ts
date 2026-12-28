import { extractVoiceChanges, prepareVoiceTurn, type Entry, type LabTurn, type VoiceMemory } from "./amara-lab";
import type { Action, Activity } from "./amara-agency";
import { analogyKey, isBasis, isCriterion, principleText, type Basis, type Criterion } from "./amara-judgment";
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
  basis?: Basis; criterion?: Criterion; principle?: string; previous?: string;
  at: string;
  session: string;
};
type Pointer = {
  id: string; kind: Exclude<Entry["kind"], "done">; source: string; session: string;
  start: number; length: number; topicStart: number; topicLength: number; userTopic: boolean;
  userQuote?: boolean;
  evidence?: { start: number; length: number; user: boolean; basis?: Basis; criterion?: Criterion };
  principle?: { start: number; length: number };
  previous?: { source: string; start: number; length: number };
  originalTopic?: { source: string; start: number; length: number; user: boolean };
  at: string;
};
type Focus = { action?: Action; messageId: string; used: string[]; invited: boolean; at: string; session: string };
type Index = { refs: Pointer[]; focus: Focus[] };
const MAX_ACTIVE = 64;
const MAX_TOTAL = 160;
const VALID_POINTER_KINDS = new Set<Exclude<Entry["kind"], "done">>(["plan", "view", "interest", "shared"]);
const VECTOR_CACHE_LIMIT = 512;
const vectorCache = new Map<string, number[]>();

function searchTexts(entry: Entry) {
  const text = principleText(entry);
  const items = [{ id:entry.id, text:entry.topic+"："+entry.quote }];
  if (text) items.push({ id:analogyKey(entry.id), text });
  return items;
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
  const candidates = entries.flatMap(searchTexts);
  const uncached = [...new Set(candidates.map(e=>e.text))].filter(t=>!vectorCache.has(t)).slice(0,32);
  try {
    const vectors = await embedBatch([cleanQuery, ...uncached], timeoutMs);
    const queryVec = vectors[0];
    if (!queryVec?.length) return {};
    uncached.forEach((item, idx) => {
      const vec = vectors[idx + 1];
      if (vec?.length) rememberVector(item, vec);
    });
    const scores: Record<string, number> = {};
    for (const entry of candidates) {
      const vec = vectorCache.get(entry.text);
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

// Keep one historical quote for the memory inspector. Never put that old
// judgment in the active index, search vectors or generation context.
async function readSources(db: any, scope: { userId:string; companionId:string; sessionId?:string },
  refs: Pointer[], inspect = false) {
  const ids = new Set<string>();
  for (const ref of refs) {
    ids.add(ref.source);
    if (ref.originalTopic) ids.add(ref.originalTopic.source);
    if (inspect && ref.previous) ids.add(ref.previous.source);
  }
  const keys = [...ids];
  const pairs = new Map<string, Source>();
  const signal = AbortSignal.timeout(inspect ? 2500 : 2200);
  for (let i=0; i<keys.length; i+=MAX_TOTAL) {
    const {data,error} = await sources(db,scope).in("id",keys.slice(i,i+MAX_TOTAL)).abortSignal(signal);
    if (error || !Array.isArray(data)) throw Error("Voice sources unavailable");
    for (const row of data) pairs.set(row.id,row);
  }
  return pairs;
}

type Span = { start: number; length: number };
function span(text: string, ref: Span, min: number, max: number) {
  if (!Number.isInteger(ref.start) || !Number.isInteger(ref.length) || ref.start < 0 ||
      ref.length < min || ref.length > max || ref.start + ref.length > text.length) return;
  return text.slice(ref.start,ref.start+ref.length);
}

function resolvePointer(ref: Pointer, pairs: Map<string,Source>, inspect = false): VoiceMemoryItem | null {
  const row = pairs.get(ref.source);
  if (!row || !eligible(row, ref.session) || !VALID_POINTER_KINDS.has(ref.kind)) return null;
  const quoteSource = ref.userQuote ? row.question.content : row.answer.content;
  const quote = span(quoteSource,ref,3,180);
  const ownTopic = span((ref.userTopic ? row.question : row.answer).content,
    {start:ref.topicStart,length:ref.topicLength},2,18);
  if (!ownTopic || !quote) return null;
  const proof = ref.kind === "view" ? ref.evidence : undefined;
  const reason = proof && span((proof.user ? row.question : row.answer).content,proof,3,120);
  const basis = reason && isBasis(proof?.basis) ? proof.basis : undefined;
  const principle = basis && ref.principle && span(row.answer.content,ref.principle,6,100);
  const origin = reason && ref.originalTopic;
  const original = origin && pairs.get(origin.source);
  const topic = original && eligible(original,ref.session) &&
    span((origin.user ? original.question : original.answer).content,origin,2,18);
  const old = inspect && reason && ref.previous;
  const prior = old && pairs.get(old.source);
  const previous = prior && eligible(prior,ref.session) && span(prior.answer.content,old,3,180);
  return {
    ...(reason && { reason, by: proof?.user ? "user" as const : "amara" as const }),
    ...(basis && { basis }),
    ...(basis && isCriterion(proof?.criterion) && {criterion:proof.criterion}),
    ...(principle && {principle}),
    ...(previous && {previous}),
    id: ref.id,
    kind: ref.kind,
    topic: topic || ownTopic,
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
    const pairs = await readSources(db,scope,refs);
    for (const ref of refs) {
      const item = resolvePointer(ref, pairs);
      if (!item) continue;
      entries.push({
        id: item.id,
        topic: item.topic,
        quote: item.quote, at: item.at,
        ...(item.reason && { reason:item.reason, by:item.by, basis:item.basis,
          criterion:item.criterion, principle:item.principle }),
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

function makePointer(e: Entry, row: Source, session: string, old?: Pointer): Pointer | null {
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
  const inherits = !answer.includes(e.topic) && !question.includes(e.topic);
  const topic = inherits ? e.quote.slice(0,16) : e.topic;
  const userTopic = userQuote ? question.includes(topic) : !answer.includes(topic);
  const topicSource = userTopic ? question : answer;
  const topicStart = topicSource.indexOf(topic);
  if (topicStart < 0) return null;
  const reason = e.kind === "view" ? e.reason : undefined;
  const user = e.by === "user";
  const offset = reason ? (user ? question : answer).indexOf(reason) : -1;
  if (e.kind === "view" && old && (!reason || offset < 0)) return null;
  const proof = reason && offset >= 0 && old?.kind === "view";
  const principleStart = e.principle ? answer.indexOf(e.principle) : -1;
  return {
    id: e.id, kind: e.kind, source: row.id, session, at: row.created_at, start, length: e.quote.length,
    ...(proof && {
      evidence: { start:offset, length:reason.length, user,
        ...(isBasis(e.basis) && {basis:e.basis}),
        ...(isCriterion(e.criterion) && {criterion:e.criterion}) },
      previous: {source:old.source,start:old.start,length:old.length},
      ...(inherits && {originalTopic:old.originalTopic ?? {
        source:old.source,start:old.topicStart,length:old.topicLength,user:old.userTopic,
      }}),
      ...(e.principle && principleStart >= 0 && {principle:{start:principleStart,length:e.principle.length}}),
    }),
    topicStart, topicLength: topic.length, userTopic, ...(userQuote ? { userQuote: true } : {}),
  };
}

function merge(index: Index, row: Source, scope: VoiceScope, turn: LabTurn): Index {
  const refs = index.refs.slice();
  const fresh: Pointer[] = [];
  for (const e of turn.changes) {
    const old = e.prior ? refs.findIndex(p => p.session === scope.sessionId && p.id === e.prior) : -1;
    if (e.prior && old < 0) continue; // A concurrent update already closed/replaced it.
    const pointer = makePointer(e, row, scope.sessionId, refs[old]);
    if (!pointer && e.kind !== "done") continue;
    if (old >= 0) refs.splice(old,1);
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
  extract = extractVoiceChanges, makeClient = createCompanionClient): Promise<number> {
  const { memory, turn, used } = prepared;
  if (!memory || !reply || turn.mode === "safety" || turn.mode === "paused") return 0;
  const { data: row, error } = await sources(db, scope).eq("id", scope.turnId).maybeSingle();
  if (error || !row || !eligible(row, scope.sessionId) || row.user_message_id !== scope.messageId ||
      row.question.content !== turn.user || row.answer.content !== reply) return 0;
  if (!await isMemoryEnabled(db, scope.userId)) return 0;
  turn.reply = reply;
  if (turn.mode !== "stop") {
    turn.changes = await extract(makeClient(), getCompanionModel(), turn, used, memory.entries, AbortSignal.timeout(9000));
  }
  const action = turn.decision?.action;
  if (!turn.changes.length && !turn.used.length &&
      (!action || (action.move === "respond" && !action.strand))) return 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    const [result, enabled] = await Promise.all([
      db.from("companions").select("live_state,updated_at").eq("user_id", scope.userId).eq("id", scope.companionId).single(),
      isMemoryEnabled(db, scope.userId),
    ]);
    if (!enabled) return 0;
    if (result.error || !result.data?.updated_at) throw Error("Cannot read companion state");
    const { live_state, updated_at } = result.data;
    const index = indexOfState(live_state);
    if (index.focus.some(f => f.messageId === scope.messageId) || index.refs.some(p => p.source === row.id)) return 0;
    const next = merge(index, row, scope, turn);
    const saved = await db.from("companions").update({ live_state: { ...live_state, amara_v1: next } })
      .eq("user_id", scope.userId).eq("id", scope.companionId).eq("updated_at", updated_at).select("id");
    if (saved.error) throw Error("Cannot save companion state");
    if (saved.data?.length) {
      // Warm vector cache asynchronously for newly saved entries (best-effort).
      const freshEntries = turn.changes.filter((c) => c.kind !== "done");
      if (freshEntries.length && process.env.EMBEDDING_API_KEY) {
        const texts = [...new Set(freshEntries.flatMap(searchTexts).map(e=>e.text))];
        void embedTexts(texts, 1200).then((vecs) => {
          texts.forEach((text, i) => {
            if (vecs[i]?.length) rememberVector(text, vecs[i]!);
          });
        }).catch(() => undefined);
      }
      return freshEntries.length;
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
  const pairs = await readSources(db,scope,refs,true);
  const items: VoiceMemoryItem[] = [];
  for (const ref of refs) {
    const item = resolvePointer(ref,pairs,true);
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
