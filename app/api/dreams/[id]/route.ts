import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { createServerAdminClient } from "@/lib/supabase";
import { getAuthUser, getMembershipStatus } from "@/lib/auth";
import { canAccessConsoleFeature, MEMBERSHIP_REQUIRED_CODE } from "@/lib/access";
import { DREAM_SELECT } from "@/lib/dream";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export type ResolvedDreamSource = {
  kind: "message" | "memory" | "event";
  text: string;
  at: string | null;
};

async function getOwnedDream(userId: string, dreamId: string) {
  const membership = await getMembershipStatus(userId);
  if (!canAccessConsoleFeature(membership.tier, "dreams")) {
    return { error: NextResponse.json({ error: "Plus membership required", code: MEMBERSHIP_REQUIRED_CODE }, { status: 403 }) };
  }
  const supabase = await createRouteHandlerClient();
  const { data: dream, error } = await supabase
    .from("dream_entries")
    .select(DREAM_SELECT)
    .eq("id", dreamId)
    .eq("status", "published")
    .maybeSingle();
  if (error) return { error: NextResponse.json({ error: "读取梦境失败" }, { status: 500 }) };
  if (!dream) return { error: NextResponse.json({ error: "梦境不存在" }, { status: 404 }) };

  const { data: companion, error: companionError } = await supabase
    .from("companions")
    .select("id")
    .eq("id", dream.companion_id)
    .eq("user_id", userId)
    .maybeSingle();
  if (companionError) return { error: NextResponse.json({ error: "校验角色失败" }, { status: 500 }) };
  if (!companion) return { error: NextResponse.json({ error: "梦境不存在" }, { status: 404 }) };
  return { supabase, dream };
}

function clip(value: string, max = 140): string {
  const clean = value.trim().replace(/\s+/g, " ");
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

async function resolveDreamSources(
  userId: string,
  dream: {
    companion_id: string;
    source_message_ids?: string[] | null;
    source_memory_ids?: string[] | null;
    source_event_ids?: string[] | null;
  },
): Promise<ResolvedDreamSource[]> {
  const messageIds = Array.isArray(dream.source_message_ids) ? dream.source_message_ids.slice(0, 4) : [];
  const memoryIds = Array.isArray(dream.source_memory_ids) ? dream.source_memory_ids.slice(0, 4) : [];
  const eventIds = Array.isArray(dream.source_event_ids) ? dream.source_event_ids.slice(0, 3) : [];
  if (messageIds.length === 0 && memoryIds.length === 0 && eventIds.length === 0) return [];

  try {
    const admin = createServerAdminClient();
    const [messagesRes, memoriesRes, eventsRes] = await Promise.all([
      messageIds.length > 0
        ? admin
            .from("memory_eligible_messages")
            .select("id, content, created_at, role, chat_sessions!inner(companion_id, user_id)")
            .in("id", messageIds)
            .eq("role", "user")
            .eq("chat_sessions.companion_id", dream.companion_id)
            .eq("chat_sessions.user_id", userId)
        : Promise.resolve({ data: [], error: null }),
      memoryIds.length > 0
        ? admin
            .from("memory_summaries")
            .select("id, summary, updated_at, created_at")
            .eq("companion_id", dream.companion_id)
            .in("id", memoryIds)
        : Promise.resolve({ data: [], error: null }),
      eventIds.length > 0
        ? admin
            .from("relationship_events")
            .select("id, description, occurred_at, created_at")
            .eq("companion_id", dream.companion_id)
            .in("id", eventIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

    const sources: ResolvedDreamSource[] = [];
    for (const msg of (messagesRes.data || []) as Array<{ content?: string; created_at?: string }>) {
      if (typeof msg.content === "string" && msg.content.trim()) {
        sources.push({ kind: "message", text: clip(msg.content), at: msg.created_at || null });
      }
    }
    for (const mem of (memoriesRes.data || []) as Array<{ summary?: string; updated_at?: string; created_at?: string }>) {
      if (typeof mem.summary === "string" && mem.summary.trim()) {
        sources.push({ kind: "memory", text: clip(mem.summary), at: mem.updated_at || mem.created_at || null });
      }
    }
    for (const ev of (eventsRes.data || []) as Array<{ description?: string; occurred_at?: string; created_at?: string }>) {
      if (typeof ev.description === "string" && ev.description.trim()) {
        sources.push({ kind: "event", text: clip(ev.description), at: ev.occurred_at || ev.created_at || null });
      }
    }
    return sources;
  } catch {
    return [];
  }
}

export async function GET(_req: Request, { params }: RouteContext) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const result = await getOwnedDream(user.id, (await params).id);
  if (result.error) return result.error;
  const sources = await resolveDreamSources(user.id, result.dream!);
  return NextResponse.json(
    { dream: result.dream, sources },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function DELETE(_req: Request, { params }: RouteContext) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const result = await getOwnedDream(user.id, (await params).id);
  if (result.error) return result.error;

  const { error } = await result.supabase!
    .from("dream_entries")
    .update({ status: "deleted" })
    .eq("id", (await params).id)
    .eq("companion_id", result.dream!.companion_id)
    .eq("status", "published");
  if (error) return NextResponse.json({ error: "删除梦境失败" }, { status: 500 });
  return NextResponse.json({ ok: true });
}
