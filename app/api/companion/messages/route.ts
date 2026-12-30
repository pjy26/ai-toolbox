import { getAuthUser } from "@/lib/auth";
import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@/lib/supabase-server";

export const dynamic = "force-dynamic";

// 获取某次会话的消息
export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const supabase = await createRouteHandlerClient();
  const { searchParams } = new URL(req.url);
  const session_id = searchParams.get("session_id");
  if (!session_id) return NextResponse.json({ error: "缺少 session_id" }, { status: 400 });

  // 校验会话归属
  const { data: session } = await supabase
    .from("chat_sessions")
    .select("id, companion_id")
    .eq("id", session_id)
    .eq("user_id", user.id)
    .single();
  if (!session) return NextResponse.json({ error: "会话不存在" }, { status: 404 });

  const { data: messages, error } = await supabase
    .from("chat_messages")
    .select("id, role, content, created_at")
    .eq("session_id", session_id)
    .order("created_at", { ascending: true });

  if (error) {
    console.error("[companion messages] Failed to load messages", error.message);
    return NextResponse.json({ error: "读取会话消息失败" }, { status: 500 });
  }
  return NextResponse.json(
    { messages, companion_id: session.companion_id },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
