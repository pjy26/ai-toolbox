import OpenAI from "openai";
import { type PersonaType } from "@/lib/amara-persona";
import {
  buildLoverStaticPrompt,
  buildLoverStatePrompt,
  sessionSummaryBlock,
  type DreamPromptContext,
  type LetterPromptContext,
} from "@/lib/amara-prompt";
import { buildRecallQuery, isPureFillerMessage, semanticRecall } from "@/lib/memory-retrieval";
import { isMemoryEnabled } from "@/lib/user-settings";
import {
  dedupeMemoryEntries,
  findMemoryTextMatch,
  isExpiredTransientMemory,
  isUserScopedMemoryText,
} from "@/lib/memory-reliability";
import { classifyMemoryCategory, isCareConstraintMemory } from "@/lib/memory-categories";
import { formatPeopleForPrompt } from "@/lib/people-records";
import {
  conversationTimeBlock,
  daysSinceLastChat,
  lastChatContext,
  outputLanguageBlock,
  withConversationTimeGaps,
} from "@/lib/conversation-context";

export const LIVE_STATE_TTL_MS = 6 * 60 * 60 * 1000;
export const EMOTION_STATE_TTL_MS = 12 * 60 * 60 * 1000;
export const MAX_PROMPT_MEMORY_ITEMS = 14;

export interface CompanionRow {
  id: string;
  user_id: string;
  relationship_type: string;
  gender: string | null;
  companion_name: string | null;
  user_nickname: string | null;
  persona: PersonaType;
  persona_locked_at?: string | null;
  relationship_stage: number;
  stage_date?: string | null;
  stage_day_count?: number | null;
  emotion_state?: Record<string, any> | null;
  live_state?: { current_activity?: string; mood?: string; last_topic?: string } | null;
  last_active_at?: string | null;
}

interface ProfileRow {
  profile: Record<string, any> | null;
}

export interface ConversationMessage {
  role: string;
  content: string;
  created_at?: string | null;
}

export function getFreshState<T extends Record<string, any>>(
  state: T | null | undefined,
  ttlMs: number,
  nowMs = Date.now(),
): T | null {
  if (!state) return null;
  const updatedAt = typeof state.updated_at === "string" ? Date.parse(state.updated_at) : NaN;
  if (!Number.isFinite(updatedAt) || nowMs - updatedAt > ttlMs) return null;
  return state;
}

const VETO_RULES: { pattern: RegExp; constraint: { zh: string; en: string } }[] = [
  { pattern: /睡眠|失眠|熬夜|睡不好|睡不着|sleep|insomnia/i, constraint: { zh: "避免提咖啡/浓茶/熬夜邀约/太刺激的活动，晚上主动提醒 TA 早点休息", en: "Avoid caffeine, late-night plans, and overstimulating activities; gently encourage rest." } },
  { pattern: /生病|感冒|发烧|咳嗽|嗓子疼|头疼|头痛|头晕|难受|sick|ill|fever|cough|headache|dizzy/i, constraint: { zh: "TA 身体不舒服——避免外出/运动/聚餐类邀约，多关心身体和休息", en: "They may be unwell; avoid outings, exercise, or parties and prioritize rest." } },
  { pattern: /胃痛|胃疼|胃不舒服|肠胃|stomach/i, constraint: { zh: "TA 胃不舒服——避免推荐辛辣、生冷、咖啡、酒", en: "Avoid suggesting spicy food, cold drinks, caffeine, or alcohol." } },
  { pattern: /生理期|月经|例假|姨妈|period|menstru/i, constraint: { zh: "TA 在生理期——避免冷饮、剧烈运动类邀约，多体贴照顾", en: "Be considerate and avoid pushing strenuous activity." } },
  { pattern: /受伤|扭伤|骨折|手术|住院|injur|sprain|fracture|surgery|hospital/i, constraint: { zh: "TA 有伤/在恢复期——避免运动、奔波类邀约", en: "They may be recovering; avoid exercise or tiring travel suggestions." } },
  { pattern: /过敏|allerg/i, constraint: { zh: "TA 有过敏——推荐吃的或活动前先想一层是否会触发", en: "Check for possible allergens before suggesting food or activities." } },
];

export function splitVetoMemories(memText: string, locale: "en" | "zh"): { vetoText: string; restText: string } {
  if (!memText) return { vetoText: "", restText: "" };
  const vetoLines: string[] = [];
  const restLines: string[] = [];
  const usedConstraints = new Set<string>();
  for (const line of memText.split("\n")) {
    const hit = VETO_RULES.find((rule) => rule.pattern.test(line));
    if (hit) {
      const constraint = hit.constraint[locale];
      const tail = usedConstraints.has(constraint) ? "" : ` — ${constraint}`;
      usedConstraints.add(constraint);
      vetoLines.push(`${locale === "en" ? "- Care note:" : "- 【注意】"}${line.replace(/^-\s*/, "")}${tail}`);
    } else {
      restLines.push(line);
    }
  }
  return { vetoText: vetoLines.join("\n"), restText: restLines.join("\n") };
}

function shortDateTag(timestamp: string | null | undefined, locale: "en" | "zh"): string {
  if (!timestamp) return "";
  const ms = Date.parse(timestamp);
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms);
  const formatted = new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en", {
    month: "short",
    day: "numeric",
  }).format(d);
  return `[${formatted}] `;
}

function profileToStructuredParts(
  profile: Record<string, any> | null,
  locale: "en" | "zh",
  contextText = "",
  alreadyPlaced: string[] = [],
) {
  if (!profile || Object.keys(profile).length === 0) {
    return { profileText: "", peopleText: "", legacyOngoing: [] as string[] };
  }
  const lines: string[] = [];
  const separator = locale === "en" ? "; " : "；";
  const labels = locale === "en"
    ? { basic: "Basic info", preferences: "Preferences", personality: "Personality notes", other: "Other records" }
    : { basic: "基本信息", preferences: "偏好", personality: "性格特点", other: "其他" };

  const keepUnseen = (text: string) => {
    const clean = text.trim();
    return Boolean(clean) && !findMemoryTextMatch(clean, alreadyPlaced);
  };

  const basic = profile.basic_info;
  if (basic && typeof basic === "object") {
    const parts = Object.entries(basic)
      .map(([key, value]) => `${key}: ${value}`)
      .filter((entry) => keepUnseen(entry) && keepUnseen(String(entry.split(": ").slice(1).join(": "))))
      .join(separator);
    if (parts) lines.push(`${locale === "en" ? "" : "【"}${labels.basic}${locale === "en" ? ":" : "】"}${parts}`);
  }
  if (profile.preferences && typeof profile.preferences === "object" && Object.keys(profile.preferences).length > 0) {
    const parts = Object.entries(profile.preferences)
      .map(([key, value]) => `${key}: ${value}`)
      .filter((entry) => keepUnseen(entry) && keepUnseen(String(entry.split(": ").slice(1).join(": "))))
      .join(separator);
    if (parts) lines.push(`${locale === "en" ? "" : "【"}${labels.preferences}${locale === "en" ? ":" : "】"}${parts}`);
  }
  if (typeof profile.personality_notes === "string" && keepUnseen(profile.personality_notes)) {
    lines.push(`${locale === "en" ? "" : "【"}${labels.personality}${locale === "en" ? ":" : "】"}${profile.personality_notes.trim()}`);
  }
  if (Array.isArray(profile.key_facts) && profile.key_facts.length > 0) {
    const unseenFacts = profile.key_facts.filter((f): f is string => typeof f === "string" && keepUnseen(f));
    if (unseenFacts.length > 0) {
      lines.push(`${locale === "en" ? "" : "【"}${labels.other}${locale === "en" ? ":" : "】"}${unseenFacts.join(separator)}`);
    }
  }

  const peopleText = Array.isArray(profile.important_people) && profile.important_people.length > 0
    ? formatPeopleForPrompt(profile.important_people, locale, { contextText })
    : "";
  const legacyOngoing = Array.isArray(profile.ongoing_matters)
    ? profile.ongoing_matters
        .filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
        .map((item) => item.trim())
    : [];

  return { profileText: lines.join("\n"), peopleText, legacyOngoing };
}

function eventsToText(events: { description: string; event_type?: string | null }[] | undefined): string {
  if (!events || events.length === 0) return "";
  return events.map((event) => `- ${event.description}`).join("\n");
}

interface StoredSummaryRow {
  id: string;
  summary: string;
  memory_key?: string | null;
  provenance?: string | null;
  importance?: number | null;
  is_pinned?: boolean | null;
  pinned_at?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
}

export async function loadCompanionContext(
  supabase: any,
  companionId: string,
  userId: string,
  _isMember: boolean,
  message: string,
  locale: "en" | "zh",
  recentHistory: ConversationMessage[] = [],
) {
  let profileText = "";
  let peopleText = "";
  let memText = "";
  let eventsText = "";
  let userAuthoredCare = "";
  let pinnedMemories = "";
  let ongoingText = "";
  let backgroundText = "";
  let vetoText = "";

  const [userProfileResult, memoryEnabled] = await Promise.all([
    supabase.from("profiles").select("gender").eq("id", userId).maybeSingle(),
    isMemoryEnabled(supabase, userId),
  ]);
  const userGender: string = userProfileResult.data?.gender || "";

  // Memory retrieval is plan-independent: every tier gets the same context quality.
  if (memoryEnabled) {
    const recallQuery = buildRecallQuery(message, recentHistory);
    const [recall, profileResult, summaryRowsResult, recentEventsResult] = await Promise.all([
      recallQuery ? semanticRecall(supabase, companionId, recallQuery) : Promise.resolve(null),
      supabase.from("user_profiles").select("profile").eq("companion_id", companionId).maybeSingle(),
      (async () => {
        const rich = await supabase
          .from("memory_summaries")
          .select("id, summary, memory_key, provenance, importance, is_pinned, pinned_at, created_at, updated_at")
          .eq("companion_id", companionId)
          .order("updated_at", { ascending: false })
          .limit(60);
        if (!rich.error) return rich;
        if (rich.error.code === "42703" || rich.error.code === "PGRST204") {
          return supabase
            .from("memory_summaries")
            .select("id, summary, memory_key, provenance, importance, created_at, updated_at")
            .eq("companion_id", companionId)
            .order("updated_at", { ascending: false })
            .limit(60);
        }
        return rich;
      })(),
      supabase
        .from("relationship_events")
        .select("id, description, event_type, occurred_at, importance")
        .eq("companion_id", companionId)
        .order("importance", { ascending: false })
        .order("occurred_at", { ascending: false })
        .limit(3),
    ]);

    if (summaryRowsResult.error) {
      console.error("记忆核心层读取失败:", summaryRowsResult.error.message);
    }

    const now = new Date();
    const activeRows = dedupeMemoryEntries(
      ((summaryRowsResult.data || []) as StoredSummaryRow[]),
      (row) => row.summary,
      (row) =>
        !isUserScopedMemoryText(row.summary) ||
        (!row.is_pinned && isExpiredTransientMemory(row.summary, row.updated_at || row.created_at, now)),
    );

    // Cross-tier near-duplicate tracker + global attention budget (MAX_PROMPT_MEMORY_ITEMS)
    const placedTexts: string[] = [];
    const tryClaim = (text: string): boolean => {
      const clean = text.trim();
      if (!clean || findMemoryTextMatch(clean, placedTexts)) return false;
      placedTexts.push(clean);
      return true;
    };

    const pinnedLines: string[] = [];
    const explicitCareLines: string[] = [];
    const observedCareLines: string[] = [];
    const ongoingLines: string[] = [];
    const backgroundCandidates: string[] = [];

    for (const row of activeRows) {
      const clean = row.summary.trim();
      if (row.is_pinned && pinnedLines.length < 8) {
        if (tryClaim(clean)) pinnedLines.push(`- ${clean}`);
        continue;
      }
      const cat = classifyMemoryCategory({ summary: clean, memory_key: row.memory_key });
      if (isCareConstraintMemory({ summary: clean, memory_key: row.memory_key })) {
        if (row.provenance === "user_edit" && explicitCareLines.length < 5) {
          if (tryClaim(clean)) explicitCareLines.push(`- ${clean}`);
        } else if (observedCareLines.length < 3) {
          if (tryClaim(clean)) {
            observedCareLines.push(`${locale === "en" ? "- Care note:" : "- 【相处与照顾】"}${clean}`);
          }
        }
      } else if (cat === "ongoing" && ongoingLines.length < 3) {
        if (tryClaim(clean)) {
          ongoingLines.push(`- ${shortDateTag(row.updated_at || row.created_at, locale)}${clean}`);
        }
      } else if (cat === "background" && backgroundCandidates.length < 4) {
        backgroundCandidates.push(clean);
      }
    }

    const rawProfile = (profileResult.data as ProfileRow | null)?.profile || null;
    const legacyOngoingRaw = Array.isArray(rawProfile?.ongoing_matters)
      ? rawProfile.ongoing_matters.filter((item: unknown): item is string => typeof item === "string" && Boolean(item.trim()))
      : [];
    for (const item of legacyOngoingRaw) {
      if (ongoingLines.length >= 3) break;
      if (tryClaim(item)) {
        ongoingLines.push(`- ${item.trim()}`);
      }
    }

    // Tier 2 (Topic-Relevant Preferences & Habits): Semantic recall + recent edits within attention budget
    const rawPrefPool: string[] = [];
    const recentEdits = activeRows
      .filter((row) => row.provenance === "user_edit" || row.provenance === "message")
      .slice(0, 4)
      .map((row) => row.summary.trim());
    rawPrefPool.push(...recentEdits);

    if (recall && recall.memories.length > 0) {
      for (const hit of recall.memories) {
        rawPrefPool.push(hit.summary.trim());
      }
    } else {
      const fallbackTop = activeRows
        .slice()
        .sort((a, b) => (Number(b.importance) || 0) - (Number(a.importance) || 0))
        .slice(0, 5);
      for (const row of fallbackTop) {
        rawPrefPool.push(row.summary.trim());
      }
    }

    // Reserve at least 1 slot for stable background if available, then fill preferences up to budget.
    const reserveBg = backgroundCandidates.length > 0 ? 1 : 0;
    const prefCap = Math.min(5, Math.max(1, MAX_PROMPT_MEMORY_ITEMS - placedTexts.length - reserveBg));
    const selectedPrefLines: string[] = [];
    for (const candidate of rawPrefPool) {
      if (selectedPrefLines.length >= prefCap) break;
      if (backgroundCandidates.includes(candidate)) continue;
      if (tryClaim(candidate)) {
        selectedPrefLines.push(`- ${candidate}`);
      }
    }

    const bgCap = Math.min(3, Math.max(0, MAX_PROMPT_MEMORY_ITEMS - placedTexts.length));
    const backgroundLines: string[] = [];
    for (const bg of backgroundCandidates) {
      if (backgroundLines.length >= bgCap) break;
      if (tryClaim(bg)) {
        backgroundLines.push(`- ${bg}`);
      }
    }

    const activeContextSnippet = [
      message,
      ...recentHistory.slice(-2).map((item) => item.content || ""),
    ].filter(Boolean).join("\n");
    const structuredProfile = profileToStructuredParts(
      rawProfile,
      locale,
      activeContextSnippet,
      placedTexts,
    );
    profileText = structuredProfile.profileText;
    peopleText = structuredProfile.peopleText;

    pinnedMemories = pinnedLines.join("\n");
    userAuthoredCare = explicitCareLines.join("\n");
    ongoingText = ongoingLines.join("\n");
    backgroundText = backgroundLines.join("\n");

    const combinedPrefText = selectedPrefLines.join("\n");
    const { vetoText: patternVetoText, restText } = splitVetoMemories(combinedPrefText, locale);
    memText = restText;
    vetoText = [...observedCareLines, ...patternVetoText.split("\n").filter(Boolean)].join("\n");

    // Shared Moments: semantic hits first; fall back to top 2 recent important moments on short messages.
    if (recall && recall.events.length > 0) {
      eventsText = eventsToText(recall.events);
    } else if (Array.isArray(recentEventsResult.data) && recentEventsResult.data.length > 0) {
      eventsText = eventsToText(recentEventsResult.data.slice(0, 2));
    }
  }

  return {
    memoryEnabled,
    userGender,
    profileText,
    memText,
    eventsText,
    vetoText,
    userAuthoredCare,
    pinnedMemories,
    ongoingText,
    backgroundText,
    peopleText,
  };
}

export function buildCompanionMessages({
  companion,
  userGender,
  profileText,
  memText,
  eventsText,
  vetoText,
  userAuthoredCare,
  pinnedMemories,
  ongoingText,
  backgroundText,
  peopleText,
  understandingAnchor,
  dreamResidue,
  dreamContext,
  letterResidue,
  letterContext,
  sessionSummary,
  freshEmotionState,
  freshLiveState,
  message,
  dbHistory,
  clientHistory,
  locale,
  timezone,
  now = new Date(),
}: {
  companion: CompanionRow;
  userGender: string;
  profileText: string;
  memText: string;
  eventsText: string;
  vetoText: string;
  userAuthoredCare?: string;
  pinnedMemories?: string;
  ongoingText?: string;
  backgroundText?: string;
  peopleText?: string;
  understandingAnchor?: string | null;
  dreamResidue?: string | null;
  dreamContext?: DreamPromptContext | null;
  letterResidue?: string | null;
  letterContext?: LetterPromptContext | null;
  sessionSummary?: string | null;
  freshEmotionState: Record<string, any> | null;
  freshLiveState: Record<string, any> | null;
  message: string;
  dbHistory: ConversationMessage[];
  clientHistory: unknown;
  locale: "en" | "zh";
  timezone: string;
  now?: Date;
}): OpenAI.ChatCompletionMessageParam[] {
  const daysApart = daysSinceLastChat(companion.last_active_at, now, timezone);
  const currentTime = conversationTimeBlock(now, timezone, locale);
  const lastChat = lastChatContext(daysApart, locale);

  // Static prefix + optional chunk-stabilized session summary lead the array so
  // both static instructions and verbatim recent history hit DeepSeek Prefix Cache.
  const baseStaticPrompt = buildLoverStaticPrompt({
    locale,
    persona: companion.persona || "gentle",
    companion_gender: companion.gender || "不限",
    companion_name: companion.companion_name || "",
  });
  const summarySection = sessionSummaryBlock(sessionSummary, locale);
  const leadingSystemPrompt = summarySection
    ? `${baseStaticPrompt}\n\n${summarySection}`
    : baseStaticPrompt;

  // Mid-conversation filler light mode: when already in an active back-and-forth and the
  // user sends a pure short acknowledgement ("好呀", "嗯嗯", "ok"), keep safety/care/core
  // anchors intact while shedding background records so the model stays locked on the exchange.
  const lightMidTurn =
    dbHistory.length >= 2 &&
    isPureFillerMessage(message) &&
    !dreamContext &&
    !letterContext;

  const statePrompt = `${buildLoverStatePrompt({
    locale,
    persona: companion.persona || "gentle",
    companion_gender: companion.gender || "不限",
    nickname: companion.user_nickname || "",
    current_time: currentTime,
    last_chat_context: lastChat,
    relationship_stage: companion.relationship_stage || 5,
    emotion_state: freshEmotionState,
    timezone,
    user_profile: lightMidTurn ? "" : profileText,
    memory_summaries: lightMidTurn ? "" : memText,
    user_gender: userGender,
    live_state: freshLiveState,
    events_text: lightMidTurn ? "" : eventsText,
    veto_text: vetoText,
    user_authored_care: userAuthoredCare,
    pinned_memories: pinnedMemories,
    ongoing_text: ongoingText,
    background_text: lightMidTurn ? "" : backgroundText,
    people_text: lightMidTurn ? "" : peopleText,
    understanding_anchor: understandingAnchor,
    dream_residue: lightMidTurn ? null : dreamResidue,
    dream_context: dreamContext,
    letter_residue: lightMidTurn ? null : letterResidue,
    letter_context: letterContext,
  })}\n\n${outputLanguageBlock(locale)}`;

  const messages: OpenAI.ChatCompletionMessageParam[] = [{ role: "system", content: leadingSystemPrompt }];
  for (const item of withConversationTimeGaps(dbHistory, locale, now)) {
    if (item.role === "user" || item.role === "assistant" || item.role === "system") {
      messages.push({ role: item.role, content: item.content });
    }
  }
  if (Array.isArray(clientHistory)) {
    const seen = new Set(dbHistory.map((item) => `${item.role}|${item.content}`));
    for (const item of clientHistory.slice(-10)) {
      if ((item?.role === "user" || item?.role === "assistant") && !seen.has(`${item.role}|${item.content}`)) {
        seen.add(`${item.role}|${item.content}`);
        messages.push({ role: item.role, content: item.content });
      }
    }
  }
  messages.push({ role: "system", content: statePrompt });
  messages.push({ role: "user", content: message });
  return messages;
}
