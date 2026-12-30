import { embedText } from "./embedding";
import { getLocalDateAndHour } from "./timezone";
import { matchesRetractionHashes, extractDistinctiveEntityTokens } from "./memory-retraction";
import { normalizeMemoryText, isUnsafeRelationshipMemory } from "./memory-reliability";

type InteractionOp =
  | "adopt"
  | "preference"
  | "repair"
  | "retire"
  | "resetStyle"
  | "pause"
  | "resume"
  | "erase";

type InteractionPreferenceValue = "listen" | "start" | "celebrate" | "noProbe" | "shareView";

interface InteractionEvent {
  user: string;
  companion: string;
  topic: string;
  scene: string;
  seq: number;
  op: InteractionOp;
  verified: boolean;
  sourceRole: "user" | "assistant" | "system";
  sourceId?: string | null;
  session?: string | null;
  priorReplyId?: string | null;
  originId?: string | null;
  evidence?: string | null;
  literal?: string | null;
  meaning?: string | null;
  value?: string | null;
  explicitFuture?: boolean;
  until?: number | null;
  expiresAt?: string | null;
  topicLabel?: string | null;
  scopeOwner?: string | null;
  scopeKeywords?: string[];
  topicEmbedding?: unknown;
}

function isTrustedPreferenceValue(value: unknown): value is InteractionPreferenceValue {
  return (
    value === "listen" ||
    value === "start" ||
    value === "celebrate" ||
    value === "noProbe" ||
    value === "shareView"
  );
}

/**
 * Slow-brain extraction instructions fragment, strict server-side verification gate,
 * and fail-safe persistence/retraction helpers for `public.interaction_events`.
 *
 * Security & privacy invariants:
 * - `evidenceSpan` is verified against the raw user message and immediately discarded (never stored).
 * - Model outputs NEVER self-certify `verified = true`; only `validateInteractionCandidates()` sets it.
 * - `facts[]` and `interaction_signals[]` are strictly separated: user reactions to Amara's prior
 *   replies must not leak into `memory_summaries`.
 * - All DB reads/writes degrade silently on pre-migration schemas or read timeouts.
 */

export const INTERACTION_EXTRACTION_PROMPT_SECTION = `
7) interaction_signals: optional array (return [] when unsure, ambiguous, polite filler, silence, third-party reporting, or requires guessing motive).
Task: Find ONLY verifiable cases where the user (a) evaluates or corrects a specific prior assistant reply, (b) states an explicit future interaction preference or temporary boundary for a concrete topic/scene, (c) retires/renames/ends an earlier shared phrase or wait, or (d) actively adopts/reuses a shared phrase in a fitting context.
CRITICAL SEPARATION: Never put user reactions to Amavey's prior reply into facts[]; put them ONLY in interaction_signals[].
Each item {topicKey, sceneKey, topicLabel, scopeOwner, scopeKeywords, op, priorReplyId?, originMessageId?, evidenceSpan, evidenceKind, literal?, meaning?, preferenceValue?, explicitFuture?, duration?}:
- topicKey & sceneKey: short lowercase ASCII slugs (^[a-z0-9][a-z0-9._-]{0,79}$) binding the concrete matter & scene. Reuse an exact existing topicKey/sceneKey from existingInteractionScopes when continuing the SAME owner + SAME matter; use a distinct key for a different owner or matter.
- topicLabel: concise scope description (<= 60 chars, e.g. "妈妈发菜谱" or "自己上线的网站收到注册"), no raw transcript.
- scopeOwner: "self" | "mother" | "father" | "friend" | "colleague" | "boss" | "partner" (who owns/triggers the matter).
- scopeKeywords: 2-5 concise general cues for matching this topic/scene later (no sensitive transcript).
- op: one of "adopt" | "preference" | "repair" | "retire" | "resetStyle" | "pause" | "resume".
- evidenceSpan: exact verbatim substring from the CURRENT user message proving this signal (for server verification only).
- priorReplyId: exact message id from recentContext (role="assistant") that the user is reacting to (REQUIRED for "repair").
- originMessageId: exact message id from recentContext where the shared phrase originated (REQUIRED for "adopt"; for an explicit rename to a brand-new phrase in this turn, use "CURRENT").
- evidenceKind:
  * for "adopt": "named" (user explicitly names/renames the phrase) or "usedInContext" (user actively uses the phrase in context or explicitly affirms a specific shared reference with context—NEVER plain "哈哈"/"嗯" or a phrase belonging to someone else).
  * for "repair": "specificReaction" (user explicitly states a specific prior joke, question style, or reply felt uncomfortable, interrogative, dismissive, or off).
  * for "preference": "explicitPreference" (user explicitly states how to respond in future similar situations, or states a clear ongoing topic boundary such as not wanting to discuss a topic, or welcomes Amavey sharing her own views; explicitFuture MUST be true).
  * for "retire": "completion" or "correction" (the wait ended, phrase retired, or phrase belongs to someone else).
  * for "resetStyle": "correction" (cancels a prior style preference).
  * for "pause": "temporaryPause" (temporary scope like "today/tonight/this time don't ask...").
  * for "resume": "resume" (user explicitly lifts a prior temporary pause).
- literal (ONLY for "adopt", <= 32 chars) & meaning (ONLY for "adopt", <= 120 chars, neutral data meaning without private wounds).
- preferenceValue (ONLY for "preference"): strictly one of "listen" | "start" | "celebrate" | "noProbe" | "shareView".
  * Use "noProbe" for explicit topic boundaries ("不愿聊感情/别问家庭/别追问") as well as non-probing preferences.
  * Use "shareView" when the user explicitly welcomes Amavey sharing her own opinions, tastes, or perspective.
- duration: "local" (short-term, e.g. repair), "today" (expires end of local day, e.g. today-only pause), "session", or "ongoing" (explicit future preference / adopted phrase).`;

export interface PriorMessageRef {
  id: string;
  role: string;
  content: string;
  created_at?: string | null;
}

export interface RawInteractionCandidate {
  topicKey?: unknown;
  sceneKey?: unknown;
  topicLabel?: unknown;
  scopeOwner?: unknown;
  scopeKeywords?: unknown;
  op?: unknown;
  priorReplyId?: unknown;
  originMessageId?: unknown;
  evidenceSpan?: unknown;
  evidenceKind?: unknown;
  literal?: unknown;
  meaning?: unknown;
  preferenceValue?: unknown;
  explicitFuture?: unknown;
  duration?: unknown;
}

export interface ValidatedInteractionEvent {
  userId: string;
  companionId: string;
  sessionId: string | null;
  seq: number;
  topicKey: string;
  sceneKey: string;
  topicLabel: string | null;
  scopeOwner: string;
  scopeKeywords: string[];
  op: Exclude<InteractionOp, "erase">;
  sourceMessageId: string;
  sourceRole: "user";
  priorReplyId: string | null;
  originMessageId: string | null;
  evidenceKind: string;
  literal: string | null;
  meaning: string | null;
  preferenceValue: InteractionPreferenceValue | null;
  explicitFuture: boolean;
  verified: true;
  untilSeq: number | null;
  expiresAt: string | null;
}

const SLUG_PATTERN = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const VALID_OPS = new Set<Exclude<InteractionOp, "erase">>([
  "adopt",
  "preference",
  "repair",
  "retire",
  "resetStyle",
  "pause",
  "resume",
]);
const VALID_OWNERS = new Set(["self", "mother", "father", "friend", "colleague", "boss", "partner"]);

const PURE_POLITE_OR_LAUGH_PATTERN =
  /^(?:哈哈+|呵呵+|嘿嘿+|笑死|嗯+|好+|好的|行+|行吧|可以|收到|明白|ok+|okay|haha+|lol|nice|cool)[。！!~～.…\s]*$/i;

const THIRD_PARTY_DISCLAIMER_PATTERN =
  /(?:不是我的|不是我(?:自己)?的|是(?:我)?(?:同事|朋友|同学|别人|她|他)(?:给|起|用)?的|\bnot\s+mine\b|\bbelongs?\s+to\s+my\s+(?:colleague|friend)\b)/i;

const FUTURE_SCOPE_CUE_PATTERN =
  /(?:以后|下次|下回|每次|往后|今后|一直|平时|不喜欢被问|不想聊|不愿(?:意)?(?:聊|讨论|提)|别总问|多(?:聊聊|说说|讲讲)你的|碰到.{0,12}先|遇到.{0,12}先|还是这样就行|也这样就行|\b(?:next\s+time|in\s+the\s+future|from\s+now\s+on|whenever|always\s+(?:let|start|just)|don't\s+want\s+to\s+talk\s+about|prefer\s+hearing\s+your\s+(?:view|thoughts|take))\b)/i;

const TEMPORARY_ONLY_CUE_PATTERN =
  /(?:今天先|今晚先|仅今天|只今天|这次先|就今天|今天一天|今天别|今晚别|\b(?:just\s+today|only\s+today|for\s+today|just\s+tonight|just\s+this\s+once)\b)/i;

// Meta-feedback about Amara's prior reply must NOT leak into plain factual `memory_summaries`.
// General pragmatic markers only: target critiques/reactions to a specific prior reply or retiring
// coined names, while letting durable general care rules ("以后我难过时你先听我说") enter `care.*`.
const META_FEEDBACK_FACT_PATTERN =
  /(?:(?:那天|上次|刚才|之前|那回)你说|你(?:当时|刚才|上次|那天)(?:说|问|叫|提|开玩笑|调侃|回复|跟着)|(?:听着|听了).{0,8}(?:委屈|不舒服|别扭|难受|烦)|不再用.{1,16}(?:这个名字|这个称呼|这个代称|这个外号)|\b(?:(?:when|last\s+time|earlier)\s+you\s+(?:said|asked|joked|teased|called|replied)|made\s+me\s+feel\s+(?:hurt|uncomfortable|pressured))\b)/i;

/**
 * Returns true if a candidate `facts[]` item is actually interpersonal feedback/meta-commentary
 * about how Amara responded, so it stays out of plain factual `memory_summaries` and flows
 * cleanly through `interaction_events` instead.
 */
export function isMetaFeedbackFact(summary: string, evidence: string): boolean {
  return META_FEEDBACK_FACT_PATTERN.test(summary || "") || META_FEEDBACK_FACT_PATTERN.test(evidence || "");
}

function normalizeSlug(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/-+$/, "")
    .slice(0, 80);
  return cleaned && SLUG_PATTERN.test(cleaned) ? cleaned : null;
}

function endOfLocalDayIso(turnDate: Date, timezone: string): string {
  const { localDate } = getLocalDateAndHour(turnDate, timezone);
  // Conservative end of local calendar day (+12h UTC margin for UTC-12..+14 safe expiry, or exact +18h from turn)
  const utcDayEnd = Date.parse(`${localDate}T23:59:59.999Z`);
  if (Number.isFinite(utcDayEnd)) {
    // Compute local timezone offset approximately by comparing localDate vs turnDate
    const fallback = turnDate.getTime() + 18 * 3_600_000;
    return new Date(Math.max(utcDayEnd, fallback)).toISOString();
  }
  return new Date(turnDate.getTime() + 18 * 3_600_000).toISOString();
}

export interface ValidateInteractionOptions {
  userId: string;
  companionId: string;
  sessionId: string | null;
  turnSeq: number;
  sourceMessageId: string;
  userText: string;
  turnDate: Date;
  timezone: string;
  priorMessages: PriorMessageRef[];
  retractedHashes?: ReadonlySet<string>;
}

/**
 * Strict server-side verification gate for raw slow-brain `interaction_signals`.
 * Discards unverified, ungrounded, misattributed, low-confidence, or unsafe candidates.
 */
export function validateInteractionCandidates(
  rawSignals: unknown,
  options: ValidateInteractionOptions,
): ValidatedInteractionEvent[] {
  if (!Array.isArray(rawSignals) || rawSignals.length === 0) return [];
  const userText = (options.userText || "").trim();
  if (!userText || !Number.isSafeInteger(options.turnSeq)) return [];

  const priorById = new Map<string, PriorMessageRef>();
  const turnMs = options.turnDate.getTime();
  for (const m of options.priorMessages) {
    if (!m?.id) continue;
    const msgMs = m.created_at ? Date.parse(m.created_at) : NaN;
    if (Number.isFinite(msgMs) && msgMs > turnMs) continue; // strictly chronological
    priorById.set(m.id, m);
  }

  const out: ValidatedInteractionEvent[] = [];
  const dedup = new Set<string>();

  for (const raw of rawSignals.slice(0, 4) as RawInteractionCandidate[]) {
    if (!raw || typeof raw !== "object") continue;

    const op = typeof raw.op === "string" ? (raw.op.trim() as Exclude<InteractionOp, "erase">) : null;
    if (!op || !VALID_OPS.has(op)) continue;

    const topicKey = normalizeSlug(raw.topicKey);
    const sceneKey = normalizeSlug(raw.sceneKey);
    if (!topicKey || !sceneKey) continue;

    const evidenceSpan = typeof raw.evidenceSpan === "string" ? raw.evidenceSpan.trim() : "";
    if (
      evidenceSpan.length < 2 ||
      evidenceSpan.length > 240 ||
      !userText.includes(evidenceSpan) ||
      isUnsafeRelationshipMemory(evidenceSpan)
    ) {
      continue;
    }

    const dedupKey = `${topicKey}::${sceneKey}::${op}`;
    if (dedup.has(dedupKey)) continue;

    const topicLabel =
      typeof raw.topicLabel === "string" && raw.topicLabel.trim()
        ? raw.topicLabel.trim().slice(0, 80)
        : null;
    const rawOwner = typeof raw.scopeOwner === "string" ? raw.scopeOwner.trim().toLowerCase() : "self";
    const scopeOwner = VALID_OWNERS.has(rawOwner) ? rawOwner : "self";
    const scopeKeywords = Array.isArray(raw.scopeKeywords)
      ? Array.from(
          new Set(
            raw.scopeKeywords
              .filter((k): k is string => typeof k === "string" && k.trim().length >= 2 && k.trim().length <= 24)
              .map((k) => k.trim()),
          ),
        ).slice(0, 6)
      : [];

    const evidenceKind = typeof raw.evidenceKind === "string" ? raw.evidenceKind.trim() : "";
    const duration = typeof raw.duration === "string" ? raw.duration.trim().toLowerCase() : "";

    let priorReplyId: string | null = null;
    let originMessageId: string | null = null;
    let literal: string | null = null;
    let meaning: string | null = null;
    let preferenceValue: InteractionPreferenceValue | null = null;
    let explicitFuture = false;
    let untilSeq: number | null = null;
    let expiresAt: string | null = null;

    if (op === "adopt") {
      if (evidenceKind !== "named" && evidenceKind !== "usedInContext") continue;
      if (PURE_POLITE_OR_LAUGH_PATTERN.test(userText) || PURE_POLITE_OR_LAUGH_PATTERN.test(evidenceSpan)) {
        continue;
      }
      if (THIRD_PARTY_DISCLAIMER_PATTERN.test(userText) || THIRD_PARTY_DISCLAIMER_PATTERN.test(evidenceSpan)) {
        continue;
      }

      const rawLit = typeof raw.literal === "string" ? raw.literal.trim() : "";
      const rawMean = typeof raw.meaning === "string" ? raw.meaning.trim() : "";
      if (!rawLit || rawLit.length > 32 || !rawMean || rawMean.length > 120) continue;
      if (isUnsafeRelationshipMemory(rawLit) || isUnsafeRelationshipMemory(rawMean)) continue;

      const rawOrigin = typeof raw.originMessageId === "string" ? raw.originMessageId.trim() : "";
      if (!rawOrigin) continue;

      if (rawOrigin === "CURRENT" || rawOrigin === options.sourceMessageId) {
        // Explicit rename / user naming a brand-new phrase in this turn requires literal verbatim in userText.
        if (evidenceKind !== "named" || !userText.includes(rawLit)) continue;
        originMessageId = options.sourceMessageId;
      } else {
        const originMsg = priorById.get(rawOrigin);
        if (!originMsg) continue;
        // Grounding check: literal must appear in the current user message OR in the referenced origin message
        // (supporting both user repeating assistant's coined term AND user affirming a previously told phrase).
        const litInUser = userText.includes(rawLit);
        const litInOrigin = originMsg.content.includes(rawLit);
        if (!litInUser && !litInOrigin) continue;
        // If literal only appeared in assistant's origin message and NOT in userText, reject (assistant-only term!).
        if (originMsg.role === "assistant" && !litInUser) continue;
        originMessageId = originMsg.id;
      }

      if (typeof raw.priorReplyId === "string" && priorById.get(raw.priorReplyId)?.role === "assistant") {
        priorReplyId = raw.priorReplyId;
      }
      literal = rawLit;
      meaning = rawMean;
    } else if (op === "repair") {
      if (evidenceKind !== "specificReaction") continue;
      const rawPrior = typeof raw.priorReplyId === "string" ? raw.priorReplyId.trim() : "";
      const priorMsg = rawPrior ? priorById.get(rawPrior) : undefined;
      if (!priorMsg || priorMsg.role !== "assistant") continue;
      priorReplyId = priorMsg.id;
      // Short-term local restraint window: expires automatically without turning into permanent personality,
      // while permanently retiring the offending term unless re-adopted with new positive evidence.
      untilSeq = options.turnSeq + 12;
      expiresAt = new Date(options.turnDate.getTime() + 14 * 86_400_000).toISOString();
    } else if (op === "preference") {
      if (raw.explicitFuture !== true) continue;
      if (!isTrustedPreferenceValue(raw.preferenceValue)) continue;
      // Single-turn or today-only requests must be `pause` / current-turn override, NEVER durable preference.
      if (TEMPORARY_ONLY_CUE_PATTERN.test(evidenceSpan) && !FUTURE_SCOPE_CUE_PATTERN.test(evidenceSpan)) {
        continue;
      }
      if (!FUTURE_SCOPE_CUE_PATTERN.test(userText) && !FUTURE_SCOPE_CUE_PATTERN.test(evidenceSpan)) {
        continue;
      }
      if (typeof raw.priorReplyId === "string" && priorById.get(raw.priorReplyId)?.role === "assistant") {
        priorReplyId = raw.priorReplyId;
      }
      preferenceValue = raw.preferenceValue;
      explicitFuture = true;
    } else if (op === "pause") {
      if (duration === "today" || TEMPORARY_ONLY_CUE_PATTERN.test(evidenceSpan)) {
        expiresAt = endOfLocalDayIso(options.turnDate, options.timezone);
      } else {
        // Default session-bound pause with 24h fallback ceiling
        expiresAt = new Date(options.turnDate.getTime() + 24 * 3_600_000).toISOString();
      }
    } else if (op === "resume") {
      // Lifts prior temporary pause for this scope.
    } else if (op === "retire") {
      if (typeof raw.literal === "string" && raw.literal.trim().length > 0 && raw.literal.trim().length <= 32) {
        literal = raw.literal.trim();
      }
    } else if (op === "resetStyle") {
      // Explicitly cancels prior preference for this scope.
    }

    // Check retraction tombstones so deleted entities cannot be re-adopted by delayed async jobs.
    if (options.retractedHashes && options.retractedHashes.size > 0) {
      if (
        (literal && matchesRetractionHashes(literal, options.retractedHashes)) ||
        (topicLabel && matchesRetractionHashes(topicLabel, options.retractedHashes))
      ) {
        continue;
      }
    }

    dedup.add(dedupKey);
    out.push({
      userId: options.userId,
      companionId: options.companionId,
      sessionId: op === "pause" || op === "resume" ? (duration === "today" ? null : options.sessionId) : options.sessionId,
      seq: options.turnSeq,
      topicKey,
      sceneKey,
      topicLabel,
      scopeOwner,
      scopeKeywords,
      op,
      sourceMessageId: options.sourceMessageId,
      sourceRole: "user",
      priorReplyId,
      originMessageId,
      evidenceKind: evidenceKind || op,
      literal,
      meaning,
      preferenceValue,
      explicitFuture,
      verified: true,
      untilSeq,
      expiresAt,
    });
  }

  return out;
}

// =====================================================================
// DB Helpers (Fail-Safe Timeout & Pre-Migration Graceful Degradation)
// =====================================================================

function isMissingInteractionTableError(error: { code?: string; message?: string } | null | undefined): boolean {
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

export function mapInteractionRowToEvent(row: Record<string, any>): InteractionEvent {
  return {
    user: String(row.user_id || ""),
    companion: String(row.companion_id || ""),
    topic: String(row.topic_key || ""),
    scene: String(row.scene_key || ""),
    seq: Number(row.seq),
    op: row.op as InteractionOp,
    verified: Boolean(row.verified),
    sourceRole: (row.source_role || "user") as "user" | "assistant" | "system",
    sourceId: row.source_message_id ? String(row.source_message_id) : null,
    session: row.session_id ? String(row.session_id) : null,
    priorReplyId: row.prior_reply_id ? String(row.prior_reply_id) : null,
    originId: row.origin_message_id ? String(row.origin_message_id) : null,
    evidence: row.evidence_kind ? String(row.evidence_kind) : null,
    literal: typeof row.literal === "string" ? row.literal : null,
    meaning: typeof row.meaning === "string" ? row.meaning : null,
    value: typeof row.preference_value === "string" ? row.preference_value : null,
    explicitFuture: Boolean(row.explicit_future),
    until: row.until_seq != null ? Number(row.until_seq) : null,
    expiresAt: typeof row.expires_at === "string" ? row.expires_at : null,
    topicLabel: typeof row.topic_label === "string" ? row.topic_label : null,
    scopeOwner: typeof row.scope_owner === "string" ? row.scope_owner : "self",
    scopeKeywords: Array.isArray(row.scope_keywords) ? row.scope_keywords.filter((s: unknown): s is string => typeof s === "string") : [],
    topicEmbedding: row.topic_embedding ?? null,
  };
}

/**
 * Loads verified interaction events for a companion with a strict read timeout.
 * On timeout, network glitch, or pre-migration DB, resolves cleanly to `timedOut: true` / `[]`
 * so a background task can still process a pending turn.
 */
export async function loadCompanionInteractionEvents(
  db: any,
  userId: string,
  companionId: string,
  options?: { timeoutMs?: number },
): Promise<{ events: InteractionEvent[]; timedOut: boolean; unavailable: boolean }> {
  const timeoutMs = Math.max(50, options?.timeoutMs ?? 500);
  if (!db || typeof db.from !== "function") {
    return { events: [], timedOut: false, unavailable: true };
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const queryPromise = (async () => {
      const res = await db
        .from("interaction_events")
        .select(
          "user_id, companion_id, session_id, seq, topic_key, scene_key, topic_label, scope_owner, scope_keywords, op, source_message_id, source_role, prior_reply_id, origin_message_id, evidence_kind, literal, meaning, preference_value, explicit_future, verified, until_seq, expires_at, topic_embedding",
        )
        .eq("companion_id", companionId)
        .eq("user_id", userId)
        .eq("verified", true)
        .order("seq", { ascending: true })
        .limit(200);
      return res;
    })();

    const timeoutPromise = new Promise<"TIMEOUT">((resolve) => {
      timer = setTimeout(() => resolve("TIMEOUT"), timeoutMs);
    });

    const race = await Promise.race([queryPromise, timeoutPromise]);
    if (race === "TIMEOUT") {
      return { events: [], timedOut: true, unavailable: false };
    }
    if (race?.error) {
      if (isMissingInteractionTableError(race.error)) {
        return { events: [], timedOut: false, unavailable: true };
      }
      return { events: [], timedOut: false, unavailable: true };
    }
    const rows = Array.isArray(race?.data) ? race.data : [];
    return {
      events: rows.map(mapInteractionRowToEvent),
      timedOut: false,
      unavailable: false,
    };
  } catch {
    return { events: [], timedOut: false, unavailable: true };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Persists verified interaction events idempotently via upsert/insert.
 * Optionally embeds `topicLabel` (reusing existing `embedText()`, silent null fallback).
 * Checks for newer `erase` tombstones so delayed out-of-order tasks cannot resurrect erased scopes.
 */
export async function persistInteractionEvents(
  db: any,
  events: ValidatedInteractionEvent[],
  options?: { embed?: typeof embedText },
): Promise<{ inserted: number; skippedErased: number }> {
  if (!db || events.length === 0) return { inserted: 0, skippedErased: 0 };

  const embedFn = options?.embed || embedText;
  let inserted = 0;
  let skippedErased = 0;

  // Check if any target scopes already have a newer erase marker (seq >= event.seq)
  const companionId = events[0].companionId;
  const { data: eraseRows, error: eraseErr } = await db
    .from("interaction_events")
    .select("topic_key, scene_key, seq")
    .eq("companion_id", companionId)
    .eq("op", "erase")
    .order("seq", { ascending: false })
    .limit(100);
  if (eraseErr && isMissingInteractionTableError(eraseErr)) {
    return { inserted: 0, skippedErased: 0 };
  }
  const latestEraseByScope = new Map<string, number>();
  for (const row of (eraseRows || []) as Array<{ topic_key: string; scene_key: string; seq: number }>) {
    const k = `${row.topic_key}::${row.scene_key}`;
    const prev = latestEraseByScope.get(k) ?? -1;
    if (Number(row.seq) > prev) latestEraseByScope.set(k, Number(row.seq));
  }

  for (const ev of events) {
    const scopeKey = `${ev.topicKey}::${ev.sceneKey}`;
    const latestEraseSeq = latestEraseByScope.get(scopeKey);
    if (latestEraseSeq !== undefined && ev.seq <= latestEraseSeq) {
      skippedErased += 1;
      continue;
    }

    let topicEmbedding: string | null = null;
    if (ev.topicLabel) {
      try {
        const vec = await embedFn(ev.topicLabel, 2000);
        if (vec?.length === 1024) topicEmbedding = JSON.stringify(vec);
      } catch {
        topicEmbedding = null;
      }
    }

    const { error } = await db.from("interaction_events").upsert(
      {
        user_id: ev.userId,
        companion_id: ev.companionId,
        session_id: ev.sessionId,
        seq: ev.seq,
        topic_key: ev.topicKey,
        scene_key: ev.sceneKey,
        topic_label: ev.topicLabel,
        scope_owner: ev.scopeOwner,
        scope_keywords: ev.scopeKeywords,
        op: ev.op,
        source_message_id: ev.sourceMessageId,
        source_role: ev.sourceRole,
        prior_reply_id: ev.priorReplyId,
        origin_message_id: ev.originMessageId,
        evidence_kind: ev.evidenceKind,
        literal: ev.literal,
        meaning: ev.meaning,
        preference_value: ev.preferenceValue,
        explicit_future: ev.explicitFuture,
        verified: true,
        until_seq: ev.untilSeq,
        expires_at: ev.expiresAt,
        topic_embedding: topicEmbedding,
      },
      {
        onConflict: "companion_id,topic_key,scene_key,source_message_id,op",
        ignoreDuplicates: true,
      },
    );
    if (!error) {
      inserted += 1;
    } else if (isMissingInteractionTableError(error)) {
      return { inserted, skippedErased };
    }
  }

  return { inserted, skippedErased };
}

/**
 * Synchronously writes contentless `erase` tombstones for any interaction scopes matching
 * a forgotten/deleted memory summary or entity token, preventing delayed async jobs or old
 * records from resurrecting forgotten phrases/topics.
 */
export async function eraseInteractionEventsForRetraction(
  db: any,
  input: { userId: string; companionId: string; forgottenSummary: string },
): Promise<number> {
  const clean = (input.forgottenSummary || "").trim();
  if (!db || !clean) return 0;

  try {
    const { data: rows, error } = await db
      .from("interaction_events")
      .select("topic_key, scene_key, topic_label, literal, scope_keywords")
      .eq("companion_id", input.companionId)
      .eq("user_id", input.userId)
      .neq("op", "erase")
      .limit(200);
    if (error || !Array.isArray(rows) || rows.length === 0) return 0;

    const normForgotten = normalizeMemoryText(clean);
    const distinctive = extractDistinctiveEntityTokens(clean);
    const matchingScopes = new Map<string, { topicKey: string; sceneKey: string }>();

    for (const row of rows as Array<{
      topic_key: string;
      scene_key: string;
      topic_label?: string | null;
      literal?: string | null;
      scope_keywords?: string[] | null;
    }>) {
      const lit = typeof row.literal === "string" ? normalizeMemoryText(row.literal) : "";
      const label = typeof row.topic_label === "string" ? normalizeMemoryText(row.topic_label) : "";
      const kws = Array.isArray(row.scope_keywords)
        ? row.scope_keywords.map((k) => normalizeMemoryText(k)).filter((k) => k.length >= 2)
        : [];

      const hitLiteral = Boolean(lit && lit.length >= 2 && (normForgotten.includes(lit) || lit.includes(normForgotten)));
      const hitDistinctive = distinctive.some(
        (tok) =>
          (lit && lit.includes(tok)) ||
          (label && label.includes(tok)) ||
          kws.some((kw) => kw.includes(tok)),
      );
      const hitKeywords = kws.filter((kw) => normForgotten.includes(kw)).length >= 2;

      if (hitLiteral || hitDistinctive || hitKeywords) {
        const key = `${row.topic_key}::${row.scene_key}`;
        matchingScopes.set(key, { topicKey: row.topic_key, sceneKey: row.scene_key });
      }
    }

    let erased = 0;
    for (const scope of matchingScopes.values()) {
      const rpcRes = await db.rpc("erase_interaction_scope", {
        p_user: input.userId,
        p_companion: input.companionId,
        p_topic_key: scope.topicKey,
        p_scene_key: scope.sceneKey,
      });
      if (!rpcRes?.error) {
        erased += 1;
      }
    }
    return erased;
  } catch {
    return 0;
  }
}
