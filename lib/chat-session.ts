import { createHash } from "node:crypto";

// A separate namespace keeps pre-reset messages out of new requests, including
// on the first visit from two tabs. The ID is a lookup key, never authorization.
export function webChatSessionId(userId: string, companionId: string): string {
  const bytes = createHash("sha256")
    .update(`amara:chat:blank:web:${userId.toLowerCase()}:${companionId.toLowerCase()}`)
    .digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

// Call only after verifying companion ownership. Existing session rows are never updated.
export async function ensureWebChatSession(admin: any, userId: string, companionId: string) {
  const id = webChatSessionId(userId, companionId);
  const { error } = await admin.from("chat_sessions").upsert(
    { id, user_id: userId, companion_id: companionId, title: "新对话" },
    { onConflict: "id", ignoreDuplicates: true },
  );
  if (error) throw Error("Chat session unavailable");
  return id;
}
