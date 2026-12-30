import { getAuthUser } from "@/lib/auth";
import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@/lib/supabase-server";

export const dynamic = "force-dynamic";

const GENDERS = ["男", "女", "保密"] as const;
type AllowedGender = (typeof GENDERS)[number];

// 获取当前用户的基本资料（昵称 / 性别）
export async function GET() {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const supabase = await createRouteHandlerClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("username, gender")
    .eq("id", user.id)
    .single();

  if (error) {
    console.error("[profile] Failed to read profile", error.message);
    return NextResponse.json({ error: "读取资料失败" }, { status: 500 });
  }
  return NextResponse.json(
    { username: data?.username || null, gender: data?.gender || null },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

// 更新性别（首次进入引导 + 以后修改都走这里）
export async function PATCH(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  let body: { gender?: unknown };
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json({ error: "请求格式无效" }, { status: 400 });
    }
    body = parsed as { gender?: unknown };
  } catch {
    return NextResponse.json({ error: "请求必须是 JSON" }, { status: 400 });
  }

  if (typeof body.gender !== "string" || !GENDERS.includes(body.gender as AllowedGender)) {
    return NextResponse.json({ error: "性别取值无效" }, { status: 400 });
  }

  const supabase = await createRouteHandlerClient();
  const { error } = await supabase
    .from("profiles")
    .update({ gender: body.gender })
    .eq("id", user.id);

  if (error) {
    console.error("[profile] Failed to update gender", error.message);
    return NextResponse.json({ error: "更新资料失败" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
