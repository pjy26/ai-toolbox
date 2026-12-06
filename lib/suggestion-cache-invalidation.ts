type SuggestionCacheRecord = Record<string, unknown> & {
  version: 1;
  local_date: string;
  entries: unknown[];
  attempt_at: string;
  attempt_status: "pending" | "succeeded" | "failed";
  claim_id: string;
};

function currentCache(value: unknown): SuggestionCacheRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const state = value as Record<string, unknown>;
  if (state.version !== 1 || typeof state.local_date !== "string" ||
      !Array.isArray(state.entries) || typeof state.attempt_at !== "string" ||
      !["pending", "succeeded", "failed"].includes(String(state.attempt_status)) ||
      typeof state.claim_id !== "string") return null;
  return state as SuggestionCacheRecord;
}

/** Revoke old copy and its writer without reopening today's paid generation budget. */
export function revokeSuggestionCache(
  raw: unknown,
  claimId: string,
  now = new Date(),
): SuggestionCacheRecord | null {
  const state = currentCache(raw);
  if (!state || (!state.entries.length && state.attempt_status !== "pending")) return null;
  return {
    ...state,
    entries: [],
    claim_id: claimId,
    attempt_status: state.attempt_status === "pending" ? "failed" : state.attempt_status,
    ...(state.attempt_status === "pending" ? { finished_at: now.toISOString() } : {}),
  };
}

/**
 * Best-effort CAS cleanup after a trusted memory/people write. A source change must
 * never fail the original write. If a model claim finishes concurrently, re-read and
 * revoke that version too; its old claim_id can no longer overwrite this cleanup.
 */
export async function invalidateCompanionSuggestionCache(
  admin: any,
  userId: string,
  companionId: string,
): Promise<boolean> {
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const { data, error } = await admin.from("companions")
        .select("suggested_openers")
        .eq("id", companionId)
        .eq("user_id", userId)
        .maybeSingle();
      if (error || !data) return false;
      const next = revokeSuggestionCache(data.suggested_openers, crypto.randomUUID());
      if (!next) return true;
      const expected = data.suggested_openers;
      let query = admin.from("companions")
        .update({ suggested_openers: next })
        .eq("id", companionId)
        .eq("user_id", userId);
      query = expected == null
        ? query.is("suggested_openers", null)
        : query.eq("suggested_openers", JSON.stringify(expected));
      const { data: updated, error: updateError } = await query.select("id").maybeSingle();
      if (!updateError && updated) return true;
    }
  } catch {
    // A pre-migration column or storage failure leaves request-time fingerprint checks intact.
  }
  return false;
}
