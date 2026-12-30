import { getAuthUser, getMembershipStatus } from "@/lib/auth";
import { limitImportantPeople } from "@/lib/access";
import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@/lib/supabase-server";

export const dynamic = "force-dynamic";

async function parseObjectBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

// 删除陪伴角色（级联删除所有记忆）
export async function DELETE(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const body = await parseObjectBody(req);
  if (!body) return NextResponse.json({ error: "请求格式无效" }, { status: 400 });
  const companionId = typeof body.companion_id === "string" ? body.companion_id.trim() : "";
  if (!companionId) return NextResponse.json({ error: "缺少 companion_id" }, { status: 400 });

  const supabase = await createRouteHandlerClient();
  const { error } = await supabase
    .from("companions")
    .delete()
    .eq("id", companionId)
    .eq("user_id", user.id);

  if (error) {
    console.error("[companion manage] Failed to delete companion", error.message);
    return NextResponse.json({ error: "删除陪伴角色失败" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}

// 更新陪伴角色配置 / profile
export async function PATCH(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const body = await parseObjectBody(req);
  if (!body) return NextResponse.json({ error: "请求格式无效" }, { status: 400 });
  const companionId = typeof body.companion_id === "string" ? body.companion_id.trim() : "";
  if (!companionId) return NextResponse.json({ error: "缺少 companion_id" }, { status: 400 });

  const supabase = await createRouteHandlerClient();
  const { data: ownedCompanion, error: ownershipError } = await supabase
    .from("companions").select("id").eq("id", companionId).eq("user_id", user.id).maybeSingle();
  if (ownershipError) {
    console.error("[companion manage] Ownership verification failed", ownershipError.message);
    return NextResponse.json({ error: "验证陪伴角色失败" }, { status: 500 });
  }
  if (!ownedCompanion) return NextResponse.json({ error: "角色不存在" }, { status: 404 });

  // 更新 companion 基本信息
  const updateCompanion: Record<string, string | null> = {};
  if (body.companion_name !== undefined) {
    if (body.companion_name !== null && typeof body.companion_name !== "string") {
      return NextResponse.json({ error: "companion_name 格式无效" }, { status: 400 });
    }
    const cleanName = typeof body.companion_name === "string" ? body.companion_name.trim() : "";
    if (cleanName.length > 40) {
      return NextResponse.json({ error: "角色名称不能超过 40 个字符" }, { status: 400 });
    }
    updateCompanion.companion_name = cleanName || null;
  }
  if (body.user_nickname !== undefined) {
    if (body.user_nickname !== null && typeof body.user_nickname !== "string") {
      return NextResponse.json({ error: "user_nickname 格式无效" }, { status: 400 });
    }
    const cleanNick = typeof body.user_nickname === "string" ? body.user_nickname.trim() : "";
    if (cleanNick.length > 32) {
      return NextResponse.json({ error: "称呼不能超过 32 个字符" }, { status: 400 });
    }
    updateCompanion.user_nickname = cleanNick || null;
  }
  // Gender is the identity key of an independent profile, not a mutable label.
  // Create/switch profiles through /api/companion/list instead.

  if (Object.keys(updateCompanion).length > 0) {
    const { error } = await supabase
      .from("companions")
      .update(updateCompanion)
      .eq("id", companionId)
      .eq("user_id", user.id);
    if (error) {
      console.error("[companion manage] Failed to update companion", error.message);
      return NextResponse.json({ error: "更新角色配置失败" }, { status: 500 });
    }
  }

  // 更新 profile（jsonb）；Free 最多保留一位重要的人。
  if (body.profile !== undefined) {
    if (!body.profile || typeof body.profile !== "object" || Array.isArray(body.profile)) {
      return NextResponse.json({ error: "profile 格式无效" }, { status: 400 });
    }
    const membership = await getMembershipStatus(user.id);
    const nextProfile: Record<string, unknown> = { ...(body.profile as Record<string, unknown>) };
    if (Array.isArray(nextProfile.important_people)) {
      nextProfile.important_people = limitImportantPeople(nextProfile.important_people, membership.tier);
    }
    const { error } = await supabase
      .from("user_profiles")
      .upsert({ companion_id: companionId, profile: nextProfile }, { onConflict: "companion_id" });
    if (error) {
      console.error("[companion manage] Failed to update profile", error.message);
      return NextResponse.json({ error: "更新档案失败" }, { status: 500 });
    }
  }

  return NextResponse.json({ ok: true });
}
