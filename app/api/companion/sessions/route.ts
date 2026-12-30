import { getAuthUser } from "@/lib/auth";
import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@/lib/supabase-server";

export const dynamic = "force-dynamic";

// 获取某个 companion 的历史会话列表
export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const supabase = await createRouteHandlerClient();
  const { searchParams } = new URL(req.url);
  const companion_id = searchParams.get("companion_id");
  if (!companion_id) return NextResponse.json({ error: "缺少 companion_id" }, { status: 400 });

  const { data, error } = await supabase
    .from("chat_sessions")
    .select("id, title, created_at, updated_at")
    .eq("companion_id", companion_id)
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false });

  if (error) {
    console.error("[companion sessions] Failed to load sessions", error.message);
    return NextResponse.json({ error: "读取会话列表失败" }, { status: 500 });
  }
  return NextResponse.json({ sessions: data }, { headers: { "Cache-Control": "private, no-store" } });
}
