import { authorizedJob } from "@/lib/job-auth";
import { createServerAdminClient } from "@/lib/supabase";
import { runOutreach } from "@/lib/chat-outreach";

export const maxDuration = 60;

export async function POST(req: Request) {
  if (!authorizedJob(req).ok) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const result = await runOutreach(createServerAdminClient());
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Outreach unavailable" }, { status: 503 });
  }
}

export const GET = POST;
