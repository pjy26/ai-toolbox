import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { getAuthUser, getMembershipStatus } from "@/lib/auth";
import { canAccessConsoleFeature, MEMBERSHIP_REQUIRED_CODE } from "@/lib/access";
import { getActiveCompanionId } from "@/lib/companions";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const membership = await getMembershipStatus(user.id);
  if (!canAccessConsoleFeature(membership.tier, "moments")) {
    return NextResponse.json(
      { error: "Plus membership required", code: MEMBERSHIP_REQUIRED_CODE },
      { status: 403 },
    );
  }

  const supabase = await createRouteHandlerClient();
  const requestedId = new URL(req.url).searchParams.get("companion_id");

  let companionId: string | null = null;
  if (requestedId) {
    const { data, error } = await supabase
      .from("companions")
      .select("id")
      .eq("id", requestedId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) return NextResponse.json({ error: "读取角色失败" }, { status: 500 });
    if (!data) return NextResponse.json({ error: "角色不存在" }, { status: 404 });
    companionId = data.id;
  } else {
    try {
      companionId = await getActiveCompanionId(supabase, user.id);
    } catch {
      return NextResponse.json({ error: "读取角色失败" }, { status: 500 });
    }
  }

  if (!companionId) {
    return NextResponse.json({ companion: null, moments: [] });
  }

  const [companionResult, eventsResult] = await Promise.all([
    supabase
      .from("companions")
      .select("id, companion_name, user_nickname, relationship_type")
      .eq("id", companionId)
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase
      .from("relationship_events")
      .select("id, companion_id, description, event_type, occurred_at, importance, created_at")
      .eq("companion_id", companionId)
      .order("occurred_at", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(100),
  ]);

  if (companionResult.error || eventsResult.error) {
    return NextResponse.json({ error: "读取共同瞬间失败" }, { status: 500 });
  }

  return NextResponse.json(
    {
      companion: companionResult.data || null,
      moments: eventsResult.data || [],
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
