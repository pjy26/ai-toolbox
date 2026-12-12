import { NextResponse } from "next/server";
import { authorizedJob } from "@/lib/job-auth";
import { runLetterAutoCandidates } from "@/lib/letter-generation";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function run(req: Request) {
  const auth = authorizedJob(req);
  if (!auth.configured) {
    return NextResponse.json({ error: "信件定时任务未配置凭证" }, { status: 503 });
  }
  if (!auth.ok) return NextResponse.json({ error: "未授权" }, { status: 401 });

  try {
    const letters = await runLetterAutoCandidates(new Date(), { timeBudgetMs: 45_000 });
    return NextResponse.json({ ok: true, letters });
  } catch (error) {
    console.error(
      "[letters-job] scheduler failed",
      error instanceof Error ? error.message : "unknown error",
    );
    return NextResponse.json({ error: "自动信件任务执行失败" }, { status: 500 });
  }
}

export async function GET(req: Request) {
  return run(req);
}

export async function POST(req: Request) {
  return run(req);
}
