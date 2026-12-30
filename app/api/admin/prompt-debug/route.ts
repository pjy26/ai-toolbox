import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { createServerAdminClient } from "@/lib/supabase";
import { PROMPT_DEBUG_RETENTION_DAYS, resolvePromptDebugMode } from "@/lib/prompt-debug";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function status() {
  return {
    mode: resolvePromptDebugMode(),
    retentionDays: PROMPT_DEBUG_RETENTION_DAYS,
    userIdsConfigured: Boolean(
      (process.env.COMPANION_PROMPT_DEBUG_USER_IDS || process.env.ADMIN_USER_IDS || "").trim(),
    ),
  };
}

function tableMissing(error: { code?: string; message?: string } | null) {
  return Boolean(
    error &&
      (error.code === "42P01" || error.code === "PGRST205" || /does not exist|schema cache/i.test(error.message || "")),
  );
}

export async function GET(req: Request) {
  const { error: authError } = await requireAdmin();
  if (authError) return authError;

  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  const userId = url.searchParams.get("user_id");
  const rawLimit = Number(url.searchParams.get("limit") || 30);
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, Math.floor(rawLimit))) : 30;
  const db = createServerAdminClient();

  if (id) {
    if (!UUID_RE.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
    const { data, error } = await db.from("companion_prompt_debug").select("*").eq("id", id).maybeSingle();
    if (error) {
      return NextResponse.json(
        { error: tableMissing(error) ? "TABLE_MISSING" : "Query failed", ...status() },
        { status: tableMissing(error) ? 404 : 500 },
      );
    }
    if (!data) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ record: data, ...status() }, { headers: { "Cache-Control": "private, no-store" } });
  }

  let query = db
    .from("companion_prompt_debug")
    .select("id, created_at, user_id, companion_id, status, model, user_message, message_stats, final_reply, meta");
  if (userId && UUID_RE.test(userId)) query = query.eq("user_id", userId);
  const { data, error } = await query.order("created_at", { ascending: false }).limit(limit);
  if (error) {
    return NextResponse.json(
      { records: [], tableMissing: tableMissing(error), error: tableMissing(error) ? "TABLE_MISSING" : "Query failed", ...status() },
      { status: tableMissing(error) ? 200 : 500 },
    );
  }
  return NextResponse.json({ records: data || [], tableMissing: false, ...status() }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function DELETE() {
  const { error: authError } = await requireAdmin();
  if (authError) return authError;
  const db = createServerAdminClient();
  const { error } = await db
    .from("companion_prompt_debug")
    .delete()
    .gte("created_at", "1970-01-01T00:00:00Z");
  if (error) return NextResponse.json({ error: "Delete failed" }, { status: 500 });
  return NextResponse.json({ ok: true });
}
