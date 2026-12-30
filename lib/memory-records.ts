import { dedupeMemoryEntries, isExpiredTransientMemory, isUserScopedMemoryText } from "@/lib/memory-reliability";
import { classifyMemoryCategory, type MemoryCategoryId } from "@/lib/memory-categories";
import { isEphemeralMoodOrMetaFact } from "@/lib/memory-metabolism";

export const PROFILE_MEMORY_PREFIX = "profile_";

export type ConsoleMemoryRecord = {
  id: string;
  companion_id: string;
  summary: string;
  importance: number;
  source_session_id: string | null;
  memory_key?: string | null;
  profile_section?: string | null;
  category: MemoryCategoryId;
  revision?: number;
  provenance?: string;
  source_message_id?: string | null;
  is_pinned?: boolean;
  pinned_at?: string | null;
  effective_at?: string | null;
  event_date?: string | null;
  valid_until?: string | null;
  created_at: string;
  updated_at: string;
  expectedValue?: unknown;
  record_type: "summary" | "profile";
};

type ProfilePath = Array<string | number>;

function profileMemoryId(companionId: string, path: ProfilePath) {
  return `${PROFILE_MEMORY_PREFIX}${companionId}_${Buffer.from(JSON.stringify(path), "utf8").toString("base64url")}`;
}

export function parseProfileMemoryId(id: string): { companionId: string; path: ProfilePath } | null {
  if (!id.startsWith(PROFILE_MEMORY_PREFIX)) return null;
  const rest = id.slice(PROFILE_MEMORY_PREFIX.length);
  const separator = rest.indexOf("_");
  if (separator < 1) return null;
  const companionId = rest.slice(0, separator);
  try {
    const path = JSON.parse(Buffer.from(rest.slice(separator + 1), "base64url").toString("utf8"));
    if (!Array.isArray(path) || !path.length || !path.every((part) => typeof part === "string" || typeof part === "number")) return null;
    return { companionId, path };
  } catch {
    return null;
  }
}

function displayValue(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(displayValue).filter(Boolean).join("、");
  return "";
}

function flattenProfile(companionId: string, profile: Record<string, unknown>, timestamp: string): ConsoleMemoryRecord[] {
  const records: ConsoleMemoryRecord[] = [];
  const add = (path: ProfilePath, summary: string) => {
    const clean = summary.trim();
    if (!isUserScopedMemoryText(clean)) return;
    const section = typeof path[0] === "string" ? path[0] : null;
    const keyPart = typeof path[1] === "string" ? path[1] : null;
    const syntheticKey = section === "basic_info" && keyPart
      ? `background.${keyPart}`
      : section === "preferences" && keyPart
        ? `preference.${keyPart}`
        : null;
    records.push({
      expectedValue: path.reduce<any>((value, key) => value?.[key],profile),
      id: profileMemoryId(companionId, path),
      companion_id: companionId,
      summary: clean.slice(0, 4000),
      importance: 3,
      source_session_id: null,
      memory_key: syntheticKey,
      profile_section: section,
      category: classifyMemoryCategory({ summary: clean, memory_key: syntheticKey, profile_section: section }),
      created_at: timestamp,
      updated_at: timestamp,
      record_type: "profile",
    });
  };

  for (const section of ["basic_info", "preferences"]) {
    const value = profile[section];
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    for (const [key, item] of Object.entries(value)) {
      const detail = displayValue(item);
      if (detail) add([section, key], `${key}: ${detail}`);
    }
  }
  for (const section of ["key_facts", "ongoing_matters"]) {
    const value = profile[section];
    if (!Array.isArray(value)) continue;
    value.forEach((item, index) => add([section, index], displayValue(item)));
  }
  add(["personality_notes"], displayValue(profile.personality_notes));
  return records;
}

/** The console reads the same two factual sources used by chat: profile + summaries. */
export async function listMemoryRecords(
  supabase: any,
  companionIds: string[],
  now = new Date(),
  previewSize?: number,
  signal?: AbortSignal,
  options?: { recallIds?: () => Promise<string[] | null>; onRawPeople?: (companionId: string, people: unknown[]) => void },
): Promise<ConsoleMemoryRecord[]> {
  if (!companionIds.length) return [];
  const candidateLimit = previewSize ? Math.min(200, previewSize * 3) : 200;
  const timed = (query: any) => signal ? query.abortSignal(signal) : query;
  const prioritize = (query: any) => previewSize ? query : query.order("is_pinned", { ascending: false, nullsFirst: false });
  const loadPage = async (offset: number, ids?: string[]) => {
      const page = (query: any) => timed(ids ? query.in("id",ids).limit(candidateLimit)
        : offset ? query.range(offset,offset+candidateLimit-1) : query.limit(candidateLimit));
      const v7 = await page(prioritize(supabase
        .from("memory_summaries")
        .select("id, companion_id, summary, memory_key, importance, source_session_id, source_message_id, provenance, revision, is_pinned, pinned_at, effective_at, event_date, valid_until, memory_tier, lifecycle_state, created_at, updated_at")
        .in("companion_id", companionIds).in("lifecycle_state",["active"]))
        .order("effective_at", { ascending: false })
        .order("id"));
      if (!v7.error) return v7;
      if (v7.error.code === "42703" || v7.error.code === "PGRST204") {
        const rich = await page(prioritize(supabase
          .from("memory_summaries")
          .select("id, companion_id, summary, memory_key, importance, source_session_id, source_message_id, provenance, revision, is_pinned, pinned_at, effective_at, event_date, valid_until, created_at, updated_at")
          .in("companion_id", companionIds))
          .order("effective_at", { ascending: false })
          .order("id"));
        if (!rich.error) return rich;
        if (rich.error.code === "42703" || rich.error.code === "PGRST204") {
          const mid = await page(prioritize(supabase
            .from("memory_summaries")
            .select("id, companion_id, summary, memory_key, importance, source_session_id, source_message_id, provenance, revision, is_pinned, pinned_at, created_at, updated_at")
            .in("companion_id", companionIds))
            .order("updated_at", { ascending: false })
            .order("id"));
          if (!mid.error) return mid;
          if (mid.error.code === "42703" || mid.error.code === "PGRST204") {
            return page(supabase
              .from("memory_summaries")
              .select("id, companion_id, summary, memory_key, importance, source_session_id, source_message_id, provenance, revision, created_at, updated_at")
              .in("companion_id", companionIds)
              .order("updated_at", { ascending: false })
              .order("id"));
          }
          return mid;
        }
        return rich;
      }
      return v7;
  };
  const [summaryResult, profileResult] = await Promise.all([
    (async () => {
      const first = await loadPage(0);
      if (first.error || previewSize || first.data?.length !== candidateLimit) return first;
      const rows = first.data.slice();
      if (options?.recallIds) {
        const ids = await options.recallIds();
        if (ids) {
          const seen = new Set(rows.map((r:any) => r.id));
          const missing = [...new Set(ids)].filter(id => !seen.has(id));
          if (!missing.length) return first;
          const extra = await loadPage(0,missing);
          if (!extra.error) rows.push(...extra.data.filter((r:any) => missing.includes(r.id)));
          return {data:rows,error:null};
        }
      }
      // Full pagination for the console and databases before the search RPC.
      for (;;) {
        const next = await loadPage(rows.length);
        if (next.error) return options?.recallIds ? {data:rows,error:null} : next;
        rows.push(...next.data);
        if (next.data.length < candidateLimit) return {data:rows,error:null};
      }
    })(),
    timed(supabase
      .from("user_profiles")
      .select("companion_id, profile, updated_at")
      .in("companion_id", companionIds)),
  ]);
  if (summaryResult.error) throw new Error(summaryResult.error.message);
  if (profileResult.error) throw new Error(profileResult.error.message);

  const summaries = ((summaryResult.data || []) as any[])
    .filter((memory) =>
      (!memory.lifecycle_state || memory.lifecycle_state === "active") &&
      isUserScopedMemoryText(memory.summary) &&
      !isEphemeralMoodOrMetaFact(memory.summary),
    )
    .map((memory) => {
      const factAt =
        (typeof memory.effective_at === "string" && memory.effective_at) ||
        memory.created_at ||
        memory.updated_at;
      return {
        ...memory,
        memory_key: typeof memory.memory_key === "string" ? memory.memory_key : null,
        profile_section: null,
        is_pinned: Boolean(memory.is_pinned),
        pinned_at: typeof memory.pinned_at === "string" ? memory.pinned_at : null,
        effective_at: factAt,
        event_date: typeof memory.event_date === "string" ? memory.event_date : null,
        valid_until: typeof memory.valid_until === "string" ? memory.valid_until : null,
        // R8: Expose fact-time as the canonical display timestamp so pin/unpin never shifts display dates.
        updated_at: factAt,
        category: classifyMemoryCategory({ summary: memory.summary, memory_key: memory.memory_key }),
        record_type: "summary" as const,
      };
    });
  // R6: Display layer deduplicates exact/near repeats only, never hiding distinct/conflicting memories.
  // The chat path checks expiry and source permissions in eligibleWebNotes.
  // Keep both copies until then so an ineligible duplicate cannot hide a valid hit.
  const visibleSummaries = options?.recallIds ? summaries : dedupeMemoryEntries(
    summaries,
    (memory) => memory.summary,
    // Pinned core memories never expire from visibility.
    (memory) =>
      !memory.is_pinned &&
      isExpiredTransientMemory(memory.summary, memory.effective_at || memory.created_at || memory.updated_at, now, undefined, {
        eventDate: memory.event_date,
        validUntil: memory.valid_until,
      }),
    { keepConflicts: true },
  );
  const profileRecords = ((profileResult.data || []) as any[])
    .flatMap((row) => {
      const profileObj = row.profile && typeof row.profile === "object" ? row.profile : {};
      if (options?.onRawPeople && Array.isArray(profileObj.important_people)) {
        // Check provenance before normalization merges people with the same name.
        options.onRawPeople(row.companion_id,profileObj.important_people);
      }
      return flattenProfile(
        row.companion_id,
        profileObj,
        row.updated_at || row.created_at || now.toISOString(),
      );
    })
    .filter((record) =>
      isUserScopedMemoryText(record.summary) &&
      !isEphemeralMoodOrMetaFact(record.summary) &&
      !isExpiredTransientMemory(record.summary, record.updated_at, now),
    );

  // Put visibleSummaries first so newer consolidated memory_summaries take priority over stale legacy user_profiles rows.
  const combined = [...visibleSummaries, ...profileRecords];
  const records = (options?.recallIds ? combined : dedupeMemoryEntries(
    combined,
    (memory) => memory.summary,
    () => false,
    { keepConflicts: true },
  )).sort(
    (a, b) =>
      Date.parse(b.effective_at || b.updated_at || b.created_at) -
      Date.parse(a.effective_at || a.updated_at || a.created_at),
  );
  // Expired or duplicate candidates can hide older eligible summaries.
  const oldestCandidate = summaryResult.data?.at(-1)?.effective_at || summaryResult.data?.at(-1)?.updated_at;
  if (previewSize && summaryResult.data?.length === candidateLimit &&
      (records.length < previewSize || Date.parse(records[previewSize - 1].updated_at) <= Date.parse(oldestCandidate))) {
    return (await listMemoryRecords(supabase, companionIds, now)).slice(0, previewSize);
  }
  return previewSize ? records.slice(0, previewSize) : records;
}

/** Delete one flattened profile item without exposing general profile editing. */
export async function deleteProfileMemory(
  supabase: any,
  userId: string,
  id: string,
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const parsed = parseProfileMemoryId(id);
  if (!parsed) return { ok: false, status: 400, error: "档案记忆标识无效" };
  const { data: companion, error: companionError } = await supabase
    .from("companions")
    .select("id")
    .eq("id", parsed.companionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (companionError) return { ok: false, status: 500, error: "校验记忆归属失败" };
  if (!companion) return { ok: false, status: 404, error: "记忆不存在" };

  const { data: row, error: readError } = await supabase
    .from("user_profiles")
    .select("profile")
    .eq("companion_id", parsed.companionId)
    .maybeSingle();
  if (readError) return { ok: false, status: 500, error: "读取档案记忆失败" };
  if (!row?.profile || typeof row.profile !== "object") return { ok: false, status: 404, error: "记忆不存在" };

  const profile = JSON.parse(JSON.stringify(row.profile));
  let cursor: any = profile;
  for (let index = 0; index < parsed.path.length - 1; index += 1) {
    cursor = cursor?.[parsed.path[index]];
    if (cursor === undefined || cursor === null) return { ok: false, status: 404, error: "记忆不存在" };
  }
  const leaf = parsed.path[parsed.path.length - 1];
  if (Array.isArray(cursor) && typeof leaf === "number") {
    if (leaf < 0 || leaf >= cursor.length) return { ok: false, status: 404, error: "记忆不存在" };
    cursor.splice(leaf, 1);
  } else if (cursor && typeof cursor === "object" && typeof leaf === "string") {
    if (!(leaf in cursor)) return { ok: false, status: 404, error: "记忆不存在" };
    delete cursor[leaf];
  } else {
    return { ok: false, status: 400, error: "档案记忆路径无效" };
  }

  const { error: writeError } = await supabase
    .from("user_profiles")
    .update({ profile })
    .eq("companion_id", parsed.companionId);
  if (writeError) return { ok: false, status: 500, error: "删除档案记忆失败" };
  return { ok: true };
}
