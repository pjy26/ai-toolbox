import { NextResponse } from "next/server";
import { authorizedJob } from "@/lib/job-auth";
import { processVoiceJob } from "@/lib/companion-voice";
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

  // Run both independent queues within the same request budget. A backlog
  // of legacy scenes must not starve the new, lease-protected outbox.
  const admin = createServerAdminClient();
  const recoverVoice = (async () => {
    let recovered = 0;
    let errors = 0;
    while (Date.now() - started < MEMORY_JOB_TIME_BUDGET_MS - 13_000) {
      try {
        const count = await processVoiceJob(admin,null,targetCompanionId,undefined,undefined,undefined,{syncSideEffects:true});
        if (count === null) break;
        recovered++;
      } catch {
        if (++errors >= 3) break;
      }
    }
    return { recovered, errors };
  })();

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

  const voice = await recoverVoice;
  return NextResponse.json(
    { processed, failed, deferred, voice },
    { status: failed || voice.errors ? 503 : 200 },
  );
}
