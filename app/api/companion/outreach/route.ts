import { getAuthUser } from "@/lib/auth";
import { ensureWebChatSession, webChatSessionId } from "@/lib/chat-session";
import { latestOutreach, outreachAvailable, subscribeOutreach } from "@/lib/chat-outreach-store";
import { createServerAdminClient } from "@/lib/supabase";

export const dynamic = "force-dynamic";

async function handle(req: Request) {
  const user = await getAuthUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const id = new URL(req.url).searchParams.get("companion_id");
  if (!id) return Response.json({ error: "Missing companion" }, { status: 400 });
  const db = createServerAdminClient();
  const { data: companion } = await db.from("companions").select("id")
    .eq("id",id).eq("user_id",user.id).maybeSingle();
  if (!companion) return Response.json({ error: "Not found" }, { status: 404 });
  const scope = { userId: user.id, companionId: companion.id, sessionId: webChatSessionId(user.id, companion.id) };
  const headers = { "Cache-Control": "private, no-store" };
  try {
    if (req.method === "PATCH") {
      const body = await req.json().catch(() => null);
      if (typeof body?.enabled !== "boolean") return Response.json({ error: "Invalid setting" }, { status: 400 });
      if (body.enabled) await ensureWebChatSession(db, user.id, companion.id);
      await subscribeOutreach(db, scope.sessionId, body.enabled);
      return Response.json({ enabled: body.enabled }, { headers });
    }
    const [setting, latest, prefs] = await Promise.all([
      db.from("chat_outreach_subscriptions").select("session_id").eq("session_id",scope.sessionId).eq("channel","web").maybeSingle(),
      latestOutreach(db, scope),
      db.from("user_settings").select("proactive_enabled,memory_enabled").eq("user_id",user.id).maybeSingle(),
    ]);
    if (setting.error) throw Error("Settings unavailable");
    return Response.json({
      enabled: !!setting.data,
      available: outreachAvailable(),
      pausedByMemory: !prefs.error && prefs.data?.memory_enabled === false,
      pausedByAccount: !prefs.error && prefs.data?.proactive_enabled === false,
      latest,
    }, { headers });
  } catch {
    return Response.json({ error: "Outreach unavailable" }, { status: 503, headers });
  }
}

export const GET = handle;
export const PATCH = handle;
