import { createServerAdminClient } from "@/lib/supabase";
import { activeMembershipTier } from "@/lib/admin-membership";
import { DREAM_PROMPT_VERSION, generateDream, prepareDreamWriting, type DreamGenerationInput, type PastDreamHint } from "@/lib/dream";
import { readProjects } from "@/lib/amara-project-store";
import { craftForWriting } from "@/lib/amara-writing";
import { resolveKnappRelationshipState, type KnappRelationshipState } from "@/lib/knapp-relationship";
import { scanWaffoContent } from "@/lib/content-safety";
import { embedText } from "@/lib/embedding";
import {
  isConflictPressureOrAllegianceDemand,
  isEphemeralMoodOrMetaFact,
  isTransientVentingHyperbole,
} from "@/lib/memory-metabolism";
import { dedupeMemoryEntries, isExpiredTransientMemory, isUserScopedMemoryText } from "@/lib/memory-reliability";
import { listCompanionVoiceEntries, type VoiceMemoryItem } from "@/lib/companion-voice";
import {
  buildDayResidueDigest,
  hasSufficientDreamMaterial,
  selectDreamCompensation,
  selectDreamMemories,
  type DreamCandidateMemory,
} from "@/lib/dream-materials";
import {
  getDreamConsolidationWindow,
  isLocalNightlyWindow,
  normalizeTimeZone,
} from "@/lib/timezone";

const MAX_ATTEMPTS = 3;
const STALE_RUNNING_MS = 15 * 60 * 1000;
const SCAN_LIMIT = 100;
const PAID_PAGE_SIZE = 200;
const NIGHTLY_TIME_BUDGET_MS = 45_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type AdminClient = ReturnType<typeof createServerAdminClient>;

type CompanionRow = {
  id: string;
  user_id: string;
  relationship_type: string;
  gender?: string | null;
  companion_name: string | null;
  user_nickname: string | null;
  persona: string | null;
  relationship_stage: number | null;
  relationship_state?: KnappRelationshipState | null;
  emotion_state?: Record<string, any> | null;
};

type SettingsRow = {
  user_id: string;
  locale: string;
  timezone: string;
  dream_enabled: boolean;
  memory_enabled: boolean;
};

type NightlyJob = {
  id: string;
  status: "pending" | "running" | "succeeded" | "failed" | "skipped";
  attempts: number;
  started_at: string | null;
};

type Candidate = {
  companion: CompanionRow;
  settings: SettingsRow;
  localDate: string;
  range: { start: Date; end: Date };
};

export type NightlySummary = {
  scanned: number;
  due: number;
  succeeded: number;
  skipped: number;
  failed: number;
  already_processed: number;
};

function defaultSettings(userId: string): SettingsRow {
  return {
    user_id: userId,
    locale: "en",
    timezone: "UTC",
    dream_enabled: true,
    memory_enabled: true,
  };
}

export function filterVoiceDreamMemories(
  voiceEntries: readonly VoiceMemoryItem[],
  seenDreamMemIds: ReadonlySet<string>,
): DreamCandidateMemory[] {
  return voiceEntries
    .filter(
      (entry) =>
        entry.kind === "shared" &&
        entry.speaker === "user" &&
        UUID_RE.test(entry.id) &&
        !seenDreamMemIds.has(entry.id) &&
        isUserScopedMemoryText(entry.quote) &&
        !isEphemeralMoodOrMetaFact(entry.quote),
    )
    .map((entry) => ({
      id: entry.id,
      summary: entry.quote,
      created_at: entry.at,
      updated_at: entry.at,
      importance: 4,
    }));
}

async function finishJob(
  admin: AdminClient,
  jobId: string,
  status: "succeeded" | "failed" | "skipped",
  range: { start: Date; end: Date },
  error?: string,
) {
  const { error: updateError } = await admin
    .from("nightly_jobs")
    .update({
      status,
      range_start: range.start.toISOString(),
      range_end: range.end.toISOString(),
      last_error: error?.slice(0, 500) || null,
      finished_at: new Date().toISOString(),
    })
    .eq("id", jobId);
  if (updateError) console.error("[nightly] failed to finish job", updateError.message);
}

async function claimJob(admin: AdminClient, candidate: Candidate): Promise<NightlyJob | null | "done"> {
  const { companion, localDate } = candidate;
  const { error: insertError } = await admin.from("nightly_jobs").upsert(
    {
      companion_id: companion.id,
      job_type: "all",
      local_date: localDate,
      status: "pending",
    },
    { onConflict: "companion_id,job_type,local_date", ignoreDuplicates: true },
  );
  if (insertError) throw new Error(`Could not create nightly job: ${insertError.message}`);

  const { data: job, error } = await admin
    .from("nightly_jobs")
    .select("id, status, attempts, started_at")
    .eq("companion_id", companion.id)
    .eq("job_type", "all")
    .eq("local_date", localDate)
    .single<NightlyJob>();
  if (error || !job) throw new Error(`Could not read nightly job: ${error?.message || "missing"}`);

  if (job.status === "succeeded" || job.status === "skipped") return "done";
  if (job.attempts >= MAX_ATTEMPTS) return "done";
  if (
    job.status === "running" &&
    job.started_at &&
    Date.now() - Date.parse(job.started_at) < STALE_RUNNING_MS
  ) {
    return "done";
  }

  // Compare-and-swap prevents two schedulers from running the same pending or
  // stale job concurrently. The daily Dream unique index is the final backstop.
  const { data: claimed, error: claimError } = await admin
    .from("nightly_jobs")
    .update({
      status: "running",
      attempts: job.attempts + 1,
      started_at: new Date().toISOString(),
      finished_at: null,
      last_error: null,
    })
    .eq("id", job.id)
    .eq("status", job.status)
    .eq("attempts", job.attempts)
    .select("id, status, attempts, started_at")
    .maybeSingle<NightlyJob>();
  if (claimError) throw new Error(`Could not claim nightly job: ${claimError.message}`);
  return claimed || "done";
}

async function generateForCandidate(
  admin: AdminClient,
  candidate: Candidate,
  now: Date,
): Promise<"succeeded" | "skipped"> {
  const { companion, settings, localDate, range } = candidate;
  const timezone = normalizeTimeZone(settings.timezone);

  const job = await claimJob(admin, candidate);
  if (job === "done" || !job) return "skipped";

  try {
    const { data: existing, error: existingError } = await admin
      .from("dream_entries")
      .select("id")
      .eq("companion_id", companion.id)
      .eq("local_date", localDate)
      .in("status", ["draft", "published"])
      .maybeSingle();
    if (existingError) throw new Error(`Could not check existing Dream: ${existingError.message}`);
    if (existing) {
      await finishJob(admin, job.id, "succeeded", range);
      return "succeeded";
    }

    const { data: rawMessages, error: messagesError } = await admin
      .from("memory_eligible_messages")
      .select("id, role, content, created_at, companion_id, user_id")
      .eq("companion_id", companion.id)
      .eq("user_id", companion.user_id)
      .gte("created_at", range.start.toISOString())
      .lt("created_at", range.end.toISOString())
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(80);
    if (messagesError) throw new Error(`Could not read daily messages: ${messagesError.message}`);

    // Read the newest 80 rows, then restore chronology before selecting the
    // final model window. Ascending + LIMIT used to discard the latest day.
    const messages = (rawMessages || [])
      .filter(
        (message) =>
          (message.role === "user" || message.role === "assistant") &&
          typeof message.content === "string" &&
          message.content.trim().length > 0,
      )
      .reverse()
      .slice(-60) as Array<{
        id: string;
        role: "user" | "assistant";
        content: string;
        created_at: string;
      }>;

    // Require at least one user message before pulling secondary dream materials.
    if (!messages.some((message) => message.role === "user")) {
      await finishJob(admin, job.id, "skipped", range);
      return "skipped";
    }

    const memoriesPromise = settings.memory_enabled
      ? (async () => {
          const loadPair = async (rich: boolean) => {
            if (rich) {
              return Promise.all([
                admin
                  .from("memory_summaries")
                  .select("id, summary, memory_key, importance, updated_at, created_at, lifecycle_state, effective_at, event_date, valid_until, embedding")
                  .eq("companion_id", companion.id)
                  .order("created_at", { ascending: false })
                  .limit(60),
                admin
                  .from("memory_summaries")
                  .select("id, summary, memory_key, importance, updated_at, created_at, lifecycle_state, effective_at, event_date, valid_until, embedding")
                  .eq("companion_id", companion.id)
                  .order("created_at", { ascending: true })
                  .limit(45),
              ]);
            }
            return Promise.all([
              admin
                .from("memory_summaries")
                .select("id, summary, memory_key, importance, updated_at, created_at, embedding")
                .eq("companion_id", companion.id)
                .order("created_at", { ascending: false })
                .limit(60),
              admin
                .from("memory_summaries")
                .select("id, summary, memory_key, importance, updated_at, created_at, embedding")
                .eq("companion_id", companion.id)
                .order("created_at", { ascending: true })
                .limit(45),
            ]);
          };
          let [recentRes, olderRes] = await loadPair(true);
          if (recentRes.error && (recentRes.error.code === "42703" || recentRes.error.code === "PGRST204")) {
            [recentRes, olderRes] = await loadPair(false);
          }
          if (recentRes.error) return recentRes;
          const byId = new Map<string, DreamCandidateMemory>();
          for (const row of [...(recentRes.data || []), ...(olderRes.error ? [] : olderRes.data || [])] as Array<
            DreamCandidateMemory & {
              lifecycle_state?: string | null;
              effective_at?: string | null;
              event_date?: string | null;
              valid_until?: string | null;
            }
          >) {
            if (!row?.id || byId.has(row.id)) continue;
            if (row.lifecycle_state && row.lifecycle_state !== "active") continue;
            if (
              !isUserScopedMemoryText(row.summary) ||
              isEphemeralMoodOrMetaFact(row.summary) ||
              isExpiredTransientMemory(row.summary, row.effective_at || row.created_at || row.updated_at, now, undefined, {
                eventDate: row.event_date,
                validUntil: row.valid_until,
              })
            ) {
              continue;
            }
            byId.set(row.id, row);
          }
          return { data: Array.from(byId.values()), error: null };
        })()
      : Promise.resolve({ data: [], error: null });
    const voiceMemoriesPromise = settings.memory_enabled
      ? listCompanionVoiceEntries(admin, {
          userId: companion.user_id,
          companionId: companion.id,
          limit: 80,
        }).catch((): VoiceMemoryItem[] => [])
      : Promise.resolve<VoiceMemoryItem[]>([]);
    const eventsPromise = admin
      .from("relationship_events")
      .select("id, description, occurred_at, created_at")
      .eq("companion_id", companion.id)
      .order("occurred_at", { ascending: false })
      .limit(8);
    const pastDreamsPromise = (async () => {
      const rich = await admin
        .from("dream_entries")
        .select("title, content, emotional_theme, key_symbols, local_date, source_memory_ids, source_message_ids")
        .eq("companion_id", companion.id)
        .eq("status", "published")
        .order("local_date", { ascending: false })
        .limit(4);
      if (!rich.error) return rich;
      if (rich.error.code === "42703" || rich.error.code === "PGRST204") {
        return admin
          .from("dream_entries")
          .select("title, content, emotional_theme, local_date, source_memory_ids, source_message_ids")
          .eq("companion_id", companion.id)
          .eq("status", "published")
          .order("local_date", { ascending: false })
          .limit(4);
      }
      return rich;
    })();

    const [memoriesResult, voiceEntries, eventsResult, pastDreamsResult] = await Promise.all([
      memoriesPromise,
      voiceMemoriesPromise,
      eventsPromise,
      pastDreamsPromise,
    ]);
    if (memoriesResult.error) throw new Error(`Could not read memories: ${memoriesResult.error.message}`);
    if (eventsResult.error) throw new Error(`Could not read events: ${eventsResult.error.message}`);

    const eventsRaw = (eventsResult.data || []) as Array<{
      id: string;
      description: string;
      occurred_at?: string | null;
      created_at?: string | null;
    }>;
    const cycleEventsCount = eventsRaw.filter((ev) => {
      const ts = Date.parse(ev.occurred_at || ev.created_at || "");
      return Number.isFinite(ts) && ts >= range.start.getTime() && ts < range.end.getTime();
    }).length;

    // Substance gate: skip thin 1-word pings ("早安", "在吗") so Dreams stay meaningful.
    if (!hasSufficientDreamMaterial(messages, cycleEventsCount)) {
      await finishJob(admin, job.id, "skipped", range);
      return "skipped";
    }

    const pastDreamsRows = (!pastDreamsResult.error && Array.isArray(pastDreamsResult.data)
      ? pastDreamsResult.data
      : []) as Array<{
        title: string | null;
        content?: string | null;
        emotional_theme: string | null;
        key_symbols?: string[] | null;
        local_date: string;
        source_memory_ids?: string[] | null;
        source_message_ids?: string[] | null;
      }>;

    const recentDreams: PastDreamHint[] = pastDreamsRows.map((d) => ({
      title: d.title || null,
      source_message_ids: d.source_message_ids,
      emotional_theme: d.emotional_theme || null,
      local_date: d.local_date,
      content_excerpt: typeof d.content === "string" ? d.content.trim().slice(0, 400) : null,
      key_symbols: Array.isArray(d.key_symbols) ? d.key_symbols.slice(0, 3) : null,
    }));
    const recentlyUsedMemoryIds = new Set<string>(
      pastDreamsRows.flatMap((d) => (Array.isArray(d.source_memory_ids) ? d.source_memory_ids : [])),
    );

    const summaryMemories = (memoriesResult.data || []) as DreamCandidateMemory[];
    const seenDreamMemIds = new Set(summaryMemories.map((m) => m.id));
    const voiceDreamMemories = filterVoiceDreamMemories(voiceEntries, seenDreamMemIds);
    const candidateMemories = dedupeMemoryEntries(
      [...summaryMemories, ...voiceDreamMemories],
      (m) => m.summary || "",
    );
    const digestMessages = messages.filter(
      (m) => m.role !== "user" || (!isTransientVentingHyperbole(m.content) && !isConflictPressureOrAllegianceDemand(m.content)),
    );
    const digest = buildDayResidueDigest(digestMessages.length > 0 ? digestMessages : messages);
    const dayResidueEmbedding =
      settings.memory_enabled && candidateMemories.length > 0 && digest
        ? await embedText(digest, 2500).catch(() => null)
        : null;

    const dreamMaterials = selectDreamMemories({
      candidates: candidateMemories,
      dayResidueEmbedding,
      recentlyUsedMemoryIds,
      now,
    });

    const memories = dreamMaterials.selected.map((m) => ({
      id: m.id,
      text: m.text,
      role: m.role,
      ageDays: m.ageDays,
    }));
    const events = eventsRaw
      .filter(
        (event) =>
          !isTransientVentingHyperbole(event.description) &&
          !isConflictPressureOrAllegianceDemand(event.description),
      )
      .slice(0, 5)
      .map((event) => ({
        id: event.id,
        text: event.description,
      }));
    const compensation = selectDreamCompensation(messages, companion.emotion_state);

    const request: DreamGenerationInput = {
      craft: craftForWriting(await readProjects(admin),now.getTime()),
      companionName: companion.companion_name || "Amavey",
      companionGender: companion.gender || null,
      userNickname: companion.user_nickname,
      persona: companion.persona || "gentle",
      relationshipType: companion.relationship_type,
      relationshipStage: companion.relationship_stage || 5,
      relationshipState: companion.relationship_state ? resolveKnappRelationshipState(companion) : null,
      localDate,
      timezone,
      locale: settings.locale || "en",
      messages,
      memories,
      events,
      compensation,
      dayResidueMemories: dreamMaterials.dayResidue,
      dreamLagMemories: dreamMaterials.dreamLag,
      weakAssociationMemories: dreamMaterials.weakAssociations,
      recentDreams,
    };
    if (!prepareDreamWriting(request)) {
      await finishJob(admin,job.id,"skipped",range);
      return "skipped";
    }
    const {dream,model} = await generateDream(request);

    const dreamText = [
      dream.title,
      dream.content,
      dream.emotional_theme,
      dream.next_day_hook,
      dream.core_emotion,
      dream.subconscious_shift,
    ].filter(Boolean).join("\n");
    const locale = settings.locale.toLowerCase().startsWith("zh") ? "zh" : "en";
    if (!await scanWaffoContent(dreamText, locale, "dream")) {
      throw new Error("Dream did not pass content safety review");
    }

    const baseRecord = {
      companion_id: companion.id,
      local_date: localDate,
      timezone,
      title: dream.title,
      content: dream.content,
      emotional_theme: dream.emotional_theme,
      next_day_hook: dream.next_day_hook,
      source_message_ids: dream.source_message_ids,
      source_memory_ids: dream.source_memory_ids,
      source_event_ids: dream.source_event_ids,
      model,
      prompt_version: DREAM_PROMPT_VERSION,
      status: "published" as const,
      generated_at: now.toISOString(),
    };

    const fullRecord = {
      ...baseRecord,
      core_emotion: dream.core_emotion ?? null,
      key_symbols: dream.key_symbols ?? [],
      subconscious_shift: dream.subconscious_shift ?? null,
    };

    let { error: dreamInsertError } = await admin.from("dream_entries").insert(fullRecord);

    // Graceful zero-downtime fallback if dream_cognitive_layer.sql has not been applied yet.
    if (dreamInsertError && (dreamInsertError.code === "42703" || dreamInsertError.code === "PGRST204")) {
      const retry = await admin.from("dream_entries").insert(baseRecord);
      dreamInsertError = retry.error;
    }

    if (dreamInsertError) {
      if (dreamInsertError.code === "23505") {
        await finishJob(admin, job.id, "succeeded", range);
        return "succeeded";
      }
      throw new Error(`Could not save Dream: ${dreamInsertError.message}`);
    }

    await finishJob(admin, job.id, "succeeded", range);
    return "succeeded";
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown nightly generation error";
    await finishJob(admin, job.id, "failed", range, message);
    throw error;
  }
}

export async function runNightlyJobs(
  now = new Date(),
  options?: { missedSince?: Date | null; timeBudgetMs?: number },
): Promise<NightlySummary> {
  const admin = createServerAdminClient();
  const startedAt = Date.now();
  const timeBudgetMs = Math.max(5_000, options?.timeBudgetMs ?? NIGHTLY_TIME_BUDGET_MS);
  const summary: NightlySummary = {
    scanned: 0,
    due: 0,
    succeeded: 0,
    skipped: 0,
    failed: 0,
    already_processed: 0,
  };

  // R12: Query ONLY paid + dream-enabled companions directly in SQL (paginated) so free accounts
  // can never crowd paid users out of the scan window. Fall back gracefully if v5 RPC isn't installed.
  const candidates: Candidate[] = [];
  let offset = 0;
  let usedPaidRpc = typeof (admin as any)?.rpc === "function";
  while (usedPaidRpc && Date.now() - startedAt < timeBudgetMs / 2) {
    const page = await admin
      .rpc("list_nightly_dream_candidates", { p_limit: PAID_PAGE_SIZE, p_offset: offset })
      .then((res: any) => res, () => ({ data: null, error: { code: "42883", message: "missing" } }));
    if (page.error) {
      if (offset === 0) usedPaidRpc = false;
      break;
    }
    const pageRows = (page.data || []) as Array<CompanionRow & {
      locale: string;
      timezone: string;
      dream_enabled: boolean;
      memory_enabled: boolean;
    }>;
    summary.scanned += pageRows.length;
    for (const row of pageRows) {
      const timezone = normalizeTimeZone(row.timezone);
      const inWindow = isLocalNightlyWindow(now, timezone);
      const shouldBackfill = Boolean(options?.missedSince && options.missedSince.getTime() < now.getTime());
      if (!inWindow && !shouldBackfill) continue;
      const window = getDreamConsolidationWindow(now, timezone);
      candidates.push({
        companion: row,
        settings: {
          user_id: row.user_id,
          locale: row.locale || "en",
          timezone,
          dream_enabled: row.dream_enabled !== false,
          memory_enabled: row.memory_enabled !== false,
        },
        localDate: window.localDate,
        range: { start: window.start, end: window.end },
      });
    }
    if (pageRows.length < PAID_PAGE_SIZE) break;
    offset += PAID_PAGE_SIZE;
  }

  if (!usedPaidRpc) {
    const richCompanions = await admin
      .from("companions")
      .select("id, user_id, relationship_type, gender, companion_name, user_nickname, persona, relationship_stage, relationship_state, emotion_state")
      .order("last_active_at", { ascending: false })
      .limit(SCAN_LIMIT);
    const { data: companions, error: companionsError } =
      richCompanions.error && (richCompanions.error.code === "42703" || richCompanions.error.code === "PGRST204")
        ? await admin
            .from("companions")
            .select("id, user_id, relationship_type, gender, companion_name, user_nickname, persona, relationship_stage, emotion_state")
            .order("last_active_at", { ascending: false })
            .limit(SCAN_LIMIT)
        : richCompanions;
    if (companionsError) throw new Error(`Could not scan companions: ${companionsError.message}`);

    const rows = (companions || []) as CompanionRow[];
    summary.scanned = rows.length;
    if (rows.length === 0) return summary;

    const { data: settingsRows, error: settingsError } = await admin
      .from("user_settings")
      .select("user_id, locale, timezone, dream_enabled, memory_enabled")
      .in("user_id", rows.map((row) => row.user_id));
    if (settingsError) throw new Error(`Could not read user settings: ${settingsError.message}`);

    const { data: membershipRows, error: membershipError } = await admin
      .from("profiles")
      .select("id, membership_type, membership_expires_at, manual_membership_type, manual_membership_expires_at")
      .in("id", rows.map((row) => row.user_id));
    if (membershipError) throw new Error(`Could not read memberships: ${membershipError.message}`);

    const settingsByUser = new Map((settingsRows || []).map((settings) => [settings.user_id, settings]));
    const membershipByUser = new Map((membershipRows || []).map((membership) => [membership.id, membership]));
    for (const companion of rows) {
      const settings = settingsByUser.get(companion.user_id) || defaultSettings(companion.user_id);
      if (activeMembershipTier(membershipByUser.get(companion.user_id), now) === "free") continue;
      if (!settings.dream_enabled) continue;
      const timezone = normalizeTimeZone(settings.timezone);
      const inWindow = isLocalNightlyWindow(now, timezone);
      const shouldBackfill = Boolean(options?.missedSince && options.missedSince.getTime() < now.getTime());
      if (!inWindow && !shouldBackfill) continue;
      const window = getDreamConsolidationWindow(now, timezone);
      candidates.push({
        companion,
        settings: { ...settings, timezone },
        localDate: window.localDate,
        range: { start: window.start, end: window.end },
      });
    }
  }
  summary.due = candidates.length;

  for (const candidate of candidates) {
    if (Date.now() - startedAt >= timeBudgetMs) break;
    try {
      const before = await admin
        .from("nightly_jobs")
        .select("status")
        .eq("companion_id", candidate.companion.id)
        .eq("job_type", "all")
        .eq("local_date", candidate.localDate)
        .maybeSingle();
      const result = await generateForCandidate(admin, candidate, now);
      if (result === "succeeded") summary.succeeded += 1;
      else if (before.data?.status === "succeeded" || before.data?.status === "skipped") {
        summary.already_processed += 1;
      } else summary.skipped += 1;
    } catch (error) {
      summary.failed += 1;
      console.error(
        "[nightly] companion generation failed",
        candidate.companion.id,
        error instanceof Error ? error.message : "unknown error",
      );
    }
  }

  return summary;
}
