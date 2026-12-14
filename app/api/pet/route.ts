import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { parsePetUpdate } from "@/lib/pet";

export const dynamic = "force-dynamic";

const fields = "name, adopted_at, show_in_chronicles";

function failure(status: number) {
  return NextResponse.json({ error: "Pet request failed" }, { status });
}

async function handlePet(req: Request) {
  const db = await createRouteHandlerClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return failure(401);

  // Pin writes to the profile shown when the user clicked, even across tabs.
  const id = new URL(req.url).searchParams.get("companion_id");
  if (!id || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) return failure(400);
  if (req.method !== "GET" && req.method !== "HEAD" && req.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return failure(415);
  }
  const owner = await db.from("companions").select("id").eq("id", id).eq("user_id", user.id).maybeSingle();
  if (owner.error) return failure(500);
  if (!owner.data) return failure(404);

  const pets = () => db.from("companion_pets");
  if (req.method === "DELETE") {
    const { error } = await pets().delete().eq("companion_id", id);
    return error ? failure(500) : NextResponse.json({ pet: null });
  }
  if (req.method === "PATCH") {
    const patch = parsePetUpdate(await req.json().catch(() => null));
    if (!patch) return failure(400);
    const { data, error } = await pets().update(patch).eq("companion_id", id).select(fields).maybeSingle();
    if (error) return failure(500);
    return data ? NextResponse.json({ pet: data }) : failure(404);
  }
  if (req.method === "POST") {
    const { data, error } = await pets().insert({ companion_id: id }).select(fields).single();
    if (!error) return NextResponse.json({ pet: data }, { status: 201 });
    // A retry or a second tab must never reset the name or adoption date.
    if (error.code !== "23505") return failure(500);
  }
  const { data, error } = await pets().select(fields).eq("companion_id", id).maybeSingle();
  return error ? failure(500) : NextResponse.json({ pet: data });
}

export { handlePet as GET, handlePet as POST, handlePet as PATCH, handlePet as DELETE };
