import { after, NextResponse } from "next/server";
import { getMembershipStatus } from "@/lib/auth";
import { withGenerationGuard } from "@/lib/generation-guard";
import { createServerAdminClient } from "@/lib/supabase";
import { normalizeConversationLocale } from "@/lib/conversation-context";
import { loadSessionHistory } from "@/lib/companion-context";
import { requestOutreachOff, subscribeOutreach } from "@/lib/chat-outreach-store";
import { voiceCompanion, voiceJobContext } from "@/lib/voice-store";
import { prepareCompanionVoice, processVoiceJob, saveCompanionVoice } from "@/lib/companion-voice";
import { getExpressionBrainConfig, getThinkingModuleConfig } from "@/lib/amara-config";
import { isLlmCueEnabled } from "@/lib/amara-cue";
import { runThinkingModules } from "@/lib/amara-thinking";
import { ensureWebChatSession, webChatSessionId } from "@/lib/chat-session";
import {
  contentSafetyMessage,
  reviewContentSafety,
  scanWaffoContent,
} from "@/lib/content-safety";
import { createCompanionClient, generateCompanionText, getCompanionModel } from "@/lib/companion-model";
import { createPromptDebugRecorder, isPromptDebugEnabled } from "@/lib/prompt-debug";
import { createCompanionStream } from "@/lib/companion-stream";
import { persistChatReply, persistVoiceReply, readReplyMeta } from "@/lib/reply-cue-store";
import { recordProductEvent } from "@/lib/product-events";
import { isValidTimeZone, resolveEffectiveTimeZone } from "@/lib/timezone";

export interface CompanionTurnInput {
  message: string;
  companion_id?: string;
  session_id?: string | null;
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
  channel = "web",
}: {
  userId: string;
  input: CompanionTurnInput;
  signal?: AbortSignal;
  supabase: any;
  channel?: "web" | "qq";
}): Promise<Response> {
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
    if (typeof companion_id !== "string" || !companion_id) {
      return NextResponse.json({ error: "缺少 companion_id" }, { status: 400 });
    }

    const [membership, tzRes, inputSafe, companion] = await Promise.all([
      getMembershipStatus(userId, supabase),
      supabase.from("user_settings").select("timezone,memory_enabled").eq("user_id", userId).maybeSingle(),
      scanWaffoContent(message, locale, "input"),
      voiceCompanion(supabase, {userId, companionId:companion_id}),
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
    if (companion.error || !companion.data) {
      return NextResponse.json({ error: "陪伴角色不存在" }, { status: 404 });
    }

    const admin = createServerAdminClient();
    const turnId = input.client_turn_id || crypto.randomUUID();
    const lease = crypto.randomUUID();
    const ephemeralMode = Boolean(input.ephemeral);

    // Only the QQ adapter chooses a QQ session. Browser input cannot reopen
    // legacy sessions or supply its own history.
    let targetSession = session_id;
    if (channel === "web" && !targetSession) {
      try {
        targetSession = await ensureWebChatSession(admin, userId, companion.data.id);
      } catch {
        return NextResponse.json({ error: "Chat storage unavailable", code: "TURN_BEGIN_FAILED" }, { status: 503 });
      }
    }
    if (!targetSession || (channel === "web" && targetSession !== webChatSessionId(userId, companion.data.id))) {
      return NextResponse.json({ error: "Please reload the chat", code: "SESSION_NOT_FOUND" }, { status: 404 });
    }
    const claimArgs = {
      p_id: turnId,
      p_user: userId,
      p_companion: companion_id,
      p_session: targetSession,
      p_text: message,
      p_locale: locale,
      p_lease: lease,
      p_timezone: timezone,
    };
    let claim = await admin.rpc("begin_companion_turn", { ...claimArgs, p_ephemeral: ephemeralMode });
    // Keep pre-v6 ordinary chat available during a schema rollout. Never
    // downgrade private messages or route them through unscoped history.
    const legacy = !ephemeralMode && claim.error?.code === "PGRST202";
    if (legacy) claim = await admin.rpc("begin_companion_turn", claimArgs);
    const { data: turn, error: claimError } = claim;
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
    const sessionId = turn.session_id;
    const headers: Record<string, string> = {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      "x-session-id": sessionId,
      "x-turn-id": turnId,
      "x-user-message-id": turn.message_id,
      "x-is-member": isMember ? "1" : "0",
      ...(ephemeralMode ? { "x-ephemeral-turn": "1" } : {}),
    };
    if (turn.state === "complete") {
      const meta = await readReplyMeta(admin, userId, companion_id, [turn.reply_id]);
      const turnMeta = meta.get(turn.reply_id);
      const chunk = JSON.stringify({
        cue: turnMeta?.cue,
        ...(turnMeta?.sticker ? { sticker: turnMeta.sticker } : {}),
        choices: [{ delta: { content: turn.reply } }],
      });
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

    // Don't let the model acknowledge an opt-out that wasn't saved.
    if (!ephemeralMode && requestOutreachOff(message)) {
      try {
        await subscribeOutreach(admin, sessionId, false);
      } catch {
        await releaseTurn();
        return NextResponse.json({
          code: "OUTREACH_OPT_OUT_FAILED",
          error: locale === "zh"
            ? "未能确认主动消息已关闭，请稍后重试。"
            : "Couldn't confirm that proactive messages are off. Please try again.",
        }, { status: 503 });
      }
    }

    try {
      const scope = { userId, companionId: companion.data.id, sessionId, turnId, messageId: turn.message_id };
      const history = await loadSessionHistory(admin, { ...scope, lease, ephemeral: ephemeralMode, legacy, includeOutreach: true });
      const durable = companion.data.voice_memory_version >= 2;
      const voice = await prepareCompanionVoice(admin, scope, {
        durable,
        history, message, locale, timezone, ephemeral: ephemeralMode, liveState: companion.data.live_state,
        webDb: channel === "web" ? supabase : undefined,
        enabled: !legacy && !tzRes.error && tzRes.data?.memory_enabled !== false,
      });
      if (voice.memory && voice.used.length > 0) {
        headers["x-used-memories"] = String(voice.used.length);
      }
      const exprCfg = getExpressionBrainConfig();
      const thinkingCfg = getThinkingModuleConfig();
      let persistedReply = "";
      const requestId = crypto.randomUUID();
      const promptDebug = createPromptDebugRecorder({
        enabled: isPromptDebugEnabled(userId, { ephemeral: ephemeralMode }),
        admin,
        base: {
          userId, companionId: companion_id, sessionId, turnId, requestId,
          model: exprCfg.model, messages: voice.messages,
          meta: {
            locale,
            history_messages: voice.activeHistory.length,
            memory_enabled: !!voice.memory,
            analysis_model: thinkingCfg.model,
            expression_model: exprCfg.model,
          },
        },
      });
      const readable = createCompanionStream({
        locale,
        requestId,
        generate: async () => {
          const client = createCompanionClient();
          const thinking = await runThinkingModules({
            client,
            model: thinkingCfg.model,
            maxTokens: thinkingCfg.maxTokens,
            timeoutMs: thinkingCfg.timeoutMs,
            signal,
            ...voice.thinkingContext,
            ephemeral: ephemeralMode,
          });
          voice.turn.thinking = {
            model: thinking.model,
            expressionModel: exprCfg.model,
            planReason: thinking.plan.reason,
            totalDurationMs: thinking.totalDurationMs,
            modules: thinking.modules,
          };
          const finalMessages = voice.buildMessages(thinking);
          promptDebug.setModel(exprCfg.model);
          promptDebug.setMessages(finalMessages);
          promptDebug.setMeta({
            analysis_model: thinking.model,
            expression_model: exprCfg.model,
            thinking: {
              plan_reason: thinking.plan.reason,
              total_ms: thinking.totalDurationMs,
              modules: thinking.modules,
            },
          });
          try {
            const result = await generateCompanionText({
              client,
              messages: finalMessages,
              mode: "stream",
              model: exprCfg.model,
              thinkingMode: exprCfg.thinkingMode,
              maxTokens: exprCfg.maxTokens,
              requestId,
              signal,
            });
            promptDebug.recordAttempt({ kind: "primary", temperature: null, result });
            const parsed = voice.parseSticker(result.text);
            if (parsed.sticker) {
              voice.turn.sticker = parsed.sticker;
              promptDebug.setMeta({ sticker: parsed.sticker });
            }
            return { text: parsed.text, sticker: parsed.sticker };
          } catch (error) {
            promptDebug.recordAttempt({ kind: "primary", temperature: null, error });
            throw error;
          }
        },
        review: (text) => reviewContentSafety(text, locale, "output"),
        generateCue: isLlmCueEnabled()
          ? (text, cueSignal) => voice.generateCue(text, {
              client: createCompanionClient(),
              model: getCompanionModel(),
              signal: signal ? AbortSignal.any([signal, cueSignal]) : cueSignal,
            })
          : undefined,
        onError: async (reason) => {
          await promptDebug.finish(reason, null);
          await releaseTurn();
          await recordProductEvent(supabase, userId, "chat_reply_failed", {
            companionId: companion_id,
            locale,
            details: { reason },
          });
        },
        onPersist: async (assistantFull, cue, sticker) => {
          if (durable && voice.memory) {
            await persistVoiceReply(
              admin,
              turnId,
              lease,
              assistantFull,
              voiceJobContext(voice.turn, assistantFull, voice.activeHistory),
              cue,
              sticker,
            );
          } else {
            await persistChatReply(admin, turnId, lease, assistantFull, cue, sticker);
          }
          persistedReply = assistantFull;
          await supabase.from("companions").update({ last_active_at: new Date().toISOString() })
            .eq("id", companion_id).eq("user_id", userId);
          await recordProductEvent(supabase, userId, "chat_reply_completed", {
            companionId: companion_id,
            locale,
          });
          await promptDebug.finish("completed", assistantFull);
          return { cue, ...(sticker ? { sticker } : {}) };
        },
      });

      if (voice.memory) after(async () => {
        if (!persistedReply) return;
        try {
          const savedCount = durable
              ? await processVoiceJob(admin,turnId,scope.companionId,undefined,undefined,undefined,{syncSideEffects:true}) ?? 0
              : await saveCompanionVoice(admin, scope, voice, persistedReply);
          if (savedCount > 0) {
            await recordProductEvent(supabase, userId, "memory_extract_completed", {
              companionId: companion_id,
              locale,
              details: { source: durable ? "voice_v4" : "voice_v3" },
            });
          }
        } catch {
          console.warn("[companion voice] immediate memory update failed");
          await recordProductEvent(supabase, userId, "memory_extract_failed", {
            companionId: companion_id,
            locale,
            details: { source: durable ? "voice_v4" : "voice_v3", reason: "voice_index_save_failed" },
          });
        }
      });
      after(async () => {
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
      });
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
