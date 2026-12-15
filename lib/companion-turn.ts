import { after, NextResponse } from "next/server";
import { getMembershipStatus } from "@/lib/auth";
import { withGenerationGuard } from "@/lib/generation-guard";
import { createServerAdminClient } from "@/lib/supabase";
import { drainCompanionMemoryTurns } from "@/lib/memory-worker";
import { matchCompanionPersona } from "@/lib/persona-matching";
import { resolveKnappRelationshipState } from "@/lib/knapp-relationship";
import { normalizeConversationLocale, daysSinceLastChat } from "@/lib/conversation-context";
import { decideDigitalInnerLife } from "@/lib/digital-inner-life";
import {
  contentSafetyMessage,
  reviewContentSafety,
  scanWaffoContent,
} from "@/lib/content-safety";
import {
  buildCompanionMessages,
  EMOTION_STATE_TTL_MS,
  getFreshState,
  isDistressedTurn,
  LIVE_STATE_TTL_MS,
  loadCompanionContext,
  resolveTurnPolicy,
  shouldEmitSessionRestCue,
  type CompanionRow,
} from "@/lib/companion-context";
import { isUngroundedBeliefMessage, resolveCrisisState } from "@/lib/safety-policy";
import { getFastBrainConfig } from "@/lib/amara-config";
import { scheduleBackgroundSlowBrain } from "@/lib/slow-brain";
import {
  COMPANION_MODEL_DEADLINE_MS,
  generateCompanionText,
  getCompanionModel,
} from "@/lib/companion-model";
import {
  countPromptLines,
  createPromptDebugRecorder,
  isPromptDebugEnabled,
} from "@/lib/prompt-debug";
import {
  findRepeatedPhraseInRecentReplies,
  formatCompanionReply,
  isNearDuplicateReply,
  resolveTurnMaxBubbles,
} from "@/lib/chat-reply";
import { isPureFillerMessage } from "@/lib/memory-retrieval";
import { resolveReplyFocus, titleCorrection } from "./reply-focus";
import { loadMamoContext, mamoPresentations } from "./mamo-memory";
import { decideMamo, formatMamoText, mamoActionForReply } from "./mamo-policy";
import { readMamoPresentation } from "./pet";
import { createCompanionStream } from "@/lib/companion-stream";
import { recordProductEvent } from "@/lib/product-events";
import { canAccessConsoleFeature } from "@/lib/access";
import type { DreamPromptContext, LetterPromptContext } from "@/lib/amara-prompt";
import { isValidTimeZone, resolveEffectiveTimeZone } from "@/lib/timezone";
import { loadDreamResidueForChat, markDreamEngaged } from "@/lib/dream-residue";
import { isLetterTimeLocked } from "@/lib/letter";
import { loadLetterResidueForChat } from "@/lib/letter-residue";
import { formatUnderstandingAnchorForPrompt, type ComfortStyle } from "@/lib/insights-v2";
import {
  filterUnsummarizedHistory,
  loadSessionCompactionState,
  maybeCompactSessionHistory,
} from "@/lib/session-compaction";

export interface CompanionTurnInput {
  message: string;
  companion_id?: string;
  session_id?: string | null;
  dream_id?: string | null;
  letter_id?: string | null;
  ephemeral?: boolean;
  locale?: string;
  timezone?: string;
  client_turn_id?: string;
  supersede_turn_id?: string | null;
}

const COMPANION_ROUTE_MAX_DURATION_MS = 30_000;

function resolveInternalAppOrigin(): string | null {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (siteUrl && /^https?:\/\//i.test(siteUrl)) {
    return siteUrl.replace(/\/+$/, "");
  }
  const vercelUrl = process.env.VERCEL_URL?.trim();
  if (vercelUrl) {
    return vercelUrl.startsWith("http") ? vercelUrl.replace(/\/+$/, "") : `https://${vercelUrl.replace(/\/+$/, "")}`;
  }
  return null;
}

async function dispatchDetachedMemoryDrain(companionId: string): Promise<boolean> {
  const secret = process.env.CRON_SECRET?.trim();
  const origin = resolveInternalAppOrigin();
  if (!secret || !origin) return false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1_800);
    try {
      const res = await fetch(
        `${origin}/api/jobs/memory?companion_id=${encodeURIComponent(companionId)}`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${secret}` },
          signal: controller.signal,
        },
      );
      return res.ok;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
}

/**
 * The single conversation pipeline for both browser chat and external channels.
 * The caller authenticates the user and validates the transport-specific input.
 */
export async function runCompanionTurn({
  userId,
  input,
  signal,
  supabase,
}: {
  userId: string;
  input: CompanionTurnInput;
  signal?: AbortSignal;
  supabase: any;
}): Promise<Response> {
  const requestStartedAt = Date.now();
  return withGenerationGuard(userId, async () => {
    const {
      message,
      companion_id,
      session_id,
      locale: requestedLocale,
      timezone: requestedTimezone,
    } = input;
    const locale = normalizeConversationLocale(requestedLocale);
    const clientTimezone =
      typeof requestedTimezone === "string" && isValidTimeZone(requestedTimezone)
        ? requestedTimezone
        : null;
    if (typeof message !== "string" || !message.trim()) {
      return NextResponse.json({ error: "消息不能为空" }, { status: 400 });
    }
    if (!companion_id) {
      return NextResponse.json({ error: "缺少 companion_id" }, { status: 400 });
    }

    // Parallelize fast foreground pre-checks (membership, timezone, input safety, companion lookup)
    // to minimize TTFT overhead before model streaming starts.
    const [membership, tzRes, inputSafe, richCompanion] = await Promise.all([
      getMembershipStatus(userId, supabase),
      supabase.from("user_settings").select("timezone").eq("user_id", userId).maybeSingle(),
      scanWaffoContent(message, locale, "input"),
      supabase
        .from("companions")
        .select(
          "id, user_id, relationship_type, gender, companion_name, user_nickname, persona, persona_locked_at, persona_rhythm, relationship_stage, relationship_state, stage_date, stage_day_count, emotion_state, live_state, last_active_at, last_rest_cue_at",
        )
        .eq("id", companion_id)
        .eq("user_id", userId)
        .single(),
    ]);
    const isMember = membership.isMember;
    const timezone = resolveEffectiveTimeZone(tzRes.data?.timezone, clientTimezone);
    if (!inputSafe) {
      await recordProductEvent(supabase, userId, "chat_reply_failed", {
        companionId: companion_id,
        locale,
        details: { reason: "INPUT_REVIEW_BLOCKED", source: "input_safety" },
      }).catch(() => undefined);
      return NextResponse.json(
        {
          error: contentSafetyMessage(locale, "input"),
          code: "CONTENT_REVIEW_REQUIRED",
        },
        { status: 422 },
      );
    }
    const { data: companionData, error: compErr } =
      richCompanion.error && (richCompanion.error.code === "42703" || richCompanion.error.code === "PGRST204")
        ? await (async () => {
            const mid = await supabase
              .from("companions")
              .select(
                "id, user_id, relationship_type, gender, companion_name, user_nickname, persona, persona_locked_at, persona_rhythm, relationship_stage, relationship_state, stage_date, stage_day_count, emotion_state, live_state, last_active_at",
              )
              .eq("id", companion_id)
              .eq("user_id", userId)
              .single();
            if (!mid.error) return mid;
            if (mid.error.code === "42703" || mid.error.code === "PGRST204") {
              return supabase
                .from("companions")
                .select(
                  "id, user_id, relationship_type, gender, companion_name, user_nickname, persona, persona_locked_at, relationship_stage, stage_date, stage_day_count, emotion_state, live_state, last_active_at",
                )
                .eq("id", companion_id)
                .eq("user_id", userId)
                .single();
            }
            return mid;
          })()
        : richCompanion;
    const companion = companionData as CompanionRow | null;

    if (compErr || !companion) {
      console.error("[companion turn] Companion lookup failed", {
        companion_id,
        userId,
        compErr: compErr?.message,
        compErrCode: compErr?.code,
      });
      return NextResponse.json({ error: "陪伴角色不存在" }, { status: 404 });
    }

    const admin = createServerAdminClient();
    const turnId = input.client_turn_id || crypto.randomUUID();
    const lease = crypto.randomUUID();
    const ephemeralMode = Boolean(input.ephemeral);

    // If user interrupted an earlier unshown/in-flight turn with a follow-up message,
    // mark that superseded turn excluded before claiming the new merged turn.
    if (input.supersede_turn_id && input.supersede_turn_id !== turnId) {
      await admin
        .from("chat_turns")
        .update({ excluded: true, request_until: new Date(0).toISOString() })
        .eq("id", input.supersede_turn_id)
        .eq("user_id", userId)
        .eq("companion_id", companion_id)
        .then(() => undefined, () => undefined);
    }
    let usedV6Begin = true;
    let beginResult = await admin.rpc("begin_companion_turn", {
      p_id: turnId,
      p_user: userId,
      p_companion: companion_id,
      p_session: session_id || null,
      p_text: message,
      p_locale: locale,
      p_lease: lease,
      p_timezone: timezone,
      p_ephemeral: ephemeralMode,
    });
    if (
      beginResult.error &&
      (beginResult.error.code === "42883" ||
        beginResult.error.code === "PGRST202" ||
        /does not exist|schema cache/i.test(beginResult.error.message || ""))
    ) {
      usedV6Begin = false;
      beginResult = await admin.rpc("begin_companion_turn", {
        p_id: turnId,
        p_user: userId,
        p_companion: companion_id,
        p_session: session_id || null,
        p_text: message,
        p_locale: locale,
        p_lease: lease,
        p_timezone: timezone,
      });
      if (
        beginResult.error &&
        (beginResult.error.code === "42883" ||
          beginResult.error.code === "PGRST202" ||
          /does not exist|schema cache/i.test(beginResult.error.message || ""))
      ) {
        beginResult = await admin.rpc("begin_companion_turn", {
          p_id: turnId,
          p_user: userId,
          p_companion: companion_id,
          p_session: session_id || null,
          p_text: message,
          p_locale: locale,
          p_lease: lease,
        });
      }
    }
    const { data: turn, error: claimError } = beginResult;
    if (claimError || !turn) {
      console.error("[companion turn] Could not begin turn", {
        turnId,
        companion_id,
        session_id,
        code: claimError?.code,
        message: claimError?.message,
        details: claimError?.details,
        hint: claimError?.hint,
      });
      return NextResponse.json(
        { error: "Chat storage unavailable", code: "TURN_BEGIN_FAILED" },
        { status: 503 },
      );
    }
    if (turn.state === "missing") {
      console.error("[companion turn] Session not found", {
        turnId,
        companion_id,
        session_id,
      });
      return NextResponse.json(
        { error: "Session not found", code: "SESSION_NOT_FOUND" },
        { status: 404 },
      );
    }
    if (turn.state === "busy" || turn.state === "conflict") {
      return NextResponse.json(
        {
          error: turn.state === "busy"
            ? "Reply still in progress. Please retry shortly."
            : "Conflicting message identity.",
          code: turn.state,
        },
        { status: 409 },
      );
    }
    if (ephemeralMode && turn.state === "claimed" && !usedV6Begin) {
      // Pre-v6 fallback: ensure allow_memory is disabled when DB does not yet have p_ephemeral.
      await admin
        .from("chat_turns")
        .update({ allow_memory: false })
        .eq("id", turnId)
        .eq("request_lease", lease);
    }

    const sessionId = turn.session_id;
    const headers: Record<string, string> = {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      "x-session-id": sessionId,
      "x-user-message-id": turn.message_id,
      "x-is-member": isMember ? "1" : "0",
      ...(ephemeralMode ? { "x-ephemeral-turn": "1" } : {}),
    };
    if (turn.state === "complete") {
      const effects = await mamoPresentations(admin, userId, companion_id, [turn.reply_id]);
      const chunk = JSON.stringify({ choices: [{ delta: { content: turn.reply } }], mamo: effects.get(turn.reply_id) });
      return new Response("data: " + chunk + "\n\ndata: [DONE]\n\n", {
        headers: { ...headers, "x-reply-message-id": turn.reply_id },
      });
    }

    async function releaseTurn() {
      await admin
        .from("chat_turns")
        .update({ request_until: new Date(0).toISOString() })
        .eq("id", turnId)
        .eq("request_lease", lease)
        .is("assistant_message_id", null);
    }

    try {
      const canUseDreams = canAccessConsoleFeature(membership.tier, "dreams");
      const canUseLetters = canAccessConsoleFeature(membership.tier, "letters");
      const canUseInsights = canAccessConsoleFeature(membership.tier, "insights");
      const dreamPromise =
        input.dream_id && canUseDreams
          ? (async () => {
              const rich = await supabase
                .from("dream_entries")
                .select("id, title, content, local_date, emotional_theme, core_emotion, key_symbols")
                .eq("id", input.dream_id)
                .eq("companion_id", companion_id)
                .eq("status", "published")
                .maybeSingle();
              if (!rich.error) return rich;
              return supabase
                .from("dream_entries")
                .select("id, title, content, local_date, emotional_theme")
                .eq("id", input.dream_id)
                .eq("companion_id", companion_id)
                .eq("status", "published")
                .maybeSingle();
            })()
          : Promise.resolve({ data: null, error: null });

      const letterPromise =
        input.letter_id && canUseLetters
          ? (async () => {
              const rich = await supabase
                .from("letters")
                .select("id, title, content, written_setting, emotional_tag, created_at, unlock_at")
                .eq("id", input.letter_id)
                .eq("user_id", userId)
                .eq("companion_id", companion_id)
                .eq("status", "published")
                .maybeSingle();
              if (!rich.error) return rich;
              return supabase
                .from("letters")
                .select("id, title, content, created_at")
                .eq("id", input.letter_id)
                .eq("user_id", userId)
                .eq("companion_id", companion_id)
                .eq("status", "published")
                .maybeSingle();
            })()
          : Promise.resolve({ data: null, error: null });

      const understandingAnchorPromise = canUseInsights
        ? (async () => {
            try {
              const res = await supabase
                .from("memory_insights_snapshots")
                .select("comfort_style, prompt_anchor")
                .eq("companion_id", companion_id)
                .order("created_at", { ascending: false })
                .limit(1)
                .maybeSingle();
              if (res.error || !res.data) return "";
              return formatUnderstandingAnchorForPrompt({
                comfortStyle: (res.data.comfort_style as ComfortStyle | null) || null,
                promptAnchor: typeof res.data.prompt_anchor === "string" ? res.data.prompt_anchor : null,
                locale,
              });
            } catch {
              return "";
            }
          })()
        : Promise.resolve("");

      // R9: Fetch up to 4 hours of lightweight message timestamps so continuous 2-hour
      // detection works for heavy users (>30 messages in 2 hours).
      const fourHoursAgoIso = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString();
      const recentStreakPromise = admin
        .from("chat_messages")
        .select("role, created_at, content")
        .eq("session_id", sessionId)
        .gte("created_at", fourHoursAgoIso)
        .order("created_at", { ascending: false })
        .limit(300)
        .then((res: any) => res, () => ({ data: null, error: null }));

      // Load turn history + session compaction + optional dream/letter handoffs + compact residues + Premium understanding anchor + turn_seq in parallel.
      const [{ data: history, error: historyError }, compactionState, dreamResult, dreamResidue, letterResult, letterResidue, understandingAnchor, recentStreakRes, turnSeqRes, mamoState] = await Promise.all([
        admin.rpc("turn_history", { p_turn: turnId, p_user: userId }),
        loadSessionCompactionState(admin, sessionId),
        dreamPromise,
        canUseDreams
          ? loadDreamResidueForChat({
              supabase,
              companionId: companion_id,
              message,
              locale,
              excludeDreamId: input.dream_id || null,
            })
          : Promise.resolve(""),
        letterPromise,
        canUseLetters
          ? loadLetterResidueForChat({
              supabase,
              companionId: companion_id,
              locale,
              excludeLetterId: input.letter_id || null,
            })
          : Promise.resolve(""),
        understandingAnchorPromise,
        recentStreakPromise,
        admin
          .from("chat_turns")
          .select("turn_seq")
          .eq("id", turnId)
          .maybeSingle()
          .then((res: any) => res, () => ({ data: null, error: null })),
        loadMamoContext(admin, userId, companion_id),
      ]);
      if (historyError) throw Error("History unavailable");
      const rawDbHistory = (history || []).reverse();
      const currentTurnSeq =
        Number.isSafeInteger(Number(turnSeqRes?.data?.turn_seq)) && Number(turnSeqRes?.data?.turn_seq) > 0
          ? Number(turnSeqRes.data.turn_seq)
          : null;

      const {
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
        backgroundContextCues,
        recalledMemoryIds,
        memoryTokenCount,
        memoryWindowType,
        interactionHint,
        interactionDecision,
        interactionMatchedScope,
        interactionSuppressedCount,
        interactionTimedOut,
        curiosityDecision,
      } = await loadCompanionContext(
        supabase,
        companion_id,
        userId,
        isMember,
        message,
        locale,
        rawDbHistory.slice(-4),
        timezone,
        new Date(),
        {
          lastActiveAt: companion.last_active_at || null,
          historyCount: rawDbHistory.length,
          sessionId,
          turnSeq: currentTurnSeq,
          ephemeralMode,
          interactionDb: admin,
        },
      );
      const activeCompaction = memoryEnabled ? compactionState : null;
      const dbHistory = filterUnsummarizedHistory(
        rawDbHistory,
        activeCompaction,
      );
      const engagedDreamRow =
        dreamResult?.data && typeof dreamResult.data.content === "string"
          ? (dreamResult.data as {
              id: string;
              title?: string | null;
              content: string;
              local_date?: string | null;
              emotional_theme?: string | null;
              core_emotion?: string | null;
              key_symbols?: string[] | null;
            })
          : null;
      const dreamContext: DreamPromptContext | null = engagedDreamRow
        ? {
            title: engagedDreamRow.title || null,
            content: engagedDreamRow.content.slice(0, 1200),
            local_date: engagedDreamRow.local_date || null,
            emotional_theme: engagedDreamRow.emotional_theme || null,
          }
        : null;

      const referencedLetterRow =
        letterResult?.data &&
        typeof letterResult.data.content === "string" &&
        !isLetterTimeLocked(letterResult.data)
          ? (letterResult.data as {
              id: string;
              title: string;
              content: string;
              written_setting?: string | null;
              emotional_tag?: string | null;
              created_at?: string | null;
            })
          : null;
      const letterContext: LetterPromptContext | null = referencedLetterRow
        ? {
            title: referencedLetterRow.title,
            content: referencedLetterRow.content.slice(0, 1600),
            written_setting: referencedLetterRow.written_setting || null,
            emotional_tag: referencedLetterRow.emotional_tag || null,
            created_at: referencedLetterRow.created_at || null,
          }
        : null;

      const freshEmotionState = getFreshState(
        companion.emotion_state,
        EMOTION_STATE_TTL_MS,
      );
      const freshLiveState = getFreshState(companion.live_state, LIVE_STATE_TTL_MS);
      const resolvedKnappState = resolveKnappRelationshipState(companion);
      const streakHistory =
        Array.isArray(recentStreakRes?.data) && recentStreakRes.data.length >= rawDbHistory.length
          ? [...recentStreakRes.data].reverse()
          : rawDbHistory;
      const turnNow = new Date();
      const crisisState = resolveCrisisState(message, dbHistory, turnNow);
      const ungroundedBeliefMode = !crisisState.active && isUngroundedBeliefMessage(message);
      const rawDistress =
        !crisisState.active &&
        !dreamContext &&
        !letterContext &&
        isDistressedTurn(message, freshEmotionState);
      const rawRestCue = shouldEmitSessionRestCue(
        streakHistory,
        turnNow,
        companion.last_rest_cue_at || null,
      );
      const effectiveTurnPolicy = resolveTurnPolicy({
        crisisMode: crisisState.active,
        ungroundedBeliefMode,
        distressMode: rawDistress,
        sessionRestCue: rawRestCue,
        ephemeralMode,
      });
      const sessionRestCue = effectiveTurnPolicy.sessionRestCue;
      // Relationship transitions are now driven asynchronously by the Knapp 10-stage rubric engine
      // in memory-worker (no longer incremented synchronously by arousal count).
      const updates: Record<string, unknown> = { last_active_at: new Date().toISOString() };
      const mamo = decideMamo({
        ...effectiveTurnPolicy, stage: resolvedKnappState.stage, state: mamoState,
        locale, memoryEnabled, message, history: rawDbHistory,
        valence: freshEmotionState?.valence,
        handoff: Boolean(dreamContext || letterContext), now: turnNow.getTime(),
      });
      const lightMidTurn =
        !effectiveTurnPolicy.crisisMode &&
        dbHistory.length >= 2 &&
        isPureFillerMessage(message) &&
        !dreamContext &&
        !letterContext;
      const innerLifeDecision = decideDigitalInnerLife({
        persona: companion.persona || "gentle",
        companionId: companion_id,
        locale,
        timezone,
        now: turnNow,
        daysApart: daysSinceLastChat(companion.last_active_at, turnNow, timezone),
        message,
        recentHistory: dbHistory,
        turnSeq: currentTurnSeq,
        emotionState: freshEmotionState,
        curiosityDecision,
        interactionDecision,
        crisisMode: effectiveTurnPolicy.crisisMode,
        ungroundedBeliefMode: effectiveTurnPolicy.ungroundedBeliefMode,
        distressMode: effectiveTurnPolicy.distressMode,
        ephemeralMode: effectiveTurnPolicy.ephemeralMode,
        sessionRestCue,
        lightMidTurn,
        hasDreamHandoff: Boolean(dreamContext),
        hasLetterHandoff: Boolean(letterContext),
        hasDreamOrLetterResidue: Boolean(dreamResidue?.trim() || letterResidue?.trim()),
      });
      const replyFocus = effectiveTurnPolicy.crisisMode || effectiveTurnPolicy.ungroundedBeliefMode ||
        effectiveTurnPolicy.distressMode || dreamContext || letterContext || curiosityDecision?.signal.boundary
        ? null
        : resolveReplyFocus(message, dbHistory, turnNow.getTime());
      const messages = buildCompanionMessages({
        replyFocus,
        mamoInstruction: mamo.instruction,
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
        backgroundContextCues,
        interactionHint,
        interactionDecision,
        interactionMatchedScope,
        curiosityDecision,
        innerLifeDecision,
        turnSeq: currentTurnSeq,
        understandingAnchor: understandingAnchor || null,
        dreamResidue: dreamResidue || null,
        dreamContext,
        letterResidue: letterResidue || null,
        letterContext,
        sessionSummary: activeCompaction?.rollingSummary || null,
        sessionSummaryThroughAt: activeCompaction?.summaryThroughAt || null,
        freshEmotionState,
        freshLiveState,
        message,
        dbHistory,
        clientHistory: [],
        locale,
        timezone,
        ephemeralMode,
        sessionRestCue,
        now: turnNow,
      });
      const requestId = crypto.randomUUID();
      const generationStartedAt = Date.now();
      const recentAssistantReplies = rawDbHistory
        .filter((item: { role: string; content?: string }) => (
          item.role === "assistant" && typeof item.content === "string" && item.content.trim()
        ))
        .slice(-5)
        .map((item: { content: string }) => item.content);
      const previousAssistantMessage = recentAssistantReplies.at(-1)
        ? { content: recentAssistantReplies.at(-1)! }
        : undefined;
      let repeatedPhraseHit: string | null = null;
      const generate = (repeat: boolean, correction?: string) => {
        const remainingMs = COMPANION_MODEL_DEADLINE_MS - (Date.now() - generationStartedAt);
        if (remainingMs <= 0) {
          throw Object.assign(new Error("Companion model deadline exceeded"), { code: "MODEL_DEADLINE_EXCEEDED" });
        }
        const retryInstruction = correction ?? (repeatedPhraseHit
          ? (locale === "zh"
              ? `你最近几轮已经反复使用了「${repeatedPhraseHit}」。请换一种完全不同的自然表达直接回应当前用户，不要再使用「${repeatedPhraseHit}」或重复之前的催促/套话。`
              : `You have repeated the phrase "${repeatedPhraseHit}" across recent turns. Respond directly to the current user with fresh, natural wording—do NOT reuse "${repeatedPhraseHit}" or repeat the same send-off/nudge again.`)
          : (locale === "zh"
              ? "上一次生成的回复与 Amara 上一条消息过于相似。请直接回应当前用户，换用新的表达与内容，不要复述上一条消息。"
              : "The previous generation repeated Amara’s last message. Respond directly to the current user with fresh wording and substance; do not paraphrase that earlier message."));
        const fastCfg = getFastBrainConfig();
        const temperature = repeat ? fastCfg.regenerateTemperature : fastCfg.temperature;
        const kind = repeat ? ("regenerate" as const) : ("primary" as const);
        const extraSystem = repeat ? retryInstruction : null;
        return generateCompanionText({
          messages: repeat
            ? [...messages, { role: "system" as const, content: retryInstruction }]
            : messages,
          mode: "stream",
          temperature,
          topP: fastCfg.topP,
          frequencyPenalty: fastCfg.frequencyPenalty,
          presencePenalty: fastCfg.presencePenalty,
          maxTokens: fastCfg.maxTokens,
          thinkingMode: fastCfg.thinkingMode,
          model: fastCfg.model,
          requestId,
          signal,
          deadlineMs: remainingMs,
        }).then(
          (result) => {
            promptDebug.recordAttempt({ kind, temperature, extraSystem, result });
            return result;
          },
          (error) => {
            promptDebug.recordAttempt({ kind, temperature, extraSystem, error });
            throw error;
          },
        );
      };
      const maxBubbles = resolveTurnMaxBubbles({
        persona: companion.persona,
        bubbleSplit: companion.persona_rhythm?.bubble_split ?? null,
        previousAssistantReply: previousAssistantMessage?.content ?? null,
        crisisMode: effectiveTurnPolicy.crisisMode,
        distressMode: effectiveTurnPolicy.distressMode,
        ephemeralMode,
        isPureFiller: isPureFillerMessage(message),
      });
      // Developer prompt inspector (OFF by default). See lib/prompt-debug.ts and /admin/prompt-debug.
      const promptDebug = createPromptDebugRecorder({
        enabled: isPromptDebugEnabled(userId, { ephemeral: ephemeralMode }),
        admin,
        base: {
          userId,
          companionId: companion_id,
          sessionId,
          turnId,
          requestId,
          model: getCompanionModel(),
          messages,
          meta: {
            persona: companion.persona,
            persona_rhythm: companion.persona_rhythm ?? null,
            knapp_stage: resolvedKnappState.stage,
            knapp_peak_stage: resolvedKnappState.peak_stage,
            crash_drift_score: resolvedKnappState.signals?.drift?.crash_drift_score ?? null,
            membership_tier: membership.tier,
            locale,
            timezone,
            memory_enabled: memoryEnabled,
            crisis_mode: effectiveTurnPolicy.crisisMode,
            ungrounded_belief_mode: effectiveTurnPolicy.ungroundedBeliefMode,
            distress_mode: effectiveTurnPolicy.distressMode,
            session_rest_cue: sessionRestCue,
            light_mid_turn:
              dbHistory.length >= 2 && isPureFillerMessage(message) && !dreamContext && !letterContext,
            max_bubbles: maxBubbles,
            history_messages: dbHistory.length,
            raw_history_messages: rawDbHistory.length,
            has_session_summary: Boolean(activeCompaction?.rollingSummary),
            dream_context: Boolean(dreamContext),
            letter_context: Boolean(letterContext),
            memory_lines: {
              pinned: countPromptLines(pinnedMemories),
              user_care: countPromptLines(userAuthoredCare),
              care_veto: countPromptLines(vetoText),
              ongoing: countPromptLines(ongoingText),
              preferences: countPromptLines(memText),
              background: countPromptLines(backgroundText),
              people: countPromptLines(peopleText),
              profile: countPromptLines(profileText),
              events: countPromptLines(eventsText),
              background_context_cues: countPromptLines(backgroundContextCues),
              memory_tokens: memoryTokenCount,
              memory_window: memoryWindowType,
            },
            interaction_decision: interactionDecision
              ? {
                  trace: interactionDecision.trace,
                  has_hint: Boolean(interactionDecision.hint),
                  has_background: Boolean(interactionDecision.background),
                  matched_scope:
                    interactionMatchedScope?.match === "clear"
                      ? `${interactionMatchedScope.topic}/${interactionMatchedScope.scene}`
                      : null,
                  suppressed_cues: interactionSuppressedCount,
                  timed_out: interactionTimedOut,
                }
              : null,
            curiosity_decision: curiosityDecision
              ? {
                  action: curiosityDecision.action,
                  trace: curiosityDecision.trace,
                  topic_domain: curiosityDecision.signal.topicDomain,
                  topic_familiarity: curiosityDecision.familiarity,
                  interesting_detail: curiosityDecision.signal.interestingDetail,
                  consecutive_questions: curiosityDecision.signal.consecutiveAssistantQuestions,
                  has_hint: Boolean(curiosityDecision.hint),
                }
              : null,
            inner_life_decision: {
              level: innerLifeDecision.level,
              seed_id: innerLifeDecision.seedId,
              time_bucket: innerLifeDecision.timeBucket,
              day_mood: innerLifeDecision.dayMood,
              trace: innerLifeDecision.trace,
            },
          },
        },
      });
      const readable = createCompanionStream({
        locale,
        requestId,
        // UI destinations come from app state. Keep normal review, persistence and SSE.
        generate: () => mamo.locationReply ? Promise.resolve({ text: mamo.locationReply }) : generate(false),
        regenerate: mamo.locationReply ? undefined : (instruction) => generate(true, instruction),
        correction: (text) => titleCorrection(replyFocus, text, locale),
        formatReply: (text) => formatCompanionReply(formatMamoText(text, mamo, locale), {
          locale,
          maxBubbles,
          persona: companion.persona,
        }),
        isRepeated: (text) => {
          if (previousAssistantMessage && isNearDuplicateReply(text, previousAssistantMessage.content)) {
            repeatedPhraseHit = null;
            return true;
          }
          return false;
        },
        isSoftRepeated: (text) => {
          // Never force phrase-variation retries during acute crisis where consistent clear guidance matters.
          if (effectiveTurnPolicy.crisisMode) return false;
          const phrase = findRepeatedPhraseInRecentReplies(text, recentAssistantReplies, locale, message);
          if (phrase) {
            repeatedPhraseHit = phrase;
            return true;
          }
          return false;
        },
        review: (text) => reviewContentSafety(text, locale, "output"),
        onError: async (reason) => {
          await promptDebug.finish(reason, null);
          await releaseTurn();
          await recordProductEvent(supabase, userId, "chat_reply_failed", {
            companionId: companion_id,
            locale,
            details: { reason },
          });
        },
        onPersist: async (assistantFull) => {
          const action = mamoActionForReply(mamo, assistantFull);
          const args = { p_id: turnId, p_lease: lease, p_reply: assistantFull };
          const { data: effect, error } = action
            ? await admin.rpc("finish_mamo_turn", { ...args, p_action: action })
            : await admin.rpc("finish_companion_turn", args);
          if (error) throw Error("Reply persistence failed");
          await supabase.from("companions").update(updates).eq("id", companion_id);
          if (sessionRestCue && !mamo.locationReply) {
            // R9: Record server-side rest cue timestamp so cooldown never depends on reply text regex.
            await admin
              .from("companions")
              .update({ last_rest_cue_at: new Date().toISOString() })
              .eq("id", companion_id)
              .then(() => undefined, () => undefined);
          }
          await recordProductEvent(supabase, userId, "chat_reply_completed", {
            companionId: companion_id,
            locale,
          });
          await promptDebug.finish("completed", assistantFull);
          if (recalledMemoryIds.length > 0 && !ephemeralMode && !mamo.locationReply) {
            scheduleBackgroundSlowBrain("recall-stats", async () => {
              const nowIso = new Date().toISOString();
              await Promise.allSettled(
                recalledMemoryIds.map(async (mid) => {
                  const { data: cur } = await admin
                    .from("memory_summaries")
                    .select("recall_count")
                    .eq("id", mid)
                    .eq("companion_id", companion_id)
                    .maybeSingle();
                  const nextCount = (Number(cur?.recall_count) || 0) + 1;
                  await admin
                    .from("memory_summaries")
                    .update({ last_recalled_at: nowIso, recall_count: nextCount })
                    .eq("id", mid)
                    .eq("companion_id", companion_id);
                }),
              );
            });
          }
          return readMamoPresentation({ turnId, effect });
        },
      });

      after(async () => {
        // R1 & R10: Execute fast DB maintenance FIRST (<100ms) so timezone/locale initialization
        // and dream engagement are never starved or killed behind slow LLM calls, and complete
        // BEFORE Turn 1 memory extraction reads user_settings.
        if (isValidTimeZone(timezone) && timezone !== "UTC") {
          try {
            const { data: settingsRow } = await admin
              .from("user_settings")
              .select("timezone, locale")
              .eq("user_id", userId)
              .maybeSingle();
            if (!settingsRow) {
              await admin
                .from("user_settings")
                .upsert({ user_id: userId, timezone, locale }, { onConflict: "user_id" });
            } else {
              const patch: Record<string, string> = {};
              if (!settingsRow.timezone || settingsRow.timezone === "UTC") {
                patch.timezone = timezone;
              }
              // Sync UI locale alongside first timezone sync so Chinese users don't stay stuck on default 'en'.
              if ((!settingsRow.timezone || settingsRow.timezone === "UTC") && settingsRow.locale === "en" && locale === "zh") {
                patch.locale = locale;
              }
              if (Object.keys(patch).length > 0) {
                await admin
                  .from("user_settings")
                  .update(patch)
                  .eq("user_id", userId);
              }
            }
          } catch (err) {
            console.warn("[settings] timezone/locale sync degraded", err instanceof Error ? err.message : "unknown");
          }
        }

        // Engagement Upgrade Switch: when the user discusses a Dream, graduate it into Tier 2 (30d symbol RAG).
        if (engagedDreamRow) {
          await markDreamEngaged(admin, engagedDreamRow.id, companion_id, {
            title: engagedDreamRow.title,
            core_emotion: engagedDreamRow.core_emotion || engagedDreamRow.emotional_theme,
            key_symbols: engagedDreamRow.key_symbols,
          });
        }

        // R1: Respect remaining maxDuration budget. Prefer handing heavy extraction off to the
        // dedicated 60s /api/jobs/memory worker when configured; otherwise only run inline when
        // sufficient budget remains so the turn isn't hard-killed mid-claim.
        const remainingMs = COMPANION_ROUTE_MAX_DURATION_MS - (Date.now() - requestStartedAt);
        if (!ephemeralMode) {
          const dispatched = await dispatchDetachedMemoryDrain(companion_id);
          if (!dispatched && remainingMs >= 9_000) {
            try {
              await drainCompanionMemoryTurns(companion_id, turnId, {
                maxTurns: remainingMs >= 18_000 ? 2 : 1,
                timeBudgetMs: Math.max(4_000, remainingMs - 6_000),
              });
            } catch {
              console.warn("[memory] task remains queued");
            }
          }
        }

        const compactionRemainingMs = COMPANION_ROUTE_MAX_DURATION_MS - (Date.now() - requestStartedAt);
        if (!ephemeralMode && compactionRemainingMs >= 8_000) {
          try {
            await maybeCompactSessionHistory({
              admin,
              userId,
              companionId: companion_id,
              sessionId,
              locale,
            });
          } catch (err) {
            console.warn("[compaction] background compaction degraded", err instanceof Error ? err.message : "unknown");
          }
        }
      });
      if (companion.relationship_type === "lover" && !companion.persona_locked_at && !ephemeralMode) {
        after(async () => {
          try {
            await withGenerationGuard(
              userId,
              () => matchCompanionPersona(supabase, userId, companion.id, undefined, admin),
              admin,
              "background",
            );
          } catch {
            console.warn("[persona] background rhythm calibration unavailable");
          }
        });
      }
      return new Response(readable, { headers });
    } catch (error) {
      const contextError = error as { name?: string; message?: string; code?: string };
      console.error("[companion turn] Could not build conversation context", {
        turnId,
        name: contextError?.name,
        message: contextError?.message,
        code: contextError?.code,
      });
      await releaseTurn();
      return NextResponse.json(
        { error: "Chat temporarily unavailable", code: "TURN_CONTEXT_FAILED" },
        { status: 503 },
      );
    }
  });
}
