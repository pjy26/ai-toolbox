import type { SupabaseClient } from "@supabase/supabase-js";

// The cue and the reviewed text belong to the same committed turn. A missing
// RPC during a rolling upgrade is the only safe reason to try the old writer.
export async function persistChatReply(admin: SupabaseClient, id: string, lease: string, reply: string, cue?: string) {
  const args = { p_id: id, p_lease: lease, p_reply: reply };
  if (cue) {
    const { error } = await admin.rpc("finish_companion_turn_with_cue", { ...args, p_cue: cue });
    if (!error) return;
    if (error.code !== "PGRST202") throw Error("Reply persistence failed");
  }
  const { error } = await admin.rpc("finish_companion_turn", args);
  if (error) throw Error("Reply persistence failed");
}

// Historical cues must come from the original turn, never today's state.
// Older databases and old messages can still show the complete conversation.
export async function readReplyCues(admin: SupabaseClient, userId: string, companionId: string, ids: string[]) {
  const cues = new Map<string, string>();
  if (!ids.length) return cues;
  try {
    const { data } = await admin.from("chat_turns").select("assistant_message_id,reply_cue")
      .eq("user_id", userId).eq("companion_id", companionId)
      .in("assistant_message_id", ids).not("reply_cue", "is", null)
      .abortSignal(AbortSignal.timeout(1000));
    for (const row of data ?? []) cues.set(row.assistant_message_id, row.reply_cue);
  } catch { /* An unavailable decoration must not block chat or replay. */ }
  return cues;
}
