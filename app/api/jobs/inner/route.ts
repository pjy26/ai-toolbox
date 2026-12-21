import { authorizedJob } from "@/lib/job-auth";
import { advanceClock, innerState } from "@/lib/amara-inner";

// Same public rhythm on every instance. No account scan, provider calls,
// relationship data or background messages. Cold instances can replay it.
export async function POST(req: Request) {
  if (!authorizedJob(req).ok) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const now = Date.now();
  advanceClock(now);
  return Response.json(innerState(now), { headers: { "Cache-Control": "no-store" } });
}

export const GET = POST;
