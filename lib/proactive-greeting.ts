import { isDreamForToday } from "@/lib/today-scope";
import { getLocalDate, normalizeTimeZone } from "@/lib/timezone";

export interface TodayDreamHook {
  id: string;
  hook: string;
  generatedAt: string;
}

/** The existing next-day Dream hook, scoped to a still-unengaged conversation. */
export async function loadTodayDreamHook(
  supabase: any,
  {
    companionId,
    lastMessageAt,
    now,
    timezone,
    canUseDreams,
  }: {
    companionId: string;
    lastMessageAt?: string | null;
    now: Date;
    timezone: string;
    canUseDreams: boolean;
  },
): Promise<TodayDreamHook | null> {
  if (!canUseDreams) return null;
  const { data: dream, error } = await supabase
    .from("dream_entries")
    .select("id, local_date, generated_at, created_at, next_day_hook")
    .eq("companion_id", companionId)
    .eq("status", "published")
    .order("local_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !dream?.id || !dream.next_day_hook) return null;

  const zone = normalizeTimeZone(timezone);
  if (!isDreamForToday(dream, getLocalDate(now, zone), zone)) return null;
  const generatedAt = dream.generated_at || dream.created_at;
  const dreamMs = Date.parse(generatedAt || "");
  const lastMessageMs = lastMessageAt ? Date.parse(lastMessageAt) : NaN;
  if (!Number.isFinite(dreamMs)) return null;
  if (Number.isFinite(lastMessageMs) && lastMessageMs >= dreamMs) return null;
  return { id: dream.id, hook: dream.next_day_hook, generatedAt };
}

export function formatRecentGreetingHistory(
  messages: Array<{ role: string; content: string; created_at?: string | null }>,
): string {
  return JSON.stringify(
    messages.slice(-10).map((item) => ({
      role: item.role === "assistant" ? "Amara" : "user",
      text: item.content.slice(0, 1200),
      sent_at: item.created_at || null,
    })),
  ).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}
