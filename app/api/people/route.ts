import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { createServerAdminClient } from "@/lib/supabase";
import { getAuthUser, getMembershipStatus } from "@/lib/auth";
import { getActiveCompanionId } from "@/lib/companions";
import {
  importantPeopleLimit,
  limitImportantPeople,
  MEMBERSHIP_REQUIRED_CODE,
} from "@/lib/access";
import {
  normalizePeopleList,
  normalizePersonKey,
  serializePeopleList,
  type ImportantPerson,
} from "@/lib/people-records";
import { scanWaffoContent } from "@/lib/content-safety";
import { invalidateCompanionSuggestionCache } from "@/lib/suggestion-cache-invalidation";

export const dynamic = "force-dynamic";

async function loadOwnedCompanionAndProfile(
  supabase: any,
  userId: string,
  requestedCompanionId: string | null | undefined,
) {
  let companionId: string | null = null;
  if (requestedCompanionId) {
    const { data, error } = await supabase
      .from("companions")
      .select("id")
      .eq("id", requestedCompanionId)
      .eq("user_id", userId)
      .maybeSingle();
    if (error) return { error: "读取角色失败", status: 500 as const };
    if (!data) return { error: "角色不存在", status: 404 as const };
    companionId = data.id;
  } else {
    try {
      companionId = await getActiveCompanionId(supabase, userId);
    } catch {
      return { error: "读取角色失败", status: 500 as const };
    }
  }
  if (!companionId) {
    return { companionId: null, profile: {} as Record<string, unknown> };
  }

  const admin = createServerAdminClient();
  const { data: profileRow, error: profileError } = await admin
    .from("user_profiles")
    .select("profile")
    .eq("companion_id", companionId)
    .maybeSingle();
  if (profileError) return { error: "读取人物记录失败", status: 500 as const };
  const profile =
    profileRow?.profile && typeof profileRow.profile === "object"
      ? (profileRow.profile as Record<string, unknown>)
      : {};
  return { companionId, profile };
}

async function savePeople(
  userId: string,
  companionId: string,
  profile: Record<string, unknown>,
  people: ImportantPerson[],
) {
  const admin = createServerAdminClient();
  const { data, error } = await admin.rpc("replace_voice_people", {
    p_user: userId,
    p_companion: companionId,
    p_expected: profile.important_people ?? null,
    p_people: serializePeopleList(people),
  });
  if (error || data !== true) return error ?? new Error("People changed");
  await invalidateCompanionSuggestionCache(admin, userId, companionId);
  return null;
}

export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const supabase = await createRouteHandlerClient();
  const requestedId = new URL(req.url).searchParams.get("companion_id");
  const [membership, loaded] = await Promise.all([
    getMembershipStatus(user.id),
    loadOwnedCompanionAndProfile(supabase, user.id, requestedId),
  ]);
  if ("error" in loaded) {
    return NextResponse.json({ error: loaded.error }, { status: loaded.status });
  }

  const allPeople = normalizePeopleList(loaded.profile.important_people);
  const limit = importantPeopleLimit(membership.tier);
  const visible = limitImportantPeople(allPeople, membership.tier);

  return NextResponse.json(
    {
      companionId: loaded.companionId,
      people: visible,
      totalCount: allPeople.length,
      limit,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function POST(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const body = await req.json().catch(() => null);
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const relation = typeof body?.relation === "string" ? body.relation.trim() : "";
  const note = typeof body?.note === "string" ? body.note.trim() : "";
  const locale = body?.locale === "en" ? "en" : "zh";

  if (!name || name.length > 60) {
    return NextResponse.json({ error: "请输入有效的名字或称呼（60 字以内）。" }, { status: 400 });
  }
  if (relation.length > 40 || note.length > 500) {
    return NextResponse.json({ error: "关系或备注超出长度限制。" }, { status: 400 });
  }
  const combined = [name, relation, note].filter(Boolean).join(" ");
  if (!(await scanWaffoContent(combined, locale, "input"))) {
    return NextResponse.json({ error: "内容未能通过安全检查，请调整后再试。" }, { status: 422 });
  }

  const supabase = await createRouteHandlerClient();
  const requestedId = typeof body?.companion_id === "string" ? body.companion_id : null;
  const [membership, loaded] = await Promise.all([
    getMembershipStatus(user.id),
    loadOwnedCompanionAndProfile(supabase, user.id, requestedId),
  ]);
  if ("error" in loaded) {
    return NextResponse.json({ error: loaded.error }, { status: loaded.status });
  }
  if (!loaded.companionId) {
    return NextResponse.json({ error: "请先开始一次聊天以创建你的空间。" }, { status: 404 });
  }

  const people = normalizePeopleList(loaded.profile.important_people);
  const limit = importantPeopleLimit(membership.tier);
  const nowIso = new Date().toISOString();
  const key = normalizePersonKey(name);
  const existing = people.find((item) => normalizePersonKey(item.name) === key);

  if (existing) {
    existing.keepPerson = true;
    if (relation) { existing.relation = relation; delete existing.voiceRelationTurnId; }
    if (note && !existing.updates.some((u) => u.text === note)) {
      existing.updates = [{ text: note, at: nowIso }, ...existing.updates].slice(0, 20);
    }
    existing.updated_at = nowIso;
  } else {
    if (limit !== null && people.length >= limit) {
      return NextResponse.json(
        { error: "Free 方案可记录 1 位重要的人，升级 Plus 即可记录不限人数。", code: MEMBERSHIP_REQUIRED_CODE },
        { status: 403 },
      );
    }
    people.push({
      id: `person_${Buffer.from(key, "utf8").toString("base64url").slice(0, 32)}_${Date.now().toString(36)}`,
      name,
      relation,
      keepPerson: true,
      updates: note ? [{ text: note, at: nowIso }] : [],
      updated_at: nowIso,
      extraDetails: [],
    });
  }

  const writeError = await savePeople(user.id, loaded.companionId, loaded.profile, people);
  if (writeError) {
    return NextResponse.json({ error: "保存人物记录失败，请稍后重试。" }, { status: 503 });
  }
  return NextResponse.json(
    { people: limitImportantPeople(people, membership.tier), totalCount: people.length, limit },
    { status: 201 },
  );
}

export async function PATCH(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const body = await req.json().catch(() => null);
  const id = typeof body?.id === "string" ? body.id.trim() : "";
  if (!id) return NextResponse.json({ error: "缺少人物标识" }, { status: 400 });

  const nextName = typeof body?.name === "string" ? body.name.trim() : undefined;
  const nextRelation = typeof body?.relation === "string" ? body.relation.trim() : undefined;
  const addNote = typeof body?.addNote === "string" ? body.addNote.trim() : "";
  const removeNoteIndex =
    typeof body?.removeNoteIndex === "number" && Number.isInteger(body.removeNoteIndex)
      ? body.removeNoteIndex
      : null;
  const locale = body?.locale === "en" ? "en" : "zh";

  if (nextName !== undefined && (!nextName || nextName.length > 60)) {
    return NextResponse.json({ error: "名字需在 1 到 60 字之间。" }, { status: 400 });
  }
  if (nextRelation !== undefined && nextRelation.length > 40) {
    return NextResponse.json({ error: "关系标签需在 40 字以内。" }, { status: 400 });
  }
  if (addNote.length > 500) {
    return NextResponse.json({ error: "近况记录需在 500 字以内。" }, { status: 400 });
  }

  const combined = [nextName, nextRelation, addNote].filter(Boolean).join(" ");
  if (combined && !(await scanWaffoContent(combined, locale, "input"))) {
    return NextResponse.json({ error: "内容未能通过安全检查，请调整后再试。" }, { status: 422 });
  }

  const supabase = await createRouteHandlerClient();
  const requestedId = typeof body?.companion_id === "string" ? body.companion_id : null;
  const [membership, loaded] = await Promise.all([
    getMembershipStatus(user.id),
    loadOwnedCompanionAndProfile(supabase, user.id, requestedId),
  ]);
  if ("error" in loaded) {
    return NextResponse.json({ error: loaded.error }, { status: loaded.status });
  }
  if (!loaded.companionId) {
    return NextResponse.json({ error: "角色不存在" }, { status: 404 });
  }

  const people = normalizePeopleList(loaded.profile.important_people);
  const target = people.find((item) => item.id === id);
  if (!target) {
    return NextResponse.json({ error: "未找到该人物记录" }, { status: 404 });
  }

  const nowIso = new Date().toISOString();
  if (nextName) target.name = nextName;
  if (nextName || nextRelation !== undefined || addNote) target.keepPerson = true;
  if (nextRelation !== undefined) { target.relation = nextRelation; delete target.voiceRelationTurnId; }
  if (removeNoteIndex !== null && removeNoteIndex >= 0 && removeNoteIndex < target.updates.length) {
    target.updates.splice(removeNoteIndex, 1);
  }
  if (addNote && !target.updates.some((item) => item.text === addNote)) {
    target.updates = [{ text: addNote, at: nowIso }, ...target.updates].slice(0, 20);
  }
  target.updated_at = nowIso;

  const writeError = await savePeople(user.id, loaded.companionId, loaded.profile, people);
  if (writeError) {
    return NextResponse.json({ error: "更新人物记录失败，请稍后重试。" }, { status: 503 });
  }
  const limit = importantPeopleLimit(membership.tier);
  return NextResponse.json({
    people: limitImportantPeople(people, membership.tier),
    totalCount: people.length,
    limit,
  });
}

export async function DELETE(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const body = await req.json().catch(() => null);
  const id = typeof body?.id === "string" ? body.id.trim() : "";
  if (!id) return NextResponse.json({ error: "缺少人物标识" }, { status: 400 });

  const supabase = await createRouteHandlerClient();
  const requestedId = typeof body?.companion_id === "string" ? body.companion_id : null;
  const [membership, loaded] = await Promise.all([
    getMembershipStatus(user.id),
    loadOwnedCompanionAndProfile(supabase, user.id, requestedId),
  ]);
  if ("error" in loaded) {
    return NextResponse.json({ error: loaded.error }, { status: loaded.status });
  }
  if (!loaded.companionId) {
    return NextResponse.json({ error: "角色不存在" }, { status: 404 });
  }

  const people = normalizePeopleList(loaded.profile.important_people);
  const nextPeople = people.filter((item) => item.id !== id);
  if (nextPeople.length === people.length) {
    return NextResponse.json({ error: "未找到该人物记录" }, { status: 404 });
  }

  const writeError = await savePeople(user.id, loaded.companionId, loaded.profile, nextPeople);
  if (writeError) {
    return NextResponse.json({ error: "删除人物记录失败，请稍后重试。" }, { status: 503 });
  }
  const limit = importantPeopleLimit(membership.tier);
  return NextResponse.json({
    people: limitImportantPeople(nextPeople, membership.tier),
    totalCount: nextPeople.length,
    limit,
  });
}
