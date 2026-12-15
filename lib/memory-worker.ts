import { createServerAdminClient } from "./supabase";
import { runSlowBrainCompletion } from "./slow-brain";
import {
  classifyMemoryTier,
  findContradictedFactKeys,
  runIdleMemoryMetabolism,
} from "./memory-metabolism";
import { withGenerationGuard } from "./generation-guard";
import { embedText } from "./embedding";
import {
  extractionInstructions,
  resolveFactImportance,
  validatedExtraction,
  type ValidatedFact,
  type ValidatedPerson,
} from "./trusted-extraction";
import { recordProductEvent } from "./product-events";
import { getAdminMembershipTier } from "./admin-membership";
import { importantPeopleLimit } from "./access";
import {
  mergeExtractedPeople,
  normalizePeopleList,
  serializePeopleList,
} from "./people-records";
import { classifyMoodWeather } from "./insights-v2";
import { getLocalDateAndHour } from "./timezone";
import { invalidateCompanionSuggestionCache } from "./suggestion-cache-invalidation";
import { isPureFillerMessage } from "./memory-retrieval";
import { daysSinceLastChat, normalizeConversationLocale } from "./conversation-context";
import {
  classifyMemoryPair,
  extractScheduledEventDate,
  findMemoryTextMatch,
  haveDistinctEntityQualifiers,
  memoryTextSimilarity,
} from "./memory-reliability";
import { matchesRetractionHashes } from "./memory-retraction";
import { classifyMemoryCategory } from "./memory-categories";
import { cosineSimilarity, parseVector } from "./dream-materials";
import {
  advanceKnappRelationshipState,
  knappStageToLegacyShadow,
  resolveKnappRelationshipState,
} from "./knapp-relationship";
import { evaluateKnappRubricTurn, shouldRunKnappRubric } from "./knapp-rubric";
import { getInteractionLearningMode } from "./amara-config";
import {
  loadCompanionInteractionEvents,
  persistInteractionEvents,
  validateInteractionCandidates,
  type PriorMessageRef,
  type ValidatedInteractionEvent,
} from "./interaction-extraction";

export const FACT_SEMANTIC_DEDUP_THRESHOLD = 0.83;
export const MOMENT_SEMANTIC_DEDUP_THRESHOLD = 0.84;

export interface ExistingFactCandidate {
  key: string;
  summary: string;
  embedding?: unknown;
}

export interface ExistingMomentCandidate {
  description: string;
  embedding?: unknown;
}

const RETROSPECTIVE_OR_ONE_OFF_RECAP_PATTERN =
  /昨晚|昨天|前天|上周|上周末|这个周末没|没去|没画|没写|\b(?:yesterday|last\s+night|last\s+weekend|didn't|did\s+not|skipped)\b/i;

/**
 * Remaps a newly coined fact key onto an existing memory_key when the fact is
 * lexically or semantically a duplicate/update of an existing record, preventing
 * synonym-key bloat at write time.
 */
export function resolveDeduplicatedFactKey(
  candidate: { key: string; summary: string; embedding: number[] | null },
  existingFacts: ExistingFactCandidate[],
  claimedKeys: ReadonlySet<string> = new Set(),
): string {
  const candidateCategory = classifyMemoryCategory({
    summary: candidate.summary,
    memory_key: candidate.key,
  });
  const candidateIsOneOffRecap =
    RETROSPECTIVE_OR_ONE_OFF_RECAP_PATTERN.test(candidate.summary) ||
    Boolean(extractScheduledEventDate(candidate.summary));

  const exactExisting = existingFacts.find((f) => f.key === candidate.key);
  if (exactExisting) {
    const existingCat = classifyMemoryCategory({ summary: exactExisting.summary, memory_key: exactExisting.key });
    const durableKey = existingCat === "lifestyle" || existingCat === "interests" || existingCat === "background";
    const exactRetrospectiveClash =
      durableKey &&
      candidateIsOneOffRecap &&
      !RETROSPECTIVE_OR_ONE_OFF_RECAP_PATTERN.test(exactExisting.summary);
    if (!exactRetrospectiveClash) {
      return candidate.key;
    }
    const suffix = candidate.key.includes(".") ? candidate.key.split(".").slice(1).join("_") : candidate.key;
    return `ongoing.log_${suffix}`.slice(0, 80);
  }

  let bestKey: string | null = null;
  let bestScore = -1;

  for (const existing of existingFacts) {
    if (!existing.key || claimedKeys.has(existing.key)) continue;
    // Never collide two distinct owners or similarly-named courses/items onto the same key,
    // even if vector cosine similarity is high.
    if (haveDistinctEntityQualifiers(candidate.summary, existing.summary)) {
      continue;
    }
    const existingCategory = classifyMemoryCategory({
      summary: existing.summary,
      memory_key: existing.key,
    });
    if (
      candidateIsOneOffRecap &&
      (existingCategory === "lifestyle" || existingCategory === "interests") &&
      !RETROSPECTIVE_OR_ONE_OFF_RECAP_PATTERN.test(existing.summary)
    ) {
      continue;
    }
    const sameCategory = candidateCategory === existingCategory;
    const relation = classifyMemoryPair(candidate.summary, existing.summary);
    if (relation === "exact") return existing.key;
    if (relation === "near") {
      const sim = memoryTextSimilarity(candidate.summary, existing.summary);
      if ((sameCategory || sim >= 0.85) && bestScore < 1) {
        bestScore = 1;
        bestKey = existing.key;
      }
      continue;
    }
    if (relation === "conflict") {
      // Never remap a conflict across distinct memory categories (e.g. an ongoing
      // meal plan overwriting a care/mood constraint), and require substantial
      // lexical overlap OR high vector cosine similarity (distinct owners/courses
      // are already protected above by haveDistinctEntityQualifiers).
      const sim = memoryTextSimilarity(candidate.summary, existing.summary);
      if (sameCategory && sim >= 0.65 && bestScore < 1) {
        bestScore = 1;
        bestKey = existing.key;
        continue;
      }
      if (!sameCategory) continue;
    }
    if (candidate.embedding) {
      const existingVec = parseVector(existing.embedding);
      const sim = existingVec ? cosineSimilarity(candidate.embedding, existingVec) : null;
      const threshold = sameCategory ? FACT_SEMANTIC_DEDUP_THRESHOLD : 0.9;
      if (sim !== null && sim >= threshold && sim > bestScore) {
        bestScore = sim;
        bestKey = existing.key;
      }
    }
  }

  return bestKey || candidate.key;
}

/** Rejects near-duplicate shared moments before insertion into relationship_events. */
export function isDuplicateMoment(
  candidate: { description: string; embedding: number[] | null },
  existingMoments: ExistingMomentCandidate[],
): boolean {
  const existingTexts = existingMoments
    .map((m) => (typeof m.description === "string" ? m.description.trim() : ""))
    .filter(Boolean);
  if (findMemoryTextMatch(candidate.description, existingTexts)) {
    return true;
  }
  if (!candidate.embedding) return false;
  for (const existing of existingMoments) {
    const vec = parseVector(existing.embedding);
    const sim = vec ? cosineSimilarity(candidate.embedding, vec) : null;
    if (sim !== null && sim >= MOMENT_SEMANTIC_DEDUP_THRESHOLD) {
      return true;
    }
  }
  return false;
}

function formatExtractionCurrentDate(date: Date, timezone: string): string {
  const { localDate } = getLocalDateAndHour(date, timezone);
  const weekdayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const weekday = weekdayNames[new Date(`${localDate}T12:00:00Z`).getUTCDay()];
  return `${localDate} (${weekday})`;
}

export type MemoryTurnOutcome = {
  status: "done" | "idle" | "deferred" | "failed";
  companionId: string | null;
};

export async function processMemoryTurnDetailed(
  turnId: string | null = null,
  companionId: string | null = null,
  options?: { excludeCompanions?: string[] },
): Promise<MemoryTurnOutcome> {
  const db = createServerAdminClient();
  const excludeCompanions =
    options?.excludeCompanions && options.excludeCompanions.length > 0
      ? options.excludeCompanions
      : null;

  let claim = companionId
    ? await db.rpc("claim_companion_memory_turn", { p_companion: companionId })
    : excludeCompanions
      ? await db.rpc("claim_memory_turn", { p_id: turnId, p_exclude_companions: excludeCompanions })
      : await db.rpc("claim_memory_turn", { p_id: turnId });
  if (
    claim.error &&
    (claim.error.code === "42883" ||
      claim.error.code === "PGRST202" ||
      /does not exist|schema cache/i.test(claim.error.message || ""))
  ) {
    claim = await db.rpc("claim_memory_turn", { p_id: turnId });
  }
  if (claim.error) throw Error("Could not claim memory task");
  const turn = claim.data?.[0];
  if (!turn) return { status: "idle", companionId: null };
  try {
    const pref = await db
      .from("user_settings")
      .select("memory_enabled, timezone")
      .eq("user_id", turn.user_id)
      .maybeSingle();
    if (pref.error) throw Error("Memory settings unavailable");
    // R10: Prefer the exact timezone snapshotted on chat_turns at turn start so extraction
    // always matches the chat prompt's currentDate (even on Day-1 Turn 1).
    const turnTimezone =
      typeof turn.timezone === "string" && turn.timezone.trim() && turn.timezone !== "UTC"
        ? turn.timezone.trim()
        : null;
    const savedTimezone =
      typeof pref.data?.timezone === "string" && pref.data.timezone.trim()
        ? pref.data.timezone.trim()
        : null;
    const userTimezone =
      turnTimezone ||
      (savedTimezone && savedTimezone !== "UTC" ? savedTimezone : null) ||
      (typeof turn.timezone === "string" && turn.timezone.trim() ? turn.timezone.trim() : null) ||
      savedTimezone ||
      "UTC";

    let result: Record<string, unknown> = { facts: [], people: [] };
    let appliedFacts: Array<ValidatedFact & { resolvedSummary: string; resolvedImportance: number }> = [];
    let appliedPeople: ValidatedPerson[] = [];
    let validatedInteractions: ValidatedInteractionEvent[] = [];
    let turnUserContent = "";
    let turnAssistantContent = "";
    let turnRecentContext: Array<{ role: string; content: string }> = [];

    const interactionEnabled = getInteractionLearningMode() !== "off" && turn.allow_memory !== false;

    if (!turn.excluded && pref.data?.memory_enabled !== false) {
      const [rows, existingFactRows, existingEventRows, profileRow, historyResult, retractionsResult, existingInteractionRes] = await Promise.all([
        db
          .from("chat_messages")
          .select("id,role,content")
          .eq("session_id", turn.session_id)
          .in("id", [turn.user_message_id, turn.assistant_message_id]),
        db
          .from("memory_summaries")
          .select("memory_key,summary,embedding")
          .eq("companion_id", turn.companion_id)
          .not("memory_key", "is", null)
          .order("updated_at", { ascending: false })
          .limit(100),
        db
          .from("relationship_events")
          .select("description,embedding")
          .eq("companion_id", turn.companion_id)
          .order("occurred_at", { ascending: false })
          .limit(20),
        db
          .from("user_profiles")
          .select("profile")
          .eq("companion_id", turn.companion_id)
          .maybeSingle(),
        db.rpc("turn_history", { p_turn: turn.id, p_user: turn.user_id }),
        db
          .from("memory_retractions")
          .select("entity_hashes, retracted_at")
          .eq("companion_id", turn.companion_id)
          .gte("retracted_at", turn.created_at || new Date(0).toISOString())
          .order("retracted_at", { ascending: false })
          .limit(50)
          .then((res: any) => res, () => ({ data: null, error: null })),
        interactionEnabled
          ? loadCompanionInteractionEvents(db, turn.user_id, turn.companion_id, { timeoutMs: 800 })
          : Promise.resolve({ events: [], timedOut: false, unavailable: true }),
      ]);
      if (rows.error || existingFactRows.error) throw Error("Sources unavailable");
      const user = rows.data.find(
        (m: any) => m.role === "user" && m.id === turn.user_message_id,
      );
      const assistant = rows.data.find(
        (m: any) => m.role === "assistant" && m.id === turn.assistant_message_id,
      );
      if (!user || !assistant) throw Error("Invalid sources");
      turnUserContent = String(user.content || "");
      turnAssistantContent = String(assistant.content || "");

      const rawPriorMessages = ((historyResult.data || []) as Array<{ id?: string; role: string; content: string; created_at?: string | null }>)
        .slice(0, 6)
        .reverse();
      const priorMessageRefs: PriorMessageRef[] = rawPriorMessages
        .filter((m): m is { id: string; role: string; content: string; created_at?: string | null } => typeof m.id === "string" && Boolean(m.id))
        .map((m) => ({
          id: m.id,
          role: m.role,
          content: String(m.content || ""),
          created_at: m.created_at ?? null,
        }));
      const recentContext = rawPriorMessages
        .slice(-6)
        .map((m) => ({
          ...(m.id ? { id: m.id } : {}),
          role: m.role,
          content: String(m.content || "").slice(0, 300),
        }));
      turnRecentContext = recentContext.map((m) => ({ role: m.role, content: m.content }));
      const recentContextText = recentContext.map((m) => m.content).join("\n");

      // Summarize existing verified interaction scopes (no raw transcript copies) so the slow-brain
      // extractor reuses exact topicKey/sceneKey when continuing the same matter.
      const existingInteractionScopes = Array.from(
        existingInteractionRes.events.reduce((acc, ev) => {
          if (ev.op === "erase") return acc;
          const k = `${ev.topic}::${ev.scene}`;
          const prev = acc.get(k);
          if (!prev || ev.seq >= prev.seq) {
            acc.set(k, {
              seq: ev.seq,
              topicKey: ev.topic,
              sceneKey: ev.scene,
              topicLabel: ev.topicLabel || prev?.topicLabel || "",
              scopeOwner: ev.scopeOwner || prev?.scopeOwner || "self",
              ...(ev.op === "adopt" && ev.literal ? { literal: ev.literal } : {}),
            });
          }
          return acc;
        }, new Map<string, { seq: number; topicKey: string; sceneKey: string; topicLabel: string; scopeOwner: string; literal?: string }>()).values(),
      )
        .slice(-20)
        .map(({ seq: _seq, ...rest }) => rest);

      const currentProfile =
        profileRow.data?.profile && typeof profileRow.data.profile === "object"
          ? (profileRow.data.profile as Record<string, unknown>)
          : {};
      const existingPeople = normalizePeopleList(currentProfile.important_people);
      const existingFactCandidates: ExistingFactCandidate[] = (existingFactRows.data || [])
        .filter((x: any) => typeof x.memory_key === "string" && !x.memory_key.startsWith("mamo.") && typeof x.summary === "string")
        .map((x: any) => ({
          key: x.memory_key as string,
          summary: x.summary as string,
          embedding: x.embedding,
        }));
      const existingFacts = existingFactCandidates
        .slice(0, 80)
        .map((x) => ({ key: x.key, summary: x.summary.slice(0, 160) }));
      const existingMoments: ExistingMomentCandidate[] = (!existingEventRows.error && Array.isArray(existingEventRows.data)
        ? existingEventRows.data
        : []) as ExistingMomentCandidate[];
      const turnDate = turn.created_at ? new Date(turn.created_at) : new Date();
      const { localDate: turnLocalDate } = getLocalDateAndHour(turnDate, userTimezone);
      const currentDate = formatExtractionCurrentDate(turnDate, userTimezone);
      const retractedHashes = new Set<string>();
      if (!retractionsResult?.error && Array.isArray(retractionsResult?.data)) {
        for (const row of retractionsResult.data as Array<{ entity_hashes?: unknown }>) {
          if (Array.isArray(row.entity_hashes)) {
            for (const hash of row.entity_hashes) {
              if (typeof hash === "string" && hash) retractedHashes.add(hash);
            }
          }
        }
      }

      const guarded = await withGenerationGuard(
        turn.user_id,
        async () => {
          const extractionMessages = [
            { role: "system" as const, content: extractionInstructions },
            {
              role: "user" as const,
              content: JSON.stringify({
                currentDate,
                recentContext,
                user: user.content,
                assistant: assistant.content,
                locale: turn.locale,
                existingFacts,
                existingPeople: existingPeople.map((p) => ({
                  name: p.name,
                  ...(p.relation ? { relation: p.relation } : {}),
                })),
                ...(interactionEnabled && existingInteractionScopes.length > 0
                  ? { existingInteractionScopes }
                  : {}),
              }),
            },
          ];
          const rawJson = await runSlowBrainCompletion({
            messages: extractionMessages,
            temperature: 0.2,
            maxTokens: 2400,
            jsonMode: true,
          }).catch(() => "");
          if (!rawJson) throw Error("Incomplete extraction");
          const extracted = validatedExtraction(
            JSON.parse(rawJson),
            user.content,
            {
              existingPeopleNames: existingPeople.map((p) => p.name),
              existingFactKeys: existingFactCandidates.map((f) => f.key),
              recentContextText,
              assistantText: turnAssistantContent,
              currentDate: turnLocalDate,
              locale: normalizeConversationLocale(turn.locale),
            },
          );
          const unRetractedFacts = retractedHashes.size > 0
            ? extracted.facts.filter(
                (fact) =>
                  !matchesRetractionHashes(fact.summary || fact.quote, retractedHashes) &&
                  !matchesRetractionHashes(fact.quote, retractedHashes),
              )
            : extracted.facts;
          const embeddedFacts = await Promise.all(
            unRetractedFacts.map(async (fact) => {
              const resolvedSummary = fact.summary || fact.quote;
              const resolvedImportance = resolveFactImportance(fact);
              const vec = await embedText(resolvedSummary, 2500);
              return {
                ...fact,
                summary: resolvedSummary,
                importance: resolvedImportance,
                vec: vec?.length === 1024 ? vec : null,
              };
            }),
          );
          const claimedKeys = new Set<string>();
          const facts = [];
          for (const fact of embeddedFacts) {
            const dedupedKey = resolveDeduplicatedFactKey(
              { key: fact.key, summary: fact.summary, embedding: fact.vec },
              existingFactCandidates,
              claimedKeys,
            );
            // Only confirmed pet actions may update the reserved Mamo memories.
            if (dedupedKey.startsWith("mamo.") || claimedKeys.has(dedupedKey)) continue;
            claimedKeys.add(dedupedKey);
            const category = classifyMemoryCategory({ summary: fact.summary, memory_key: dedupedKey });
            const autoEventDate =
              category === "ongoing" || Boolean(fact.valid_until)
                ? extractScheduledEventDate(fact.summary, turnDate.toISOString())
                : null;
            facts.push({
              key: dedupedKey,
              quote: fact.quote,
              summary: fact.summary,
              importance: fact.importance,
              event_date: fact.event_date || autoEventDate || null,
              valid_until: fact.valid_until || null,
              embedding: fact.vec ? JSON.stringify(fact.vec) : null,
            });
          }
          const deterministicContradictions = findContradictedFactKeys(
            user.content,
            existingFactCandidates.map((f) => ({ key: f.key, summary: f.summary })),
          );
          const supersedeKeys = Array.from(
            new Set([...(extracted.supersede_keys || []), ...deterministicContradictions]),
          ).filter((k) => !k.startsWith("mamo.") && !claimedKeys.has(k));
          appliedFacts = facts.map((f) => ({
            key: f.key,
            quote: f.quote,
            summary: f.summary,
            importance: f.importance,
            event_date: f.event_date ?? undefined,
            valid_until: f.valid_until ?? undefined,
            resolvedSummary: f.summary,
            resolvedImportance: f.importance,
          }));
          appliedPeople = extracted.people;
          if (interactionEnabled && extracted.rawInteractionSignals.length > 0) {
            const rawSeq = Number((turn as Record<string, unknown>).turn_seq);
            const fallbackSeq = existingInteractionRes.events.reduce((max, ev) => Math.max(max, ev.seq), 0) + 1;
            const resolvedTurnSeq = Number.isSafeInteger(rawSeq) && rawSeq > 0 ? rawSeq : fallbackSeq;
            validatedInteractions = validateInteractionCandidates(extracted.rawInteractionSignals, {
              userId: turn.user_id,
              companionId: turn.companion_id,
              sessionId: turn.session_id || null,
              turnSeq: resolvedTurnSeq,
              sourceMessageId: turn.user_message_id,
              userText: user.content,
              turnDate,
              timezone: userTimezone,
              priorMessages: priorMessageRefs,
              retractedHashes,
            });
          }
          const eventVector = extracted.event ? await embedText(extracted.event.description, 2500) : null;
          const normalizedEventVec = eventVector?.length === 1024 ? eventVector : null;
          const event =
            extracted.event &&
            !isDuplicateMoment(
              { description: extracted.event.description, embedding: normalizedEventVec },
              existingMoments,
            )
              ? {
                  ...extracted.event,
                  embedding: normalizedEventVec ? JSON.stringify(normalizedEventVec) : null,
                }
              : null;
          result = { ...extracted, facts, supersede_keys: supersedeKeys, event };
          return new Response(null, { status: 204 });
        },
        db,
        "background",
      );
      if (guarded.status === 429) {
        // v5 claim_memory_turn does not increment attempts on claim; preserve attempts as-is.
        const deferred = await db
          .from("chat_turns")
          .update({
            job_state: "pending",
            job_lease: null,
            next_attempt_at: new Date(Date.now() + 60000).toISOString(),
          })
          .eq("id", turn.id)
          .eq("job_lease", turn.job_lease);
        if (deferred.error) throw Error("Could not defer task");
        return { status: "deferred", companionId: turn.companion_id };
      }
      if (!guarded.ok) throw Error("Generation guard unavailable");
    }

    const saved = await db.rpc("apply_turn_memory", {
      p_id: turn.id,
      p_lease: turn.job_lease,
      p_result: result,
    });
    if (saved.error) throw Error("Could not apply memory");

    // Persist verified interaction-feedback events asynchronously (non-fatal, degrades on pre-migration DB).
    if (interactionEnabled && !turn.excluded && pref.data?.memory_enabled !== false && validatedInteractions.length > 0) {
      await persistInteractionEvents(db, validatedInteractions).catch((err) => {
        console.warn("[interaction-memory] persist degraded", err instanceof Error ? err.message : "unknown");
      });
    }

    // Backward-compatible sync when DB is still on v1 apply_turn_memory and v7 tier tracking:
    // ensures clean `summary`, proper `importance`, and L2/L3 `memory_tier` take effect immediately.
    if (!turn.excluded && pref.data?.memory_enabled !== false && appliedFacts.length > 0) {
      await Promise.allSettled(
        appliedFacts.map(async (fact) => {
          const tier = classifyMemoryTier({
            summary: fact.resolvedSummary,
            memory_key: fact.key,
            event_date: fact.event_date ?? null,
            valid_until: fact.valid_until ?? null,
            importance: fact.resolvedImportance,
          });
          const richUpd = await db
            .from("memory_summaries")
            .update({
              summary: fact.resolvedSummary,
              importance: fact.resolvedImportance,
              memory_tier: tier,
              lifecycle_state: "active",
            })
            .eq("companion_id", turn.companion_id)
            .eq("memory_key", fact.key)
            .eq("source_message_id", turn.user_message_id);
          if (richUpd.error && (richUpd.error.code === "42703" || richUpd.error.code === "PGRST204")) {
            await db
              .from("memory_summaries")
              .update({
                summary: fact.resolvedSummary,
                importance: fact.resolvedImportance,
              })
              .eq("companion_id", turn.companion_id)
              .eq("memory_key", fact.key)
              .eq("source_message_id", turn.user_message_id);
          }
        }),
      );
    }

    // Merge people updates (including follow-ups on existing people, relations, and clean summaries).
    if (!turn.excluded && pref.data?.memory_enabled !== false && appliedPeople.length > 0) {
      try {
        const [tier, profileRow] = await Promise.all([
          getAdminMembershipTier(db, turn.user_id),
          db.from("user_profiles").select("profile").eq("companion_id", turn.companion_id).maybeSingle(),
        ]);
        if (!profileRow.error) {
          const currentProfile =
            profileRow.data?.profile && typeof profileRow.data.profile === "object"
              ? (profileRow.data.profile as Record<string, unknown>)
              : {};
          const merged = mergeExtractedPeople(
            currentProfile.important_people,
            appliedPeople.map((p) => ({
              name: p.name,
              quote: p.summary || p.quote,
              relation: p.relation,
            })),
            {
              sourceMessageId: turn.user_message_id || null,
              nowIso: turn.created_at || new Date().toISOString(),
              maxPeople: importantPeopleLimit(tier),
            },
          );
          if (merged.changed) {
            await db
              .from("user_profiles")
              .upsert(
                {
                  companion_id: turn.companion_id,
                  profile: {
                    ...currentProfile,
                    important_people: serializePeopleList(merged.people),
                  },
                },
                { onConflict: "companion_id" },
              );
          }
        }
      } catch (err) {
        console.warn("[memory] people merge degraded", err instanceof Error ? err.message : "unknown");
      }
    }

    // Record lightweight longitudinal emotion snapshot for Multidimensional Memory's Mood Weather.
    const extractedEmotion = (result as { emotion?: { valence?: unknown; arousal?: unknown } }).emotion;
    if (
      !turn.excluded &&
      pref.data?.memory_enabled !== false &&
      extractedEmotion &&
      typeof extractedEmotion.valence === "number" &&
      typeof extractedEmotion.arousal === "number" &&
      Number.isFinite(extractedEmotion.valence) &&
      Number.isFinite(extractedEmotion.arousal)
    ) {
      try {
        const turnDate = turn.created_at ? new Date(turn.created_at) : new Date();
        const { localDate, hour } = getLocalDateAndHour(turnDate, userTimezone);
        const isLateNight = hour >= 23 || hour < 5;
        const clampedValence = Math.max(-1, Math.min(1, extractedEmotion.valence));
        const clampedArousal = Math.max(0, Math.min(1, extractedEmotion.arousal));
        await db.from("emotion_snapshots").insert({
          companion_id: turn.companion_id,
          user_id: turn.user_id,
          local_date: localDate,
          valence: clampedValence,
          arousal: clampedArousal,
          weather_code: classifyMoodWeather(clampedValence, clampedArousal, isLateNight),
          hour_of_day: hour,
          is_late_night: isLateNight,
          source_message_id: turn.user_message_id || null,
        });
      } catch (err) {
        console.warn("[memory] emotion snapshot degraded", err instanceof Error ? err.message : "unknown");
      }
    }

    // Async Knapp 10-stage relationship evaluation & cross-session Crash drift update (non-fatal).
    if (!turn.excluded && turn.allow_memory !== false && pref.data?.memory_enabled !== false && turnUserContent) {
      try {
        const sevenDaysAgoIso = new Date(Date.now() - 7 * 86_400_000).toISOString();
        const [compRes, correctionsRes] = await Promise.all([
          db
            .from("companions")
            .select("id, relationship_stage, relationship_state, last_active_at")
            .eq("id", turn.companion_id)
            .maybeSingle(),
          db
            .from("memory_versions")
            .select("id", { count: "exact", head: true })
            .eq("companion_id", turn.companion_id)
            .eq("status", "deleted")
            .gte("created_at", sevenDaysAgoIso),
        ]);

        if (!compRes.error && compRes.data) {
          const turnDate = turn.created_at ? new Date(turn.created_at) : new Date();
          const { localDate } = getLocalDateAndHour(turnDate, userTimezone);
          const currentState = resolveKnappRelationshipState(compRes.data, turnDate.toISOString());
          const pureFiller = isPureFillerMessage(turnUserContent);
          // R4: Read pre-turn prev_active_at snapshot from chat_turns instead of the already-mutated
          // companions.last_active_at so drift/return branches (>=7/10/14 days) fire accurately.
          const previousActiveAt =
            "prev_active_at" in turn
              ? (turn.prev_active_at as string | null)
              : (compRes.data.last_active_at as string | null);
          const rawDaysSilent = previousActiveAt
            ? daysSinceLastChat(previousActiveAt, turnDate, userTimezone)
            : 0;
          const daysSilent = rawDaysSilent >= 0 ? rawDaysSilent : 0;

          const rubricBox: { value: Awaited<ReturnType<typeof evaluateKnappRubricTurn>> } = { value: null };
          if (
            shouldRunKnappRubric({
              userMessage: turnUserContent,
              isPureFiller: pureFiller,
              evaluatedTurnsCount: currentState.evaluated_turns_count,
            })
          ) {
            // R1/R2: Gate Knapp rubric LLM under the background generation guard.
            await withGenerationGuard(
              turn.user_id,
              async () => {
                rubricBox.value = await evaluateKnappRubricTurn({
                  userMessage: turnUserContent,
                  assistantMessage: turnAssistantContent,
                  recentContext: turnRecentContext,
                  currentStage: currentState.stage,
                }).catch(() => null);
                return new Response(null, { status: 204 });
              },
              db,
              "background",
            ).catch(() => null);
          }
          const rubric = rubricBox.value;

          const { next } = advanceKnappRelationshipState(currentState, {
            turnId: turn.id,
            localDate,
            nowIso: turnDate.toISOString(),
            userMessageLength: Array.from(turnUserContent.trim()).length,
            isPureFiller: pureFiller,
            recentCorrections7d: correctionsRes.count || 0,
            daysSilent,
            rubric,
          });

          await db
            .from("companions")
            .update({
              relationship_state: next,
              relationship_stage: knappStageToLegacyShadow(next),
            })
            .eq("id", turn.companion_id);

          await db.from("relationship_evaluations").insert({
            companion_id: turn.companion_id,
            user_id: turn.user_id,
            turn_id: turn.id,
            local_date: localDate,
            previous_stage: currentState.stage,
            next_stage: next.stage,
            disclosure_level: rubric?.disclosure_level ?? null,
            rubric: rubric ?? null,
            drift_score: next.signals.drift.crash_drift_score,
            surge_detected: rubric?.session_surge === "pass",
          });
        }
      } catch (err) {
        console.warn("[memory] knapp evaluation degraded", err instanceof Error ? err.message : "unknown");
      }
    }

    // Revoke stale source copy and any in-flight writer, never the daily attempt budget.
    if (turn.excluded || (pref.data?.memory_enabled !== false && (appliedFacts.length > 0 || appliedPeople.length > 0))) {
      await invalidateCompanionSuggestionCache(db, turn.user_id, turn.companion_id);
    }
    await recordProductEvent(db, turn.user_id, "memory_extract_completed", {
      companionId: turn.companion_id,
      locale: turn.locale,
    });
    return { status: "done", companionId: turn.companion_id };
  } catch (err) {
    // R1: Increment attempts ONLY on real failure (not on lease-expiry reclaims).
    const nextAttempts = (Number(turn.attempts) || 0) + 1;
    const failed = await db
      .from("chat_turns")
      .update({
        job_state: nextAttempts >= 5 ? "failed" : "pending",
        job_lease: null,
        attempts: nextAttempts,
        next_attempt_at: new Date(
          Date.now() + Math.min(3600, 30 * 2 ** nextAttempts) * 1000,
        ).toISOString(),
      })
      .eq("id", turn.id)
      .eq("job_lease", turn.job_lease);
    if (failed.error) throw Error("Could not record retry");
    await recordProductEvent(db, turn.user_id, "memory_extract_failed", {
      companionId: turn.companion_id,
      details: {
        reason: "extraction_failed",
        status: nextAttempts,
      },
    });
    return { status: "failed", companionId: turn.companion_id };
  }
}

export async function processMemoryTurn(
  turnId: string | null = null,
  companionId: string | null = null,
) {
  const outcome = await processMemoryTurnDetailed(turnId, companionId);
  return outcome.status;
}

/**
 * Drains a companion's pending memory turns in strict FIFO order so an earlier
 * deferred or missed turn can never head-of-line deadlock newer turns.
 */
export async function drainCompanionMemoryTurns(
  companionId: string,
  fallbackTurnId: string | null = null,
  options?: { maxTurns?: number; timeBudgetMs?: number },
): Promise<{ processed: number; lastStatus: string }> {
  const maxTurns = Math.max(1, options?.maxTurns ?? 3);
  const timeBudgetMs = Math.max(1_000, options?.timeBudgetMs ?? 18_000);
  const startedAt = Date.now();
  let processed = 0;
  let lastStatus = "idle";

  for (let i = 0; i < maxTurns; i += 1) {
    if (i > 0 && Date.now() - startedAt >= timeBudgetMs) break;
    const status = await processMemoryTurn(i === 0 ? fallbackTurnId : null, companionId);
    lastStatus = status;
    if (status === "idle" || status === "deferred") break;
    processed += 1;
  }

  // Run Layer-4 idle memory metabolism (expiry, dedup, pruning, promotion) when queue is idle.
  if (Date.now() - startedAt < timeBudgetMs - 1_000) {
    await runIdleMemoryMetabolism(createServerAdminClient(), companionId).catch(() => undefined);
  }

  return { processed, lastStatus };
}
