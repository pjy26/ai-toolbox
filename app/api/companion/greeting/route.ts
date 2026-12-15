import { NextResponse } from "next/server";
import { withGenerationGuard } from "@/lib/generation-guard";
import { getAuthUser, getMembershipStatus } from "@/lib/auth";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { createServerAdminClient } from "@/lib/supabase";
import { generateCompanionText } from "@/lib/companion-model";
import { type PersonaType } from "@/lib/amara-persona";
import { mentionsMamo } from "@/lib/mamo-policy";
import { buildGreetingPrompt } from "@/lib/amara-prompt";
import { decideGreetingInnerLife } from "@/lib/digital-inner-life";
import { resolveKnappRelationshipState, shouldSuppressProactiveOutreach } from "@/lib/knapp-relationship";
import { isMemoryEnabled } from "@/lib/user-settings";
import {
  conversationTimeBlock,
  daysSinceLastChat,
  formatMemoryDateTag,
  lastChatContext,
  normalizeConversationLocale,
  outputLanguageBlock,
  matchesConversationLocale,
  proactiveGreetingDecision,
} from "@/lib/conversation-context";
import { scanWaffoContent } from "@/lib/content-safety";
import { isExpiredTransientMemory, isUserScopedMemoryText } from "@/lib/memory-reliability";
import { canAccessConsoleFeature } from "@/lib/access";
import { isValidTimeZone, resolveEffectiveTimeZone } from "@/lib/timezone";
import { classifyMemoryCategory } from "@/lib/memory-categories";
import { formatPeopleForPrompt } from "@/lib/people-records";
import { formatRecentGreetingHistory, loadTodayDreamHook } from "@/lib/proactive-greeting";
import { formatCompanionReply } from "@/lib/chat-reply";

interface ProactiveState {
  has_messages: boolean;
  last_message: {
    role: "user" | "assistant";
    created_at: string;
    is_proactive: boolean;
  } | null;
  last_proactive_at: string | null;
}

export async function POST(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const companionId = typeof body.companion_id === "string" ? body.companion_id : "";
  if (!companionId) return NextResponse.json({ error: "缺少 companion_id" }, { status: 400 });
  const requestedTimezone = typeof body.timezone === "string" && isValidTimeZone(body.timezone) ? body.timezone : null;
  const locale = normalizeConversationLocale(body.locale);
  const now = new Date();

  const supabase = await createRouteHandlerClient();
  const admin = createServerAdminClient();
  const tzSettingsRes = await supabase
    .from("user_settings")
    .select("timezone")
    .eq("user_id", user.id)
    .maybeSingle();
  const timezone = resolveEffectiveTimeZone(tzSettingsRes.data?.timezone, requestedTimezone);
  const richCompanion = await supabase
    .from("companions")
    .select("id, user_id, relationship_type, gender, companion_name, user_nickname, persona, persona_locked_at, persona_rhythm, relationship_stage, relationship_state, live_state, last_active_at")
    .eq("id", companionId)
    .eq("user_id", user.id)
    .single();
  const { data: companion, error: compErr } =
    richCompanion.error && (richCompanion.error.code === "42703" || richCompanion.error.code === "PGRST204")
      ? await supabase
          .from("companions")
          .select("id, user_id, relationship_type, gender, companion_name, user_nickname, persona, persona_locked_at, relationship_stage, live_state, last_active_at")
          .eq("id", companionId)
          .eq("user_id", user.id)
          .single()
      : richCompanion;
  if (compErr || !companion) return NextResponse.json({ error: "陪伴角色不存在" }, { status: 404 });

  const knappState = resolveKnappRelationshipState(companion as any);
  if (shouldSuppressProactiveOutreach(knappState)) {
    return NextResponse.json({ greeting: null, session_id: null });
  }

  const { data: sessionId, error: sessionError } = await admin.rpc("ensure_primary_session", {
    p_user: user.id,
    p_companion: companionId,
  });
  if (sessionError || !sessionId) {
    return NextResponse.json({ error: "主线会话不可用", code: "THREAD_UNAVAILABLE" }, { status: 503 });
  }

  const [stateResult, membership] = await Promise.all([
    admin.rpc("companion_proactive_state", { p_user: user.id, p_companion: companionId }),
    getMembershipStatus(user.id),
  ]);
  if (stateResult.error || !stateResult.data) {
    return NextResponse.json({ error: "聊天状态暂时不可用" }, { status: 503 });
  }
  const state = stateResult.data as ProactiveState;
  const dream = await loadTodayDreamHook(supabase, {
    companionId,
    lastMessageAt: state.last_message?.created_at,
    now,
    timezone,
    canUseDreams: canAccessConsoleFeature(membership.tier, "dreams"),
  });
  const decision = proactiveGreetingDecision({
    now,
    timezone,
    hasMessages: state.has_messages,
    lastMessage: state.last_message,
    lastProactiveAt: state.last_proactive_at,
    dreamDue: Boolean(dream),
  });
  if (!decision.due) return NextResponse.json({ greeting: null, session_id: sessionId });

  return withGenerationGuard(user.id, async () => {
    const memoryEnabled = await isMemoryEnabled(supabase, user.id);
    const historyPromise = admin.rpc("companion_thread_page", {
      p_user: user.id,
      p_companion: companionId,
      p_before: null,
      p_before_id: null,
      p_limit: 10,
    });
    const profilePromise = memoryEnabled
      ? supabase.from("user_profiles").select("profile").eq("companion_id", companionId).maybeSingle()
      : Promise.resolve({ data: null });
    const summariesPromise = memoryEnabled
      ? (async () => {
          const rich = await supabase.from("memory_summaries")
            .select("summary, memory_key, importance, is_pinned, effective_at, event_date, valid_until, updated_at, created_at")
            .eq("companion_id", companionId)
            .order("importance", { ascending: false })
            .order("effective_at", { ascending: false })
            .limit(16);
          if (!rich.error) return rich;
          if (rich.error.code === "42703" || rich.error.code === "PGRST204") {
            return supabase.from("memory_summaries")
              .select("summary, memory_key, importance, updated_at, created_at")
              .eq("companion_id", companionId)
              .order("importance", { ascending: false })
              .order("updated_at", { ascending: false })
              .limit(16);
          }
          return rich;
        })()
      : Promise.resolve({ data: [] });
    const [historyResult, profileResult, summariesResult] = await Promise.all([
      historyPromise,
      profilePromise,
      summariesPromise,
    ]);
    if (historyResult.error && state.has_messages) {
      console.error("greeting 最近聊天读取失败:", historyResult.error.message);
      return NextResponse.json({ error: "最近聊天暂时不可用" }, { status: 503 });
    }

    let profileText = "";
    let memText = "";
    const profileRow = profileResult.data;
    if (profileRow?.profile) {
      const p = profileRow.profile as Record<string, any>;
      const parts: string[] = [];
      if (p.basic_info?.name) parts.push(locale === "en" ? `Name: ${p.basic_info.name}` : `TA叫${p.basic_info.name}`);
      if (Array.isArray(p.ongoing_matters) && p.ongoing_matters.length > 0) {
        parts.push(locale === "en"
          ? `Previously ongoing: ${p.ongoing_matters.slice(0, 3).join(", ")}`
          : `TA最近在：${p.ongoing_matters.slice(0, 3).join("、")}`);
      }
      const peopleSummary = formatPeopleForPrompt(p.important_people, locale);
      if (peopleSummary) parts.push(locale === "en" ? `Important people: ${peopleSummary}` : `重要的人：${peopleSummary}`);
      if (p.personality_notes) parts.push(locale === "en" ? `Personality notes: ${p.personality_notes}` : `TA性格：${p.personality_notes}`);
      profileText = parts.join(locale === "en" ? ". " : "。");
    }
    const usable = (summariesResult.data || []).filter(
      (s: any) =>
        !String(s.memory_key || "").startsWith("mamo.") &&
        isUserScopedMemoryText(s.summary) &&
        (Boolean(s.is_pinned) ||
          !isExpiredTransientMemory(s.summary, s.effective_at || s.created_at || s.updated_at, now, undefined, {
            eventDate: s.event_date,
            validUntil: s.valid_until,
          })),
    );
    const prioritized = [
      ...usable.filter((s: any) => classifyMemoryCategory({ summary: s.summary, memory_key: s.memory_key }) === "care").slice(0, 3),
      ...usable.filter((s: any) => classifyMemoryCategory({ summary: s.summary, memory_key: s.memory_key }) === "ongoing").slice(0, 2),
      ...usable.slice(0, 4),
    ];
    const seenTexts = new Set<string>();
    memText = prioritized
      .filter((s: any) => {
        const text = String(s.summary).trim();
        if (seenTexts.has(text)) return false;
        seenTexts.add(text);
        return true;
      })
      .slice(0, 6)
      .map((s: any) => `- ${formatMemoryDateTag(s.effective_at || s.created_at || s.updated_at, locale, timezone, now)}${s.summary}`)
      .join("\n");

    const daysApart = daysSinceLastChat(state.last_message?.created_at || companion.last_active_at, now, timezone);
    const persona = (companion.persona || "gentle") as PersonaType;
    const companionName = companion.companion_name || "Amara";
    const recentHistory = Array.isArray(historyResult.data) ? [...historyResult.data].reverse() : [];
    const greetingInnerLife = decideGreetingInnerLife({
      persona,
      companionId,
      locale,
      timezone,
      now,
      daysApart,
      hasDreamHook: Boolean(dream?.hook),
      hasOpenMemoryThread: Boolean(memText.trim() || profileText.trim()),
      recentAssistantMessages: recentHistory
        .filter((item: any) => item?.role === "assistant" && typeof item?.content === "string")
        .map((item: any) => item.content),
    });
    const prompt = `${buildGreetingPrompt({
      locale,
      persona,
      companion_gender: companion.gender || "不限",
      companion_name: companionName,
      persona_rhythm: (companion as any).persona_rhythm || null,
      current_time: conversationTimeBlock(now, timezone, locale),
      last_chat_context: lastChatContext(daysApart, locale),
      live_state: companion.live_state as { current_activity?: string; mood?: string; last_topic?: string } | null,
      user_profile: profileText,
      memory_summaries: memText,
      is_member: membership.isMember,
      dream_hook: dream?.hook || null,
      inner_life_block: greetingInnerLife.promptBlock,
    })}\n\n<recent_conversation>\n${formatRecentGreetingHistory(recentHistory)}\n</recent_conversation>\n${locale === "zh" ? "尊重已经说过的边界，不翻出已结束的话题，不重复问候。" : "Respect earlier boundaries. Leave closed subjects alone and avoid repeating a greeting."}\n\n${outputLanguageBlock(locale)}`;

    let greeting = getFallbackGreeting(daysApart, locale);
    try {
      const completion = await generateCompanionText({
        messages: [{ role: "user", content: prompt }],
        mode: "non_stream",
        temperature: 0.85,
        requestId: crypto.randomUUID(),
        signal: req.signal,
      });
      const generated = completion.text.trim();
      if (!mentionsMamo(generated) && matchesConversationLocale(generated, locale) && await scanWaffoContent(generated, locale, "output")) {
        greeting = generated;
      }
    } catch (error) {
      if (req.signal.aborted || (error instanceof Error && error.name === "AbortError")) {
        return NextResponse.json({ greeting: null, session_id: sessionId });
      }
      console.error("greeting 生成失败，使用兜底文案:", error);
    }

    if (req.signal.aborted) {
      return NextResponse.json({ greeting: null, session_id: sessionId });
    }

    // Re-check whether the user already sent a message while this greeting was generating.
    // Never insert a late proactive greeting after an active exchange has already started.
    const latestStateResult = await admin.rpc("companion_proactive_state", {
      p_user: user.id,
      p_companion: companionId,
    });
    const latestState = latestStateResult.data as ProactiveState | null;
    if (
      latestState &&
      (latestState.last_message?.created_at !== state.last_message?.created_at ||
        latestState.has_messages !== state.has_messages)
    ) {
      return NextResponse.json({ greeting: null, session_id: sessionId });
    }

    greeting = formatCompanionReply(greeting, {
      locale,
      maxBubbles: 1,
      persona,
    });

    // The database repeats the complete ordered policy under a companion lock.
    // A concurrent tab may finish first; in that case this call persists nothing.
    const { data: appended, error: appendError } = await admin.rpc("append_companion_greeting", {
      p_user: user.id,
      p_companion: companionId,
      p_session: sessionId,
      p_text: greeting,
      p_timezone: timezone,
      p_dream_due: Boolean(dream),
    });
    if (appendError) {
      console.error("greeting 消息入库失败:", appendError.message);
      return NextResponse.json({ error: "保存开场白失败" }, { status: 500 });
    }
    if (!appended || appended.state !== "inserted") {
      return NextResponse.json({ greeting: null, session_id: sessionId });
    }

    return NextResponse.json({
      greeting,
      message_id: appended.message_id,
      created_at: appended.created_at,
      session_id: sessionId,
      context: {
        reason: decision.reason,
        daysSinceLastChat: daysApart,
        isMember: membership.isMember,
        hasMemories: Boolean(memText),
      },
    });
  });
}

function getFallbackGreeting(daysApart: number, locale: "en" | "zh"): string {
  if (locale === "en") {
    if (daysApart < 0) return "You’re here. I’m glad.";
    if (daysApart >= 7) return "I’ve missed you. How have you been?";
    if (daysApart >= 2) return "Welcome back. How have the past couple of days been?";
    return "You’re back. How are you right now?";
  }
  if (daysApart < 0) return "你来了。";
  if (daysApart >= 7) return "这几天有点想你。你最近过得怎么样？";
  if (daysApart >= 2) return "回来啦，这两天过得怎么样？";
  return "你回来啦，这会儿感觉怎么样？";
}
