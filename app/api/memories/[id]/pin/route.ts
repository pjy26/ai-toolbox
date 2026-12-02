import { NextResponse } from "next/server";
import { getAuthUser, getMembershipStatus } from "@/lib/auth";
import { canPinMemories, MAX_PINNED_MEMORIES, PREMIUM_REQUIRED_CODE } from "@/lib/access";
import { createServerAdminClient } from "@/lib/supabase";
import { parseProfileMemoryId, PROFILE_MEMORY_PREFIX } from "@/lib/memory-records";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request, { params }: RouteContext) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const membership = await getMembershipStatus(user.id);
  if (!canPinMemories(membership.tier)) {
    return NextResponse.json(
      { error: "核心记忆置顶为 Premium 会员专属权益", code: PREMIUM_REQUIRED_CODE },
      { status: 403 },
    );
  }

  const { id } = await params;
  if (id.startsWith(PROFILE_MEMORY_PREFIX) || parseProfileMemoryId(id)) {
    return NextResponse.json(
      { error: "请先编辑保存这条旧档案记录，即可将其置顶为永不衰减的核心记忆。" },
      { status: 400 },
    );
  }
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: "记忆标识无效" }, { status: 400 });
  }

  const body = (await req.json().catch(() => null)) as { pinned?: unknown } | null;
  if (typeof body?.pinned !== "boolean") {
    return NextResponse.json({ error: "缺少 pinned 布尔参数" }, { status: 400 });
  }
  const desiredPinned = body.pinned;

  const admin = createServerAdminClient();
  const { data: row, error: fetchErr } = await admin
    .from("memory_summaries")
    .select("id, companion_id, is_pinned, companions!inner(user_id)")
    .eq("id", id)
    .eq("companions.user_id", user.id)
    .maybeSingle();

  if (fetchErr) {
    if (fetchErr.code === "42703" || fetchErr.code === "PGRST204") {
      return NextResponse.json({ error: "置顶字段尚未完成数据库迁移" }, { status: 503 });
    }
    return NextResponse.json({ error: "读取记忆失败" }, { status: 500 });
  }
  if (!row) {
    return NextResponse.json({ error: "记忆不存在" }, { status: 404 });
  }

  if (desiredPinned && !row.is_pinned) {
    const { count } = await admin
      .from("memory_summaries")
      .select("id", { count: "exact", head: true })
      .eq("companion_id", row.companion_id)
      .eq("is_pinned", true);
    if (typeof count === "number" && count >= MAX_PINNED_MEMORIES) {
      return NextResponse.json(
        {
          error: `最多可同时置顶 ${MAX_PINNED_MEMORIES} 条核心记忆，请先取消一条后再置顶。`,
          code: "PIN_LIMIT_REACHED",
        },
        { status: 409 },
      );
    }
  }

  const pinnedAt = desiredPinned ? new Date().toISOString() : null;
  const { error: updateErr } = await admin
    .from("memory_summaries")
    .update({ is_pinned: desiredPinned, pinned_at: pinnedAt })
    .eq("id", id)
    .eq("companion_id", row.companion_id);

  if (updateErr) {
    return NextResponse.json({ error: "更新置顶状态失败" }, { status: 500 });
  }

  return NextResponse.json({ id, is_pinned: desiredPinned, pinned_at: pinnedAt });
}
