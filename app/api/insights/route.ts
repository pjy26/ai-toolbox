import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { createServerAdminClient } from "@/lib/supabase";
import { getAuthUser, getMembershipStatus } from "@/lib/auth";
import { canAccessConsoleFeature, MAX_PINNED_MEMORIES, PREMIUM_REQUIRED_CODE } from "@/lib/access";
import { getActiveCompanionId } from "@/lib/companions";
import { listMemoryRecords } from "@/lib/memory-records";
import { listCompanionVoiceEntries, type VoiceMemoryItem } from "@/lib/companion-voice";
import { isMemoryEnabled } from "@/lib/user-settings";
import { normalizePeopleList } from "@/lib/people-records";
import { withGenerationGuard } from "@/lib/generation-guard";
import { contentSafetyMessage, scanWaffoContent } from "@/lib/content-safety";
import {
  aggregateDailyMoodWeather,
  buildHeuristicBaselineInsights,
  dedupeInsightEntries,
  comfortStyleLabel,
  fuzzyTimeAgo,
  INSIGHTS_PROMPT_VERSION,
  INSIGHTS_REFRESH_COOLDOWN_MS,
  synthesizeMultidimensionalInsights,
  voiceEntriesToInsightItems,
  type BondLexiconEntry,
  type ComfortStyle,
  type EmotionSnapshotRow,
  type InsightsSnapshotPayload,
} from "@/lib/insights-v2";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isMissingRelationOrColumn(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "42703" ||
    error.code === "PGRST204" ||
    error.code === "PGRST205" ||
    /does not exist|schema cache/i.test(error.message || "")
  );
}

async function resolveCompanionForInsights(supabase: any, userId: string, requestedId: string | null) {
  const companionId =
    requestedId && UUID_RE.test(requestedId)
      ? requestedId
      : await getActiveCompanionId(supabase, userId);
  if (!companionId) return null;
  const { data } = await supabase
    .from("companions")
    .select("id, user_id, companion_name, user_nickname, persona, relationship_stage, created_at, updated_at, last_active_at")
    .eq("id", companionId)
    .eq("user_id", userId)
    .maybeSingle();
  return data || null;
}

export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const membership = await getMembershipStatus(user.id);
  if (!canAccessConsoleFeature(membership.tier, "insights")) {
    return NextResponse.json(
      { error: "Premium membership required", code: PREMIUM_REQUIRED_CODE },
      { status: 403 },
    );
  }

  const url = new URL(req.url);
  const locale: "zh" | "en" = url.searchParams.get("locale") === "zh" ? "zh" : "en";
  const requestedId = url.searchParams.get("companion_id");
  const supabase = await createRouteHandlerClient();
  const companion = await resolveCompanionForInsights(supabase, user.id, requestedId);
  if (!companion) return NextResponse.json({ companion: null });

  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 86_400_000).toISOString().slice(0, 10);
  const admin = createServerAdminClient();
  const memoryEnabled = await isMemoryEnabled(supabase, user.id);

  const [memories, voiceEntries, profileResult, eventsResult, lettersResult, emotionsResult, snapshotsResult] = await Promise.all([
    listMemoryRecords(supabase, [companion.id], now).catch(() => []),
    memoryEnabled
      ? listCompanionVoiceEntries(admin, { userId: user.id, companionId: companion.id, limit: 120 }).catch((): VoiceMemoryItem[] => [])
      : Promise.resolve<VoiceMemoryItem[]>([]),
    supabase.from("user_profiles").select("profile, updated_at").eq("companion_id", companion.id).maybeSingle(),
    supabase
      .from("relationship_events")
      .select("id, description, event_type, occurred_at, created_at")
      .eq("companion_id", companion.id)
      .order("occurred_at", { ascending: false })
      .limit(30),
    supabase
      .from("letters")
      .select("id, title, letter_kind, emotional_tag, generated_at, created_at")
      .eq("companion_id", companion.id)
      .eq("user_id", user.id)
      .eq("status", "published")
      .order("created_at", { ascending: false })
      .limit(8),
    supabase
      .from("emotion_snapshots")
      .select("id, local_date, valence, arousal, weather_code, hour_of_day, is_late_night, created_at")
      .eq("companion_id", companion.id)
      .gte("local_date", thirtyDaysAgo)
      .order("created_at", { ascending: false })
      .limit(120),
    supabase
      .from("memory_insights_snapshots")
      .select("id, locale, period_label, observation_note, soul_portrait, bond_lexicon, mood_insights, growth_arcs, prompt_anchor, comfort_style, model, created_at, updated_at")
      .eq("companion_id", companion.id)
      .order("created_at", { ascending: false })
      .limit(5),
  ]);

  const profileObj =
    profileResult.data?.profile && typeof profileResult.data.profile === "object"
      ? (profileResult.data.profile as Record<string, unknown>)
      : {};
  const people = normalizePeopleList(profileObj.important_people);
  const { voiceMemories, voiceEvents } = voiceEntriesToInsightItems(voiceEntries, companion.id);
  const combinedMemories = dedupeInsightEntries(
    [...memories, ...voiceMemories],
    (item) => item.summary || "",
  );
  const rawEvents = eventsResult.error ? [] : (eventsResult.data || []);
  const events = dedupeInsightEntries(
    [...rawEvents, ...voiceEvents],
    (item: any) => item.description || "",
  );
  const letters = lettersResult.error ? [] : (lettersResult.data || []);
  const emotionRows = emotionsResult.error ? [] : ((emotionsResult.data || []) as EmotionSnapshotRow[]);
  const snapshots = snapshotsResult.error ? [] : (snapshotsResult.data || []);

  const moodWeather = aggregateDailyMoodWeather(emotionRows, locale, 30, now);
  const daysTogether = Math.max(1, Math.ceil((now.getTime() - Date.parse(companion.created_at)) / 86_400_000));
  const pinnedCount = combinedMemories.filter((m) => m.is_pinned).length;

  // Prefer the latest snapshot matching the current locale; fall back to latest snapshot or warm heuristic baseline.
  const latestMatching = snapshots.find((s: any) => s.locale === locale) || snapshots[0] || null;
  const baseline = buildHeuristicBaselineInsights({
    companionName: companion.companion_name || "Amavey",
    nickname: companion.user_nickname || null,
    locale,
    memories: combinedMemories,
    moments: events,
    rhythmSummary: moodWeather.rhythmSummary,
    comfortOverride: (latestMatching?.comfort_style as ComfortStyle | null) || null,
  });

  const activeSnapshot: InsightsSnapshotPayload & {
    id: string | null;
    created_at: string | null;
    model: string;
    is_baseline: boolean;
  } = latestMatching
    ? {
        id: latestMatching.id,
        created_at: latestMatching.created_at,
        model: latestMatching.model || "insights-v2",
        is_baseline: latestMatching.model === "heuristic-baseline",
        observation_note: latestMatching.observation_note || baseline.observation_note,
        mood_insights: {
          healing_anchors: Array.isArray(latestMatching.mood_insights?.healing_anchors)
            ? latestMatching.mood_insights.healing_anchors
            : [],
          gentle_stressors: Array.isArray(latestMatching.mood_insights?.gentle_stressors)
            ? latestMatching.mood_insights.gentle_stressors
            : [],
          rhythm_note: latestMatching.mood_insights?.rhythm_note || moodWeather.rhythmSummary,
        },
        bond_lexicon: Array.isArray(latestMatching.bond_lexicon) ? latestMatching.bond_lexicon : baseline.bond_lexicon,
        soul_portrait: {
          radar: Array.isArray(latestMatching.soul_portrait?.radar) && latestMatching.soul_portrait.radar.length === 5
            ? latestMatching.soul_portrait.radar
            : baseline.soul_portrait.radar,
          impression_card: latestMatching.soul_portrait?.impression_card || baseline.soul_portrait.impression_card,
          comfort_preference:
            (latestMatching.comfort_style as ComfortStyle | null) ||
            latestMatching.soul_portrait?.comfort_preference ||
            "balanced",
          comfort_note: latestMatching.soul_portrait?.comfort_note || baseline.soul_portrait.comfort_note,
          values: Array.isArray(latestMatching.soul_portrait?.values) ? latestMatching.soul_portrait.values : [],
        },
        growth_arcs: Array.isArray(latestMatching.growth_arcs) ? latestMatching.growth_arcs : [],
        prompt_anchor: latestMatching.prompt_anchor || baseline.prompt_anchor,
      }
    : {
        id: null,
        created_at: null,
        model: "heuristic-baseline",
        is_baseline: true,
        ...baseline,
      };

  // Cooldown check: always allow refresh if no AI snapshot exists yet or locale switched.
  const latestAiSnapshot = snapshots.find(
    (s: any) => s.locale === locale && s.model && s.model !== "heuristic-baseline",
  );
  const lastRefreshMs = latestAiSnapshot?.created_at ? Date.parse(latestAiSnapshot.created_at) : NaN;
  const canRefresh = !Number.isFinite(lastRefreshMs) || now.getTime() - lastRefreshMs >= INSIGHTS_REFRESH_COOLDOWN_MS;
  const nextRefreshAt = Number.isFinite(lastRefreshMs) && !canRefresh
    ? new Date(lastRefreshMs + INSIGHTS_REFRESH_COOLDOWN_MS).toISOString()
    : null;

  const timeline = [
    ...events.slice(0, 8).map((ev: any) => ({
      id: `moment-${ev.id}`,
      kind: "moment" as const,
      title: ev.description,
      tag: ev.event_type || null,
      at: ev.occurred_at || ev.created_at,
      fuzzy_when: fuzzyTimeAgo(ev.occurred_at || ev.created_at, locale, now),
    })),
    ...letters.slice(0, 4).map((lt: any) => ({
      id: `letter-${lt.id}`,
      kind: "letter" as const,
      title: lt.title,
      tag: lt.emotional_tag || null,
      at: lt.generated_at || lt.created_at,
      fuzzy_when: fuzzyTimeAgo(lt.generated_at || lt.created_at, locale, now),
    })),
  ]
    .sort((a, b) => Date.parse(b.at || "") - Date.parse(a.at || ""))
    .slice(0, 10);

  return NextResponse.json(
    {
      companion: {
        id: companion.id,
        name: companion.companion_name || "Amavey",
        nickname: companion.user_nickname || null,
        persona: companion.persona || "gentle",
        relationshipStage: companion.relationship_stage ?? 5,
      },
      stats: {
        memoryCount: combinedMemories.length,
        momentCount: events.length,
        daysTogether,
        pinnedCount,
        maxPinned: MAX_PINNED_MEMORIES,
        peopleCount: people.length,
      },
      updatedAt: activeSnapshot.created_at || companion.updated_at || companion.created_at,
      canRefresh,
      nextRefreshAt,
      snapshot: activeSnapshot,
      moodWeather,
      timeline,
      atlas: {
        memories: combinedMemories.map((m: any) => ({
          id: m.id,
          ...(m.voice_id ? {voice_id:m.voice_id, speaker:m.speaker, voice_kind:m.voice_kind, quote:m.quote} : {}),
          summary: m.summary,
          category: m.category,
          is_pinned: Boolean(m.is_pinned),
          pinned_at: m.pinned_at || null,
          revision: m.revision,
          provenance: m.provenance,
          updated_at: m.updated_at,
          record_type: m.record_type,
          expectedValue: m.expectedValue,
          fuzzy_when: fuzzyTimeAgo(m.updated_at || m.created_at, locale, now),
        })),
        people: people.map((p) => ({
          name: p.name,
          relation: p.relation || null,
          notes: p.updates.map((u) => u.text).filter(Boolean).slice(-2).join("；") || null,
          fuzzy_when: fuzzyTimeAgo(p.updated_at, locale, now),
        })),
      },
      archives: snapshots.slice(1, 5).map((s: any) => ({
        id: s.id,
        period_label: s.period_label || fuzzyTimeAgo(s.created_at, locale, now),
        observation_note: s.observation_note,
        created_at: s.created_at,
      })),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

/** POST /api/insights: generates & archives a fresh reflective Multidimensional Memory snapshot. */
export async function POST(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const membership = await getMembershipStatus(user.id);
  if (!canAccessConsoleFeature(membership.tier, "insights")) {
    return NextResponse.json(
      { error: "Premium membership required", code: PREMIUM_REQUIRED_CODE },
      { status: 403 },
    );
  }

  const body = (await req.json().catch(() => ({}))) as { companion_id?: string; locale?: string };
  const locale: "zh" | "en" = body.locale === "en" ? "en" : "zh";
  const supabase = await createRouteHandlerClient();
  const companion = await resolveCompanionForInsights(supabase, user.id, body.companion_id || null);
  if (!companion) return NextResponse.json({ error: "未找到陪伴角色" }, { status: 404 });

  const now = new Date();
  const admin = createServerAdminClient();

  // Check refresh cooldown against existing AI snapshot in same locale
  const latestRes = await admin
    .from("memory_insights_snapshots")
    .select("id, observation_note, comfort_style, model, locale, created_at")
    .eq("companion_id", companion.id)
    .order("created_at", { ascending: false })
    .limit(3);

  if (latestRes.error && isMissingRelationOrColumn(latestRes.error)) {
    return NextResponse.json(
      { error: "多维记忆快照表尚未完成迁移，请稍后重试。" },
      { status: 503 },
    );
  }

  const existingSnapshots = latestRes.data || [];
  const latestSameLocaleAi = existingSnapshots.find(
    (s: any) => s.locale === locale && s.model && s.model !== "heuristic-baseline",
  );
  if (latestSameLocaleAi?.created_at) {
    const elapsed = now.getTime() - Date.parse(latestSameLocaleAi.created_at);
    if (elapsed < INSIGHTS_REFRESH_COOLDOWN_MS) {
      return NextResponse.json(
        {
          error:
            locale === "zh"
              ? "Amavey 刚整理过一次观察手记，过半天再让她沉淀新的感悟吧。"
              : "Amavey just wrote a fresh journal entry—give it a little time before refreshing again.",
          code: "INSIGHTS_COOLDOWN",
        },
        { status: 429 },
      );
    }
  }

  return withGenerationGuard(user.id, async () => {
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 86_400_000).toISOString().slice(0, 10);
    const memoryEnabled = await isMemoryEnabled(supabase, user.id);
    const [memories, voiceEntries, profileResult, eventsResult, versionsResult, emotionsResult, sessionsResult] = await Promise.all([
      listMemoryRecords(supabase, [companion.id], now).catch(() => []),
      memoryEnabled
        ? listCompanionVoiceEntries(admin, { userId: user.id, companionId: companion.id, limit: 120 }).catch((): VoiceMemoryItem[] => [])
        : Promise.resolve<VoiceMemoryItem[]>([]),
      supabase.from("user_profiles").select("profile").eq("companion_id", companion.id).maybeSingle(),
      supabase
        .from("relationship_events")
        .select("id, description, event_type, occurred_at")
        .eq("companion_id", companion.id)
        .order("occurred_at", { ascending: false })
        .limit(20),
      admin
        .from("memory_versions")
        .select("summary, created_at")
        .eq("companion_id", companion.id)
        .eq("status", "superseded")
        .order("created_at", { ascending: false })
        .limit(10),
      admin
        .from("emotion_snapshots")
        .select("local_date, valence, arousal, weather_code, hour_of_day, is_late_night, created_at")
        .eq("companion_id", companion.id)
        .gte("local_date", thirtyDaysAgo)
        .order("created_at", { ascending: false })
        .limit(120),
      admin
        .from("chat_sessions")
        .select("id")
        .eq("companion_id", companion.id)
        .eq("user_id", user.id),
    ]);

    const sessionIds = (sessionsResult.data || []).map((s: any) => s.id);
    let recentUserMessages: Array<{ content: string; created_at?: string | null }> = [];
    if (sessionIds.length > 0) {
      const msgRes = await admin
        .from("memory_eligible_messages")
        .select("content, created_at")
        .in("session_id", sessionIds)
        .eq("role", "user")
        .order("created_at", { ascending: false })
        .limit(24);
      recentUserMessages = ((msgRes.data || []) as Array<{ content: string; created_at?: string | null }>).reverse();
    }

    const profileObj =
      profileResult.data?.profile && typeof profileResult.data.profile === "object"
        ? (profileResult.data.profile as Record<string, unknown>)
        : {};
    const people = normalizePeopleList(profileObj.important_people);
    const { voiceMemories, voiceEvents } = voiceEntriesToInsightItems(voiceEntries, companion.id);
    const combinedMemories = dedupeInsightEntries(
      [...memories, ...voiceMemories],
      (item) => item.summary || "",
    );
    const rawEvents = eventsResult.error ? [] : (eventsResult.data || []);
    const events = dedupeInsightEntries(
      [...rawEvents, ...voiceEvents],
      (item: any) => item.description || "",
    );
    const emotionRows = emotionsResult.error ? [] : ((emotionsResult.data || []) as EmotionSnapshotRow[]);
    const moodWeather = aggregateDailyMoodWeather(emotionRows, locale, 30, now);
    const daysTogether = Math.max(1, Math.ceil((now.getTime() - Date.parse(companion.created_at)) / 86_400_000));
    const activeDays = new Set(
      [
        ...moodWeather.days.map((d) => d.date),
        ...recentUserMessages
          .map((m) => (typeof m.created_at === "string" ? m.created_at.slice(0, 10) : ""))
          .filter(Boolean),
      ].filter(Boolean),
    ).size;
    const comfortOverride = (existingSnapshots[0]?.comfort_style as ComfortStyle | null) || null;

    const { payload, model } = await synthesizeMultidimensionalInsights({
      companionName: companion.companion_name || "Amavey",
      nickname: companion.user_nickname || null,
      persona: companion.persona || "gentle",
      relationshipStage: companion.relationship_stage ?? 5,
      daysTogether,
      activeDays,
      locale,
      memories: combinedMemories,
      moments: events,
      people: people.map((p) => ({
        name: p.name,
        relation: p.relation || undefined,
        notes: p.updates.map((u) => u.text).filter(Boolean).slice(-2).join("；") || undefined,
      })),
      supersededVersions: (versionsResult.data || []) as Array<{ summary: string; created_at?: string | null }>,
      moodWeatherDays: moodWeather.days,
      rhythmSummary: moodWeather.rhythmSummary,
      previousObservation: existingSnapshots[0]?.observation_note || null,
      recentUserMessages,
      comfortOverride,
    });

    const periodLabel = new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en", {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(now);

    const { data: saved, error: insertErr } = await admin
      .from("memory_insights_snapshots")
      .insert({
        companion_id: companion.id,
        user_id: user.id,
        locale,
        period_label: periodLabel,
        observation_note: payload.observation_note,
        soul_portrait: payload.soul_portrait,
        bond_lexicon: payload.bond_lexicon,
        mood_insights: payload.mood_insights,
        growth_arcs: payload.growth_arcs,
        prompt_anchor: payload.prompt_anchor,
        comfort_style: payload.soul_portrait.comfort_preference,
        model,
        prompt_version: INSIGHTS_PROMPT_VERSION,
        source_memory_count: combinedMemories.length,
        source_moment_count: events.length,
      })
      .select("id, created_at")
      .single();

    if (insertErr) {
      return NextResponse.json({ error: "保存多维记忆快照失败" }, { status: 500 });
    }

    return NextResponse.json(
      {
        id: saved.id,
        created_at: saved.created_at,
        model,
        snapshot: payload,
      },
      { status: 201 },
    );
  });
}

/** PATCH /api/insights: Memory sovereignty — calibrate comfort style or edit shared lexicon. */
export async function PATCH(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const membership = await getMembershipStatus(user.id);
  if (!canAccessConsoleFeature(membership.tier, "insights")) {
    return NextResponse.json(
      { error: "Premium membership required", code: PREMIUM_REQUIRED_CODE },
      { status: 403 },
    );
  }

  const body = (await req.json().catch(() => null)) as {
    companion_id?: string;
    locale?: string;
    comfort_style?: ComfortStyle;
    remove_lexicon_term?: string;
    add_lexicon_entry?: { term?: string; meaning?: string };
  } | null;
  if (!body) return NextResponse.json({ error: "请求格式不正确" }, { status: 400 });

  const locale: "zh" | "en" = body.locale === "en" ? "en" : "zh";
  const supabase = await createRouteHandlerClient();
  const companion = await resolveCompanionForInsights(supabase, user.id, body.companion_id || null);
  if (!companion) return NextResponse.json({ error: "未找到陪伴角色" }, { status: 404 });

  if (body.add_lexicon_entry) {
    const term = typeof body.add_lexicon_entry.term === "string" ? body.add_lexicon_entry.term.trim() : "";
    const meaning = typeof body.add_lexicon_entry.meaning === "string" ? body.add_lexicon_entry.meaning.trim() : "";
    if (term.length < 1 || term.length > 40 || meaning.length < 2 || meaning.length > 140) {
      return NextResponse.json(
        { error: locale === "zh" ? "词条名称需 1–40 字，释义需 2–140 字。" : "Term must be 1–40 chars and meaning 2–140 chars." },
        { status: 400 },
      );
    }
    if (!(await scanWaffoContent(`${term} ${meaning}`, locale, "input"))) {
      return NextResponse.json(
        { error: contentSafetyMessage(locale, "input"), code: "CONTENT_REVIEW_REQUIRED" },
        { status: 422 },
      );
    }
  }

  const admin = createServerAdminClient();
  const latestRes = await admin
    .from("memory_insights_snapshots")
    .select("id, observation_note, soul_portrait, bond_lexicon, mood_insights, growth_arcs, prompt_anchor, comfort_style")
    .eq("companion_id", companion.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (latestRes.error && isMissingRelationOrColumn(latestRes.error)) {
    return NextResponse.json({ error: "多维记忆快照表尚未完成迁移" }, { status: 503 });
  }

  let snapshotId: string | null = latestRes.data?.id || null;
  const baseline = buildHeuristicBaselineInsights({
    companionName: companion.companion_name || "Amavey",
    nickname: companion.user_nickname || null,
    locale,
    memories: [],
    moments: [],
    rhythmSummary: "",
    comfortOverride: body.comfort_style || null,
  });

  const soulPortrait =
    latestRes.data?.soul_portrait && typeof latestRes.data.soul_portrait === "object"
      ? { ...baseline.soul_portrait, ...latestRes.data.soul_portrait }
      : { ...baseline.soul_portrait };
  let bondLexicon: BondLexiconEntry[] = Array.isArray(latestRes.data?.bond_lexicon)
    ? [...latestRes.data.bond_lexicon]
    : [];
  let comfortStyle: ComfortStyle =
    (latestRes.data?.comfort_style as ComfortStyle | null) || soulPortrait.comfort_preference || "balanced";
  let promptAnchor: string = latestRes.data?.prompt_anchor || baseline.prompt_anchor;

  if (
    body.comfort_style === "empathy_first" ||
    body.comfort_style === "balanced" ||
    body.comfort_style === "gentle_clarity"
  ) {
    comfortStyle = body.comfort_style;
    const label = comfortStyleLabel(comfortStyle, locale);
    soulPortrait.comfort_preference = comfortStyle;
    soulPortrait.comfort_note = label.hint;
    // Keep prompt_anchor strictly aligned with the user's explicit calibration!
    promptAnchor =
      locale === "zh"
        ? `安慰偏好：${label.title}（${label.hint}）`
        : `Comfort preference: ${label.title} (${label.hint})`;
  }

  if (typeof body.remove_lexicon_term === "string" && body.remove_lexicon_term.trim()) {
    const target = body.remove_lexicon_term.trim();
    bondLexicon = bondLexicon.filter((entry) => entry.term !== target);
  }

  if (body.add_lexicon_entry?.term && body.add_lexicon_entry?.meaning) {
    const entry: BondLexiconEntry = {
      term: body.add_lexicon_entry.term.trim(),
      meaning: body.add_lexicon_entry.meaning.trim(),
      fuzzy_when: locale === "zh" ? "由你亲手收录" : "Added by you",
    };
    bondLexicon = [entry, ...bondLexicon.filter((e) => e.term !== entry.term)].slice(0, 8);
  }

  if (snapshotId) {
    const { error } = await admin
      .from("memory_insights_snapshots")
      .update({
        soul_portrait: soulPortrait,
        bond_lexicon: bondLexicon,
        comfort_style: comfortStyle,
        prompt_anchor: promptAnchor,
        updated_at: new Date().toISOString(),
      })
      .eq("id", snapshotId);
    if (error) return NextResponse.json({ error: "保存校准失败" }, { status: 500 });
  } else {
    const { data: created, error } = await admin
      .from("memory_insights_snapshots")
      .insert({
        companion_id: companion.id,
        user_id: user.id,
        locale,
        observation_note: baseline.observation_note,
        soul_portrait: soulPortrait,
        bond_lexicon: bondLexicon,
        mood_insights: baseline.mood_insights,
        growth_arcs: [],
        prompt_anchor: promptAnchor,
        comfort_style: comfortStyle,
        model: "heuristic-baseline",
        prompt_version: INSIGHTS_PROMPT_VERSION,
      })
      .select("id")
      .single();
    if (error || !created) return NextResponse.json({ error: "保存校准失败" }, { status: 500 });
    snapshotId = created.id;
  }

  return NextResponse.json({
    ok: true,
    id: snapshotId,
    comfort_style: comfortStyle,
    bond_lexicon: bondLexicon,
  });
}
