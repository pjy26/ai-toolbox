import { NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth";
import { excludeCompanionTurn } from "@/lib/companion-voice";
import { invalidateCompanionSuggestionCache } from "@/lib/suggestion-cache-invalidation";
import { createServerAdminClient } from "@/lib/supabase";
import { createRouteHandlerClient } from "@/lib/supabase-server";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const body = await req.json().catch(() => null);
  const companionId = typeof body?.companion_id === "string" ? body.companion_id.trim() : "";
  const turnId =
    typeof body?.turn_id === "string" && UUID_RE.test(body.turn_id.trim())
      ? body.turn_id.trim()
      : null;
  const messageId =
    typeof body?.message_id === "string" && UUID_RE.test(body.message_id.trim())
      ? body.message_id.trim()
      : null;

  if (!UUID_RE.test(companionId)) {
    return NextResponse.json({ error: "缺少有效的 companion_id" }, { status: 400 });
  }
  if (!turnId && !messageId) {
    return NextResponse.json({ error: "缺少轮次或消息标识" }, { status: 400 });
  }

  const supabase = await createRouteHandlerClient();
  const { data: owned, error: ownerErr } = await supabase
    .from("companions")
    .select("id")
    .eq("id", companionId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (ownerErr) return NextResponse.json({ error: "验证角色失败" }, { status: 500 });
  if (!owned) return NextResponse.json({ error: "角色不存在" }, { status: 404 });

  const admin = createServerAdminClient();
  const outcome = await excludeCompanionTurn(admin, {
    userId: user.id,
    companionId,
    turnId,
    messageId,
  });
  if (!outcome.ok) {
    return NextResponse.json({ error: outcome.error }, { status: outcome.status });
  }
  await invalidateCompanionSuggestionCache(admin, user.id, companionId).catch(() => undefined);

  return NextResponse.json({
    ok: true,
    turn_id: outcome.turnId,
    user_message_id: outcome.userMessageId,
    assistant_message_id: outcome.assistantMessageId,
  });
}
