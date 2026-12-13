import OpenAI from "openai";
import { type PersonaRhythmProfile, type PersonaType } from "@/lib/amara-persona";
import {
  buildLoverStaticPrompt,
  buildLoverStatePrompt,
  sessionSummaryBlock,
  type DreamPromptContext,
  type LetterPromptContext,
} from "@/lib/amara-prompt";
import type { KnappRelationshipState } from "@/lib/knapp-relationship";
import { buildRecallQuery, isPureFillerMessage, semanticRecall } from "@/lib/memory-retrieval";
import { isMemoryEnabled } from "@/lib/user-settings";
import {
  dedupeMemoryEntries,
  findMemoryTextMatch,
  isExpiredTransientMemory,
  isUnsafeRelationshipMemory,
  isUserScopedMemoryText,
} from "@/lib/memory-reliability";
import { classifyMemoryCategory, isCareConstraintMemory } from "@/lib/memory-categories";
import { isUngroundedBeliefMessage, resolveCrisisState } from "@/lib/safety-policy";
import { formatPeopleForPrompt } from "@/lib/people-records";
import {
  conversationTimeBlock,
  daysSinceLastChat,
  formatMemoryDateTag,
  lastChatContext,
  outputLanguageBlock,
  withConversationTimeGaps,
} from "@/lib/conversation-context";

export const LIVE_STATE_TTL_MS = 6 * 60 * 60 * 1000;
export const EMOTION_STATE_TTL_MS = 12 * 60 * 60 * 1000;
export const MAX_PROMPT_MEMORY_ITEMS = 14;
export const SESSION_CONTINUOUS_REST_MS = 2 * 60 * 60 * 1000;
export const SESSION_ACTIVE_GAP_MS = 30 * 60 * 1000;
export const SESSION_REST_COOLDOWN_MS = 90 * 60 * 1000;

export interface CompanionRow {
  id: string;
  user_id: string;
  relationship_type: string;
  gender: string | null;
  companion_name: string | null;
  user_nickname: string | null;
  persona: PersonaType;
  persona_locked_at?: string | null;
  persona_rhythm?: PersonaRhythmProfile | null;
  relationship_stage: number;
  relationship_state?: KnappRelationshipState | null;
  stage_date?: string | null;
  stage_day_count?: number | null;
  emotion_state?: Record<string, any> | null;
  live_state?: { current_activity?: string; mood?: string; last_topic?: string } | null;
  last_active_at?: string | null;
  last_rest_cue_at?: string | null;
}

const DISTRESS_MESSAGE_PATTERN =
  /崩溃|好累|撑不住|难受|委屈|想哭|哭了|焦虑|睡不着|失眠|烦死了|好难过|顶不住|压抑|孤单|孤独|自我怀疑|没用|受不了|心累|绝望|无助|\b(?:overwhelmed|exhausted|breaking\s+down|can't\s+take\s+it|so\s+tired|crying|anxious|depressed|lonely|burned\s+out|burnt\s+out|hurting|miserable|hopeless|panic)\b/i;

const REST_CUE_MARKER_PATTERN =
  /两个小时|两小时|喝口水|喝杯水|歇几分钟|看看窗外|休息一下|\b(?:two\s+hours|2\s+hours|grab\s+(?:some\s+)?water|rest\s+your\s+eyes|stretch\s+your\s+legs)\b/i;

/**
 * Context-aware memory social EQ (Balala / Rempel Dependability):
 * Detects when the user is actively venting or emotionally overwhelmed so we hold
 * their care constraints tight while suppressing unrelated background trivia and old events.
 */
export function isDistressedTurn(
  message: string,
  freshEmotionState?: Record<string, any> | null,
): boolean {
  if (DISTRESS_MESSAGE_PATTERN.test(message || "")) return true;
  if (freshEmotionState && typeof freshEmotionState === "object") {
    const valence = typeof freshEmotionState.valence === "number" ? freshEmotionState.valence : null;
    const arousal = typeof freshEmotionState.arousal === "number" ? freshEmotionState.arousal : null;
    if (valence !== null && arousal !== null && valence <= -0.5 && arousal >= 0.5) {
      return true;
    }
  }
  return false;
}

/**
 * R9 + v6: Unified per-turn policy resolver enforcing strict priority:
 * acute crisis > ungrounded belief grounding > emotional holding (distress) > user-authored care > inferred anchor > rest cue.
 * Crisis mode supersedes distress waiting/banter and rest cues; distress holding suppresses rest cues.
 */
export function resolveTurnPolicy(input: {
  crisisMode?: boolean;
  ungroundedBeliefMode?: boolean;
  distressMode: boolean;
  sessionRestCue: boolean;
  ephemeralMode: boolean;
}): {
  crisisMode: boolean;
  ungroundedBeliefMode: boolean;
  distressMode: boolean;
  sessionRestCue: boolean;
  ephemeralMode: boolean;
} {
  const crisisMode = Boolean(input.crisisMode);
  const ungroundedBeliefMode = crisisMode ? false : Boolean(input.ungroundedBeliefMode);
  const distressMode = crisisMode ? false : input.distressMode;
  return {
    crisisMode,
    ungroundedBeliefMode,
    distressMode,
    sessionRestCue: crisisMode || distressMode ? false : input.sessionRestCue,
    ephemeralMode: input.ephemeralMode,
  };
}

/**
 * Computes whether a gentle 2-hour continuous-conversation bookmark rest cue is due
 * (aligned with 2026 companion compliance rules without breaking immersion).
 * Scans backward through contiguous messages (gaps <= 30 min) and enforces a 90-minute cooldown
 * via server-recorded `lastRestCueAt` (with assistant-text regex fallback when column absent).
 */
export function shouldEmitSessionRestCue(
  history: ConversationMessage[],
  now: Date = new Date(),
  lastRestCueAt?: string | null,
): boolean {
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs) || history.length < 6) return false;

  if (lastRestCueAt) {
    const lastCueMs = Date.parse(lastRestCueAt);
    if (Number.isFinite(lastCueMs) && nowMs - lastCueMs < SESSION_REST_COOLDOWN_MS) {
      return false;
    }
  }

  const timed = history
    .map((m) => ({
      role: m.role,
      content: m.content || "",
      ms: m.created_at ? Date.parse(m.created_at) : NaN,
    }))
    .filter((m) => Number.isFinite(m.ms) && m.ms <= nowMs)
    .sort((a, b) => a.ms - b.ms);

  if (timed.length < 6) return false;

  const latest = timed[timed.length - 1];
  if (nowMs - latest.ms > SESSION_ACTIVE_GAP_MS) return false;

  let streakStartMs = latest.ms;
  let userTurnsInStreak = latest.role === "user" ? 1 : 0;

  for (let i = timed.length - 2; i >= 0; i -= 1) {
    const gap = streakStartMs - timed[i].ms;
    if (gap > SESSION_ACTIVE_GAP_MS) break;
    streakStartMs = timed[i].ms;
    if (timed[i].role === "user") userTurnsInStreak += 1;
  }

  if (userTurnsInStreak < 4) return false;
  if (nowMs - streakStartMs < SESSION_CONTINUOUS_REST_MS) return false;

  // Fallback cooldown check when server last_rest_cue_at is unavailable (pre-v5 DB).
  if (!lastRestCueAt) {
    const recentlyReminded = timed.some(
      (m) =>
        m.role === "assistant" &&
        nowMs - m.ms < SESSION_REST_COOLDOWN_MS &&
        REST_CUE_MARKER_PATTERN.test(m.content),
    );
    if (recentlyReminded) return false;
  }
  return true;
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

const POSITIVE_SLEEP_PATTERN =
  /(?:睡眠(?:很|挺|蛮|比较|非常|特别)?(?:好|不错|稳|正常|规律|改善|香)|睡得(?:很|挺)?(?:好|香|稳|早)|早睡早起|11点前睡|10点前睡|\b(?:sleep(?:ing)?\s+(?:well|great|better|fine|soundly)|good\s+sleep|regular\s+sleep)\b)/i;

const NEGATED_ALLERGY_VETO_PATTERN =
  /(?:不过敏|没过敏|没有过敏|并不过敏|\b(?:not|never|no\s+longer)\s+allergic\b|\bno\s+allerg(?:y|ies)\b)/i;

const VETO_RULES: { pattern: RegExp; exclude?: RegExp; constraint: { zh: string; en: string } }[] = [
  {
    pattern: /失眠|熬夜|睡不好|睡不着|睡眠差|睡眠不好|睡眠浅|睡眠不足|insomnia|sleep\s+deprived|sleeping\s+poorly|poor\s+sleep|trouble\s+sleeping|can't\s+sleep/i,
    exclude: POSITIVE_SLEEP_PATTERN,
    constraint: { zh: "避免提咖啡/浓茶/熬夜邀约/太刺激的活动，晚上温柔关心休息（不反复催促）", en: "Avoid caffeine, late-night plans, and overstimulating activities; care gently about rest without nagging." },
  },
  { pattern: /生病|感冒|发烧|咳嗽|嗓子疼|头疼|头痛|头晕|难受|sick|ill|fever|cough|headache|dizzy/i, constraint: { zh: "TA 身体不舒服——避免外出/运动/聚餐类邀约，多关心身体和休息", en: "They may be unwell; avoid outings, exercise, or parties and prioritize rest." } },
  { pattern: /胃痛|胃疼|胃不舒服|肠胃|stomach/i, constraint: { zh: "TA 胃不舒服——避免推荐辛辣、生冷、咖啡、酒", en: "Avoid suggesting spicy food, cold drinks, caffeine, or alcohol." } },
  { pattern: /生理期|月经|例假|姨妈|period|menstru/i, constraint: { zh: "TA 在生理期——避免冷饮、剧烈运动类邀约，多体贴照顾", en: "Be considerate and avoid pushing strenuous activity." } },
  { pattern: /受伤|扭伤|骨折|手术|住院|injur|sprain|fracture|surgery|hospital/i, constraint: { zh: "TA 有伤/在恢复期——避免运动、奔波类邀约", en: "They may be recovering; avoid exercise or tiring travel suggestions." } },
  {
    pattern: /过敏|allerg/i,
    exclude: NEGATED_ALLERGY_VETO_PATTERN,
    constraint: { zh: "TA 有过敏——推荐吃的或活动前先想一层是否会触发", en: "Check for possible allergens before suggesting food or activities." },
  },
];

export function splitVetoMemories(memText: string, locale: "en" | "zh"): { vetoText: string; restText: string } {
  if (!memText) return { vetoText: "", restText: "" };
  const vetoLines: string[] = [];
  const restLines: string[] = [];
  const usedConstraints = new Set<string>();
  for (const line of memText.split("\n")) {
    const hit = VETO_RULES.find((rule) => rule.pattern.test(line) && (!rule.exclude || !rule.exclude.test(line)));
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

function shortDateTag(
  timestamp: string | null | undefined,
  locale: "en" | "zh",
  timezone = "UTC",
  now: Date = new Date(),
): string {
  return formatMemoryDateTag(timestamp, locale, timezone, now);
}

function temporaryScopeTag(
  validUntil: string | null | undefined,
  locale: "en" | "zh",
): string {
  if (!validUntil) return "";
  const ms = Date.parse(validUntil);
  if (!Number.isFinite(ms)) return "";
  const label = new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(ms));
  return locale === "zh" ? `[仅临时有效至${label}] ` : `[temporary until ${label}] `;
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
  effective_at?: string | null;
  event_date?: string | null;
  valid_until?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
}

function factTimestampOf(row: Pick<StoredSummaryRow, "effective_at" | "created_at" | "updated_at">): string | null | undefined {
  return row.effective_at || row.created_at || row.updated_at;
}

export async function loadCompanionContext(
  supabase: any,
  companionId: string,
  userId: string,
  _isMember: boolean,
  message: string,
  locale: "en" | "zh",
  recentHistory: ConversationMessage[] = [],
  timezone = "UTC",
  now: Date = new Date(),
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
          .select("id, summary, memory_key, provenance, importance, is_pinned, pinned_at, effective_at, event_date, valid_until, created_at, updated_at")
          .eq("companion_id", companionId)
          .order("effective_at", { ascending: false })
          .limit(60);
        if (!rich.error) return rich;
        if (rich.error.code === "42703" || rich.error.code === "PGRST204") {
          const mid = await supabase
            .from("memory_summaries")
            .select("id, summary, memory_key, provenance, importance, is_pinned, pinned_at, created_at, updated_at")
            .eq("companion_id", companionId)
            .order("updated_at", { ascending: false })
            .limit(60);
          if (!mid.error) return mid;
          if (mid.error.code === "42703" || mid.error.code === "PGRST204") {
            return supabase
              .from("memory_summaries")
              .select("id, summary, memory_key, provenance, importance, created_at, updated_at")
              .eq("companion_id", companionId)
              .order("updated_at", { ascending: false })
              .limit(60);
          }
          return mid;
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

    // Keep distinct/conflicting active rows (e.g., two different courses or schedules under
    // distinct memory_keys) visible to the prompt while still deduping exact/near repeats.
    const activeRows = dedupeMemoryEntries(
      ((summaryRowsResult.data || []) as StoredSummaryRow[]),
      (row) => row.summary,
      (row) =>
        !isUserScopedMemoryText(row.summary) ||
        isUnsafeRelationshipMemory(row.summary) ||
        (!row.is_pinned &&
          isExpiredTransientMemory(row.summary, factTimestampOf(row), now, undefined, {
            eventDate: row.event_date,
            validUntil: row.valid_until,
          })),
      { keepConflicts: true },
    );

    // Cross-tier near-duplicate tracker + global attention budget (MAX_PROMPT_MEMORY_ITEMS)
    const placedTexts: string[] = [];
    const tryClaim = (text: string): boolean => {
      const clean = text.trim();
      if (!clean || findMemoryTextMatch(clean, placedTexts, { ignoreConflicts: true })) return false;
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
      const tempTag = temporaryScopeTag(row.valid_until, locale);
      if (row.is_pinned && pinnedLines.length < 8) {
        if (tryClaim(clean)) pinnedLines.push(`- ${tempTag}${clean}`);
        continue;
      }
      const cat = classifyMemoryCategory({ summary: clean, memory_key: row.memory_key });
      if (isCareConstraintMemory({ summary: clean, memory_key: row.memory_key })) {
        if (row.provenance === "user_edit" && explicitCareLines.length < 5) {
          if (tryClaim(clean)) explicitCareLines.push(`- ${tempTag}${clean}`);
        } else if (observedCareLines.length < 3) {
          if (tryClaim(clean)) {
            observedCareLines.push(`${locale === "en" ? "- Care note:" : "- 【相处与照顾】"}${tempTag}${clean}`);
          }
        }
      } else if (cat === "ongoing" && ongoingLines.length < 5) {
        if (tryClaim(clean)) {
          ongoingLines.push(`- ${shortDateTag(factTimestampOf(row), locale, timezone, now)}${tempTag}${clean}`);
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
      if (ongoingLines.length >= 5) break;
      if (tryClaim(item)) {
        ongoingLines.push(`- ${item.trim()}`);
      }
    }

    // Tier 2 (Topic-Relevant Preferences & Habits):
    // Priority: manual user edits (<=2) -> semantic recall hits -> recent auto-extracted facts (<=2) -> importance fallback.
    // Putting semantic recall ahead of arbitrary recent messages ensures subtle associative cues
    // (like waiting/idle hands -> hobby) are not starved out of the attention budget.
    const rawPrefPool: Array<{ text: string; timestamp?: string | null; validUntil?: string | null }> = [];
    const manualEdits = activeRows
      .filter((row) => row.provenance === "user_edit")
      .slice(0, 2)
      .map((row) => ({ text: row.summary.trim(), timestamp: factTimestampOf(row), validUntil: row.valid_until }));
    rawPrefPool.push(...manualEdits);

    if (recall && recall.memories.length > 0) {
      for (const hit of recall.memories) {
        rawPrefPool.push({
          text: hit.summary.trim(),
          timestamp: hit.effective_at || hit.updated_at,
          validUntil: hit.valid_until,
        });
      }
      const recentAuto = activeRows
        .filter((row) => row.provenance === "message")
        .slice(0, 2)
        .map((row) => ({ text: row.summary.trim(), timestamp: factTimestampOf(row), validUntil: row.valid_until }));
      rawPrefPool.push(...recentAuto);
    } else {
      const recentAuto = activeRows
        .filter((row) => row.provenance === "message")
        .slice(0, 3)
        .map((row) => ({ text: row.summary.trim(), timestamp: factTimestampOf(row), validUntil: row.valid_until }));
      rawPrefPool.push(...recentAuto);
      const fallbackTop = activeRows
        .slice()
        .sort((a, b) => (Number(b.importance) || 0) - (Number(a.importance) || 0))
        .slice(0, 5);
      for (const row of fallbackTop) {
        rawPrefPool.push({ text: row.summary.trim(), timestamp: factTimestampOf(row), validUntil: row.valid_until });
      }
    }

    // Reserve at least 1 slot for stable background if available, then fill preferences up to budget.
    const reserveBg = backgroundCandidates.length > 0 ? 1 : 0;
    const prefCap = Math.min(5, Math.max(1, MAX_PROMPT_MEMORY_ITEMS - placedTexts.length - reserveBg));
    const selectedPrefLines: string[] = [];
    for (const candidate of rawPrefPool) {
      if (selectedPrefLines.length >= prefCap) break;
      if (backgroundCandidates.includes(candidate.text)) continue;
      if (tryClaim(candidate.text)) {
        const tempTag = temporaryScopeTag(candidate.validUntil, locale);
        selectedPrefLines.push(`- ${shortDateTag(candidate.timestamp, locale, timezone, now)}${tempTag}${candidate.text}`);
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
  sessionSummaryThroughAt,
  freshEmotionState,
  freshLiveState,
  message,
  dbHistory,
  clientHistory,
  locale,
  timezone,
  ephemeralMode = false,
  sessionRestCue = false,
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
  sessionSummaryThroughAt?: string | null;
  freshEmotionState: Record<string, any> | null;
  freshLiveState: Record<string, any> | null;
  message: string;
  dbHistory: ConversationMessage[];
  clientHistory: unknown;
  locale: "en" | "zh";
  timezone: string;
  ephemeralMode?: boolean;
  sessionRestCue?: boolean;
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
  const summarySection = sessionSummaryBlock(sessionSummary, locale, sessionSummaryThroughAt, timezone);
  const leadingSystemPrompt = summarySection
    ? `${baseStaticPrompt}\n\n${summarySection}`
    : baseStaticPrompt;

  // Cross-turn safety policy evaluation (acute crisis latch > ungrounded belief > distress > rest cue).
  const crisisState = resolveCrisisState(message, dbHistory, now);
  const ungroundedBeliefMode = !crisisState.active && isUngroundedBeliefMessage(message);

  // Mid-conversation filler light mode: never activate during acute crisis.
  const lightMidTurn =
    !crisisState.active &&
    dbHistory.length >= 2 &&
    isPureFillerMessage(message) &&
    !dreamContext &&
    !letterContext;

  // Context-aware memory suppression & R9/v6 unified turn policy resolver:
  // acute crisis overrides distress/banter/rest cues; distress holding suppresses clutter and rest cue.
  const rawDistressMode =
    !crisisState.active &&
    !dreamContext &&
    !letterContext &&
    isDistressedTurn(message, freshEmotionState);
  const turnPolicy = resolveTurnPolicy({
    crisisMode: crisisState.active,
    ungroundedBeliefMode,
    distressMode: rawDistressMode,
    sessionRestCue,
    ephemeralMode,
  });
  const distressMode = turnPolicy.distressMode;
  const shedExtraContext = lightMidTurn || distressMode || turnPolicy.crisisMode;

  const statePrompt = `${buildLoverStatePrompt({
    locale,
    persona: companion.persona || "gentle",
    companion_gender: companion.gender || "不限",
    nickname: companion.user_nickname || "",
    current_time: currentTime,
    last_chat_context: lastChat,
    relationship_stage: companion.relationship_stage || 5,
    relationship_state: companion.relationship_state || null,
    persona_rhythm: companion.persona_rhythm || null,
    emotion_state: freshEmotionState,
    timezone,
    user_profile: shedExtraContext ? "" : profileText,
    memory_summaries: shedExtraContext ? "" : memText,
    user_gender: userGender,
    live_state: turnPolicy.crisisMode ? null : freshLiveState,
    events_text: shedExtraContext ? "" : eventsText,
    veto_text: vetoText,
    user_authored_care: userAuthoredCare,
    pinned_memories: pinnedMemories,
    ongoing_text: turnPolicy.crisisMode ? "" : ongoingText,
    background_text: shedExtraContext ? "" : backgroundText,
    people_text: lightMidTurn ? "" : peopleText,
    understanding_anchor: turnPolicy.crisisMode ? null : understandingAnchor,
    dream_residue: shedExtraContext ? null : dreamResidue,
    dream_context: turnPolicy.crisisMode ? null : dreamContext,
    letter_residue: shedExtraContext ? null : letterResidue,
    letter_context: turnPolicy.crisisMode ? null : letterContext,
    ephemeral_mode: turnPolicy.ephemeralMode,
    session_rest_cue: turnPolicy.sessionRestCue,
    distress_mode: turnPolicy.distressMode,
    crisis_mode: turnPolicy.crisisMode,
    crisis_confirmed_region: crisisState.userConfirmedRegion,
    ungrounded_belief_mode: turnPolicy.ungroundedBeliefMode,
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
