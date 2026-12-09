import { createServerAdminClient } from "./supabase";
import { createCompanionClient, getCompanionModel } from "./companion-model";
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
import { daysSinceLastChat } from "./conversation-context";
import { classifyMemoryPair, findMemoryTextMatch } from "./memory-reliability";
import { cosineSimilarity, parseVector } from "./dream-materials";
import {
  advanceKnappRelationshipState,
  knappStageToLegacyShadow,
  resolveKnappRelationshipState,
} from "./knapp-relationship";
import { evaluateKnappRubricTurn, shouldRunKnappRubric } from "./knapp-rubric";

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
  if (existingFacts.some((f) => f.key === candidate.key)) {
    return candidate.key;
  }

  let bestKey: string | null = null;
  let bestScore = -1;

  for (const existing of existingFacts) {
    if (!existing.key || claimedKeys.has(existing.key)) continue;
    const relation = classifyMemoryPair(candidate.summary, existing.summary);
    if (relation === "exact") return existing.key;
    if (relation === "near" || relation === "conflict") {
      if (bestScore < 1) {
        bestScore = 1;
        bestKey = existing.key;
      }
      continue;
    }
    if (candidate.embedding) {
      const existingVec = parseVector(existing.embedding);
      const sim = existingVec ? cosineSimilarity(candidate.embedding, existingVec) : null;
      if (sim !== null && sim >= FACT_SEMANTIC_DEDUP_THRESHOLD && sim > bestScore) {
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

export async function processMemoryTurn(turnId: string | null = null) {
  const db = createServerAdminClient();
  const { data, error } = await db.rpc("claim_memory_turn", { p_id: turnId });
  if (error) throw Error("Could not claim memory task");
  const turn = data?.[0];
  if (!turn) return "idle";
  try {
    const pref = await db
      .from("user_settings")
      .select("memory_enabled, timezone")
      .eq("user_id", turn.user_id)
      .maybeSingle();
    if (pref.error) throw Error("Memory settings unavailable");
    const userTimezone = pref.data?.timezone || "UTC";

    let result: Record<string, unknown> = { facts: [], people: [] };
    let appliedFacts: Array<ValidatedFact & { resolvedSummary: string; resolvedImportance: number }> = [];
    let appliedPeople: ValidatedPerson[] = [];
    let turnUserContent = "";
    let turnAssistantContent = "";
    let turnRecentContext: Array<{ role: string; content: string }> = [];

    if (!turn.excluded && pref.data?.memory_enabled !== false) {
      const [rows, existingFactRows, existingEventRows, profileRow, historyResult] = await Promise.all([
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

      const recentContext = ((historyResult.data || []) as Array<{ role: string; content: string }>)
        .slice(0, 4)
        .reverse()
        .map((m) => ({ role: m.role, content: String(m.content || "").slice(0, 300) }));
      turnRecentContext = recentContext;
      const recentContextText = recentContext.map((m) => m.content).join("\n");

      const currentProfile =
        profileRow.data?.profile && typeof profileRow.data.profile === "object"
          ? (profileRow.data.profile as Record<string, unknown>)
          : {};
      const existingPeople = normalizePeopleList(currentProfile.important_people);
      const existingFactCandidates: ExistingFactCandidate[] = (existingFactRows.data || [])
        .filter((x: any) => typeof x.memory_key === "string" && typeof x.summary === "string")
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
      const currentDate = formatExtractionCurrentDate(turnDate, userTimezone);

      const guarded = await withGenerationGuard(
        turn.user_id,
        async () => {
          const client = createCompanionClient();
          const model = getCompanionModel();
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
              }),
            },
          ];
          let completion = await client.chat.completions.create({
            model,
            temperature: 0.2,
            max_tokens: 2400,
            response_format: { type: "json_object" },
            messages: extractionMessages,
          });
          let rawJson = completion.choices[0]?.message?.content?.trim() || "";
          if (completion.choices[0]?.finish_reason !== "stop" || !rawJson) {
            completion = await client.chat.completions.create({
              model,
              temperature: 0.2,
              max_tokens: 1400,
              response_format: { type: "json_object" },
              messages: extractionMessages,
              ...({ thinking: { type: "disabled" } } as Record<string, unknown>),
            });
            rawJson = completion.choices[0]?.message?.content?.trim() || "";
          }
          if (completion.choices[0]?.finish_reason !== "stop" || !rawJson)
            throw Error("Incomplete extraction");
          const extracted = validatedExtraction(
            JSON.parse(rawJson),
            user.content,
            {
              existingPeopleNames: existingPeople.map((p) => p.name),
              existingFactKeys: existingFactCandidates.map((f) => f.key),
              recentContextText,
            },
          );
          const embeddedFacts = await Promise.all(
            extracted.facts.map(async (fact) => {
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
            if (claimedKeys.has(dedupedKey)) continue;
            claimedKeys.add(dedupedKey);
            facts.push({
              key: dedupedKey,
              quote: fact.quote,
              summary: fact.summary,
              importance: fact.importance,
              embedding: fact.vec ? JSON.stringify(fact.vec) : null,
            });
          }
          const supersedeKeys = (extracted.supersede_keys || []).filter(
            (k) => !claimedKeys.has(k),
          );
          appliedFacts = facts.map((f) => ({
            ...f,
            resolvedSummary: f.summary,
            resolvedImportance: f.importance,
          }));
          appliedPeople = extracted.people;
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
      );
      if (guarded.status === 429) {
        const deferred = await db
          .from("chat_turns")
          .update({
            job_state: "pending",
            job_lease: null,
            attempts: Math.max(0, turn.attempts - 1),
            next_attempt_at: new Date(Date.now() + 60000).toISOString(),
          })
          .eq("id", turn.id)
          .eq("job_lease", turn.job_lease);
        if (deferred.error) throw Error("Could not defer task");
        return "deferred";
      }
      if (!guarded.ok) throw Error("Generation guard unavailable");
    }

    const saved = await db.rpc("apply_turn_memory", {
      p_id: turn.id,
      p_lease: turn.job_lease,
      p_result: result,
    });
    if (saved.error) throw Error("Could not apply memory");

    // Backward-compatible sync when DB is still on v1 apply_turn_memory:
    // ensures clean `summary` and proper `importance` (instead of default 1) take effect immediately.
    if (!turn.excluded && pref.data?.memory_enabled !== false && appliedFacts.length > 0) {
      await Promise.allSettled(
        appliedFacts.map((fact) =>
          db
            .from("memory_summaries")
            .update({
              summary: fact.resolvedSummary,
              importance: fact.resolvedImportance,
            })
            .eq("companion_id", turn.companion_id)
            .eq("memory_key", fact.key)
            .eq("source_message_id", turn.user_message_id),
        ),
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
      } catch {
        // Non-fatal: primary turn memory is already committed.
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
        const tzRow = await db
          .from("user_settings")
          .select("timezone")
          .eq("user_id", turn.user_id)
          .maybeSingle();
        const tz = tzRow.data?.timezone || "UTC";
        const turnDate = turn.created_at ? new Date(turn.created_at) : new Date();
        const { localDate, hour } = getLocalDateAndHour(turnDate, tz);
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
      } catch {
        // Non-fatal: works seamlessly if emotion_snapshots migration is not yet applied.
      }
    }

    // Async Knapp 10-stage relationship evaluation & cross-session Crash drift update (non-fatal).
    if (!turn.excluded && turn.allow_memory !== false && pref.data?.memory_enabled !== false && turnUserContent) {
      try {
        const sevenDaysAgoIso = new Date(Date.now() - 7 * 86_400_000).toISOString();
        const [compRes, tzRes, correctionsRes] = await Promise.all([
          db
            .from("companions")
            .select("id, relationship_stage, relationship_state, last_active_at")
            .eq("id", turn.companion_id)
            .maybeSingle(),
          db
            .from("user_settings")
            .select("timezone")
            .eq("user_id", turn.user_id)
            .maybeSingle(),
          db
            .from("memory_versions")
            .select("id", { count: "exact", head: true })
            .eq("companion_id", turn.companion_id)
            .gte("created_at", sevenDaysAgoIso),
        ]);

        if (!compRes.error && compRes.data) {
          const tz = tzRes.data?.timezone || "UTC";
          const turnDate = turn.created_at ? new Date(turn.created_at) : new Date();
          const { localDate } = getLocalDateAndHour(turnDate, tz);
          const currentState = resolveKnappRelationshipState(compRes.data, turnDate.toISOString());
          const pureFiller = isPureFillerMessage(turnUserContent);
          const daysSilent = daysSinceLastChat(compRes.data.last_active_at, turnDate, tz) ?? 0;

          let rubric = null;
          if (
            shouldRunKnappRubric({
              userMessage: turnUserContent,
              isPureFiller: pureFiller,
              evaluatedTurnsCount: currentState.evaluated_turns_count,
            })
          ) {
            rubric = await evaluateKnappRubricTurn({
              userMessage: turnUserContent,
              assistantMessage: turnAssistantContent,
              recentContext: turnRecentContext,
              currentStage: currentState.stage,
            }).catch(() => null);
          }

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
      } catch {
        // Non-fatal: works seamlessly even before knapp_relationship_v1 migration is applied.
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
    return "done";
  } catch {
    const failed = await db
      .from("chat_turns")
      .update({
        job_state: turn.attempts >= 5 ? "failed" : "pending",
        job_lease: null,
        next_attempt_at: new Date(
          Date.now() + Math.min(3600, 30 * 2 ** turn.attempts) * 1000,
        ).toISOString(),
      })
      .eq("id", turn.id)
      .eq("job_lease", turn.job_lease);
    if (failed.error) throw Error("Could not record retry");
    await recordProductEvent(db, turn.user_id, "memory_extract_failed", {
      companionId: turn.companion_id,
      details: { reason: "extraction_failed" },
    });
    return "failed";
  }
}
