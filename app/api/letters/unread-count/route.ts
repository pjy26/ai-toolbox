import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { getAuthUser, getMembershipStatus } from "@/lib/auth";
import { getActiveCompanionId } from "@/lib/companions";
import { countUnreadLetters, type LetterKind, type LetterStatus } from "@/lib/letter";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isMissingColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === "42703" || error.code === "PGRST204" || /column .* does not exist/i.test(error.message || "");
}

export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const membership = await getMembershipStatus(user.id);
  if (membership.tier === "free") return NextResponse.json({ unreadCount: 0, unavailable: false });

  const supabase = await createRouteHandlerClient();
  const url = new URL(req.url);
  const requestedId = url.searchParams.get("companion_id");
  const activeCompanionId =
    requestedId && UUID_RE.test(requestedId)
      ? requestedId
      : await getActiveCompanionId(supabase, user.id);
  if (!activeCompanionId) return NextResponse.json({ unreadCount: 0, unavailable: false });

  let { data, error } = await supabase
    .from("letters")
    .select("id, status, read_at, unlock_at, letter_kind")
    .eq("user_id", user.id)
    .eq("companion_id", activeCompanionId)
    .eq("status", "published")
    .is("read_at", null)
    .limit(50);

  if (isMissingColumnError(error)) {
    const fallback = await supabase
      .from("letters")
      .select("id, status, read_at")
      .eq("user_id", user.id)
      .eq("companion_id", activeCompanionId)
      .eq("status", "published")
      .is("read_at", null)
      .limit(50);
    data = fallback.data as any;
    error = fallback.error;
  }

  if (error) {
    console.warn("[letters] unread count unavailable", error.message);
    return NextResponse.json({ unreadCount: 0, unavailable: true });
  }

  const rows = (data || []) as Array<{
    status?: LetterStatus;
    read_at: string | null;
    unlock_at?: string | null;
    letter_kind?: LetterKind | null;
  }>;
  return NextResponse.json({ unreadCount: countUnreadLetters(rows), unavailable: false });
}
