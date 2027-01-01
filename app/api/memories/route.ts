import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { createServerAdminClient } from "@/lib/supabase";
import { getAuthUser } from "@/lib/auth";
import { eligibleWebNotes } from "@/lib/amara-recall";
import { webChatSessionId } from "@/lib/chat-session";
import { isMemoryEnabled } from "@/lib/user-settings";
import { readProjects } from "@/lib/amara-project-store";
import { publicArc } from "@/lib/amara-narrative";
import { listMemoryRecords } from "@/lib/memory-records";
import { clearCompanionMemories, listCompanionVoiceEntries, type VoiceMemoryItem } from "@/lib/companion-voice";
import { getActiveCompanionId } from "@/lib/companions";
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

async function resolveCompanionId(
  supabase: any,
  userId: string,
  requestedId: string | null | undefined,
): Promise<{ id: string | null; status?: number; error?: string }> {
  if (requestedId) {
    const { data: companion, error } = await supabase
      .from("companions")
      .select("id")
      .eq("id", requestedId)
      .eq("user_id", userId)
      .maybeSingle();
    if (error) return { id: null, status: 500, error: "读取角色失败" };
    if (!companion) return { id: null, status: 404, error: "角色不存在" };
    return { id: companion.id };
  }
  try {
    const activeId = await getActiveCompanionId(supabase, userId);
    return { id: activeId || null };
  } catch {
    return { id: null, status: 500, error: "读取角色失败" };
  }
}

export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const companionId = new URL(req.url).searchParams.get("companion_id");
  const supabase = await createRouteHandlerClient();

  const resolved = await resolveCompanionId(supabase, user.id, companionId);
  if (resolved.error) {
    return NextResponse.json({ error: resolved.error }, { status: resolved.status || 500 });
  }
  const companionIds = resolved.id ? [resolved.id] : [];

  try {
    const admin = createServerAdminClient();
    const [memories, voiceMemories, shelf, memoryEnabled] = await Promise.all([
      listMemoryRecords(supabase, companionIds),
      resolved.id
        ? listCompanionVoiceEntries(admin, { userId: user.id, companionId: resolved.id })
        : Promise.resolve<VoiceMemoryItem[]>([]),
      readProjects(admin),
      isMemoryEnabled(supabase, user.id),
    ]);
    const session = resolved.id && webChatSessionId(user.id, resolved.id);
    const usable = new Set((resolved.id && memoryEnabled
      ? await eligibleWebNotes(memories, admin, {userId: user.id, companionId: resolved.id},
          new Date(), AbortSignal.timeout(1800)).catch(() => [])
      : []).map(item => item.id));
    return NextResponse.json(
      {
        memories: memories.map(item => ({...item, webRecall: usable.has(item.id)})),
        voiceMemories: voiceMemories.map(item => ({...item, webRecall: memoryEnabled && item.session === session})),
        monologues: shelf?.monologues ?? [],
        narratives: shelf?.narratives ?? [],
        publicArc: shelf ? publicArc(shelf) : null,
        memoryEnabled,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return NextResponse.json({ error: "读取记忆失败" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const body = await req.json().catch(() => null);
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text || text.length < 2 || text.length > 500) {
    return NextResponse.json({ error: "请输入 2 到 500 字的偏好或说明。" }, { status: 400 });
  }
  if (!isUserScopedMemoryText(text)) {
    return NextResponse.json({ error: "请填写关于你自己的偏好、习惯或相处边界。" }, { status: 400 });
  }

  const locale = body?.locale === "en" ? "en" : "zh";
  if (!(await scanWaffoContent(text, locale, "input"))) {
    return NextResponse.json({ error: "这条内容未能通过安全检查，请换一种说法。" }, { status: 422 });
  }

  const supabase = await createRouteHandlerClient();
  const requestedCompanionId =
    typeof body?.companion_id === "string" ? body.companion_id : null;
  const resolved = await resolveCompanionId(supabase, user.id, requestedCompanionId);
  if (resolved.error) {
    return NextResponse.json({ error: resolved.error }, { status: resolved.status || 500 });
  }
  if (!resolved.id) {
    return NextResponse.json({ error: "请先开始一次聊天以创建你的空间。" }, { status: 404 });
  }

  const category: MemoryCategoryId = isMemoryCategoryId(body?.category)
    ? body.category
    : classifyMemoryCategory({ summary: text });
  const memoryKey = buildManualMemoryKey(category);
  const nowIso = new Date().toISOString();
  const vec = await embedText(text, 2000).catch(() => null);
  const embedding = vec?.length === 1024 ? JSON.stringify(vec) : null;

  const admin = createServerAdminClient();
  const { data: inserted, error: insertError } = await admin
    .from("memory_summaries")
    .insert({
      companion_id: resolved.id,
      memory_key: memoryKey,
      summary: text,
      importance: category === "care" ? 5 : 4,
      provenance: "user_edit",
      revision: 1,
      effective_at: nowIso,
      embedding,
    })
    .select("id, companion_id, summary, memory_key, importance, source_session_id, source_message_id, provenance, revision, created_at, updated_at")
    .single();

  if (insertError || !inserted) {
    return NextResponse.json({ error: "保存偏好失败，请稍后重试。" }, { status: 503 });
  }
  await invalidateCompanionSuggestionCache(admin, user.id, resolved.id);

  return NextResponse.json(
    {
      memory: {
        ...inserted,
        category,
        profile_section: null,
        record_type: "summary",
        webRecall: true,
      },
    },
    { status: 201 },
  );
}

export async function DELETE(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const body = await req.json().catch(() => null);
  const requestedCompanionId =
    new URL(req.url).searchParams.get("companion_id") ||
    (typeof body?.companion_id === "string" ? body.companion_id : null);
  const excludeHistory = Boolean(
    new URL(req.url).searchParams.get("exclude_history") === "1" || body?.exclude_history,
  );

  const supabase = await createRouteHandlerClient();
  const resolved = await resolveCompanionId(supabase, user.id, requestedCompanionId);
  if (resolved.error) {
    return NextResponse.json({ error: resolved.error }, { status: resolved.status || 500 });
  }
  if (!resolved.id) {
    return NextResponse.json({ ok: true, voiceCleared: 0, notesCleared: 0 });
  }

  const admin = createServerAdminClient();
  const outcome = await clearCompanionMemories(admin, {
    userId: user.id,
    companionId: resolved.id,
    excludeHistory,
  });
  if (!outcome.ok) {
    return NextResponse.json({ error: outcome.error }, { status: outcome.status });
  }
  await invalidateCompanionSuggestionCache(admin, user.id, resolved.id).catch(() => undefined);

  return NextResponse.json({
    ok: true,
    voiceCleared: outcome.voiceCleared,
    notesCleared: outcome.notesCleared,
  });
}
