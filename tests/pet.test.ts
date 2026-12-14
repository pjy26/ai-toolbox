import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { normalizePetName, parsePetUpdate } from "../lib/pet";

test("pet edits accept a single valid preference or a bounded, visible name", () => {
  assert.equal(normalizePetName("  小 象  "), "小 象");
  assert.equal(normalizePetName("Cafe\u0301"), "Café");
  assert.equal(normalizePetName("象".repeat(20)), "象".repeat(20));
  assert.deepEqual(parsePetUpdate({ name: "  Mamo  " }), { name: "Mamo" });
  assert.deepEqual(parsePetUpdate({ show_in_chronicles: false }), { show_in_chronicles: false });
  for (const name of ["", "  ", null, 12, "象".repeat(21), "a\nb", "a\u202eb", "<script>", "----"]) {
    assert.equal(parsePetUpdate({ name }), null);
  }
  for (const body of [null, [], {}, { show_in_chronicles: 1 }, { name: "M", companion_id: "other" }, { adopted_at: "today" }]) {
    assert.equal(parsePetUpdate(body), null);
  }
});

test("adoption is opt-in, unique per relationship, owner-only and deleted with its companion", async () => {
  const db = new PGlite();
  const [owner, other, first, second, foreign] = Array.from({ length: 5 }, () => randomUUID());
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$select '${owner}'::uuid$$;
      create table public.companions (id uuid primary key, user_id uuid not null);
      grant select on public.companions to authenticated;
      alter default privileges in schema public grant all on tables to authenticated, anon;
      insert into public.companions values ('${first}', '${owner}'), ('${second}', '${owner}'), ('${foreign}', '${other}');
    `);
    const migration = readFileSync("migrations/companion_pets.sql", "utf8");
    await db.exec(migration);
    await db.exec(migration);
    await db.exec(`insert into companion_pets(companion_id) values ('${foreign}'); set role anon;`);
    await assert.rejects(db.query("select * from companion_pets"), /permission denied/);
    await db.exec("set role authenticated");
    const list = async () => (await db.query("select name, show_in_chronicles from companion_pets order by name")).rows;
    assert.deepEqual(await list(), []);
    const adopt = (id: string) => db.query("insert into companion_pets(companion_id) values ($1) returning *", [id]);
    await assert.rejects(adopt(foreign), /row-level security/);
    await adopt(first);
    await adopt(second);
    await db.query("update companion_pets set name = 'Lin', show_in_chronicles = false where companion_id = $1", [first]);
    await assert.rejects(adopt(first), /duplicate key/);
    await assert.rejects(db.query("update companion_pets set adopted_at = now()"), /permission denied/);
    await assert.rejects(db.query("update companion_pets set companion_id = $1", [foreign]), /permission denied/);
    assert.deepEqual(await list(), [{ name: "Lin", show_in_chronicles: false }, { name: "Mamo", show_in_chronicles: true }]);
    assert.equal((await db.query("delete from companion_pets where companion_id = $1", [foreign])).affectedRows, 0);
    await db.query("delete from companion_pets where companion_id = $1", [second]);
    await db.exec("reset role");
    await db.query("delete from companions where id = $1", [first]);
    assert.deepEqual((await db.query("select companion_id from companion_pets")).rows, [{ companion_id: foreign }]);
  } finally {
    await db.close();
  }
});
