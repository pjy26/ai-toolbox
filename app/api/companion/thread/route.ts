import { mamoPresentations } from "@/lib/mamo-memory";
import { NextResponse } from "next/server";
import { getAuthUser, getMembershipStatus } from "@/lib/auth";
import { canAccessConsoleFeature } from "@/lib/access";
import { proactiveGreetingDecision } from "@/lib/conversation-context";
import { loadTodayDreamHook } from "@/lib/proactive-greeting";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { createServerAdminClient } from "@/lib/supabase";
import { decodeThreadCursor, encodeThreadCursor, normalizeThreadLimit } from "@/lib/thread-cursor";
import { resolveEffectiveTimeZone } from "@/lib/timezone";

export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const companionId = searchParams.get("companion_id");
  if (!companionId) return NextResponse.json({ error: "缺少 companion_id" }, { status: 400 });
  const rawBefore = searchParams.get("before");
  const before = decodeThreadCursor(rawBefore);
  if (rawBefore && !before) return NextResponse.json({ error: "无效的历史游标" }, { status: 400 });
  const limit = normalizeThreadLimit(searchParams.get("limit"));
  const requestedTimezone = searchParams.get("timezone");

  const supabase = await createRouteHandlerClient();
  const [{ data: companion, error: companionError }, tzRes] = await Promise.all([
    supabase
      .from("companions")
      .select("id")
      .eq("id", companionId)
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase
      .from("user_settings")
      .select("timezone")
      .eq("user_id", user.id)
      .maybeSingle(),
  ]);
  const timezone = resolveEffectiveTimeZone(tzRes.data?.timezone, requestedTimezone);
  if (companionError || !companion) {
    return NextResponse.json({ error: "陪伴角色不存在" }, { status: 404 });
  }

  const admin = createServerAdminClient();
  const { data: sessionId, error: sessionError } = await admin.rpc("ensure_primary_session", {
    p_user: user.id,
    p_companion: companionId,
  });
  if (sessionError || !sessionId) {
    console.error("thread 主线会话不可用:", sessionError?.message);
    return NextResponse.json({ error: "聊天记录暂时不可用", code: "THREAD_UNAVAILABLE" }, { status: 503 });
  }

  const pagePromise = admin.rpc("companion_thread_page", {
    p_user: user.id,
    p_companion: companionId,
    p_before: before?.created_at || null,
    p_before_id: before?.id || null,
    p_limit: limit + 1,
  });
  const statePromise = before
    ? Promise.resolve({ data: null, error: null })
    : admin.rpc("companion_proactive_state", {
        p_user: user.id,
        p_companion: companionId,
      });
  const membershipPromise = before ? Promise.resolve(null) : getMembershipStatus(user.id);
  const [pageResult, stateResult, membership] = await Promise.all([
    pagePromise,
    statePromise,
    membershipPromise,
  ]);
  if (pageResult.error || (!before && stateResult.error)) {
    console.error("thread 历史读取失败:", pageResult.error?.message || stateResult.error?.message);
    return NextResponse.json({ error: "聊天记录暂时不可用", code: "THREAD_UNAVAILABLE" }, { status: 503 });
  }

  const descending = Array.isArray(pageResult.data) ? pageResult.data : [];
  const hasMore = descending.length > limit;
  const page = descending.slice(0, limit).reverse();
  const effects = await mamoPresentations(admin, user.id, companionId,
    page.filter(row => row.role === "assistant").map(row => row.id));
  const messages = page.map(row => effects.has(row.id) ? { ...row, mamo: effects.get(row.id) } : row);
  const state = stateResult.data as {
    has_messages?: boolean;
    last_message?: {
      role: "user" | "assistant";
      created_at: string;
      is_proactive: boolean;
    } | null;
    last_proactive_at?: string | null;
  } | null;

  let greetingDue = false;
  if (!before && state) {
    const now = new Date();
    const dream = await loadTodayDreamHook(supabase, {
      companionId,
      lastMessageAt: state.last_message?.created_at,
      now,
      timezone,
      canUseDreams: membership ? canAccessConsoleFeature(membership.tier, "dreams") : false,
    });
    greetingDue = proactiveGreetingDecision({
      now,
      timezone,
      hasMessages: Boolean(state.has_messages),
      lastMessage: state.last_message,
      lastProactiveAt: state.last_proactive_at,
      dreamDue: Boolean(dream),
    }).due;
  }

  return NextResponse.json({
    session_id: sessionId,
    messages,
    has_more: hasMore,
    next_before: hasMore && messages[0] ? encodeThreadCursor(messages[0]) : null,
    greeting_due: greetingDue,
  });
}
