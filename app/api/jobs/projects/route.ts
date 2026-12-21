import { authorizedJob } from "@/lib/job-auth";
import { createServerAdminClient } from "@/lib/supabase";
import { runProjects } from "@/lib/amara-project-store";

export async function POST(req: Request) {
  if (!authorizedJob(req).ok) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const result = await runProjects(createServerAdminClient(), Date.now());
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Project storage unavailable" }, { status: 503 });
  }
}

export const GET = POST;
