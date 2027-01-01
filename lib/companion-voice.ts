import { extractVoiceChanges, prepareVoiceTurn, type Entry, type LabTurn, type VoiceMemory } from "./amara-lab";
import type { Action, Activity } from "./amara-agency";
import { analogyKey, isBasis, isCriterion, principleText, type Basis, type Criterion } from "./amara-judgment";
import { listeningMode } from "./amara-listening";
import { declinesQuestions } from "./amara-dialogue";
import { archivedPointers, matchSummaryVectors, recallVoiceIndex, searchWebNoteIds, voiceCompanion, type VoiceJob } from "./voice-store";
import { readWebNotes } from "./amara-recall";
import { userQuoteStart } from "./voice-evidence";
import { isPureFillerMessage } from "./memory-retrieval";
import { monologueRequest } from "./amara-monologue";
import { narrativeRequest, type RevisionStep } from "./amara-narrative";
import { projectRequest } from "./amara-project-talk";
import { readProjects } from "./amara-project-store";
import { safetyDirective, type ChatMessage } from "./companion-context";
import { conversationTime } from "./conversation-time";
import { createCompanionClient, getCompanionModel } from "./companion-model";
import { cosineSimilarity, embedTexts } from "./embedding";
import { isMemoryEnabled } from "./user-settings";
import { commitVoiceTurnWithEffects } from "./voice-sidecar";

// The archive and pre-migration live_state contain pointers. Every quote is read
// again from its original, still-eligible turn. No copied chat text survives
// a deletion, exclusion, or moving to a different QQ chat.
export type VoiceScope = {
  userId: string; companionId: string; sessionId: string; turnId: string; messageId: string;
};
export type VoiceMemoryItem = {
  webRecall?: boolean;
  id: string;
  sourceTurnId?: string;
  kind: Exclude<Entry["kind"], "done">;
  topic: string;
  quote: string;
  speaker: "user" | "amara";
  reason?: string; by?: "user" | "amara";
  basis?: Basis; criterion?: Criterion; principle?: string; previous?: string;
  trail?: RevisionStep[];
  at: string;
  session: string;
};
type PointerStep = {
  source: string; session?: string; start: number; length: number; at?: string;
  evidence?: { source: string; session?: string; start: number; length: number; user: boolean; basis?: Basis };
};
type Pointer = {
  factKey?: string; score?: number;
  id: string; kind: Exclude<Entry["kind"], "done">; source: string; session: string;
  start: number; length: number; topicStart: number; topicLength: number; userTopic: boolean;
  userQuote?: boolean;
  evidence?: { start: number; length: number; user: boolean; basis?: Basis; criterion?: Criterion };
  principle?: { start: number; length: number };
  previous?: { source: string; session?: string; start: number; length: number };
  trail?: PointerStep[];
  originalTopic?: { source: string; session?: string; start: number; length: number; user: boolean };
  at: string;
};
type Focus = { action?: Action; messageId: string; used: string[]; invited: boolean; at: string; session: string };
type Index = { refs: Pointer[]; focus: Focus[] };
const MAX_ACTIVE = 64;
const MAX_TOTAL = 160;
const SOURCE_BATCH_SIZE = 80;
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
  queryVector?: number[] | null,
): Promise<Record<string, number>> {
  const cleanQuery = query.trim();
  if (!cleanQuery || !entries.length) return {};
  if (embedBatch === embedTexts && !process.env.EMBEDDING_API_KEY) return {};
  const candidates = entries.flatMap(searchTexts);
  const uncached = [...new Set(candidates.map(e=>e.text))].filter(t=>!vectorCache.has(t));
  try {
    const batches: string[][] = [];
    for (let i=0; i<uncached.length; i+=32) batches.push(uncached.slice(i,i+32));
    if (!batches.length && !queryVector) batches.push([]);
    const results = await Promise.all(batches.map((batch,i) =>
      embedBatch(i===0 && !queryVector ? [cleanQuery,...batch] : batch,timeoutMs).catch(() => [])));
    const queryVec = queryVector ?? results[0]?.shift();
    if (!queryVec?.length) return {};
    batches.forEach((batch,i) => batch.forEach((item,idx) => {
      const vec = results[i][idx];
      if (vec?.length) rememberVector(item,vec);
    }));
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
  let crossSession = false;
  const checkSession = (sid?: string) => {
    if (scope.sessionId && sid && sid !== scope.sessionId) crossSession = true;
  };
  for (const ref of refs) {
    ids.add(ref.source);
    checkSession(ref.session);
    if (ref.originalTopic) {
      ids.add(ref.originalTopic.source);
      checkSession(ref.originalTopic.session);
    }
    if (inspect && ref.previous) {
      ids.add(ref.previous.source);
      checkSession(ref.previous.session);
    }
    if (inspect && ref.trail?.length) {
      for (const step of ref.trail.slice(0, 4)) {
        ids.add(step.source);
        checkSession(step.session);
        if (step.evidence?.source) {
          ids.add(step.evidence.source);
          checkSession(step.evidence.session);
        }
      }
    }
  }
  const queryScope = crossSession ? { userId: scope.userId, companionId: scope.companionId } : scope;
  const keys = [...ids];
  const pairs = new Map<string, Source>();
  for (let i=0; i<keys.length; i+=SOURCE_BATCH_SIZE) {
    const signal = AbortSignal.timeout(inspect ? 2500 : 2200);
    const {data,error} = await sources(db,queryScope).in("id",keys.slice(i,i+SOURCE_BATCH_SIZE)).abortSignal(signal);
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
  const origin = (reason || ref.kind === "shared") && ref.originalTopic;
  const original = origin && pairs.get(origin.source);
  const topic = original && eligible(original,origin.session || ref.session) &&
    span((origin.user ? original.question : original.answer).content,origin,2,18);
  const old = inspect && reason && ref.previous;
  const prior = old && pairs.get(old.source);
  const previous = prior && eligible(prior,old.session || ref.session) && span(prior.answer.content,old,3,180);
  const resolvedTrail: RevisionStep[] = [];
  if (inspect && reason) {
    const rawSteps: PointerStep[] = ref.trail?.length ? ref.trail : ref.previous ? [ref.previous] : [];
    for (const step of rawSteps.slice(0, 4)) {
      const stepSession = step.session || ref.session;
      const stepRow = pairs.get(step.source);
      if (!stepRow || !eligible(stepRow, stepSession)) continue;
      const stepQuote = span(stepRow.answer.content, step, 3, 180);
      if (!stepQuote) continue;
      let stepReason: string | undefined;
      let stepBy: "user" | "amara" | undefined;
      let stepBasis: Basis | undefined;
      if (step.evidence) {
        const evRow = pairs.get(step.evidence.source);
        if (evRow && eligible(evRow, step.evidence.session || stepSession)) {
          stepReason = span((step.evidence.user ? evRow.question : evRow.answer).content, step.evidence, 3, 120);
          if (stepReason) {
            stepBy = step.evidence.user ? "user" : "amara";
            stepBasis = isBasis(step.evidence.basis) ? step.evidence.basis : undefined;
          }
        }
      }
      resolvedTrail.push({
        quote: stepQuote,
        ...(step.at || stepRow.created_at ? { at: step.at || stepRow.created_at } : {}),
        ...(stepReason && { reason: stepReason, by: stepBy }),
        ...(stepBasis && { basis: stepBasis }),
      });
    }
  }
  return {
    ...(reason && { reason, by: proof?.user ? "user" as const : "amara" as const }),
    ...(basis && { basis }),
    ...(basis && isCriterion(proof?.criterion) && {criterion:proof.criterion}),
    ...(principle && {principle}),
    ...(previous && {previous}),
    ...(resolvedTrail.length > 0 && { trail: resolvedTrail }),
    id: ref.id,
    sourceTurnId: ref.source,
    kind: ref.kind,
    topic: topic || ownTopic,
    quote,
    speaker: ref.userQuote ? "user" : "amara",
    at: ref.at || row.created_at,
    session: ref.session,
  };
}

async function resolveMemory(
  db: any,
  scope: VoiceScope,
  index: Index,
  history: ChatMessage[],
  includeTrail = false,
  activityHistory = history,
  trustedSessionRefs = false,
): Promise<VoiceMemory> {
  const refs = trustedSessionRefs ? index.refs : index.refs.filter(p => p.session === scope.sessionId);
  const entries: Entry[] = [];
  if (refs.length) {
    const pairs = await readSources(db, scope, refs, includeTrail);
    for (const ref of refs) {
      const item = resolvePointer(ref, pairs, includeTrail);
      if (!item) continue;
      entries.push({
        id: item.id, ...(ref.factKey && {factKey:ref.factKey}),
        topic: item.topic,
        quote: item.quote, at: item.at,
        ...(item.reason && { reason:item.reason, by:item.by, basis:item.basis,
          criterion:item.criterion, principle:item.principle }),
        ...(includeTrail && item.trail?.length && { trail: item.trail }),
        kind: item.kind,
        ...(item.kind === "shared" ? { speaker: item.speaker } : {}),
      });
    }
  }
  // Reuse only decisions tied to visible messages in this isolated history.
  const ids = activityHistory.filter(t => t.role === "user" && t.id).map(t => t.id).reverse();
  const focus = index.focus.filter(f => f.session === scope.sessionId && ids.includes(f.messageId));
  const usable = new Set(entries.map(e => e.id));
  const activity = (f?: Focus): Activity | undefined => f?.action && (!f.action.ref || usable.has(f.action.ref))
    ? { ...f.action, at: f.at } : undefined;
  // Keep prior stop/cooldown events even when their wording has aged out.
  // Only a user message still in the active exchange may supply a topic.
  const current = history.findLast(t => t.role === "user")?.id;
  const last = current ? focus.find(f => f.messageId === current) : undefined;
  return {
    entries, focus: last?.used || [], previous: activity(last),
    events: focus.flatMap(f => activity(f) ?? []),
    invited: focus.filter(f => ids.slice(0, 3).includes(f.messageId) && f.invited).flatMap(f => f.used),
  };
}

const CONTINUATION_QUERY_RE =
  /^(?:(?:嗯|哦|那|所以|后来|然后)[，,\s]*)?(?:(?:那个|那件事?|那次|那家|那只|那边|那个人|这事|这件事|上次|刚才)(?:的|说的|提到的)?(?:后来|然后|怎么|还有|是什么|呢|呀|[？?]|$)|(?:他|她|它|那他|那她|那它)(?:后来|怎么|呢)|后来呢|然后呢|接着说|继续(?:说|讲|聊|呢|吧|呀|$)|怎么说|怎么办[？?。!\s]*$|(?:为啥|为什么|真的吗|那你呢|你呢|展开说说|具体说说)[？?。！!\s]*$|(?:that one|that thing|about that|keep going|go on|what happened next|tell me more)\b)/i;

// Only borrow the previous assistant turn when a short message explicitly
// signals continuation or anaphora; standalone short remarks keep their own topic.
export function buildVoiceSemanticQuery(message: string, history: readonly ChatMessage[] = []): string {
  const clean = (message || "").trim();
  if (!clean || isPureFillerMessage(clean)) return "";
  if (clean.length >= 24 || !CONTINUATION_QUERY_RE.test(clean)) return clean;
  const previousTurn = [...history]
    .reverse()
    .find((item) => item.role === "assistant" && typeof item.content === "string" && item.content.trim());
  if (!previousTurn) return clean;
  return `${previousTurn.content.trim().slice(0, 120)}\n${clean}`;
}

export async function prepareCompanionVoice(db: any, scope: VoiceScope, options: {
  history: ChatMessage[]; message: string; locale: "zh" | "en"; enabled: boolean; ephemeral: boolean;
  liveState: unknown;
  now?: Date;
  timezone?: string;
  durable?: boolean;
  webDb?: any;
  embedBatch?: (texts: string[], timeoutMs?: number) => Promise<Array<number[] | null>>;
}) {
  const { message, locale, enabled, ephemeral, liveState, embedBatch = embedTexts, now = new Date(), timezone } = options;
  const timing = conversationTime(options.history, message, now, timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
  const { history } = timing;
  let memory: VoiceMemory | null = null;
  let projects;
  if (enabled && !ephemeral && !safetyDirective({ history: options.history, message, locale, now }).urgent) {
    try {
      const listening = listeningMode(message, history, now.getTime());
      const holding = listening === "holding";
      const declined = declinesQuestions(message);
      const wantsNarrativeDirect = !holding && !declined && Boolean(narrativeRequest(message));
      let index: Index = indexOfState(liveState);
      let vector: number[] | null = null;
      const semanticQuery = buildVoiceSemanticQuery(message, history);
      const canEmbed = !holding && !declined && Boolean(semanticQuery) && (embedBatch !== embedTexts || Boolean(process.env.EMBEDDING_API_KEY));
      const vectorPromise = canEmbed && (options.durable || options.webDb)
        ? embedBatch([semanticQuery], 900).then((rows) => rows[0] ?? null).catch(() => null)
        : Promise.resolve<number[] | null>(null);
      let summaryMatches: Promise<Record<string,number>> | undefined;
      const matchNotes = () => summaryMatches ??= vectorPromise.then(v => matchSummaryVectors(db,scope.companionId,v,12));
      const recallNoteIds = async () => {
        const [lexical,scores] = await Promise.all([searchWebNoteIds(db,scope,message),matchNotes()]);
        if (!lexical) return null;
        return [...lexical, ...Object.keys(scores).map(id => id.slice("note:".length))];
      };
      const lookup = async () => {
        if (options.durable) {
          vector = await vectorPromise;
          index = await recallVoiceIndex(db,scope,message,vector);
        }
        return resolveMemory(db, scope, index, history, wantsNarrativeDirect, options.history, Boolean(options.durable));
      };
      const [resolved, notes, precomputedVector] = await Promise.all([
        lookup().catch(() => null),
        options.webDb && !holding && !declined
          ? readWebNotes(options.webDb, db, scope, now, locale, recallNoteIds).catch(() => {
              console.warn("[companion voice] web notes unavailable");
              return [];
            }) : [],
        vectorPromise,
      ]);
      if (!vector) vector = precomputedVector;
      if (!resolved && !notes.length && !options.durable) throw Error("Index unavailable");
      if (!resolved && options.durable) console.warn("[companion voice] archive unavailable, keeping outbox enabled");
      memory = resolved ?? { entries: [], focus: [], invited: [] };
      memory.entries.push(...notes);
      const wantsNarrative = !holding && !declined && Boolean(narrativeRequest(message, memory.previous));
      if (!holding && !declined && (projectRequest(message, memory.previous) || monologueRequest(message, memory.previous) || wantsNarrative)) {
        if (wantsNarrative && !wantsNarrativeDirect && resolved) {
          const enriched = await resolveMemory(db, scope, index, history, true, options.history, Boolean(options.durable)).catch(() => null);
          if (enriched) {
            const noteEntries = memory.entries.filter(e => e.note);
            memory = { ...enriched, entries: [...enriched.entries, ...noteEntries] };
          }
        }
        projects = await readProjects(db);
      }
      if (memory.entries.length && !holding && !declined) {
        // Keep the external embedding service limited to conversation pointers;
        // manual/archived web notes reuse their persisted pgvector column inside Postgres.
        const stored = new Map(index.refs.map(ref => [ref.id,ref.score]));
        const candidates = memory.entries.filter(e => !e.note);
        const eligibleSummaryNoteIds = new Set(
          memory.entries
            .filter(e => e.note && e.note !== "profile" && e.id.startsWith("note:"))
            .map(e => e.id),
        );
        const missing = candidates.filter(e => !Number.isFinite(stored.get(e.id)) || principleText(e));
        const [semanticScores, summaryVectorScores] = await Promise.all([
          options.durable && !vector
            ? Promise.resolve<Record<string, number>>({})
            : scoreVoiceEntries(semanticQuery, missing, embedBatch, 900, vector),
          eligibleSummaryNoteIds.size > 0 && vector?.length === 1024
            ? matchNotes()
            : Promise.resolve<Record<string, number>>({}),
        ]);
        for (const e of candidates) {
          const score = stored.get(e.id);
          if (typeof score === "number" && Number.isFinite(score)) semanticScores[e.id] = score;
        }
        for (const [noteId, score] of Object.entries(summaryVectorScores)) {
          if (eligibleSummaryNoteIds.has(noteId)) semanticScores[noteId] = score;
        }
        if (Object.keys(semanticScores).length) memory.semanticScores = semanticScores;
      }
    } catch {
      console.warn("[companion voice] index unavailable for this turn");
    }
  }
  return { ...prepareVoiceTurn({ history: options.history, timing, user: message, memory, locale, now, seed: scope.messageId, projects }), memory };
}

function makePointer(e: Entry, row: Source, session: string, old?: Pointer): Pointer | null {
  if (e.kind === "done") return null;
  const answer = row.answer.content;
  const question = row.question.content;
  let userQuote = false;
  let start = -1;
  if (e.kind === "shared") {
    userQuote = e.speaker === "user" || (!e.speaker && question.includes(e.quote));
    if (old && Boolean(old.userQuote) !== userQuote) return null;
    start = userQuote ? userQuoteStart(question,e.quote) : answer.indexOf(e.quote);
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
  const trail = proof ? [{
    source: old.source,
    ...(old.session !== session ? { session: old.session } : {}),
    start: old.start, length: old.length,
    ...(old.at && { at: old.at }),
    ...(old.evidence && {
      evidence: {
        source: old.source,
        ...(old.session !== session ? { session: old.session } : {}),
        start: old.evidence.start, length: old.evidence.length, user: old.evidence.user,
        ...(isBasis(old.evidence.basis) && { basis: old.evidence.basis }),
      },
    }),
  }, ...(old.trail ?? [])].slice(0, 4) : undefined;
  return {
    id: e.id, kind: e.kind, source: row.id, session, at: row.created_at, start, length: e.quote.length,
    ...(proof && {
      evidence: { start:offset, length:reason.length, user,
        ...(isBasis(e.basis) && {basis:e.basis}),
        ...(isCriterion(e.criterion) && {criterion:e.criterion}) },
      previous: {
        source:old.source,
        ...(old.session !== session ? { session: old.session } : {}),
        start:old.start,length:old.length,
      },
      ...(trail && { trail }),
      ...(e.principle && principleStart >= 0 && {principle:{start:principleStart,length:e.principle.length}}),
    }),
    ...(inherits && old && (proof || e.kind === "shared") && {originalTopic:old.originalTopic ?? {
      source:old.source,
      ...(old.session !== session ? { session: old.session } : {}),
      start:old.topicStart,length:old.topicLength,user:old.userTopic,
    }}),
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
    used: [...turn.used.filter(id => !id.startsWith("note:")), ...fresh.map(e => e.id)], invited: turn.mode === "invited",
  };
  const newest = (a: {at:string}, b: {at:string}) => b.at.localeCompare(a.at);
  let count = 0;
  return {
    refs: [...fresh, ...refs].sort(newest)
      .filter(p => p.session !== scope.sessionId || ++count <= MAX_ACTIVE).slice(0, MAX_TOTAL),
    focus: [focus, ...index.focus].sort(newest).slice(0, 24),
  };
}

// Compatibility writer only for installations without amara_long_memory.sql.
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
    const originals = (entries: Entry[]) => entries.filter(e => !e.note);
    turn.changes = await extract(
      makeClient(),
      getCompanionModel(),
      turn,
      originals(used),
      originals(memory.entries),
      AbortSignal.timeout(9000),
      prepared.thinkingContext.history,
    );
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
      const freshEntries = turn.changes.filter((c) => next.refs.some(ref => ref.id === c.id));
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
  scope: { userId: string; companionId: string; sessionId?: string; limit?: number; since?: string },
): Promise<VoiceMemoryItem[]> {
  const { data: companion, error: compError } = await voiceCompanion(db,scope);
  if (compError) throw Error("Voice archive unavailable");
  if (!companion) return [];
  const refs: Pointer[] = companion.voice_memory_version >= 2
    ? await archivedPointers(db, scope, undefined, scope.limit, scope.since)
    : indexOfState(companion.live_state).refs
        .filter(p => (!scope.sessionId || p.session === scope.sessionId) && (!scope.since || !p.at || p.at >= scope.since))
        .slice(0, scope.limit || MAX_TOTAL);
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
  const {data:companion,error} = await voiceCompanion(db, scope);
  if (error) return {ok:false,status:503,error:"读取对话记忆失败"};
  if (companion?.voice_memory_version >= 2) {
    const result = await db.rpc("delete_voice_memory", {
      p_user:scope.userId, p_companion:scope.companionId, p_entry:scope.entryId,
    });
    if (result.error) return {ok:false,status:503,error:"删除对话记忆失败"};
    return result.data ? {ok:true} : {ok:false,status:404,error:"这条对话记忆不存在或已被删除"};
  }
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

export async function excludeCompanionTurn(
  db: any,
  scope: { userId: string; companionId: string; turnId?: string | null; messageId?: string | null },
): Promise<
  | { ok: true; turnId: string; userMessageId: string | null; assistantMessageId: string | null }
  | { ok: false; status: number; error: string }
> {
  const rpcRes = await db.rpc("exclude_companion_turn", {
    p_user: scope.userId,
    p_companion: scope.companionId,
    p_turn: scope.turnId || null,
    p_message: scope.messageId || null,
  });
  if (!rpcRes.error && rpcRes.data) {
    if (!rpcRes.data.ok) return { ok: false, status: 404, error: "未找到对应的对话轮次" };
    return {
      ok: true,
      turnId: String(rpcRes.data.turn_id),
      userMessageId: rpcRes.data.user_message_id ? String(rpcRes.data.user_message_id) : null,
      assistantMessageId: rpcRes.data.assistant_message_id ? String(rpcRes.data.assistant_message_id) : null,
    };
  }
  return { ok: false, status: 503, error: "无法确认排除结果，请稍后重试" };
}

export async function clearCompanionMemories(
  db: any,
  scope: { userId: string; companionId: string; excludeHistory?: boolean },
): Promise<{ ok: true; voiceCleared: number; notesCleared: number } | { ok: false; status: number; error: string }> {
  const rpcRes = await db.rpc("clear_companion_memories", {
    p_user: scope.userId,
    p_companion: scope.companionId,
    p_exclude_history: Boolean(scope.excludeHistory),
  });
  if (!rpcRes.error && rpcRes.data) {
    if (!rpcRes.data.ok) return { ok: false, status: 404, error: "角色不存在" };
    return {
      ok: true,
      voiceCleared: Number(rpcRes.data.voice_cleared) || 0,
      notesCleared: Number(rpcRes.data.notes_cleared) || 0,
    };
  }
  return { ok: false, status: 503, error: "无法确认清空结果，请稍后重试" };
}

// Immediate processing and scheduled recovery both claim the same durable
// job. Replay reads the committed text and validates each old pointer again.
export async function processVoiceJob(db: any, turnId: string | null, companionId: string | null,
  extract = extractVoiceChanges, makeClient = createCompanionClient, embed = embedTexts,
  options?: { syncSideEffects?: boolean }) {
  const claimed = await db.rpc("claim_voice_job",{p_id:turnId,p_companion:companionId});
  if (claimed.error?.code === "PGRST202" && !turnId) return null; // Old installation.
  if (claimed.error) throw Error("Voice queue unavailable");
  if (!claimed.data) return null;
  if (claimed.data.skipped) return 0;
  const job: VoiceJob = claimed.data;
  const { context, lease } = job;
  const args = {p_id:job.turnId,p_lease:lease};
  const commit = async (changes: unknown[]) => {
    const result = await db.rpc("apply_voice_job",{...args,p_changes:changes});
    if (result.error) throw Error("Voice write failed");
    return Number(result.data);
  };
  try {
    const {data:row,error} = await sources(db,job).eq("id",job.turnId).maybeSingle();
    if (error) throw Error("Voice source unavailable");
    if (!row || !eligible(row,job.sessionId) || row.user_message_id !== job.messageId) return await commit([]);
    if (!await isMemoryEnabled(db,job.userId)) throw Error("Memory permission unavailable");
    const save = (changes: unknown[], turn?: LabTurn) => options?.syncSideEffects
      ? commitVoiceTurnWithEffects(db, {
          userId: job.userId, companionId: job.companionId, turnId: job.turnId, lease, changes,
          userText: row.question.content, createdAt: row.created_at,
          people: turn?.extractedPeople, emotion: turn?.extractedEmotion,
        })
      : commit(changes);
    if (context.mode === "stop") return await save(context.closed.map(prior => ({done:true,prior})));
    if (context.skip) return await save([]);
    const canEmbed = embed !== embedTexts || !!process.env.EMBEDDING_API_KEY;
    const backfill = canEmbed ? job.unembedded ?? [] : [];
    const [old, recent]: [Pointer[],Pointer[]] = await Promise.all([
      archivedPointers(db,job,[...new Set([...context.used,...backfill])]), archivedPointers(db,job,undefined,MAX_ACTIVE),
    ]);
    const refs = new Map([...recent,...old].map(p => [p.id,p]));
    const resolved = await resolveMemory(db,job,{refs:[...refs.values()], focus:[]},[],false,[],true);
    const byId = new Map(resolved.entries.map(e => [e.id,e]));
    // Keep only surviving prior entries so deleting one old item never discards
    // brand-new facts extracted from this turn during a retry.
    const used = context.used.flatMap(id => byId.get(id) ?? []);
    const turn: LabTurn = {
      id:job.turnId, session:0, version:0, at:row.created_at, recent:0, changes:[],
      user:row.question.content, reply:row.answer.content, mode:context.mode, used:used.map(e => e.id),
      decision:context.decision, listening:context.listening, protectedSpans:context.protectedSpans,
    };
    const recentMessages: ChatMessage[] = (job.recent ?? []).flatMap(({question,answer}) => [
      {role:"user" as const,content:question}, {role:"assistant" as const,content:answer},
    ]);
    const changes = await extract(makeClient(),getCompanionModel(),turn,used,resolved.entries,AbortSignal.timeout(9000),recentMessages);
    const pending = backfill.flatMap(id => byId.get(id) ?? []);
    const changeTexts = changes.map(e => e.kind === "done" ? "" : e.quote);
    const backfillTexts = pending.map(e => e.quote);
    const allowEmbed = canEmbed && (changeTexts.some(Boolean) || backfillTexts.length > 0) && await isMemoryEnabled(db, job.userId);
    // Embed new changes separately from backfill so a slow backfill batch
    // never drops vectors for freshly extracted memories.
    const [changeEmbeddings, backfillEmbeddings] = allowEmbed
      ? await Promise.all([
          changeTexts.some(Boolean) ? embed(changeTexts, 2500).catch(() => []) : Promise.resolve<Array<number[] | null>>([]),
          backfillTexts.length > 0 ? embed(backfillTexts, 2500).catch(() => []) : Promise.resolve<Array<number[] | null>>([]),
        ])
      : [[], []];
    const usableVector = (v?: number[] | null) =>
      v?.length === 1024 && v.every(Number.isFinite) && v.some(n => n !== 0) ? JSON.stringify(v) : undefined;
    const writes = changes.flatMap((e,i): object[] => {
      if (e.kind === "done") return e.prior ? [{done:true,prior:e.prior}] : [];
      const pointer = makePointer(e,row,job.sessionId,e.prior ? refs.get(e.prior) : undefined);
      return pointer ? [{pointer,prior:e.prior,embedding:usableVector(changeEmbeddings[i])}] : [];
    });
    pending.forEach((entry,i) => {
      const embedding = usableVector(backfillEmbeddings[i]);
      if (embedding) writes.push({vectorFor:entry.id,embedding});
    });
    return await save(writes, turn);
  } catch {
    // A failed release is also recoverable when the claim lease expires.
    await db.rpc("fail_voice_job",args);
    throw Error("Voice memory extraction or write failed");
  }
}
