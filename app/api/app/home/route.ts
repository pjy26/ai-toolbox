import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { createServerAdminClient } from "@/lib/supabase";
import { getAuthUser, getMembershipStatus } from "@/lib/auth";
import { DREAM_SELECT } from "@/lib/dream";
import { countUnreadLetters, type LetterKind, type LetterStatus } from "@/lib/letter";
import { listMemoryRecords } from "@/lib/memory-records";
import { listCompanionVoiceEntries, type VoiceMemoryItem } from "@/lib/companion-voice";
import { dedupeMemoryEntries } from "@/lib/memory-reliability";
import { getActiveCompanionId } from "@/lib/companions";
import {
  resolveHomeTimeZone,
  selectTodayHomePayload,
  voiceEntriesToTodayRecords,
} from "@/lib/today-scope";

export const dynamic = "force-dynamic";

const COMPANION_SELECT = "id, relationship_type, companion_name, user_nickname, relationship_stage, live_state, last_active_at";

export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const supabase = await createRouteHandlerClient();
  const url = new URL(req.url);
  const requestedId = url.searchParams.get("companion_id");
  const requestedTimezone = url.searchParams.get("timezone");

  let activeCompanionId: string | null;
  let membership: Awaited<ReturnType<typeof getMembershipStatus>>;
  let settingsTimezone: string | null = null;
  let memoryEnabled = true;
  try {
    const [resolvedId, resolvedMembership, settingsResult] = await Promise.all([
      requestedId || getActiveCompanionId(supabase, user.id),
      getMembershipStatus(user.id),
      supabase.from("user_settings").select("timezone, memory_enabled").eq("user_id", user.id).maybeSingle(),
    ]);
    activeCompanionId = resolvedId;
    membership = resolvedMembership;
    settingsTimezone = settingsResult.data?.timezone || null;
    memoryEnabled = !settingsResult.error && settingsResult.data?.memory_enabled !== false;
  } catch {
    return NextResponse.json({ error: "读取角色失败" }, { status: 500 });
  }

  const timezone = resolveHomeTimeZone(settingsTimezone, requestedTimezone);
  const { data: companion, error: companionError } = activeCompanionId
    ? await supabase.from("companions").select(COMPANION_SELECT).eq("id", activeCompanionId).eq("user_id", user.id).maybeSingle()
    : { data: null, error: null };
  if (companionError) return NextResponse.json({ error: "读取角色失败" }, { status: 500 });
  if (!companion) {
    return NextResponse.json({
      companion: null,
      membership,
      latestDream: null,
      recentMemories: [],
      recentEvents: [],
      today: null,
    });
  }

  const [dreamResult, memoriesResult, voiceEntries, eventsResult, lettersResult] = await Promise.all([
    membership.tier === "free"
      ? Promise.resolve({ data: [], error: null })
      : supabase
          .from("dream_entries")
          .select(DREAM_SELECT)
          .eq("companion_id", companion.id)
          .eq("status", "published")
          .order("local_date", { ascending: false })
          .order("created_at", { ascending: false })
          .limit(2),
    // Read all active pages before counting today’s memories.
    listMemoryRecords(supabase, [companion.id], new Date()).then(
      (records) => ({ data: records, error: null }),
      (error) => ({ data: null, error }),
    ),
    memoryEnabled
      ? listCompanionVoiceEntries(createServerAdminClient(), {
          userId: user.id,
          companionId: companion.id,
          since: new Date(Date.now() - 48 * 3_600_000).toISOString(),
          limit: 64,
        }).catch((): VoiceMemoryItem[] => [])
      : Promise.resolve<VoiceMemoryItem[]>([]),
    membership.tier === "free"
      ? Promise.resolve({ data: [], error: null })
      : supabase
          .from("relationship_events")
          .select("id, companion_id, description, event_type, occurred_at, importance, created_at")
          .eq("companion_id", companion.id)
          .order("occurred_at", { ascending: false })
          .limit(20),
    membership.tier === "free"
      ? Promise.resolve({ data: [], error: null })
      : (async () => {
          const rich = await supabase
            .from("letters")
            .select("id, status, read_at, unlock_at, letter_kind")
            .eq("companion_id", companion.id)
            .eq("status", "published")
            .is("read_at", null)
            .limit(50);
          if (!rich.error) return rich;
          if (rich.error.code === "42703" || rich.error.code === "PGRST204") {
            return supabase
              .from("letters")
              .select("id, status, read_at")
              .eq("companion_id", companion.id)
              .eq("status", "published")
              .is("read_at", null)
              .limit(50);
          }
          return rich;
        })(),
  ]);

  if (dreamResult.error || memoriesResult.error || eventsResult.error) {
    console.error("[app/home] optional aggregate query failed", {
      dream: dreamResult.error?.message,
      memories: memoriesResult.error?.message,
      events: eventsResult.error?.message,
    });
  }

  const { voiceMemories, voiceMoments } = voiceEntriesToTodayRecords(voiceEntries, companion.id);
  const combinedMemories = dedupeMemoryEntries(
    [...(voiceMemories as any[]), ...(memoriesResult.data || [])],
    (item) => item.summary || "",
  );
  const combinedEvents = membership.tier === "free"
    ? []
    : dedupeMemoryEntries(
        [...(eventsResult.data || []), ...(voiceMoments as any[])],
        (item) => item.description || "",
      );

  const today = selectTodayHomePayload({
    liveState: companion.live_state,
    lastActiveAt: companion.last_active_at,
    dreams: membership.tier === "free" ? [] : (dreamResult.data || []),
    memories: combinedMemories,
    events: combinedEvents,
    voiceEntries,
    timezone,
    now: new Date(),
  });

  const unreadLettersCount = !lettersResult.error && Array.isArray(lettersResult.data)
    ? countUnreadLetters(
        lettersResult.data as Array<{
          status?: LetterStatus;
          read_at: string | null;
          unlock_at?: string | null;
          letter_kind?: LetterKind | null;
        }>,
      )
    : 0;

  return NextResponse.json({
    companion,
    membership,
    latestDream: today.todayDream,
    recentMemories: today.todayMemories.slice(0, 10),
    recentEvents: today.todayMoments.slice(0, 5),
    today: {
      date: today.todayDate,
      yesterdayDate: today.yesterdayDate,
      timezone: today.timezone,
      chattedToday: today.chattedToday,
      thread: today.todayThread,
      threadAt: today.todayThreadAt,
      liveState: today.todayLiveState,
      hasEarlierDreams: today.hasEarlierDreams,
      unreadLettersCount,
      todayMemoriesTotal: today.todayMemories.length,
    },
  }, { headers: { "Cache-Control": "private, no-store" } });
}
