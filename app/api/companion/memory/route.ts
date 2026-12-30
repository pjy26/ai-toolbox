import { createServerAdminClient } from "@/lib/supabase";
import { getAuthUser } from "@/lib/auth";
import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@/lib/supabase-server";

export const dynamic = "force-dynamic";

// GET: 列出某个 companion 的所有记忆（profile + summaries）
export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const supabase = await createRouteHandlerClient();
  const { searchParams } = new URL(req.url);
  const companion_id = searchParams.get("companion_id");
  if (!companion_id) return NextResponse.json({ error: "缺少 companion_id" }, { status: 400 });

  // 校验归属
  const { data: companion } = await supabase
    .from("companions")
    .select("id")
    .eq("id", companion_id)
    .eq("user_id", user.id)
    .single();
  if (!companion) return NextResponse.json({ error: "角色不存在" }, { status: 404 });

  const [{ data: profileRow }, { data: summaries }] = await Promise.all([
    supabase.from("user_profiles").select("profile, updated_at").eq("companion_id", companion_id).maybeSingle(),
    supabase.from("memory_summaries").select("id, summary, importance, source_session_id, created_at, updated_at").eq("companion_id", companion_id).order("importance", { ascending: false }).order("updated_at", { ascending: false }),
  ]);

  return NextResponse.json(
    {
      profile: profileRow?.profile || {},
      profile_updated_at: profileRow?.updated_at || null,
      summaries: summaries || [],
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

// DELETE: 删除单条记忆摘要
export async function DELETE(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json({ error: "请求格式无效" }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "请求必须是 JSON" }, { status: 400 });
  }
  const memoryId = typeof body.memory_id === "string" ? body.memory_id.trim() : "";
  const companionId = typeof body.companion_id === "string" ? body.companion_id.trim() : "";
  if (!memoryId || !companionId) return NextResponse.json({ error: "缺少参数" }, { status: 400 });

  const supabase = await createRouteHandlerClient();
  // 校验归属（通过 companion 间接校验）
  const { data: companion } = await supabase
    .from("companions")
    .select("id")
    .eq("id", companionId)
    .eq("user_id", user.id)
    .single();
  if (!companion) return NextResponse.json({ error: "角色不存在" }, { status: 404 });

  const { data: memory } = await supabase
    .from("memory_summaries")
    .select("id")
    .eq("id", memoryId)
    .eq("companion_id", companionId)
    .maybeSingle();
  if (!memory) return NextResponse.json({ error: "Memory not found" }, { status: 404 });
  const { data, error } = await createServerAdminClient().rpc("edit_trusted_memory", {
    p_user: user.id,
    p_memory: memoryId,
    p_revision: null,
    p_text: null,
  });
  if (error || data !== "ok") return NextResponse.json({ error: "Delete failed" }, { status: 503 });
  return NextResponse.json({ ok: true });
}
