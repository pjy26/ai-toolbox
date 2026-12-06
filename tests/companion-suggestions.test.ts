import test from "node:test";
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import {
  CompanionSuggestionsNotFoundError,
  buildSuggestionCandidates,
  createSupabaseSuggestionsStore,
  getCompanionSuggestions,
  parseSuggestionModelOutput,
  rewriteSuggestionsWithModel,
  type CompanionSuggestionsDependencies,
  type CompanionSuggestionsStore,
  type DreamSuggestionRow,
  type LetterSuggestionRow,
  type MemorySuggestionData,
  type SuggestionCandidate,
  type SuggestionLocale,
} from "../lib/companion-suggestions";
import type { MembershipTier } from "../lib/membership-plans";
import type { ConsoleMemoryRecord } from "../lib/memory-records";

const USER = "user-owner";
const COMPANION = "companion-1";
const NOW = new Date("2026-12-06T10:00:00.000Z");
let claimSequence = 0;

function clone<T>(value: T): T {
  return value === undefined ? value : structuredClone(value);
}

class MemoryStore implements CompanionSuggestionsStore {
  state: any = null;
  cacheAvailable = true;
  tier: MembershipTier = "plus";
  dreams: DreamSuggestionRow[] = [];
  letters: LetterSuggestionRow[] = [];
  memory: MemorySuggestionData = { records: [], profile: {} };
  memoryEnabled = true;
  memoryPreferenceError = false;
  memoryReadError = false;
  dreamReadError = false;
  letterReadError = false;
  calls = {
    companion: 0,
    preference: 0,
    dreams: 0,
    letters: 0,
    memory: 0,
    cas: 0,
    complete: 0,
  };

  async loadCompanion(userId: string, companionId: string) {
    this.calls.companion += 1;
    if (userId !== USER || companionId !== COMPANION) return null;
    return {
      id: COMPANION,
      user_id: USER,
      suggested_openers: clone(this.state),
      cacheAvailable: this.cacheAvailable,
    };
  }

  async isMemoryEnabled() {
    this.calls.preference += 1;
    if (this.memoryPreferenceError) throw new Error("offline");
    return this.memoryEnabled;
  }

  async listDreams() {
    this.calls.dreams += 1;
    if (this.dreamReadError) throw new Error("offline");
    return clone(this.dreams);
  }

  async loadMemoryData() {
    this.calls.memory += 1;
    if (this.memoryReadError) throw new Error("offline");
    return clone(this.memory);
  }

  async listLetters() {
    this.calls.letters += 1;
    if (this.letterReadError) throw new Error("offline");
    return clone(this.letters);
  }

  async compareAndSwap(userId: string, companionId: string, expected: unknown, next: any) {
    this.calls.cas += 1;
    if (!this.cacheAvailable || userId !== USER || companionId !== COMPANION) return false;
    const matches = expected == null ? this.state == null : isDeepStrictEqual(this.state, expected);
    if (!matches) return false;
    // No await before this write: the in-memory adapter has the same atomic compare/update boundary.
    this.state = clone(next);
    return true;
  }

  async completeClaim(userId: string, companionId: string, claimId: string, next: any) {
    this.calls.complete += 1;
    if (userId !== USER || companionId !== COMPANION || this.state?.claim_id !== claimId) return false;
    this.state = clone(next);
    return true;
  }
}

type DependencyOverrides = {
  rewrite?: CompanionSuggestionsDependencies["rewrite"];
  scanOutput?: CompanionSuggestionsDependencies["scanOutput"];
  guard?: CompanionSuggestionsDependencies["guard"];
};

function dependencies(store: MemoryStore, overrides: DependencyOverrides = {}): CompanionSuggestionsDependencies {
  return {
    store,
    getMembershipTier: async () => store.tier,
    guard: overrides.guard || (<T>(run: () => Promise<T>) => run()),
    rewrite: overrides.rewrite || (async (candidates, locale) => new Map(candidates.map((_, index) => [
      String(index + 1),
      locale === "zh" ? `这是第${index + 1}条模型改写。` : `Model rewrite ${index + 1}.`,
    ]))),
    scanOutput: overrides.scanOutput || (async () => true),
    claimId: () => `claim-${++claimSequence}`,
  };
}

function request(
  store: MemoryStore,
  deps: CompanionSuggestionsDependencies,
  options: { locale?: SuggestionLocale; now?: Date; userId?: string } = {},
) {
  return getCompanionSuggestions({
    userId: options.userId || USER,
    companionId: COMPANION,
    locale: options.locale || "zh",
    timezone: "Asia/Shanghai",
    now: options.now || NOW,
  }, deps);
}

function dream(id = "dream-1", overrides: Partial<DreamSuggestionRow> = {}): DreamSuggestionRow {
  return {
    id,
    companion_id: COMPANION,
    status: "published",
    local_date: "2026-12-05",
    title: "海边的一扇门",
    next_day_hook: "那扇门后来打开了",
    emotional_theme: "curiosity",
    generated_at: "2026-12-06T01:00:00.000Z",
    created_at: "2026-12-06T01:00:00.000Z",
    ...overrides,
  };
}

function letter(id = "letter-1", overrides: Partial<LetterSuggestionRow> = {}): LetterSuggestionRow {
  return {
    id,
    user_id: USER,
    companion_id: COMPANION,
    title: "给今天的你",
    status: "published",
    read_at: null,
    generated_at: "2026-12-06T02:00:00.000Z",
    created_at: "2026-12-06T02:00:00.000Z",
    ...overrides,
  };
}

function ongoing(id: string, summary: string, recordType: "summary" | "profile" = "summary"): ConsoleMemoryRecord {
  return {
    id,
    companion_id: COMPANION,
    summary,
    importance: 3,
    source_session_id: null,
    category: "ongoing",
    profile_section: recordType === "profile" ? "ongoing_matters" : null,
    created_at: "2026-12-05T00:00:00.000Z",
    updated_at: id.endsWith("2") ? "2026-12-05T02:00:00.000Z" : "2026-12-05T01:00:00.000Z",
    record_type: recordType,
  };
}

function englishCandidate(): SuggestionCandidate {
  return buildSuggestionCandidates({
    userId: USER,
    companionId: COMPANION,
    tier: "plus",
    timezone: "Asia/Shanghai",
    now: NOW,
    dreams: [dream()],
    memory: { records: [], profile: {} },
    letters: [],
  })[0];
}

test("source priority, three-item contract, and localized generic fallback", async () => {
  const store = new MemoryStore();
  store.cacheAvailable = false;
  store.dreams = [dream()];
  store.memory = {
    records: [ongoing("memory-1", "准备期末答辩"), ongoing("memory-2", "学习骑车")],
    profile: { important_people: [{ name: "小林" }] },
  };
  store.letters = [letter()];
  const result = await request(store, dependencies(store));
  assert.equal(result.suggestions.length, 3);
  assert.equal(result.suggestions[0].dream_id, "dream-1");
  assert.match(result.suggestions[1].text, /学习骑车/);
  assert.match(result.suggestions[2].text, /准备期末答辩/);
  assert.ok(!result.suggestions.some((item) => item.letter_id));
  assert.ok(!result.suggestions.some((item) => item.text.includes("小林")));

  for (const locale of ["zh", "en"] as const) {
    const empty = new MemoryStore();
    empty.tier = "free";
    const fallback = await request(empty, dependencies(empty), { locale });
    assert.equal(fallback.suggestions.length, 3);
    assert.equal(new Set(fallback.suggestions.map((item) => item.id)).size, 3);
    assert.ok(fallback.suggestions.every((item) => item.id.startsWith(`generic_${locale}_`)));
    assert.equal(fallback.suggestions.some((item) => /[\u4e00-\u9fff]/.test(item.text)), locale === "zh");
  }
});

test("ongoing prefers memory_summaries, falls back to profile, and Free gets only the first person", async () => {
  const modern = new MemoryStore();
  modern.cacheAvailable = false;
  modern.memory = {
    records: [ongoing("new-summary", "新版摘要里的事情")],
    profile: { ongoing_matters: ["旧档案里的事情"] },
  };
  const modernResult = await request(modern, dependencies(modern));
  assert.match(modernResult.suggestions[0].text, /新版摘要/);
  assert.ok(!modernResult.suggestions.some((item) => item.text.includes("旧档案")));

  const legacy = new MemoryStore();
  legacy.cacheAvailable = false;
  legacy.memory = { records: [ongoing("profile_ongoing", "旧档案里的事情", "profile")], profile: {} };
  const legacyResult = await request(legacy, dependencies(legacy));
  assert.match(legacyResult.suggestions[0].text, /旧档案/);

  const free = new MemoryStore();
  free.cacheAvailable = false;
  free.tier = "free";
  free.memory = {
    records: [],
    profile: { important_people: [{ name: "Alice" }, { name: "Bob" }] },
  };
  const freeResult = await request(free, dependencies(free), { locale: "en" });
  assert.match(freeResult.suggestions[0].text, /Alice/);
  assert.ok(!freeResult.suggestions.some((item) => item.text.includes("Bob")));
});

test("disabled or unreadable memory never queries memory, never calls the model, and removes cached copy only", async () => {
  const store = new MemoryStore();
  store.dreams = [dream()];
  store.letters = [letter()];
  store.memory.records = [ongoing("memory-1", "准备期末答辩")];
  let modelCalls = 0;
  const deps = dependencies(store, {
    rewrite: async (candidates) => {
      modelCalls += 1;
      return new Map(candidates.map((_, index) => [String(index + 1), `模型改写${index + 1}。`]));
    },
  });
  const personalized = await request(store, deps);
  assert.ok(personalized.suggestions.some((item) => item.text.includes("模型改写")));
  assert.equal(store.state.attempt_status, "succeeded");
  const memoryReads = store.calls.memory;

  store.memoryEnabled = false;
  const disabled = await request(store, deps);
  assert.equal(modelCalls, 1);
  assert.equal(store.calls.memory, memoryReads);
  assert.ok(!disabled.suggestions.some((item) => item.text.includes("模型改写")));
  assert.equal(store.state.entries.length, 0);
  assert.equal(store.state.attempt_status, "succeeded");
  assert.equal(store.state.attempt_at, NOW.toISOString());

  for (const failure of ["preference", "memory"] as const) {
    const offline = new MemoryStore();
    offline.dreams = [dream()];
    offline.memory.records = [ongoing("memory-1", "不应被采用")];
    if (failure === "preference") offline.memoryPreferenceError = true;
    else offline.memoryReadError = true;
    let calls = 0;
    const offlineDeps = dependencies(offline, { rewrite: async () => { calls += 1; throw new Error("must not run"); } });
    const result = await request(offline, offlineDeps);
    assert.equal(calls, 0);
    assert.equal(offline.calls.memory, failure === "preference" ? 0 : 1);
    assert.ok(!result.suggestions.some((item) => item.text.includes("不应被采用")));
  }
});

test("Free cannot receive Dream/Letter references or old paid cache, even after a downgrade", async () => {
  const store = new MemoryStore();
  store.dreams = [dream()];
  store.letters = [letter()];
  const deps = dependencies(store);
  const paid = await request(store, deps);
  assert.ok(paid.suggestions.some((item) => item.dream_id || item.letter_id));
  const dreamReads = store.calls.dreams;
  const letterReads = store.calls.letters;

  store.tier = "free";
  const downgraded = await request(store, deps);
  assert.equal(store.calls.dreams, dreamReads);
  assert.equal(store.calls.letters, letterReads);
  assert.ok(downgraded.suggestions.every((item) => !item.dream_id && !item.letter_id));
  assert.ok(downgraded.suggestions.every((item) => item.id.startsWith("generic_zh_")));
  assert.equal(store.state.entries.length, 0);
  assert.equal(store.state.attempt_status, "succeeded");
});

test("letter eligibility applies published, owner, unread and time-lock checks", async () => {
  const locked = new MemoryStore();
  locked.cacheAvailable = false;
  locked.letters = [letter("future", { unlock_at: "2026-12-07T00:00:00.000Z" })];
  const lockedResult = await request(locked, dependencies(locked));
  assert.ok(lockedResult.suggestions.every((item) => !item.letter_id));

  const delivered = new MemoryStore();
  delivered.cacheAvailable = false;
  delivered.letters = [
    letter("delivered", { unlock_at: "2026-12-05T00:00:00.000Z" }),
    letter("read", { read_at: "2026-12-06T03:00:00.000Z" }),
    letter("draft", { status: "draft" }),
    letter("other-user", { user_id: "someone-else" }),
    letter("open-when", { letter_kind: "open_when" }),
  ];
  const deliveredResult = await request(delivered, dependencies(delivered));
  assert.equal(deliveredResult.suggestions.filter((item) => item.letter_id).length, 1);
  assert.equal(deliveredResult.suggestions[0].letter_id, "delivered");
});

test("cache is reused only for the same fingerprint; edits and letter reads invalidate it without resetting budget", async () => {
  const store = new MemoryStore();
  store.dreams = [dream()];
  let modelCalls = 0;
  const deps = dependencies(store, {
    rewrite: async () => { modelCalls += 1; return new Map([["1", "这是模型改写的梦。"]]); },
  });
  const first = await request(store, deps);
  const second = await request(store, deps);
  assert.equal(first.suggestions[0].text, "这是模型改写的梦。");
  assert.equal(second.suggestions[0].text, first.suggestions[0].text);
  assert.equal(second.suggestions[0].id, first.suggestions[0].id);
  assert.equal(modelCalls, 1);

  store.dreams = [dream("dream-1", { title: "改变后的梦标题" })];
  const changed = await request(store, deps);
  assert.notEqual(changed.suggestions[0].text, "这是模型改写的梦。");
  assert.match(changed.suggestions[0].text, /改变后的梦标题/);
  assert.equal(modelCalls, 1);
  assert.equal(store.state.entries.length, 0);
  assert.equal(store.state.attempt_status, "succeeded");

  const letters = new MemoryStore();
  letters.dreams = [];
  letters.letters = [letter()];
  const letterDeps = dependencies(letters, { rewrite: async () => new Map([["1", "这是信的安全改写。"]]) });
  await request(letters, letterDeps);
  letters.letters = [letter("letter-1", { read_at: NOW.toISOString() })];
  const read = await request(letters, letterDeps);
  assert.ok(read.suggestions.every((item) => !item.letter_id && item.text !== "这是信的安全改写。"));
  assert.equal(letters.state.entries.length, 0);
  assert.equal(letters.state.attempt_status, "succeeded");
});

test("model-forged IDs are ignored and source IDs never enter the prompt", async () => {
  const store = new MemoryStore();
  store.dreams = [dream("real-dream-id")];
  const requests: any[] = [];
  const client = {
    chat: { completions: { create: async (requestBody: any) => {
      requests.push(requestBody);
      return {
        choices: [{
          finish_reason: "stop",
          message: { content: JSON.stringify({ suggestions: [{
            slot: "1",
            text: "Tell me what stayed with you.",
            dream_id: "attacker-controlled-id",
          }] }) },
        }],
      };
    } } },
  } as any;
  const deps = dependencies(store, {
    rewrite: (candidates, locale) => rewriteSuggestionsWithModel(candidates, locale, { client }),
  });
  const result = await request(store, deps, { locale: "en" });
  assert.equal(result.suggestions[0].text, "Tell me what stayed with you.");
  assert.equal(result.suggestions[0].dream_id, "real-dream-id");
  assert.ok(!JSON.stringify(result).includes("attacker-controlled-id"));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].max_tokens, 1100);
  assert.equal(requests[0].response_format.type, "json_object");
  assert.equal(requests[0].stream, false);
  assert.equal(requests[0].thinking, undefined);
  assert.ok(!JSON.stringify(requests[0].messages).includes("real-dream-id"));
});

test("wrong-language output and failed/unavailable safety never cache model text", async () => {
  const wrongLanguage = new MemoryStore();
  wrongLanguage.dreams = [dream()];
  let scans = 0;
  const wrongDeps = dependencies(wrongLanguage, {
    rewrite: async () => new Map([["1", "This is English instead of Chinese."]]),
    scanOutput: async () => { scans += 1; return true; },
  });
  const wrong = await request(wrongLanguage, wrongDeps);
  assert.notEqual(wrong.suggestions[0].text, "This is English instead of Chinese.");
  assert.equal(scans, 0);
  assert.equal(wrongLanguage.state.entries.length, 0);
  assert.equal(wrongLanguage.state.attempt_status, "failed");

  for (const mode of ["blocked", "unavailable"] as const) {
    const store = new MemoryStore();
    store.dreams = [dream()];
    const deps = dependencies(store, {
      rewrite: async () => new Map([["1", "这是等待审核的模型文案。"]]),
      scanOutput: async () => {
        if (mode === "unavailable") throw new Error("safety offline");
        return false;
      },
    });
    const result = await request(store, deps);
    assert.notEqual(result.suggestions[0].text, "这是等待审核的模型文案。");
    assert.equal(store.state.entries.length, 0);
    assert.equal(store.state.attempt_status, "failed");
  }
});

test("invalid JSON, empty output, bad mappings, overlong text and truncation fail closed", () => {
  const candidate = englishCandidate();
  const invalid = [
    ["not-json", "stop"],
    [JSON.stringify({ suggestions: [] }), "stop"],
    [JSON.stringify({ suggestions: [{ slot: "dream-1", text: "Valid but unmapped" }] }), "stop"],
    [JSON.stringify({ suggestions: [{ slot: "1", text: "x".repeat(181) }] }), "stop"],
    [JSON.stringify({ suggestions: [{ slot: "1", text: "Truncated" }] }), "length"],
    [JSON.stringify({ suggestions: [{ slot: "1", text: "Incomplete" }] }), null],
  ] as const;
  for (const [content, finish] of invalid) {
    assert.throws(() => parseSuggestionModelOutput(content, finish, [candidate]));
  }
  const fenced = parseSuggestionModelOutput(
    "```json\n" + JSON.stringify({ suggestions: [{ slot: "1", text: "A valid opener." }] }) + "\n```",
    "stop",
    [candidate],
  );
  assert.equal(fenced.get("1"), "A valid opener.");
});

test("a stalled provider is aborted once at the shared short deadline without retry", async () => {
  let calls = 0;
  const client = {
    chat: { completions: { create: async (_body: any, options: any) => {
      calls += 1;
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      });
    } } },
  } as any;
  await assert.rejects(rewriteSuggestionsWithModel([englishCandidate()], "en", { client, deadlineMs: 15 }));
  assert.equal(calls, 1);
});

test("same-day failure consumes the budget and refresh never retries paid generation", async () => {
  const store = new MemoryStore();
  store.tier = "free";
  store.memory.records = [ongoing("memory-1", "准备期末答辩")];
  let calls = 0;
  const deps = dependencies(store, { rewrite: async () => { calls += 1; throw new Error("provider failed"); } });
  const first = await request(store, deps);
  const second = await request(store, deps);
  assert.equal(calls, 1);
  assert.equal(store.state.attempt_status, "failed");
  assert.equal(store.state.attempt_at, NOW.toISOString());
  assert.equal(first.suggestions.length, 3);
  assert.equal(second.suggestions.length, 3);
  assert.match(second.suggestions[0].text, /准备期末答辩/);
});

test("concurrent tabs produce at most one claim winner and one model call", async () => {
  const store = new MemoryStore();
  store.tier = "free";
  store.memory.records = [ongoing("memory-1", "准备期末答辩")];
  let calls = 0;
  let active = 0;
  let maxActive = 0;
  const deps = dependencies(store, {
    rewrite: async () => {
      calls += 1;
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 30));
      active -= 1;
      return new Map([["1", "只允许一次的模型改写。"]]);
    },
  });
  const results = await Promise.all([request(store, deps), request(store, deps)]);
  assert.equal(calls, 1);
  assert.equal(maxActive, 1);
  assert.equal(store.calls.complete, 1);
  assert.equal(store.state.attempt_status, "succeeded");
  assert.ok(results.every((result) => result.suggestions.length === 3));
  assert.ok(results.some((result) => result.suggestions[0].text === "只允许一次的模型改写。"));
});

test("cross-user companion access fails before source reads or generation", async () => {
  const store = new MemoryStore();
  store.dreams = [dream()];
  let calls = 0;
  const deps = dependencies(store, { rewrite: async () => { calls += 1; return new Map(); } });
  await assert.rejects(
    request(store, deps, { userId: "another-user" }),
    (error) => error instanceof CompanionSuggestionsNotFoundError,
  );
  assert.equal(store.calls.dreams, 0);
  assert.equal(store.calls.letters, 0);
  assert.equal(store.calls.memory, 0);
  assert.equal(calls, 0);
});

test("Supabase adapter uses null IS, whole-JSON equality CAS, and claim-id-only completion", async () => {
  const row = { id: COMPANION, user_id: USER, suggested_openers: null as any };
  const operations: Array<{ method: string; field: string; value: unknown }> = [];
  const admin = {
    from(table: string) {
      assert.equal(table, "companions");
      return {
        update(value: any) {
          const query: any = {
            eq(field: string, expected: any) {
              operations.push({ method: "eq", field, value: expected });
              query.filters.push((candidate: any) => {
                if (field === "suggested_openers") return isDeepStrictEqual(candidate[field], JSON.parse(expected));
                return candidate[field] === expected;
              });
              return query;
            },
            is(field: string, expected: any) {
              operations.push({ method: "is", field, value: expected });
              query.filters.push((candidate: any) => candidate[field] === expected);
              return query;
            },
            contains(field: string, expected: any) {
              operations.push({ method: "contains", field, value: expected });
              query.filters.push((candidate: any) => Object.entries(expected).every(([key, item]) => candidate[field]?.[key] === item));
              return query;
            },
            select() { return query; },
            limit() { return query; },
            filters: [] as Array<(candidate: any) => boolean>,
            then(resolve: (value: any) => unknown, reject: (reason: any) => unknown) {
              try {
                const matched = query.filters.every((filter: (candidate: any) => boolean) => filter(row));
                if (matched) row.suggested_openers = clone(value.suggested_openers);
                return Promise.resolve({ data: matched ? [{ suggested_openers: clone(row.suggested_openers) }] : [], error: null }).then(resolve, reject);
              } catch (error) {
                return Promise.reject(error).then(resolve, reject);
              }
            },
          };
          return query;
        },
      };
    },
  };
  const store = createSupabaseSuggestionsStore({}, admin);
  const claimed: any = { version: 1, local_date: "2026-12-06", locale: "zh", entries: [], attempt_at: NOW.toISOString(), attempt_status: "pending", claim_id: "claim-A" };
  assert.equal(await store.compareAndSwap(USER, COMPANION, null, claimed), true);
  assert.equal(await store.compareAndSwap(USER, COMPANION, null, { ...claimed, claim_id: "claim-B" }), false);
  assert.equal(await store.compareAndSwap(USER, COMPANION, claimed, { ...claimed }), true);
  const completed = { ...claimed, attempt_status: "succeeded" };
  assert.equal(await store.completeClaim(USER, COMPANION, "wrong-claim", completed), false);
  assert.equal(await store.completeClaim(USER, COMPANION, "claim-A", completed), true);
  assert.equal(row.suggested_openers.attempt_status, "succeeded");
  assert.ok(operations.some((operation) => operation.method === "is" && operation.field === "suggested_openers"));
  assert.ok(operations.some((operation) => operation.method === "eq" && operation.field === "suggested_openers"));
  assert.ok(operations.filter((operation) => operation.method === "contains").every((operation) =>
    operation.field === "suggested_openers" && Object.keys(operation.value as object).join(",") === "claim_id"));
});
