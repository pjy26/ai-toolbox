import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { createServerAdminClient } from "@/lib/supabase";
import { normalizePetName, parsePetUpdate, type MamoContext, type PetResponse } from "@/lib/pet";
import { resolveEffectiveTimeZone } from "@/lib/timezone";

export const dynamic = "force-dynamic";
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

function failure(status: number) {
  return NextResponse.json({ error: "Pet request failed" }, { status });
}

function response(state: MamoContext) {
  const { pet, invite_turn_id, declined } = state;
  return NextResponse.json({ pet, invite_turn_id, declined } satisfies PetResponse, {
    headers: { "Cache-Control": "private, no-store" },
  });
}

async function handlePet(req: Request) {
  const db = await createRouteHandlerClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return failure(401);
  const id = new URL(req.url).searchParams.get("companion_id");
  if (!id || !uuid.test(id)) return failure(400);
  const admin = createServerAdminClient();
  const scope = { p_companion: id, p_user: user.id };
  if (req.method === "GET" || req.method === "HEAD") {
    const { data, error } = await admin.rpc("mamo_context", scope);
    return error ? failure(500) : data ? response(data) : failure(404);
  }
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json") return failure(415);
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return failure(400);
  let action: string;
  let name: string | null = null;
  let show: boolean | null = null;
  let actionId = crypto.randomUUID() as string;
  if (req.method === "DELETE") {
    action = "delete";
  } else if (req.method === "PATCH") {
    const patch = parsePetUpdate(body);
    if (!patch) return failure(400);
    if ("name" in patch) {
      action = "rename";
      name = patch.name!;
    } else {
      action = "visibility";
      show = patch.show_in_chronicles;
    }
  } else {
    action = body.action;
    if (!["adopt","decline","pat","nap","wake","letter"].includes(action)) return failure(400);
    actionId = action === "adopt" || action === "decline" ? body.turn_id : body.event_id;
    if (typeof actionId !== "string" || !uuid.test(actionId)) return failure(400);
    if (action === "adopt") {
      name = normalizePetName(body.nickname);
      if (!name) return failure(400);
    }
  }
  const { data: prefs } = await db.from("user_settings").select("timezone,locale").eq("user_id",user.id).maybeSingle();
  const { data, error } = await admin.rpc("change_mamo", {
    ...scope, p_action: action, p_id: actionId, p_name: name, p_show: show,
    p_timezone: resolveEffectiveTimeZone(prefs?.timezone, body.timezone),
    p_locale: (body.locale ?? prefs?.locale) === "zh" ? "zh" : "en",
  });
  return error ? failure(500) : data ? response(data) : failure(409);
}

export { handlePet as GET, handlePet as POST, handlePet as PATCH, handlePet as DELETE };
