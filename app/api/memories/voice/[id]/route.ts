import { NextResponse } from "next/server";
import { getAuthUser, getMembershipStatus } from "@/lib/auth";
import { canPinMemories, PREMIUM_REQUIRED_CODE } from "@/lib/access";
import { createServerAdminClient } from "@/lib/supabase";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { getActiveCompanionId } from "@/lib/companions";
import { listCompanionVoiceEntries } from "@/lib/companion-voice";
import {
  buildManualMemoryKey,
  classifyMemoryCategory,
  isMemoryCategoryId,
  type MemoryCategoryId,
} from "@/lib/memory-categories";
import { isUserScopedMemoryText } from "@/lib/memory-reliability";
import { embedText } from "@/lib/embedding";
import { scanWaffoContent } from "@/lib/content-safety";
import { invalidateCompanionSuggestionCache } from "@/lib/suggestion-cache-invalidation";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

async function resolveOwnedCompanionId(
  supabase: any,
  userId: string,
  requestedCompanionId: string | null,
): Promise<{ id: string | null; status?: number; error?: string }> {
  if (requestedCompanionId) {
    const { data, error } = await supabase
      .from("companions")
      .select("id")
      .eq("id", requestedCompanionId)
      .eq("user_id", userId)
      .maybeSingle();
    if (error) return { id: null, status: 500, error: "读取角色失败" };
    if (!data) return { id: null, status: 404, error: "角色不存在" };
    return { id: data.id };
  }
  try {
    const active = (await getActiveCompanionId(supabase, userId)) || null;
    if (!active) return { id: null, status: 404, error: "角色不存在" };
    return { id: active };
  } catch {
    return { id: null, status: 500, error: "读取角色失败" };
  }
}

async function reviseEntry(
  admin: any, userId: string, companionId: string, entryId: string,
  excludeTurn: boolean, note: Record<string, unknown> | null,
) {
  const { data, error } = await admin.rpc("revise_voice_memory", {
    p_user: userId, p_companion: companionId, p_entry: entryId,
    p_exclude: excludeTurn, p_note: note,
  });
  if (error || data?.ok !== true || data.excludedTurn !== excludeTurn || (note && !data.memory?.id)) {
    if (!error && data?.reason === "missing") {
      return { failure: NextResponse.json({ error: "这条记忆已变更，请刷新后重试。" }, { status: 409 }) };
    }
    if (!error && data?.reason === "pin_limit") {
      return { failure: NextResponse.json({ error: "置顶数量已达上限。", code: "PIN_LIMIT_REACHED" }, { status: 409 }) };
    }
    return { failure: NextResponse.json({ error: "未能确认记忆更新，请刷新后重试。" }, { status: 503 }) };
  }
  await invalidateCompanionSuggestionCache(admin, userId, companionId);
  return { value: data };
}

export async function DELETE(req: Request, { params }: RouteContext) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const { id } = await params;
  const entryId = typeof id === "string" ? id.trim() : "";
  if (!entryId || entryId.length > 128) {
    return NextResponse.json({ error: "记忆标识无效" }, { status: 400 });
  }

  const body = await req.json().catch(() => null);
  const url = new URL(req.url);
  const requestedCompanionId =
    url.searchParams.get("companion_id") ||
    (typeof body?.companion_id === "string" ? body.companion_id : null);
  const excludeTurn = Boolean(
    url.searchParams.get("exclude_turn") === "1" || body?.exclude_turn,
  );

  const supabase = await createRouteHandlerClient();
  const resolved = await resolveOwnedCompanionId(supabase, user.id, requestedCompanionId);
  if (resolved.error || !resolved.id) {
    return NextResponse.json({ error: resolved.error || "角色不存在" }, { status: resolved.status || 404 });
  }
  const companionId = resolved.id;

  const admin = createServerAdminClient();
  const result = await reviseEntry(admin, user.id, companionId, entryId, excludeTurn, null);
  if (result.failure) return result.failure;
  return NextResponse.json({ ok: true, excludedTurn: result.value.excludedTurn });
}

export async function PATCH(req: Request, { params }: RouteContext) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const { id } = await params;
  const entryId = typeof id === "string" ? id.trim() : "";
  if (!entryId || entryId.length > 128) {
    return NextResponse.json({ error: "记忆标识无效" }, { status: 400 });
  }

  const body = await req.json().catch(() => null);
  const url = new URL(req.url);
  const requestedCompanionId =
    url.searchParams.get("companion_id") ||
    (typeof body?.companion_id === "string" ? body.companion_id : null);
  const locale = body?.locale === "en" ? "en" : "zh";
  const pinOnly = Boolean(body?.pinOnly);
  const wantPinned = pinOnly || Boolean(body?.pinned);
  const excludeTurn = Boolean(body?.exclude_turn);

  const supabase = await createRouteHandlerClient();
  const resolved = await resolveOwnedCompanionId(supabase, user.id, requestedCompanionId);
  if (resolved.error || !resolved.id) {
    return NextResponse.json({ error: resolved.error || "角色不存在" }, { status: resolved.status || 404 });
  }
  const companionId = resolved.id;

  const admin = createServerAdminClient();
  const entries = await listCompanionVoiceEntries(admin, {
    userId: user.id,
    companionId,
  }).catch(() => null);
  if (!entries) {
    return NextResponse.json({ error: "读取对话记忆失败" }, { status: 503 });
  }
  const target = entries.find((item) => item.id === entryId);
  if (!target) {
    return NextResponse.json({ error: "这条对话记忆不存在或已被删除" }, { status: 404 });
  }
  if (target.kind !== "shared") {
    return NextResponse.json(
      {
        error:
          locale === "zh"
            ? "Amavey 自己的看法与计划来自对话现场，可直接在聊天中讨论或点击忘记。"
            : "Amavey’s own views and plans come from live dialogue; discuss them in chat or remove them.",
      },
      { status: 400 },
    );
  }

  if (wantPinned) {
    const membership = await getMembershipStatus(user.id);
    if (!canPinMemories(membership.tier)) {
      return NextResponse.json(
        { error: "核心记忆置顶为 Premium 会员专属权益", code: PREMIUM_REQUIRED_CODE },
        { status: 403 },
      );
    }
  }

  const rawText = pinOnly
    ? target.quote.trim()
    : typeof body?.text === "string"
      ? body.text.trim()
      : "";
  if (!rawText || rawText.length < 2 || rawText.length > 500) {
    return NextResponse.json({ error: "请输入 2 到 500 字的准确内容。" }, { status: 400 });
  }
  if (!isUserScopedMemoryText(rawText)) {
    return NextResponse.json({ error: "请填写关于你自己的事实、偏好、习惯或相处边界。" }, { status: 400 });
  }
  if (!pinOnly && !(await scanWaffoContent(rawText, locale, "input"))) {
    return NextResponse.json({ error: "这条内容未能通过安全检查，请换一种说法。" }, { status: 422 });
  }

  const category: MemoryCategoryId = isMemoryCategoryId(body?.category)
    ? body.category
    : classifyMemoryCategory({ summary: rawText });
  const memoryKey = buildManualMemoryKey(category);
  const vec = await embedText(rawText, 2000).catch(() => null);
  const embedding = vec?.length === 1024 ? JSON.stringify(vec) : null;

  const result = await reviseEntry(admin, user.id, companionId, entryId, excludeTurn, {
    memory_key: memoryKey,
    summary: rawText,
    importance: wantPinned || category === "care" ? 5 : 4,
    embedding,
    is_pinned: wantPinned,
  });
  if (result.failure) return result.failure;
  return NextResponse.json({
    ok: true,
    removedVoiceId: entryId,
    memory: {
      ...result.value.memory,
      category,
      profile_section: null,
      record_type: "summary",
      webRecall: true,
    },
  });
}
