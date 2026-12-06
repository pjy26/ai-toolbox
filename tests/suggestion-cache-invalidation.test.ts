import test from "node:test";
import assert from "node:assert/strict";
import {
  invalidateCompanionSuggestionCache,
  revokeSuggestionCache,
} from "../lib/suggestion-cache-invalidation";

const cache = {
  version: 1 as const,
  local_date: "2026-12-06",
  locale: "zh",
  entries: [{ kind: "ongoing", text: "旧文案" }],
  attempt_at: "2026-12-06T01:00:00.000Z",
  attempt_status: "succeeded" as const,
  claim_id: "original-claim",
};

test("memory edits clear old copy without resetting the daily model attempt", () => {
  const next = revokeSuggestionCache(cache, "replacement");
  assert.ok(next);
  assert.deepEqual(next.entries, []);
  assert.equal(next.local_date, cache.local_date);
  assert.equal(next.attempt_at, cache.attempt_at);
  assert.equal(next.attempt_status, "succeeded");
  assert.equal(next.claim_id, "replacement");
  assert.equal(revokeSuggestionCache(next, "unused"), null);
});

test("invalidating a pending claim cancels its writer and conservatively spends the attempt", () => {
  const now = new Date("2026-12-06T03:00:00.000Z");
  const next = revokeSuggestionCache({ ...cache, entries: [], attempt_status: "pending" }, "revoked", now);
  assert.deepEqual(next, {
    ...cache,
    entries: [],
    claim_id: "revoked",
    attempt_status: "failed",
    finished_at: now.toISOString(),
  });
});

test("malformed or legacy values never fabricate a generation budget", () => {
  assert.equal(revokeSuggestionCache(null, "new"), null);
  assert.equal(revokeSuggestionCache({ entries: cache.entries }, "new"), null);
  assert.equal(revokeSuggestionCache({ ...cache, attempt_at: undefined }, "new"), null);
});

function fakeAdmin(row: any, onUpdate?: (expected: string) => void) {
  const db = {
    value: row,
    from(table: string) {
      assert.equal(table, "companions");
      let value: any;
      let mode = "read";
      const filters: Array<[string, unknown]> = [];
      const builder: any = {
        select() { return builder; },
        update(next: any) { value = next; mode = "update"; return builder; },
        eq(key: string, expected: unknown) { filters.push([key, expected]); return builder; },
        is(key: string, expected: unknown) { filters.push([key, expected]); return builder; },
        async maybeSingle() {
          if (mode === "read") return { data: { suggested_openers: db.value.suggested_openers }, error: null };
          const expected = filters.find(([key]) => key === "suggested_openers")?.[1];
          onUpdate?.(String(expected));
          if (db.value.suggested_openers == null || JSON.stringify(db.value.suggested_openers) !== expected) {
            return { data: null, error: null };
          }
          db.value.suggested_openers = value.suggested_openers;
          return { data: { id: "companion" }, error: null };
        },
      };
      return builder;
    },
  };
  return db;
}

test("CAS cleanup prevents the canceled model writer from restoring old copy", async () => {
  const db = fakeAdmin({ suggested_openers: { ...cache, attempt_status: "pending" } });
  assert.equal(await invalidateCompanionSuggestionCache(db, "user", "companion"), true);
  assert.equal(db.value.suggested_openers.attempt_status, "failed");
  assert.notEqual(db.value.suggested_openers.claim_id, "original-claim");

  // The model adapter's completeClaim predicate no longer matches after revocation.
  const oldWriterMayFinish = db.value.suggested_openers.claim_id === "original-claim";
  assert.equal(oldWriterMayFinish, false);
});

test("CAS retries against a claim that finishes during memory cleanup", async () => {
  let raced = false;
  const db = fakeAdmin({ suggested_openers: { ...cache, attempt_status: "pending" } }, () => {
    if (raced) return;
    raced = true;
    db.value.suggested_openers = { ...cache, claim_id: "original-claim", attempt_status: "succeeded" };
  });
  assert.equal(await invalidateCompanionSuggestionCache(db, "user", "companion"), true);
  assert.equal(raced, true);
  assert.deepEqual(db.value.suggested_openers.entries, []);
  assert.equal(db.value.suggested_openers.attempt_at, cache.attempt_at);
  assert.equal(db.value.suggested_openers.attempt_status, "succeeded");
});
