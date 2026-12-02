import { withGenerationGuard } from "@/lib/generation-guard";
import { getAuthUser, getMembershipStatus } from "@/lib/auth";
import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@/lib/supabase-server";
import { generateCompanionText } from "@/lib/companion-model";
import { type PersonaType } from "@/lib/amara-persona";
import { buildGreetingPrompt } from "@/lib/amara-prompt";
import { isMemoryEnabled } from "@/lib/user-settings";
import {
  conversationTimeBlock,
  daysSinceLastChat,
  lastChatContext,
  normalizeConversationLocale,
  outputLanguageBlock,
  matchesConversationLocale,
} from "@/lib/conversation-context";
import { scanWaffoContent } from "@/lib/content-safety";
import { isExpiredTransientMemory, isUserScopedMemoryText } from "@/lib/memory-reliability";
import { canAccessConsoleFeature } from "@/lib/access";
import { isDreamForToday } from "@/lib/today-scope";
import { getLocalDate, normalizeTimeZone } from "@/lib/timezone";
import { classifyMemoryCategory } from "@/lib/memory-categories";
import { formatPeopleForPrompt } from "@/lib/people-records";

// 生成 Amara 的主动开场白
export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  return withGenerationGuard(user.id, async () => {

  const { searchParams } = new URL(req.url);
  const companionId = searchParams.get("companion_id");
  if (!companionId) return NextResponse.json({ error: "缺少 companion_id" }, { status: 400 });

  const supabase = await createRouteHandlerClient();

  // 1. 获取 companion
  const { data: companion, error: compErr } = await supabase
    .from("companions")
    .select("id, user_id, relationship_type, gender, companion_name, user_nickname, persona, persona_locked_at, relationship_stage, live_state, last_active_at")
    .eq("id", companionId)
    .eq("user_id", user.id)
    .single();
  if (compErr || !companion) {
    return NextResponse.json({ error: "陪伴角色不存在" }, { status: 404 });
  }

  // 2. 使用用户本地自然日计算间隔，并把结果作为不可脑补的时间约束。
  const now = new Date();
  const timezone = searchParams.get("timezone") || "UTC";
  const locale = normalizeConversationLocale(searchParams.get("locale"));
  const daysApart = daysSinceLastChat(companion.last_active_at, now, timezone);
  const timeBlock = conversationTimeBlock(now, timezone, locale);
  const absenceText = lastChatContext(daysApart, locale);

  // 上次对话结束时的实时状态（extract 异步写入）：让开场白"接着上次"，并防止行为公式化
  const liveState = companion.live_state as { current_activity?: string; mood?: string; last_topic?: string } | null;


  // 3. 开场白只读少量近期记忆；语义 embedding 留给真正的回复链路。
  // 会员状态与设置并行，档案与记忆并行，避免进入 Chat 前的串行等待。
  const [membership, memoryEnabled] = await Promise.all([
    getMembershipStatus(user.id),
    isMemoryEnabled(supabase, user.id),
  ]);
  const isMember = membership.isMember;

  let dreamHook: string | null = null;
  if (canAccessConsoleFeature(membership.tier, "dreams")) {
    const { data: latestDream } = await supabase
      .from("dream_entries")
      .select("local_date, generated_at, created_at, next_day_hook")
      .eq("companion_id", companionId)
      .eq("status", "published")
      .order("local_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const tz = normalizeTimeZone(timezone);
    const todayDate = getLocalDate(now, tz);
    if (
      latestDream?.next_day_hook &&
      isDreamForToday(latestDream, todayDate, tz)
    ) {
      const dreamTime = Date.parse(latestDream.generated_at || latestDream.created_at || "");
      const lastActiveTime = companion.last_active_at ? Date.parse(companion.last_active_at) : NaN;
      // Offer the dream's next_day_hook only before the user has chatted again after the dream was written.
      if (!Number.isFinite(lastActiveTime) || (Number.isFinite(dreamTime) && lastActiveTime < dreamTime)) {
        dreamHook = latestDream.next_day_hook;
      }
    }
  }

  let profileText = "";
  let memText = "";
  if (memoryEnabled) {
    const [profileResult, summariesResult] = await Promise.all([
      supabase.from("user_profiles").select("profile").eq("companion_id", companionId).maybeSingle(),
      supabase.from("memory_summaries")
        .select("summary, memory_key, importance, updated_at, created_at")
        .eq("companion_id", companionId)
        .order("importance", { ascending: false })
        .order("updated_at", { ascending: false })
        .limit(16),
    ]);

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
      if (peopleSummary) {
        parts.push(locale === "en" ? `Important people: ${peopleSummary}` : `重要的人：${peopleSummary}`);
      }
      if (p.personality_notes) parts.push(locale === "en" ? `Personality notes: ${p.personality_notes}` : `TA性格：${p.personality_notes}`);
      profileText = parts.join(locale === "en" ? ". " : "。");
    }
    const usable = (summariesResult.data || []).filter(
      (s: any) =>
        isUserScopedMemoryText(s.summary) &&
        !isExpiredTransientMemory(s.summary, s.updated_at || s.created_at, now),
    );
    // Prioritize care boundaries + current ongoing matters + top preferences for greeting continuity.
    const prioritized = [
      ...usable.filter((s: any) => classifyMemoryCategory({ summary: s.summary, memory_key: s.memory_key }) === "care").slice(0, 3),
      ...usable.filter((s: any) => classifyMemoryCategory({ summary: s.summary, memory_key: s.memory_key }) === "ongoing").slice(0, 2),
      ...usable.slice(0, 4),
    ];
    const seenTexts = new Set<string>();
    memText = prioritized
      .filter((s: any) => {
        const t = String(s.summary).trim();
        if (seenTexts.has(t)) return false;
        seenTexts.add(t);
        return true;
      })
      .slice(0, 6)
      .map((s: any) => `- ${s.summary}`)
      .join("\n");
  }

  // 4. 构建 prompt 让 AI 生成开场白
  const persona = (companion.persona || "gentle") as PersonaType;
  const companionName = companion.companion_name || "Amara";

  const prompt = `${buildGreetingPrompt({
    locale,
    persona,
    companion_gender: companion.gender || "不限",
    companion_name: companionName,
    relationship_stage: companion.relationship_stage || 5,
    current_time: timeBlock,
    last_chat_context: absenceText,
    live_state: liveState,
    user_profile: profileText,
    memory_summaries: memText,
    is_member: isMember,
    dream_hook: dreamHook,
  })}\n\n${outputLanguageBlock(locale)}`;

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
    // Never persist a wrong-language greeting, even when the model ignores the prompt.
    if (matchesConversationLocale(generated, locale) && await scanWaffoContent(generated, locale, "output")) greeting = generated;
  } catch (error) {
    console.error("greeting 生成失败，使用兜底文案:", error);
  }

  // 开场白也是正式对话历史：创建会话并入库，下一轮才能读到 Amara 自己说过的话。
  const { data: newSession, error: sessionError } = await supabase
    .from("chat_sessions")
    .insert({ user_id: user.id, companion_id: companionId, title: "新对话" })
    .select("id")
    .single();
  if (sessionError || !newSession) {
    console.error("greeting 会话创建失败:", sessionError?.message);
    return NextResponse.json({ error: "创建会话失败" }, { status: 500 });
  }

  const { error: messageError } = await supabase.from("chat_messages").insert({
    session_id: newSession.id,
    role: "assistant",
    content: greeting,
  });
  if (messageError) {
    console.error("greeting 消息入库失败:", messageError.message);
    return NextResponse.json({ error: "保存开场白失败" }, { status: 500 });
  }

  return NextResponse.json({
    greeting,
    session_id: newSession.id,
    context: {
      daysSinceLastChat: daysApart,
      isMember,
      timeOfDay: timeBlock,
      hasMemories: !!memText,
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
