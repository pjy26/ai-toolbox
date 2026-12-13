import { NextResponse } from "next/server";
import { authorizedJob } from "@/lib/job-auth";
import { processMemoryTurnDetailed } from "@/lib/memory-worker";
import { runIdleMemoryMetabolism } from "@/lib/memory-metabolism";
import { createServerAdminClient } from "@/lib/supabase";

export const maxDuration = 60;
const MEMORY_JOB_TIME_BUDGET_MS = 45_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request) {
  if (!authorizedJob(req).ok) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const url = new URL(req.url);
  const rawCompanionId = url.searchParams.get("companion_id");
  const targetCompanionId = rawCompanionId && UUID_RE.test(rawCompanionId) ? rawCompanionId : null;

  const started = Date.now();
  let processed = 0;
  let failed = 0;
  let deferred = 0;
  const deferredCompanions = new Set<string>();

  // R1/R2: Loop purely by wall-clock budget (no fixed 12-turn ceiling), and skip
  // any rate-limited companion instead of halting the entire global batch.
  while (Date.now() - started < MEMORY_JOB_TIME_BUDGET_MS) {
    const outcome = await processMemoryTurnDetailed(null, targetCompanionId, {
      excludeCompanions: Array.from(deferredCompanions),
    });
    if (outcome.status === "idle") break;
    if (outcome.status === "deferred") {
      deferred += 1;
      if (targetCompanionId || !outcome.companionId || deferredCompanions.has(outcome.companionId)) {
        break;
      }
      deferredCompanions.add(outcome.companionId);
      continue;
    }
    if (outcome.status === "done") processed += 1;
    else failed += 1;
  }

  if (targetCompanionId && Date.now() - started < MEMORY_JOB_TIME_BUDGET_MS - 1_500) {
    await runIdleMemoryMetabolism(createServerAdminClient(), targetCompanionId).catch(() => undefined);
  }

  return NextResponse.json(
    { processed, failed, deferred },
    { status: failed ? 503 : 200 },
  );
}
