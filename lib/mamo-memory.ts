import { readMamoPresentation, type MamoContext, type MamoPresentation } from "./pet";

// Pet storage may not be deployed yet. Its availability must never gate normal chat.
export async function loadMamoContext(db: any, userId: string, companionId: string): Promise<MamoContext | null> {
  try {
    const { data, error } = await db.rpc("mamo_context", { p_user: userId, p_companion: companionId })
      .abortSignal(AbortSignal.timeout(800));
    return error ? null : data;
  } catch { return null; }
}

// Batch lookup keeps the existing thread cursor and sort order intact.
export async function mamoPresentations(db: any, userId: string, companionId: string, ids: string[]) {
  const result = new Map<string, MamoPresentation>();
  if (!ids.length) return result;
  try {
    const { data } = await db.from("chat_turns").select("id,assistant_message_id,mamo_effect")
      .eq("user_id", userId).eq("companion_id", companionId)
      .eq("excluded", false).eq("is_ephemeral", false).in("assistant_message_id", ids)
      .not("mamo_effect","is",null).abortSignal(AbortSignal.timeout(800));
    for (const row of data || []) {
      const event = readMamoPresentation({ turnId: row.id, effect: row.mamo_effect });
      if (event) result.set(row.assistant_message_id, event);
    }
  } catch { /* A missing decoration must not suppress an already saved reply. */ }
  return result;
}
