import test from "node:test";
import assert from "node:assert/strict";
import { matchCompanionPersona } from "../lib/persona-matching";

function database(companion: object | null, count = 6) {
  const updates: any[] = [];
  const filters: any[] = [];
  return {
    updates,
    filters,
    from(table: string) {
      let payload: unknown;
      const builder: any = {
        select: () => builder,
        eq: (key: string, value: unknown) => {
          filters.push([table, key, value]);
          return builder;
        },
        in: () => builder,
        order: () => builder,
        limit: () => builder,
        update: (data: unknown) => {
          payload = data;
          return builder;
        },
        is: () => {
          updates.push(payload);
          return Promise.resolve({ error: null });
        },
        single: async () => ({ data: companion }),
        then: (resolve: any, reject: any) =>
          Promise.resolve(
            table === "chat_sessions"
              ? { data: [{ id: "session" }] }
              : { count, data: Array.from({ length: 6 }, (_, i) => ({ content: "Real user message " + i })) },
          ).then(resolve, reject),
      };
      return builder;
    },
  };
}

const companion = {
  id: "companion",
  user_id: "owner",
  relationship_type: "lover",
  persona: "gentle",
  persona_locked_at: null,
};

test("rhythm calibration preserves base persona (Predictability) and persists gentle rhythm only", async () => {
  const db = database(companion);
  const result = await matchCompanionPersona(db, "owner", "companion", async (prompt) => {
    assert.match(prompt, /Real user message/);
    assert.match(prompt, /绝不能改变伴侣的基底性格/);
    return JSON.stringify({
      reply_length: "brief",
      bubble_split: "single",
      playfulness: "soft",
      reason: "User prefers calm concise messages",
    });
  });
  assert.equal(result.status, 200);
  assert.ok(db.filters.some(([table, key, value]) => table === "companions" && key === "user_id" && value === "owner"));
  assert.equal(db.updates.length, 1);
  assert.equal("persona" in db.updates[0], false, "Must NEVER mutate base persona after 6 messages");
  assert.equal(db.updates[0].persona_rhythm.reply_length, "brief");
  assert.equal(db.updates[0].persona_rhythm.bubble_split, "single");
  assert.equal(db.updates[0].persona_rhythm.playfulness, "soft");
  assert.ok(typeof db.updates[0].persona_locked_at === "string");
});

test("missing/locked profiles and insufficient messages do not call the model", async () => {
  for (const [profile, count] of [[null, 6], [{ ...companion, persona_locked_at: "locked" }, 6], [companion, 5]] as const) {
    const db = database(profile, count);
    await matchCompanionPersona(db, "owner", "companion", async () => {
      assert.fail("must not generate");
    });
    assert.equal(db.updates.length, 0);
  }
});

test("malformed or invalid calibration output never permanently locks calibration", async () => {
  for (const output of ["", "{", "null", "{}", '{"reply_length":"huge","bubble_split":"single","playfulness":"soft"}']) {
    const db = database(companion);
    const result = await matchCompanionPersona(db, "owner", "companion", async () => output);
    assert.ok(result.status >= 500);
    assert.equal(db.updates.length, 0);
  }
});
