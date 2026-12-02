import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { getAuthUser, getMembershipStatus } from "@/lib/auth";
import { canAccessConsoleFeature, MEMBERSHIP_REQUIRED_CODE } from "@/lib/access";
import {
  isLetterTimeLocked,
  LETTER_DETAIL_SELECT,
  LETTER_RICH_DETAIL_SELECT,
  type LetterDetail,
} from "@/lib/letter";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };
const LETTER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isMissingColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === "42703" || error.code === "PGRST204" || /column .* does not exist/i.test(error.message || "");
}

async function getOwnedLetter(userId: string, letterId: string) {
  const membership = await getMembershipStatus(userId);
  if (!canAccessConsoleFeature(membership.tier, "letters")) {
    return { error: NextResponse.json({ error: "Plus membership required", code: MEMBERSHIP_REQUIRED_CODE }, { status: 403 }) };
  }
  if (!LETTER_ID.test(letterId)) return { error: NextResponse.json({ error: "信件不存在" }, { status: 404 }) };
  const supabase = await createRouteHandlerClient();
  let hasV2Columns = true;
  let { data: letter, error } = await supabase
    .from("letters")
    .select(LETTER_RICH_DETAIL_SELECT)
    .eq("id", letterId)
    .eq("user_id", userId)
    .eq("status", "published")
    .maybeSingle();

  if (isMissingColumnError(error)) {
    hasV2Columns = false;
    const fallback = await supabase
      .from("letters")
      .select(LETTER_DETAIL_SELECT)
      .eq("id", letterId)
      .eq("user_id", userId)
      .eq("status", "published")
      .maybeSingle();
    letter = fallback.data as any;
    error = fallback.error;
  }

  if (error) return { error: NextResponse.json({ error: "读取信件失败" }, { status: 500 }) };
  if (!letter) return { error: NextResponse.json({ error: "信件不存在" }, { status: 404 }) };
  return { supabase, letter: letter as unknown as LetterDetail, hasV2Columns };
}

export async function GET(_req: Request, { params }: RouteContext) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const result = await getOwnedLetter(user.id, (await params).id);
  if (result.error) return result.error;

  // Server-enforced time lock: NEVER expose future Time Capsule or in-transit Slow-Mail prose early.
  if (isLetterTimeLocked(result.letter!)) {
    return NextResponse.json(
      {
        error: "这封信还在路上，尚未到拆封时间",
        code: "LETTER_LOCKED",
        unlock_at: result.letter!.unlock_at,
      },
      { status: 403 },
    );
  }

  return NextResponse.json({ letter: result.letter }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PATCH(_req: Request, { params }: RouteContext) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const letterId = (await params).id;
  const result = await getOwnedLetter(user.id, letterId);
  if (result.error) return result.error;

  if (isLetterTimeLocked(result.letter!)) {
    return NextResponse.json(
      {
        error: "尚未到拆封时间",
        code: "LETTER_LOCKED",
        unlock_at: result.letter!.unlock_at,
      },
      { status: 403 },
    );
  }

  const alreadyRead = Boolean(result.letter!.read_at);
  const alreadyUnsealed = !result.hasV2Columns || Boolean(result.letter!.unsealed_at);
  if (alreadyRead && alreadyUnsealed) {
    return NextResponse.json({ letter: result.letter });
  }

  const nowIso = new Date().toISOString();
  const updatePayload = result.hasV2Columns
    ? {
        read_at: result.letter!.read_at || nowIso,
        unsealed_at: result.letter!.unsealed_at || nowIso,
      }
    : { read_at: nowIso };
  const selectCols = result.hasV2Columns ? LETTER_RICH_DETAIL_SELECT : LETTER_DETAIL_SELECT;

  let { data: updated, error } = await result.supabase!
    .from("letters")
    .update(updatePayload)
    .eq("id", letterId)
    .eq("user_id", user.id)
    .eq("status", "published")
    .select(selectCols)
    .maybeSingle();

  if (result.hasV2Columns && isMissingColumnError(error)) {
    const fallback = await result.supabase!
      .from("letters")
      .update({ read_at: result.letter!.read_at || nowIso })
      .eq("id", letterId)
      .eq("user_id", user.id)
      .eq("status", "published")
      .select(LETTER_DETAIL_SELECT)
      .maybeSingle();
    updated = fallback.data as any;
    error = fallback.error;
  }

  if (error) return NextResponse.json({ error: "标记已读失败" }, { status: 500 });
  if (updated) return NextResponse.json({ letter: updated });

  const refreshed = await getOwnedLetter(user.id, letterId);
  if (refreshed.error) return refreshed.error;
  return NextResponse.json({ letter: refreshed.letter });
}

export async function DELETE(_req: Request, { params }: RouteContext) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const letterId = (await params).id;
  const result = await getOwnedLetter(user.id, letterId);
  if (result.error) return result.error;

  const { error } = await result.supabase!
    .from("letters")
    .update({ status: "deleted" })
    .eq("id", letterId)
    .eq("user_id", user.id)
    .eq("status", "published");
  if (error) return NextResponse.json({ error: "删除信件失败" }, { status: 500 });
  return NextResponse.json({ ok: true });
}
