import type { ChatMessage } from "./companion-context";
import { spoken } from "./amara-questions";

// Limit permanent changes to explicit, standalone requests. Quoted dialogue
// or "don't text me at night" must not silently change the setting.
export function requestOutreachOff(text: string) {
  const s = spoken(text.trim()).replace(/[。.！!\s]+$/, "");
  return /^(?:请|以后|麻烦你|你|都){0,3}(?:别|不要|不用|停止)(?:再)?(?:主动)?(?:来)?(?:找我|联系我|打扰我|给我发(?:主动)?(?:消息|信息)|发消息|发信息|给我留言)(?:了|吧)?$/.test(s)
    || /^(?:please )?(?:stop (?:messaging|texting|contacting) me|don['’]?t (?:message|text|contact) me(?: first| again)?)$/i.test(s);
}

export type OutreachScope = { userId: string; companionId: string; sessionId: string };
export const outreachAvailable = () => process.env.AMARA_OUTREACH_ENABLED !== "0";

export async function subscribeOutreach(db: any, sessionId: string, enabled: boolean, recipientKey?: string) {
  if (enabled && !outreachAvailable()) throw Error("Outreach disabled");
  const table = db.from("chat_outreach_subscriptions");
  if (!enabled) {
    const { error } = await table.delete().eq("session_id", sessionId);
    if (error) throw Error("Outreach settings unavailable");
    return;
  }
  const { error } = await table.upsert(
    { session_id: sessionId, channel: recipientKey ? "qq" : "web", recipient_key: recipientKey ?? null },
    { onConflict: "session_id", ignoreDuplicates: true },
  );
  if (error) throw Error("Outreach settings unavailable");
  // Refresh QQ recipient_key if the bot app identity rotated, while preserving enabled_at when unchanged.
  if (recipientKey) {
    const { error: refreshError } = await table
      .update({ recipient_key: recipientKey, enabled_at: new Date().toISOString() })
      .eq("session_id", sessionId)
      .eq("channel", "qq")
      .neq("recipient_key", recipientKey);
    if (refreshError) throw Error("Outreach settings unavailable");
  }
}

// Only confirmed deliveries in this session qualify, never arbitrary standalone
// assistant messages. Missing migration must not block ordinary chat.
export async function latestOutreach(db: any, scope: OutreachScope, before?: string): Promise<ChatMessage | null> {
  try {
    let query = db.from("chat_outreach_attempts")
      .select("message:chat_messages!message_id!inner(id,session_id,role,content,created_at),source_turn:chat_turns!source!inner(excluded,is_ephemeral)")
      .eq("session_id", scope.sessionId).eq("user_id", scope.userId).eq("companion_id", scope.companionId)
      .eq("state","sent").eq("source_turn.excluded",false).eq("source_turn.is_ephemeral",false);
    if (before) query = query.lt("message.created_at", before);
    const { data, error } = await query.order("attempted_at", { ascending: false }).limit(1)
      .abortSignal(AbortSignal.timeout(1200)).maybeSingle();
    const m = data?.message;
    if (error || !m || m.session_id !== scope.sessionId || m.role !== "assistant" || !m.content?.trim() ||
        data.source_turn?.excluded !== false || data.source_turn?.is_ephemeral !== false) return null;
    return { id: m.id, role: "assistant", content: m.content, created_at: m.created_at, proactive: true };
  } catch { return null; }
}

export function withOutreach(history: ChatMessage[], delivery: ChatMessage | null) {
  if (!delivery?.proactive || !delivery.created_at) return history;
  const sent = Date.parse(delivery.created_at);
  if (!Number.isFinite(sent) || history.some(m => m.id === delivery.id)) return history;
  const i = history.findIndex(m => m.role === "user" && Date.parse(m.created_at || "") > sent);
  if (i === 0) return history; // Source is outside the bounded history.
  if (i < 0) return [...history, delivery];
  return [...history.slice(0, i), delivery, ...history.slice(i)];
}
