import type { SupabaseClient } from "@supabase/supabase-js";
import { getAmaraSticker } from "./amara-stickers";

export interface ReplyMeta {
  cue?: string;
  sticker?: string;
  turnId?: string;
  excluded?: boolean;
  ephemeral?: boolean;
}

// The cue, sticker, and reviewed text belong to the same committed turn. A missing
// RPC during a rolling upgrade is the only safe reason to try an older writer.
export async function persistChatReply(
  admin: SupabaseClient,
  id: string,
  lease: string,
  reply: string,
  cue?: string,
  sticker?: string,
) {
  const args = { p_id: id, p_lease: lease, p_reply: reply };
  if (sticker) {
    const { error } = await admin.rpc("finish_companion_turn_with_meta", {
      ...args,
      p_cue: cue || null,
      p_sticker: sticker,
    });
    if (!error) return;
    if (error.code !== "PGRST202") throw Error("Reply persistence failed");
  }
  if (cue) {
    const { error } = await admin.rpc("finish_companion_turn_with_cue", { ...args, p_cue: cue });
    if (!error) return;
    if (error.code !== "PGRST202") throw Error("Reply persistence failed");
  }
  const { error } = await admin.rpc("finish_companion_turn", args);
  if (error) throw Error("Reply persistence failed");
}

// Durable voice memory writer with optional reply sticker and rolling-upgrade fallback.
export async function persistVoiceReply(
  admin: SupabaseClient,
  id: string,
  lease: string,
  reply: string,
  context: unknown,
  cue?: string,
  sticker?: string,
) {
  const baseArgs = { p_id: id, p_lease: lease, p_reply: reply, p_cue: cue || null, p_context: context };
  if (sticker) {
    const { error } = await admin.rpc("finish_voice_turn_with_sticker", {
      ...baseArgs,
      p_sticker: sticker,
    });
    if (!error) return;
    if (error.code !== "PGRST202") throw Error("Reply persistence failed");
  }
  const { error } = await admin.rpc("finish_voice_turn", baseArgs);
  if (error) throw Error("Reply persistence failed");
}

// Historical cues and stickers must come from the original turn, never today's state.
// Older databases and old messages can still show the complete conversation.
export async function readReplyMeta(
  admin: SupabaseClient,
  userId: string,
  companionId: string,
  ids: string[],
): Promise<Map<string, ReplyMeta>> {
  const meta = new Map<string, ReplyMeta>();
  if (!ids.length) return meta;
  try {
    const run = (cols: string) =>
      admin
        .from("chat_turns")
        .select(cols)
        .eq("user_id", userId)
        .eq("companion_id", companionId)
        .in("assistant_message_id", ids)
        .abortSignal(AbortSignal.timeout(1000));
    let res = await run("id,assistant_message_id,excluded,is_ephemeral,reply_cue,reply_sticker");
    if (res.error?.code === "42703" || res.error?.code === "PGRST204") {
      res = await run("assistant_message_id,reply_cue,reply_sticker");
    }
    if (res.error?.code === "42703" || res.error?.code === "PGRST204") {
      res = await run("assistant_message_id,reply_cue");
    }
    for (const row of ((res.data ?? []) as unknown as Array<{
      id?: string | null;
      assistant_message_id: string;
      excluded?: boolean | null;
      is_ephemeral?: boolean | null;
      reply_cue?: string | null;
      reply_sticker?: string | null;
    }>)) {
      const cue = typeof row.reply_cue === "string" && row.reply_cue ? row.reply_cue : undefined;
      const validSticker = getAmaraSticker(row.reply_sticker)?.id;
      const turnId = typeof row.id === "string" && row.id ? row.id : undefined;
      const excluded = row.excluded === true ? true : undefined;
      const ephemeral = row.is_ephemeral === true ? true : undefined;
      if (cue || validSticker || turnId || excluded || ephemeral) {
        meta.set(row.assistant_message_id, {
          ...(cue ? { cue } : {}),
          ...(validSticker ? { sticker: validSticker } : {}),
          ...(turnId ? { turnId } : {}),
          ...(excluded ? { excluded: true } : {}),
          ...(ephemeral ? { ephemeral: true } : {}),
        });
      }
    }
  } catch { /* Unavailable decorations must not block chat or replay. */ }
  return meta;
}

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
