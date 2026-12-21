import { advanceShelf, parseShelf, type Shelf } from "./amara-projects";
import type { SupabaseClient } from "@supabase/supabase-js";

async function snapshot(db: SupabaseClient, timeout: number) {
  const { data, error } = await db.from("amara_projects").select("tick,shelf")
    .eq("id", 1).abortSignal(AbortSignal.timeout(timeout)).single();
  if (error || !data) throw Error("Project storage unavailable");
  if (data.tick === -1 && data.shelf === null) return;
  const shelf = parseShelf(data.shelf);
  if (shelf.tick !== data.tick) throw Error("Inconsistent project clock");
  return shelf;
}

// Optional read for a direct question. Missing migration, timeouts or bad
// data must never block the rest of the conversation or reset the portfolio.
export async function readProjects(db: SupabaseClient): Promise<Shelf | undefined> {
  try { return await snapshot(db, 700); } catch { return; }
}

export async function runProjects(db: SupabaseClient, now: number) {
  for (let n = 0; n < 3; n++) {
    const prior = await snapshot(db, 3500);
    const shelf = advanceShelf(prior, now);
    if (prior === shelf) return { tick: shelf.tick, changed: false };
    const { data, error } = await db.from("amara_projects")
      .update({ tick: shelf.tick, shelf }).eq("id", 1).eq("tick", prior?.tick ?? -1)
      .select("tick").abortSignal(AbortSignal.timeout(3500));
    if (error) throw Error("Cannot save project");
    if (data?.length) return { tick: shelf.tick, changed: true };
  }
  throw Error("Concurrent project update");
}
