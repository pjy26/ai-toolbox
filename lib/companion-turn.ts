import { after, NextResponse } from "next/server";
import { getMembershipStatus } from "@/lib/auth";
import { withGenerationGuard } from "@/lib/generation-guard";
import { createServerAdminClient } from "@/lib/supabase";
import { drainCompanionMemoryTurns } from "@/lib/memory-worker";
import { matchCompanionPersona } from "@/lib/persona-matching";
import { resolveKnappRelationshipState } from "@/lib/knapp-relationship";
import { normalizeConversationLocale } from "@/lib/conversation-context";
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
  shouldEmitSessionRestCue,
  type CompanionRow,
} from "@/lib/companion-context";
import { COMPANION_MODEL_DEADLINE_MS, generateCompanionText } from "@/lib/companion-model";
import {
  findRepeatedPhraseInRecentReplies,
  formatCompanionReply,
  isNearDuplicateReply,
  resolveTurnMaxBubbles,
} from "@/lib/chat-reply";
import { isPureFillerMessage } from "@/lib/memory-retrieval";
import { createCompanionStream } from "@/lib/companion-stream";
import { recordProductEvent } from "@/lib/product-events";
import { canAccessConsoleFeature } from "@/lib/access";
import type { DreamPromptContext, LetterPromptContext } from "@/lib/amara-prompt";
import { isValidTimeZone } from "@/lib/timezone";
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
  return withGenerationGuard(userId, async () => {
    const membership = await getMembershipStatus(userId, supabase);
    const isMember = membership.isMember;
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
    let timezone = clientTimezone || "UTC";
    if (!clientTimezone || clientTimezone === "UTC") {
      const tzRes = await supabase
        .from("user_settings")
        .select("timezone")
        .eq("user_id", userId)
        .maybeSingle();
      if (typeof tzRes.data?.timezone === "string" && isValidTimeZone(tzRes.data.timezone)) {
        timezone = tzRes.data.timezone;
      }
    }
    if (typeof message !== "string" || !message.trim()) {
      return NextResponse.json({ error: "消息不能为空" }, { status: 400 });
    }
    if (!companion_id) {
      return NextResponse.json({ error: "缺少 companion_id" }, { status: 400 });
    }
    if (!(await scanWaffoContent(message, locale, "input"))) {
      return NextResponse.json(
        {
          error: contentSafetyMessage(locale, "input"),
          code: "CONTENT_REVIEW_REQUIRED",
        },
        { status: 422 },
      );
    }

    const richCompanion = await supabase
      .from("companions")
      .select(
        "id, user_id, relationship_type, gender, companion_name, user_nickname, persona, persona_locked_at, persona_rhythm, relationship_stage, relationship_state, stage_date, stage_day_count, emotion_state, live_state, last_active_at",
      )
      .eq("id", companion_id)
      .eq("user_id", userId)
      .single();
    const { data: companionData, error: compErr } =
      richCompanion.error && (richCompanion.error.code === "42703" || richCompanion.error.code === "PGRST204")
        ? await supabase
            .from("companions")
            .select(
              "id, user_id, relationship_type, gender, companion_name, user_nickname, persona, persona_locked_at, relationship_stage, stage_date, stage_day_count, emotion_state, live_state, last_active_at",
            )
            .eq("id", companion_id)
            .eq("user_id", userId)
            .single()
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
    const { data: turn, error: claimError } = await admin.rpc(
      "begin_companion_turn",
      {
        p_id: turnId,
        p_user: userId,
        p_companion: companion_id,
        p_session: session_id || null,
        p_text: message,
        p_locale: locale,
        p_lease: lease,
      },
    );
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
    const ephemeralMode = Boolean(input.ephemeral);
    if (ephemeralMode && turn.state === "claimed") {
      // Ephemeral Note (CHI 2026): keep turn coherent inside current conversation,
      // but disable long-term memory/people/moment/relationship extraction permanently for this turn.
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
      const chunk = JSON.stringify({ choices: [{ delta: { content: turn.reply } }] });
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

      // Load turn history + session compaction + optional dream/letter handoffs + compact residues + Premium understanding anchor in parallel.
      const [{ data: history, error: historyError }, compactionState, dreamResult, dreamResidue, letterResult, letterResidue, understandingAnchor] = await Promise.all([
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
      ]);
      if (historyError) throw Error("History unavailable");
      const rawDbHistory = (history || []).reverse();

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
      } = await loadCompanionContext(
        supabase,
        companion_id,
        userId,
        isMember,
        message,
        locale,
        rawDbHistory.slice(-4),
        timezone,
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
      const sessionRestCue = shouldEmitSessionRestCue(rawDbHistory);
      // Relationship transitions are now driven asynchronously by the Knapp 10-stage rubric engine
      // in memory-worker (no longer incremented synchronously by arousal count).
      const updates: Record<string, unknown> = { last_active_at: new Date().toISOString() };
      const messages = buildCompanionMessages({
        companion: { ...companion, relationship_state: resolvedKnappState },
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
        understandingAnchor: understandingAnchor || null,
        dreamResidue: dreamResidue || null,
        dreamContext,
        letterResidue: letterResidue || null,
        letterContext,
        sessionSummary: activeCompaction?.rollingSummary || null,
        freshEmotionState,
        freshLiveState,
        message,
        dbHistory,
        clientHistory: [],
        locale,
        timezone,
        ephemeralMode,
        sessionRestCue,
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
      const generate = (repeat: boolean) => {
        const remainingMs = COMPANION_MODEL_DEADLINE_MS - (Date.now() - generationStartedAt);
        if (remainingMs <= 0) {
          throw Object.assign(new Error("Companion model deadline exceeded"), { code: "MODEL_DEADLINE_EXCEEDED" });
        }
        const retryInstruction = repeatedPhraseHit
          ? (locale === "zh"
              ? `你最近几轮已经反复使用了「${repeatedPhraseHit}」。请换一种完全不同的自然表达直接回应当前用户，不要再使用「${repeatedPhraseHit}」或重复之前的催促/套话。`
              : `You have repeated the phrase "${repeatedPhraseHit}" across recent turns. Respond directly to the current user with fresh, natural wording—do NOT reuse "${repeatedPhraseHit}" or repeat the same send-off/nudge again.`)
          : (locale === "zh"
              ? "上一次生成的回复与 Amara 上一条消息过于相似。请直接回应当前用户，换用新的表达与内容，不要复述上一条消息。"
              : "The previous generation repeated Amara’s last message. Respond directly to the current user with fresh wording and substance; do not paraphrase that earlier message.");
        return generateCompanionText({
          messages: repeat
            ? [...messages, { role: "system" as const, content: retryInstruction }]
            : messages,
          mode: "stream",
          temperature: repeat ? 0.92 : 0.85,
          requestId,
          signal,
          deadlineMs: remainingMs,
        });
      };
      const maxBubbles = resolveTurnMaxBubbles({
        persona: companion.persona,
        bubbleSplit: companion.persona_rhythm?.bubble_split ?? null,
        previousAssistantReply: previousAssistantMessage?.content ?? null,
        distressMode: isDistressedTurn(message, freshEmotionState),
        ephemeralMode,
        isPureFiller: isPureFillerMessage(message),
      });
      const readable = createCompanionStream({
        locale,
        requestId,
        generate: () => generate(false),
        regenerate: () => generate(true),
        formatReply: (text) => formatCompanionReply(text, {
          locale,
          maxBubbles,
          persona: companion.persona,
        }),
        isRepeated: (text) => {
          if (previousAssistantMessage && isNearDuplicateReply(text, previousAssistantMessage.content)) {
            repeatedPhraseHit = null;
            return true;
          }
          const phrase = findRepeatedPhraseInRecentReplies(text, recentAssistantReplies, locale);
          if (phrase) {
            repeatedPhraseHit = phrase;
            return true;
          }
          return false;
        },
        review: (text) => reviewContentSafety(text, locale, "output"),
        onError: async (reason) => {
          await releaseTurn();
          await recordProductEvent(supabase, userId, "chat_reply_failed", {
            companionId: companion_id,
            locale,
            details: { reason },
          });
        },
        onPersist: async (assistantFull) => {
          const { error } = await admin.rpc("finish_companion_turn", {
            p_id: turnId,
            p_lease: lease,
            p_reply: assistantFull,
          });
          if (error) throw Error("Reply persistence failed");
          await supabase.from("companions").update(updates).eq("id", companion_id);
          await recordProductEvent(supabase, userId, "chat_reply_completed", {
            companionId: companion_id,
            locale,
          });
        },
      });

      after(async () => {
        if (!ephemeralMode) {
          try {
            await drainCompanionMemoryTurns(companion_id, turnId);
          } catch {
            console.warn("[memory] task remains queued");
          }
        }
        try {
          await maybeCompactSessionHistory({
            admin,
            userId,
            companionId: companion_id,
            sessionId,
            locale,
          });
        } catch {
          // Optional rolling session compaction never blocks chat or memory extraction.
        }
        // Engagement Upgrade Switch: when the user discusses a Dream, graduate it into Tier 2 (30d symbol RAG).
        if (engagedDreamRow) {
          await markDreamEngaged(admin, engagedDreamRow.id, companion_id, {
            title: engagedDreamRow.title,
            core_emotion: engagedDreamRow.core_emotion || engagedDreamRow.emotional_theme,
            key_symbols: engagedDreamRow.key_symbols,
          });
        }
        // Gently initialize timezone from browser if user_settings is still on default UTC
        // so nightly Dreams run during their real sleep window (never overwrites manual non-UTC).
        if (isValidTimeZone(timezone) && timezone !== "UTC") {
          try {
            const { data: settingsRow } = await admin
              .from("user_settings")
              .select("timezone")
              .eq("user_id", userId)
              .maybeSingle();
            if (!settingsRow) {
              await admin
                .from("user_settings")
                .upsert({ user_id: userId, timezone, locale }, { onConflict: "user_id" });
            } else if (!settingsRow.timezone || settingsRow.timezone === "UTC") {
              await admin
                .from("user_settings")
                .update({ timezone })
                .eq("user_id", userId);
            }
          } catch {
            // Optional timezone sync never affects chat turns.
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
