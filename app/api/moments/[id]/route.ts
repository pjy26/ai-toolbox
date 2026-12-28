import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { createServerAdminClient } from "@/lib/supabase";
import { getAuthUser, getMembershipStatus } from "@/lib/auth";
import { canAccessConsoleFeature, MEMBERSHIP_REQUIRED_CODE } from "@/lib/access";
import { deleteCompanionVoiceEntry } from "@/lib/companion-voice";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ id: string }> };

export async function DELETE(_req: Request, { params }: RouteContext) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const membership = await getMembershipStatus(user.id);
  if (!canAccessConsoleFeature(membership.tier, "moments")) {
    return NextResponse.json(
      { error: "Plus membership required", code: MEMBERSHIP_REQUIRED_CODE },
      { status: 403 },
    );
  }

  const { id } = await params;
  const supabase = await createRouteHandlerClient();
  const admin = createServerAdminClient();

  if (id.startsWith("voice:")) {
    const entryId = id.slice("voice:".length).trim();
    if (!entryId) return NextResponse.json({ error: "瞬间不存在" }, { status: 404 });
    const { data: companions, error: compErr } = await supabase
      .from("companions")
      .select("id")
      .eq("user_id", user.id);
    if (compErr) return NextResponse.json({ error: "读取瞬间失败" }, { status: 500 });
    for (const row of (companions || []) as Array<{ id: string }>) {
      const outcome = await deleteCompanionVoiceEntry(admin, {
        userId: user.id,
        companionId: row.id,
        entryId,
      });
      if (outcome.ok) return NextResponse.json({ ok: true });
      if (outcome.status !== 404) {
        return NextResponse.json({ error: outcome.error }, { status: outcome.status });
      }
    }
    return NextResponse.json({ error: "瞬间不存在" }, { status: 404 });
  }

  const { data: eventRow, error: readError } = await supabase
    .from("relationship_events")
    .select("id, companion_id")
    .eq("id", id)
    .maybeSingle();
  if (readError) return NextResponse.json({ error: "读取瞬间失败" }, { status: 500 });
  if (!eventRow) return NextResponse.json({ error: "瞬间不存在" }, { status: 404 });

  const { data: owned, error: ownerError } = await supabase
    .from("companions")
    .select("id")
    .eq("id", eventRow.companion_id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (ownerError) return NextResponse.json({ error: "验证归属失败" }, { status: 500 });
  if (!owned) return NextResponse.json({ error: "瞬间不存在" }, { status: 404 });

  const { error: deleteError } = await admin
    .from("relationship_events")
    .delete()
    .eq("id", id)
    .eq("companion_id", owned.id);
  if (deleteError) return NextResponse.json({ error: "删除瞬间失败" }, { status: 503 });

  return NextResponse.json({ ok: true });
}
