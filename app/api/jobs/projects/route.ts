import { authorizedJob } from "@/lib/job-auth";
import { createServerAdminClient } from "@/lib/supabase";
import { runProjects } from "@/lib/amara-project-store";
import { firstProfile } from "@/lib/amara-lab";
import { writeMonologue } from "@/lib/amara-monologue";
import { writeNarrativeChapter } from "@/lib/amara-narrative";
import { scanWaffoContent } from "@/lib/content-safety";

export const maxDuration = 60;

export async function POST(req: Request) {
  if (!authorizedJob(req).ok) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const voice = [firstProfile.temperament, firstProfile.interests, firstProfile.voice].join("\n");
    const review = async (text: string) => !!await scanWaffoContent(text, "zh", "output");
    const result = await runProjects(
      createServerAdminClient(),
      Date.now(),
      process.env.OPENAI_API_KEY && process.env.AMARA_MONOLOGUE_ENABLED !== "0"
        ? shelf => writeMonologue(shelf, { voice, review })
        : undefined,
      process.env.OPENAI_API_KEY && process.env.AMARA_NARRATIVE_ENABLED !== "0"
        ? shelf => writeNarrativeChapter(shelf, { identity: firstProfile.identity, voice, review })
        : undefined,
    );
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Project storage unavailable" }, { status: 503 });
  }
}

export const GET = POST;
