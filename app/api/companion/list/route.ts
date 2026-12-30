import { getAuthUser } from "@/lib/auth";
import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { chooseActiveCompanionId, normalizeCompanionGender } from "@/lib/companions";
import { recordProductEvent } from "@/lib/product-events";
import { isValidTimeZone } from "@/lib/timezone";
import { normalizeConversationLocale } from "@/lib/conversation-context";

export const dynamic = "force-dynamic";
const PRIVATE_NO_STORE = { "Cache-Control": "private, no-store" };

// 获取当前用户的所有陪伴角色 + 每个角色的 profile / 记忆数
export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const supabase = await createRouteHandlerClient();
  const lightweight = new URL(req.url).searchParams.get("lightweight") === "1";
  const [companionsResult, settingsResult] = await Promise.all([
    supabase
      .from("companions")
      .select(`
        id,
        relationship_type,
        gender,
        companion_name,
        user_nickname,
        persona,
        relationship_stage,
        last_active_at,
        created_at,
        updated_at
      `)
      .eq("user_id", user.id)
      .order("updated_at", { ascending: false }),
    supabase.from("user_settings").select("active_companion_id").eq("user_id", user.id).maybeSingle(),
  ]);
  const { data: companions, error } = companionsResult;

  if (error) {
    console.error("[companion list] Failed to read companions", error.message);
    return NextResponse.json({ error: "读取陪伴角色失败" }, { status: 500 });
  }
  const activeCompanionId = chooseActiveCompanionId(companions || [], settingsResult.data?.active_companion_id);

  // Lightweight reads return both profiles but no profile or memory rows.
  if (lightweight) {
    return NextResponse.json({ companions: companions || [], activeCompanionId }, { headers: PRIVATE_NO_STORE });
  }

  const ids = (companions || []).map((c: any) => c.id);
  let profiles: any[] = [];
  let summaries: any[] = [];
  if (ids.length > 0) {
    const [{ data: p }, { data: s }] = await Promise.all([
      supabase.from("user_profiles").select("companion_id, profile, updated_at").in("companion_id", ids),
      supabase.from("memory_summaries").select("companion_id, id").in("companion_id", ids),
    ]);
    profiles = p || [];
    summaries = s || [];
  }

  const result = (companions || []).map((c: any) => {
    const prof = profiles.find((p: any) => p.companion_id === c.id);
    const memCount = summaries.filter((s: any) => s.companion_id === c.id).length;
    return {
      ...c,
      profile: prof?.profile || {},
      profile_updated_at: prof?.updated_at || null,
      memory_count: memCount,
    };
  });

  return NextResponse.json({ companions: result, activeCompanionId }, { headers: PRIVATE_NO_STORE });
}

// Create one of at most two fully independent profiles: female and male.
export async function POST(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json({ error: "请求格式无效" }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "请求必须是 JSON" }, { status: 400 });
  }

  const supabase = await createRouteHandlerClient();
  const userNickname =
    typeof body.user_nickname === "string" ? body.user_nickname.trim().slice(0, 32) || null : null;
  const gender = normalizeCompanionGender(typeof body.gender === "string" ? body.gender : null);
  // Amara is a romantic companion only; the friend variant has been removed.
  const relationship_type = "lover";

  const { data: existing, error: readError } = await supabase
    .from("companions")
    .select("id, gender")
    .eq("user_id", user.id);
  if (readError) {
    console.error("[companion list] Failed to verify existing profiles", readError.message);
    return NextResponse.json({ error: "读取陪伴角色失败" }, { status: 500 });
  }
  if ((existing || []).some((companion) => normalizeCompanionGender(companion.gender) === gender)) {
    return NextResponse.json({ error: "This companion profile already exists.", code: "PROFILE_EXISTS" }, { status: 409 });
  }
  if ((existing || []).length >= 2) {
    return NextResponse.json({ error: "Only two independent companion profiles are supported.", code: "PROFILE_LIMIT" }, { status: 409 });
  }

  const { data, error } = await supabase
    .from("companions")
    .insert({
      user_id: user.id,
      relationship_type,
      gender,
      profile_key: gender,
      companion_name: "Amavey",
      user_nickname: userNickname,
      persona: "gentle",
      relationship_stage: 5,
      last_active_at: null,
    })
    .select()
    .single();

  if (error) {
    console.error("[companion list] Failed to create companion", error.message);
    return NextResponse.json({ error: "创建陪伴角色失败" }, { status: 500 });
  }

  await supabase.from("user_profiles").insert({ companion_id: data.id, profile: {} });
  // R10: Initialize user_settings with browser timezone & UI locale on first creation so
  // new accounts never start stuck on UTC / 'en' before their first chat turn finishes.
  const initialTimezone =
    typeof body.timezone === "string" && isValidTimeZone(body.timezone) && body.timezone !== "UTC"
      ? body.timezone
      : null;
  const initialLocale =
    body.locale === "zh" || body.locale === "en"
      ? normalizeConversationLocale(body.locale)
      : null;
  const { data: existingSettings } = await supabase
    .from("user_settings")
    .select("timezone, locale")
    .eq("user_id", user.id)
    .maybeSingle();
  const settingsPayload: Record<string, unknown> = {
    user_id: user.id,
    active_companion_id: data.id,
  };
  if (!existingSettings) {
    if (initialTimezone) settingsPayload.timezone = initialTimezone;
    if (initialLocale) settingsPayload.locale = initialLocale;
  } else {
    if ((!existingSettings.timezone || existingSettings.timezone === "UTC") && initialTimezone) {
      settingsPayload.timezone = initialTimezone;
    }
    if ((!existingSettings.timezone || existingSettings.timezone === "UTC") && existingSettings.locale === "en" && initialLocale === "zh") {
      settingsPayload.locale = initialLocale;
    }
  }
  const { error: activateError } = await supabase.from("user_settings").upsert(
    settingsPayload,
    { onConflict: "user_id" },
  );
  if (activateError) return NextResponse.json({ error: "Profile created but could not be activated. Please run the latest migration." }, { status: 503 });

  await recordProductEvent(supabase, user.id, "companion_created", { companionId: data.id, details: { profile: gender } });
  return NextResponse.json({ companion: data, activeCompanionId: data.id }, { headers: PRIVATE_NO_STORE });
}
