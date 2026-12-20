import { extractVoiceChanges, prepareVoiceTurn, type Entry, type LabTurn, type VoiceMemory } from "./amara-lab";
import { safetyDirective, type ChatMessage } from "./companion-context";
import { createCompanionClient, getCompanionModel } from "./companion-model";
import { isMemoryEnabled } from "./user-settings";

// The server-owned live_state contains pointers only. Every quote is read
// again from its original, still-eligible turn. No copied chat text survives
// a deletion, exclusion, or moving to a different QQ chat.
export type VoiceScope = {
  userId: string; companionId: string; sessionId: string; turnId: string; messageId: string;
};
type Pointer = {
  id: string; kind: Exclude<Entry["kind"], "done">; source: string; session: string;
  start: number; length: number; topicStart: number; topicLength: number; userTopic: boolean;
  at: string;
};
type Focus = { messageId: string; used: string[]; invited: boolean; at: string; session: string };
type Index = { refs: Pointer[]; focus: Focus[] };
const MAX_ACTIVE = 64;
const MAX_TOTAL = 160;

function indexOfState(live: any): Index {
  const data = live?.amara_v1;
  return {
    refs: Array.isArray(data?.refs) ? data.refs.slice(0, MAX_TOTAL) : [],
    focus: Array.isArray(data?.focus) ? data.focus.slice(0, 24) : [],
  };
}

function sources(db: any, scope: VoiceScope) {
  return db.from("chat_turns")
    .select("id,created_at,user_message_id,question:chat_messages!user_message_id(session_id,role,content),answer:chat_messages!assistant_message_id(session_id,role,content)")
    .eq("user_id", scope.userId).eq("companion_id", scope.companionId)
    .eq("session_id", scope.sessionId).eq("excluded", false)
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
      if (!row || !eligible(row, scope.sessionId) || !["plan","view","interest"].includes(ref.kind)) continue;
      const quote = row.answer.content.slice(ref.start, ref.start + ref.length);
      const topic = (ref.userTopic ? row.question : row.answer).content.slice(ref.topicStart, ref.topicStart + ref.topicLength);
      if (!topic || topic.length > 18 || !quote || quote.length > 180) continue;
      entries.push({ id: ref.id, topic, quote, kind: ref.kind });
    }
  }
  const recentIds = history.slice(-6).filter(t => t.role === "user").map(t => t.id);
  const recent = index.focus.filter(f => f.session === scope.sessionId && recentIds.includes(f.messageId));
  return {
    entries, focus: recent.find(f => f.messageId === recentIds.at(-1))?.used || [],
    invited: recent.filter(f => f.invited).flatMap(f => f.used),
  };
}

export async function prepareCompanionVoice(db: any, scope: VoiceScope, options: {
  history: ChatMessage[]; message: string; locale: "zh" | "en"; enabled: boolean; ephemeral: boolean;
  liveState: unknown;
}) {
  const { history, message, locale, enabled, ephemeral, liveState } = options;
  const now = new Date();
  let memory: VoiceMemory | null = null;
  if (enabled && !ephemeral && !safetyDirective({ history, message, locale, now }).urgent) {
    try {
      memory = await resolveMemory(db, scope, liveState, history);
    } catch {
      console.warn("[companion voice] index unavailable for this turn");
    }
  }
  return { ...prepareVoiceTurn({ history, user: message, memory, locale, now }), memory };
}

function makePointer(e: Entry, row: Source, session: string): Pointer | null {
  if (e.kind === "done") return null;
  const answer = row.answer.content;
  const start = answer.indexOf(e.quote);
  if (start < 0) return null;
  // A revised opinion can inherit an older topic absent from both new texts.
  // Keep the replacement self-contained even if the original is later deleted.
  let topic = e.topic;
  if (!answer.includes(topic) && !row.question.content.includes(topic)) topic = e.quote.slice(0, 16);
  const userTopic = !answer.includes(topic);
  return {
    id: e.id, kind: e.kind, source: row.id, session, at: row.created_at, start, length: e.quote.length,
    topicStart: (userTopic ? row.question.content : answer).indexOf(topic), topicLength: topic.length, userTopic,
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
  if (!turn.changes.length && !turn.used.length) return;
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
    if (saved.data?.length) return;
  }
  throw Error("Concurrent update");
}
