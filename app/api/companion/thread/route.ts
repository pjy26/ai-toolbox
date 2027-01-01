import { NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth";
import { ensureWebChatSession, webChatSessionId } from "@/lib/chat-session";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { createServerAdminClient } from "@/lib/supabase";
import { readReplyMeta } from "@/lib/reply-cue-store";
import { decodeThreadCursor, encodeThreadCursor, normalizeThreadLimit } from "@/lib/thread-cursor";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const companionId = searchParams.get("companion_id");
  if (!companionId) return NextResponse.json({ error: "缺少 companion_id" }, { status: 400 });
  const raw = searchParams.get("before");
  const archive = raw?.startsWith("archive:") ?? false;
  const cursor = archive ? raw!.slice("archive:".length) : raw;
  const before = decodeThreadCursor(cursor);
  if (cursor && !before) return NextResponse.json({ error: "无效的历史游标" }, { status: 400 });
  const limit = normalizeThreadLimit(searchParams.get("limit"));

  const supabase = await createRouteHandlerClient();
  const { data: companion, error } = await supabase.from("companions").select("id")
    .eq("id", companionId).eq("user_id", user.id).maybeSingle();
  if (error || !companion) return NextResponse.json({ error: "陪伴角色不存在" }, { status: 404 });

  const admin = createServerAdminClient();
  try {
    const sessionId = webChatSessionId(user.id, companion.id);

    // Other sessions can be opened for reference. They never change the active session.
    const page = (archived: boolean) => {
      const query = admin.from("chat_messages")
        .select("id,role,content,created_at,chat_sessions!inner(user_id,companion_id)")
        .eq("chat_sessions.user_id", user.id)
        .eq("chat_sessions.companion_id", companion.id);
      return archived ? query.neq("session_id", sessionId) : query.eq("session_id", sessionId);
    };

    let query = page(archive);
    if (before) {
      const { created_at, id } = before;
      query = query.or(`created_at.lt.${created_at},and(created_at.eq.${created_at},id.lt.${id})`);
    }
    const result = await query.order("created_at", { ascending: false })
      .order("id", { ascending: false }).limit(limit + 1);
    if (result.error || !result.data) throw Error("Thread unavailable");
    const rows = result.data.slice(0, limit).reverse();
    // A current message joined to the owned session proves the session already exists.
    // Only an empty first page needs the idempotent insert before the first send.
    const [meta, previous] = await Promise.all([
      readReplyMeta(admin, user.id, companion.id,
        rows.filter(row => row.role === "assistant").map(row => row.id)),
      !archive && result.data.length <= limit ? page(true).limit(1) : null,
      !raw && rows.length === 0 ? ensureWebChatSession(admin, user.id, companion.id) : null,
    ]);
    const messages = rows.map(({ id, role, content, created_at }) => {
      const turnMeta = role === "assistant" ? meta.get(id) : undefined;
      return {
        id,
        role,
        content,
        created_at,
        cue: turnMeta?.cue,
        ...(turnMeta?.sticker ? { sticker: turnMeta.sticker } : {}),
        ...(turnMeta?.turnId ? { turnId: turnMeta.turnId } : {}),
        ...(turnMeta?.excluded ? { excluded: true } : {}),
        ...(turnMeta?.ephemeral ? { ephemeral: true } : {}),
      };
    });
    let next: string | null = null;
    if (result.data.length > limit) {
      next = (archive ? "archive:" : "") + encodeThreadCursor(messages[0]);
    } else if (previous?.data?.length) next = "archive:";
    return NextResponse.json(
      { session_id: sessionId, messages, has_more: Boolean(next), next_before: next },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return NextResponse.json({ error: "聊天记录暂时不可用", code: "THREAD_UNAVAILABLE" }, { status: 503 });
  }
}
