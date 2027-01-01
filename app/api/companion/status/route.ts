import { createServerAdminClient } from "@/lib/supabase";

// Read-only deployment probe. It cannot accept prompts, read account data,
// invoke a model or return provider/database error details.
export const dynamic = "force-dynamic";
export async function GET() {
  let ready = false;
  try {
    const db = createServerAdminClient();
    const signal = AbortSignal.timeout(4500);
    const checks = await Promise.all([
      db.from("chat_turns").select("id,is_ephemeral,excluded,allow_memory,memory_paused", { head: true }).limit(0).abortSignal(signal),
      db.from("companions").select("id,live_state,updated_at,voice_memory_version", { head: true }).limit(0).abortSignal(signal),
      db.from("voice_memory_entries").select("id,source,active,fact_key,embedding", { head:true }).limit(0).abortSignal(signal),
      db.from("voice_memory_jobs").select("source,due,lease", { head:true }).limit(0).abortSignal(signal),
      db.from("amara_schema_versions").select("version").eq("version", "voice_atomic_writes_v9").abortSignal(signal).single(),
      db.from("user_settings").select("memory_enabled", { head: true }).limit(0).abortSignal(signal),
    ]);
    ready = !!process.env.OPENAI_API_KEY?.trim() && checks.every(r => !r.error);
  } catch { /* Availability only. */ }
  return Response.json({ version: "amara-voice-v4", ready }, {
    status: ready ? 200 : 503,
    headers: { "Cache-Control": "public, s-maxage=60, max-age=0" },
  });
}
