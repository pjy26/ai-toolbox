import { NextResponse } from "next/server";
import { authorizedJob } from "@/lib/job-auth";
import { runNightlyJobs } from "@/lib/dream-nightly";
import { runLetterAutoCandidates } from "@/lib/letter-generation";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function run(req: Request) {
  const auth = authorizedJob(req);
  if (!auth.configured) {
    return NextResponse.json({ error: "夜间任务未配置凭证" }, { status: 503 });
  }
  if (!auth.ok) return NextResponse.json({ error: "未授权" }, { status: 401 });

  const url = new URL(req.url);
  const missedSinceParam = url.searchParams.get("missed_since");
  const missedSinceMs = missedSinceParam ? Date.parse(missedSinceParam) : NaN;
  const missedSince = Number.isFinite(missedSinceMs) ? new Date(missedSinceMs) : null;
  const includeLetters = url.searchParams.get("include_letters") === "1";

  const startedAt = Date.now();
  try {
    // R12: Dedicated 60s budget for Dreams (with optional missed_since backfill).
    // Letters have their own independent schedule (/api/jobs/letters); only run inline if
    // explicitly requested or plenty of wall-clock budget remains.
    const summary = await runNightlyJobs(new Date(), {
      missedSince,
      timeBudgetMs: includeLetters ? 30_000 : 45_000,
    });
    let letters: Awaited<ReturnType<typeof runLetterAutoCandidates>> | null = null;
    const elapsedMs = Date.now() - startedAt;
    if (includeLetters && elapsedMs < 35_000) {
      try {
        letters = await runLetterAutoCandidates(new Date(), {
          timeBudgetMs: Math.max(5_000, 48_000 - elapsedMs),
        });
      } catch (letterError) {
        console.error(
          "[nightly] letter candidate scan failed",
          letterError instanceof Error ? letterError.message : "unknown error",
        );
      }
    }
    return NextResponse.json({ ok: true, ...summary, letters });
  } catch (error) {
    console.error("[nightly] scheduler failed", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ error: "夜间任务执行失败" }, { status: 500 });
  }
}

export async function GET(req: Request) {
  return run(req);
}

export async function POST(req: Request) {
  return run(req);
}
