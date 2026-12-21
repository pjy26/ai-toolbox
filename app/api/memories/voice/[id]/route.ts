import { NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth";
import { createServerAdminClient } from "@/lib/supabase";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { getActiveCompanionId } from "@/lib/companions";
import { deleteCompanionVoiceEntry } from "@/lib/companion-voice";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function DELETE(req: Request, { params }: RouteContext) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const { id } = await params;
  const entryId = typeof id === "string" ? id.trim() : "";
  if (!entryId || entryId.length > 128) {
    return NextResponse.json({ error: "记忆标识无效" }, { status: 400 });
  }

  const body = await req.json().catch(() => null);
  const requestedCompanionId =
    new URL(req.url).searchParams.get("companion_id") ||
    (typeof body?.companion_id === "string" ? body.companion_id : null);

  const supabase = await createRouteHandlerClient();
  let companionId: string | null = null;
  if (requestedCompanionId) {
    const { data, error } = await supabase
      .from("companions")
      .select("id")
      .eq("id", requestedCompanionId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) return NextResponse.json({ error: "读取角色失败" }, { status: 500 });
    if (!data) return NextResponse.json({ error: "角色不存在" }, { status: 404 });
    companionId = data.id;
  } else {
    try {
      companionId = (await getActiveCompanionId(supabase, user.id)) || null;
    } catch {
      return NextResponse.json({ error: "读取角色失败" }, { status: 500 });
    }
  }

  if (!companionId) {
    return NextResponse.json({ error: "角色不存在" }, { status: 404 });
  }

  const admin = createServerAdminClient();
  const result = await deleteCompanionVoiceEntry(admin, {
    userId: user.id,
    companionId,
    entryId,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ ok: true });
}
