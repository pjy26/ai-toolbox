import { due, withMonologue, type MonologueWriter } from "./amara-monologue";
import { narrativeDue, withNarrativeChapter, type NarrativeWriter } from "./amara-narrative";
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

export async function runProjects(
  db: SupabaseClient,
  now: number,
  write?: MonologueWriter,
  writeNarrative?: NarrativeWriter,
) {
  for (let n = 0; n < 3; n++) {
    const prior = await snapshot(db, 3500);
    const shelf = advanceShelf(prior, now);
    if (prior === shelf) return { tick: shelf.tick, changed: false };
    // Claim the slot before any billable work. Concurrent jobs cannot both win.
    const writer = write && due(shelf) ? write : undefined;
    const narrator = !writer && writeNarrative && narrativeDue(shelf) ? writeNarrative : undefined;
    if (writer) shelf.monologueAttempt = shelf.tick;
    if (narrator) shelf.narrativeAttempt = shelf.tick;
    const { data, error } = await db.from("amara_projects")
      .update({ tick: shelf.tick, shelf }).eq("id", 1).eq("tick", prior?.tick ?? -1)
      .select("tick").abortSignal(AbortSignal.timeout(3500));
    if (error) throw Error("Cannot save project");
    if (!data?.length) continue;
    if (!writer && !narrator) return { tick: shelf.tick, changed: true };
    if (writer) {
      try {
        const completed = withMonologue(shelf, await writer(shelf));
        const saved = await db.from("amara_projects").update({ tick: shelf.tick, shelf: completed })
          .eq("id", 1).eq("tick", shelf.tick).select("tick").abortSignal(AbortSignal.timeout(3500));
        if (saved.error || !saved.data?.length) throw Error("Project advanced");
        return { tick: shelf.tick, changed: true, monologue: "saved" };
      } catch {
        console.warn("[projects] monologue skipped, retaining previous entries");
        return { tick: shelf.tick, changed: true, monologue: "skipped" };
      }
    }
    try {
      const completed = withNarrativeChapter(shelf, await narrator!(shelf));
      const saved = await db.from("amara_projects").update({ tick: shelf.tick, shelf: completed })
        .eq("id", 1).eq("tick", shelf.tick).select("tick").abortSignal(AbortSignal.timeout(3500));
      if (saved.error || !saved.data?.length) throw Error("Project advanced");
      return { tick: shelf.tick, changed: true, narrative: "saved" };
    } catch {
      console.warn("[projects] narrative skipped, retaining previous chapters");
      return { tick: shelf.tick, changed: true, narrative: "skipped" };
    }
  }
  throw Error("Concurrent project update");
}
