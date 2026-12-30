import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { createServerAdminClient } from "@/lib/supabase";
import { getAuthUser, getMembershipStatus } from "@/lib/auth";
import { canAccessConsoleFeature, MEMBERSHIP_REQUIRED_CODE } from "@/lib/access";
import { getActiveCompanionId } from "@/lib/companions";
import { resolveKnappRelationshipState } from "@/lib/knapp-relationship";
import { resolveEffectiveTimeZone } from "@/lib/timezone";
import { scanWaffoContent } from "@/lib/content-safety";
import {
  aggregateDailyMoodWeather,
  classifyMoodWeather,
  softenInsightText,
  type BondLexiconEntry,
  type EmotionSnapshotRow,
  type MoodWeatherCode,
} from "@/lib/insights-v2";
import {
  buildEditorialPullQuote,
  buildGentleRhythmBand,
  buildGentleRhythmBandFromDailyCounts,
  buildHaloReflection,
  buildTideClock,
  buildTideClockFromHourlyCounts,
  formatIssueLabel,
} from "@/lib/chronicles";
import { amaraMomentText } from "@/lib/amara-moments";
import { listCompanionVoiceEntries, type VoiceMemoryItem } from "@/lib/companion-voice";
import { dedupeMemoryEntries } from "@/lib/memory-reliability";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isMissingSchemaError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "42703" ||
    error.code === "PGRST204" ||
    error.code === "PGRST205" ||
    /does not exist|schema cache/i.test(error.message || "")
  );
}

async function resolveCompanionId(
  supabase: any,
  userId: string,
  requestedId: string | null,
): Promise<{ id: string | null; status?: number; error?: string }> {
  if (requestedId) {
    if (!UUID_RE.test(requestedId)) return { id: null, status: 400, error: "无效的角色 ID" };
    const { data, error } = await supabase
      .from("companions")
      .select("id")
      .eq("id", requestedId)
      .eq("user_id", userId)
      .maybeSingle();
    if (error) return { id: null, status: 500, error: "读取角色失败" };
    if (!data) return { id: null, status: 404, error: "角色不存在" };
    return { id: data.id };
  }
  try {
    return { id: await getActiveCompanionId(supabase, userId) };
  } catch {
    return { id: null, status: 500, error: "读取角色失败" };
  }
}

export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const membership = await getMembershipStatus(user.id);
  if (!canAccessConsoleFeature(membership.tier, "moments")) {
    return NextResponse.json(
      { error: "Plus membership required", code: MEMBERSHIP_REQUIRED_CODE },
      { status: 403 },
    );
  }

  const supabase = await createRouteHandlerClient();
  const url = new URL(req.url);
  const locale: "zh" | "en" = url.searchParams.get("locale") === "en" ? "en" : "zh";
  const requestedTz = url.searchParams.get("timezone");
  const resolved = await resolveCompanionId(supabase, user.id, url.searchParams.get("companion_id"));
  if (resolved.error) {
    return NextResponse.json({ error: resolved.error }, { status: resolved.status || 500 });
  }
  const companionId = resolved.id;

  if (!companionId) {
    return NextResponse.json({ companion: null, moments: [], chronicles: null });
  }

  const now = new Date();
  const thirtyDaysAgoIso = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const thirtyDaysAgoDate = thirtyDaysAgoIso.slice(0, 10);

  const [companionRes, eventsRes, settingsRes, sessionsRes, emotionsRes, snapshotsRes] = await Promise.all([
    (async () => {
      const rich = await supabase
        .from("companions")
        .select("id, companion_name, user_nickname, relationship_type, relationship_stage, relationship_state, created_at")
        .eq("id", companionId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (!rich.error || !isMissingSchemaError(rich.error)) return rich;
      return supabase
        .from("companions")
        .select("id, companion_name, user_nickname, relationship_type, relationship_stage, created_at")
        .eq("id", companionId)
        .eq("user_id", user.id)
        .maybeSingle();
    })(),
    (async () => {
      const rich = await supabase
        .from("relationship_events")
        .select("id, companion_id, description, event_type, occurred_at, importance, source_message_id, created_at")
        .eq("companion_id", companionId)
        .order("occurred_at", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(60);
      if (!rich.error || !isMissingSchemaError(rich.error)) return rich;
      return supabase
        .from("relationship_events")
        .select("id, companion_id, description, event_type, occurred_at, importance, created_at")
        .eq("companion_id", companionId)
        .order("occurred_at", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(60);
    })(),
    supabase.from("user_settings").select("timezone, locale, memory_enabled").eq("user_id", user.id).maybeSingle(),
    supabase
      .from("chat_sessions")
      .select("id")
      .eq("companion_id", companionId)
      .eq("user_id", user.id),
    supabase
      .from("emotion_snapshots")
      .select("local_date, valence, arousal, weather_code, hour_of_day, is_late_night, created_at")
      .eq("companion_id", companionId)
      .gte("local_date", thirtyDaysAgoDate)
      .order("created_at", { ascending: false })
      .limit(160),
    supabase
      .from("memory_insights_snapshots")
      .select("id, locale, observation_note, bond_lexicon, created_at")
      .eq("companion_id", companionId)
      .order("created_at", { ascending: false })
      .limit(4),
  ]);

  if (companionRes.error || eventsRes.error) {
    return NextResponse.json({ error: "读取关系手记失败" }, { status: 500 });
  }

  const companion = companionRes.data;
  if (!companion) {
    return NextResponse.json({ companion: null, moments: [], chronicles: null });
  }

  const timezone = resolveEffectiveTimeZone(settingsRes.data?.timezone, requestedTz);

  const sessionIds = (sessionsRes.data || []).map((s: { id: string }) => s.id);
  const rawEvents = (eventsRes.data || []) as Array<{
    id: string;
    companion_id: string;
    description?: string | null;
    event_type?: string | null;
    occurred_at?: string | null;
    importance?: number | null;
    source_message_id?: string | null;
    created_at?: string | null;
  }>;
  const sourceIds = Array.from(
    new Set(
      rawEvents
        .map((e) => (typeof e.source_message_id === "string" ? e.source_message_id : null))
        .filter((id): id is string => Boolean(id)),
    ),
  );

  // R11: Prefer SQL-aggregated Chronicles stats (no 600 / 160 row cap); fall back gracefully pre-v5.
  const admin = createServerAdminClient();
  const memoryEnabled = !settingsRes.error && settingsRes.data?.memory_enabled !== false;
  const [sqlStatsRes, sourceMsgsRes, voiceEntries] = await Promise.all([
    admin
      .rpc("companion_chronicles_stats", {
        p_user: user.id,
        p_companion: companionId,
        p_timezone: timezone,
        p_since: thirtyDaysAgoIso,
        p_since_date: thirtyDaysAgoDate,
      })
      .then((res: any) => res, () => ({ data: null, error: { message: "rpc unavailable" } })),
    sessionIds.length > 0 && sourceIds.length > 0
      ? supabase
          .from("chat_messages")
          .select("id, content, created_at")
          .in("session_id", sessionIds)
          .in("id", sourceIds)
      : Promise.resolve({ data: [], error: null }),
    memoryEnabled
      ? listCompanionVoiceEntries(admin, { userId: user.id, companionId }).catch((): VoiceMemoryItem[] => [])
      : Promise.resolve<VoiceMemoryItem[]>([]),
  ]);

  const sourceMap = new Map<string, { content: string; created_at: string }>();
  for (const row of (sourceMsgsRes.data || []) as Array<{ id: string; content: string; created_at: string }>) {
    if (row.id && typeof row.content === "string") {
      sourceMap.set(row.id, { content: row.content.slice(0, 360), created_at: row.created_at });
    }
  }

  const voiceMoments = voiceEntries
    .filter((entry) => entry.kind === "shared")
    .map((entry) => ({
      id: `voice:${entry.id}`,
      companion_id: companionId,
      description: entry.quote,
      voice_speaker: entry.speaker,
      event_type: "shared_moment",
      occurred_at: entry.at,
      importance: 4,
      source_message_id: null,
      created_at: entry.at,
      source_quote: entry.speaker === "user" ? entry.quote.slice(0, 360) : null,
      source_at: entry.at,
    }));

  const enrichedMoments = dedupeMemoryEntries(
    [
      ...rawEvents.map((ev) => {
        const src = typeof ev.source_message_id === "string" ? sourceMap.get(ev.source_message_id) : undefined;
        return {
          ...ev,
          source_quote: src?.content ?? null,
          source_at: src?.created_at ?? null,
        };
      }),
      ...voiceMoments,
    ],
    (ev) => ev.description || "",
  );

  let tideClock;
  let rhythmBand;
  if (!sqlStatsRes.error && sqlStatsRes.data && Array.isArray(sqlStatsRes.data.daily_counts)) {
    const dailyCounts = new Map<string, number>();
    for (const row of sqlStatsRes.data.daily_counts as Array<{ date: string; count: number }>) {
      if (typeof row?.date === "string" && Number(row.count) > 0) {
        dailyCounts.set(row.date, Number(row.count));
      }
    }
    const moodByDate = new Map<string, MoodWeatherCode>();
    for (const row of (sqlStatsRes.data.daily_emotions || []) as Array<{
      local_date: string;
      valence: number;
      arousal: number;
      is_late_night: boolean;
    }>) {
      if (typeof row?.local_date === "string" && Number.isFinite(row.valence) && Number.isFinite(row.arousal)) {
        moodByDate.set(
          row.local_date,
          classifyMoodWeather(row.valence, row.arousal, Boolean(row.is_late_night)),
        );
      }
    }
    tideClock = buildTideClockFromHourlyCounts(
      (sqlStatsRes.data.hourly_counts || []) as Array<{ hour: number; count: number }>,
      dailyCounts.size,
      locale,
    );
    rhythmBand = buildGentleRhythmBandFromDailyCounts(
      dailyCounts,
      moodByDate,
      timezone,
      locale,
      30,
      now,
      companion.created_at || null,
    );
  } else {
    const recentUserMsgsRes =
      sessionIds.length > 0
        ? await supabase
            .from("chat_messages")
            .select("created_at")
            .in("session_id", sessionIds)
            .eq("role", "user")
            .gte("created_at", thirtyDaysAgoIso)
            .order("created_at", { ascending: false })
            .limit(600)
        : { data: [], error: null };
    const timestamps = ((recentUserMsgsRes.data || []) as Array<{ created_at: string }>).map((m) => m.created_at);
    const emotionRows = emotionsRes.error ? [] : ((emotionsRes.data || []) as EmotionSnapshotRow[]);
    const moodAgg = aggregateDailyMoodWeather(emotionRows, locale, 30, now);
    const moodByDate = new Map<string, MoodWeatherCode>(moodAgg.days.map((d) => [d.date, d.weather]));
    tideClock = buildTideClock(timestamps, timezone, locale, now);
    rhythmBand = buildGentleRhythmBand(
      timestamps,
      moodByDate,
      timezone,
      locale,
      30,
      now,
      companion.created_at || null,
    );
  }

  const snapshots = snapshotsRes.error ? [] : (snapshotsRes.data || []);
  const matchingSnapshot = snapshots.find((s: any) => s.locale === locale) || snapshots[0] || null;
  const observationNote = typeof matchingSnapshot?.observation_note === "string" ? matchingSnapshot.observation_note : null;

  const lexicon: BondLexiconEntry[] = Array.isArray(matchingSnapshot?.bond_lexicon)
    ? matchingSnapshot.bond_lexicon
        .filter((e: any) => e && typeof e.term === "string" && typeof e.meaning === "string")
        .slice(0, 8)
    : [];

  const activeDays = rhythmBand.activeDaysCount;
  const momentsCount = enrichedMoments.length;
  const effectiveCompanionForHalo =
    !(companion as any).relationship_state && ((companion as any).relationship_stage ?? 5) <= 5
      ? {
          ...companion,
          relationship_stage:
            activeDays >= 7 && momentsCount >= 4
              ? 85
              : activeDays >= 4 && momentsCount >= 2
                ? 60
                : activeDays >= 2 && momentsCount >= 1
                  ? 35
                  : activeDays >= 1 && momentsCount >= 1
                    ? 15
                    : 5,
        }
      : companion;
  const knappState = resolveKnappRelationshipState(effectiveCompanionForHalo as any, now.toISOString());

  const halo = buildHaloReflection({
    knappState,
    recentQuietStreak: rhythmBand.recentQuietStreak,
    momentCount: enrichedMoments.length,
    observationExcerpt: observationNote,
    locale,
  });

  const nickname = companion.user_nickname || (locale === "zh" ? "你" : "you");
  const latestMomentRaw = enrichedMoments[0]?.description || "";
  const latestMomentText = latestMomentRaw ? amaraMomentText(latestMomentRaw, nickname, locale) : null;
  const editorialQuote = buildEditorialPullQuote({
    observationNote,
    haloReflection: halo.reflection,
    latestMomentText,
    locale,
  });

  return NextResponse.json(
    {
      companion: {
        id: companion.id,
        companion_name: companion.companion_name,
        user_nickname: companion.user_nickname,
        relationship_type: companion.relationship_type,
      },
      moments: enrichedMoments,
      chronicles: {
        issueLabel: formatIssueLabel(now, timezone),
        timezone,
        halo,
        tideClock,
        rhythmBand,
        editorialQuote,
        lexicon,
      },
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

/**
 * Lightweight Private Lexicon ("默契词典") add/remove endpoint for Plus Chronicles users.
 */
export async function PATCH(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });

  const membership = await getMembershipStatus(user.id);
  if (!canAccessConsoleFeature(membership.tier, "moments")) {
    return NextResponse.json(
      { error: "Plus membership required", code: MEMBERSHIP_REQUIRED_CODE },
      { status: 403 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const locale: "zh" | "en" = body.locale === "en" ? "en" : "zh";
  const requestedId = typeof body.companion_id === "string" ? body.companion_id : null;
  const supabase = await createRouteHandlerClient();
  const resolved = await resolveCompanionId(supabase, user.id, requestedId);
  if (resolved.error || !resolved.id) {
    return NextResponse.json({ error: resolved.error || "角色不存在" }, { status: resolved.status || 404 });
  }
  const companionId = resolved.id;

  const admin = createServerAdminClient();
  const existingRes = await admin
    .from("memory_insights_snapshots")
    .select("id, bond_lexicon")
    .eq("companion_id", companionId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existingRes.error && isMissingSchemaError(existingRes.error)) {
    return NextResponse.json(
      { error: locale === "zh" ? "默契词典尚未初始化，请先升级数据库。" : "Private lexicon storage is not initialized yet." },
      { status: 503 },
    );
  }
  if (existingRes.error) {
    return NextResponse.json({ error: "无法读取默契词典" }, { status: 500 });
  }

  let nextLexicon: BondLexiconEntry[] = Array.isArray(existingRes.data?.bond_lexicon)
    ? [...(existingRes.data.bond_lexicon as BondLexiconEntry[])]
    : [];

  if (body.add_lexicon_entry && typeof body.add_lexicon_entry === "object") {
    const raw = body.add_lexicon_entry as { term?: unknown; meaning?: unknown };
    const term = typeof raw.term === "string" ? softenInsightText(raw.term).slice(0, 40) : "";
    const meaning = typeof raw.meaning === "string" ? softenInsightText(raw.meaning).slice(0, 140) : "";
    if (term.length < 1 || meaning.length < 2) {
      return NextResponse.json(
        { error: locale === "zh" ? "请填写专属词条和释义" : "Please enter both a phrase and its meaning" },
        { status: 400 },
      );
    }
    const safe = await scanWaffoContent(`${term}\n${meaning}`, locale, "input");
    if (!safe) {
      return NextResponse.json(
        { error: locale === "zh" ? "这条内容暂不适合收录，换一种温和的说法吧。" : "This phrase cannot be saved as written." },
        { status: 422 },
      );
    }
    nextLexicon = [
      { term, meaning, fuzzy_when: locale === "zh" ? "你亲手收下的" : "Added by you" },
      ...nextLexicon.filter((e) => e.term !== term),
    ].slice(0, 8);
  } else if (typeof body.remove_lexicon_term === "string") {
    const target = body.remove_lexicon_term.trim();
    nextLexicon = nextLexicon.filter((e) => e.term !== target);
  } else {
    return NextResponse.json({ error: "No lexicon action provided" }, { status: 400 });
  }

  if (existingRes.data?.id) {
    const upd = await admin
      .from("memory_insights_snapshots")
      .update({ bond_lexicon: nextLexicon, updated_at: new Date().toISOString() })
      .eq("id", existingRes.data.id);
    if (upd.error) {
      return NextResponse.json({ error: "保存默契词典失败" }, { status: 500 });
    }
  } else {
    const fallbackNote =
      locale === "zh"
        ? "我们的关系手记正在慢慢生长，这里收着只有我们懂的暗号与共同默契。"
        : "Our chronicles are quietly growing, holding the small private shorthands that belong just to us.";
    const ins = await admin.from("memory_insights_snapshots").insert({
      companion_id: companionId,
      user_id: user.id,
      locale,
      period_label: new Date().toISOString().slice(0, 7),
      observation_note: fallbackNote,
      bond_lexicon: nextLexicon,
      model: "chronicles-lexicon",
    });
    if (ins.error) {
      return NextResponse.json({ error: "保存默契词典失败" }, { status: 500 });
    }
  }

  return NextResponse.json({ ok: true, lexicon: nextLexicon });
}
