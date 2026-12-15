"use client";

import { useState, useRef, useEffect, useLayoutEffect, useCallback, useReducer, Suspense } from "react";
import { useSessionContext } from "@supabase/auth-helpers-react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Send, User, Crown, LogOut, ChevronRight, Mail, MoonStar, EyeOff, X } from "lucide-react";
import { formatDate, type Dream } from "@/components/amara-ui";
import { type LetterDetail } from "@/lib/letter";
import { AdoptionCard } from "@/components/pet/adoption-card";
import { Mamo } from "@/components/pet/mamo";
import { MamoEasterEgg } from "@/components/pet/mamo-easter-egg";
import { useConsoleQuery } from "@/components/console-query";
import type { MamoPresentation, PetResponse } from "@/lib/pet";
import { LocaleToggle, useLocale } from "@/components/locale-provider";
import { normalizeChatReply, readSavedReply, replyBubbleDelay, splitChatReply } from "@/lib/chat-reply";
import { computeInitialReplyPauseMs, planMidReplyInterruption } from "@/lib/chat-rhythm";
import { recoverPersistedReply } from "@/lib/chat-recovery";
import {
  appendToUserBurst,
  joinUserBurst,
  nextUserBurstDelayMs,
  type UserBurstDraft,
} from "@/lib/chat-burst";
import { chatCopy, fillCopy } from "@/lib/chat-copy";
import { formatUsd, SUPPORT_EMAIL } from "@/lib/membership-plans";
import { openWaffoCheckout } from "@/lib/waffo-browser";
import { useCompanionSpace } from "@/components/companion-space";
import { trackProductEvent } from "@/lib/product-events";
import {
  appendUniqueMessage,
  buildChatTimeline,
  isNearChatBottom,
  prependUniqueMessages,
  scrollTopAfterPrepend,
  type ChatTimelineMessage,
} from "@/lib/chat-timeline";
import {
  initialSuggestionLatch,
  normalizeChatSuggestions,
  suggestionLatchReducer,
  visibleChatSuggestions,
  type ChatSuggestion,
} from "@/lib/chat-suggestions-view";

type Message = ChatTimelineMessage;
type DreamContext = Pick<Dream, "id" | "title">;
type LetterContext = Pick<LetterDetail, "id" | "title">;
type SendReferences = { dream_id?: string; letter_id?: string; ephemeral?: boolean };
type PendingTurn = {
  fingerprint: string;
  id: string;
  session: string | null;
  dream_id?: string;
  letter_id?: string;
  ephemeral?: boolean;
  locale: "en" | "zh";
};

function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function bubbleCornerClass(isUser: boolean, index: number, total: number): string {
  if (total <= 1) {
    return isUser ? "rounded-[18px] rounded-br-[5px]" : "rounded-[18px] rounded-bl-[5px]";
  }
  if (index === 0) {
    return isUser ? "rounded-[18px] rounded-br-[6px]" : "rounded-[18px] rounded-bl-[6px]";
  }
  if (index === total - 1) {
    return isUser
      ? "rounded-[18px] rounded-tr-[6px] rounded-br-[5px]"
      : "rounded-[18px] rounded-tl-[6px] rounded-bl-[5px]";
  }
  return isUser ? "rounded-[18px] rounded-r-[6px]" : "rounded-[18px] rounded-l-[6px]";
}

interface Companion {
  id: string;
  relationship_type: "friend" | "lover";
  companion_name: string | null;
  user_nickname: string | null;
  persona?: string;
}

interface Quota {
  isMember: boolean;
  membershipType: string | null;
  expiresAt: string | null;
}

interface Plan {
  id: string;
  tier: "plus" | "premium";
  name: string;
  price: number;
  regularPrice?: number;
  period: string;
  popular: boolean;
  hint: string;
  available: boolean;
  autoRenew: boolean;
  offer?: "new_user_plus_trial";
}

function ChatInner() {
  const { session } = useSessionContext();
  const { locale, isReady: localeReady } = useLocale();
  const copy = chatCopy[locale];
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const userId = session?.user.id || null;
  const { profiles, reloadProfiles } = useCompanionSpace();
  const { data: petState, mutate: refreshPet } = useConsoleQuery<PetResponse>("/api/pet");
  const activeProfile = profiles?.companions.find((item) => item.id === profiles.activeCompanionId);
  const params = useSearchParams();
  // Amara is a romantic companion only; the friend variant has been removed.
  const role = "lover" as const;

  const [companion, setCompanion] = useState<Companion | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [amaraTyping, setAmaraTyping] = useState(false);
  const [slowReplyHint, setSlowReplyHint] = useState<"none" | "slow" | "recovering">("none");
  const [initLoading, setInitLoading] = useState(true);
  const [quota, setQuota] = useState<Quota | null>(null);
  const [showPaywall, setShowPaywall] = useState(false);
  const [showMyDrawer, setShowMyDrawer] = useState(false);
  const [dreamContext, setDreamContext] = useState<DreamContext | null>(null);
  const [letterContext, setLetterContext] = useState<LetterContext | null>(null);
  const [ephemeralMode, setEphemeralMode] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sendError, setSendError] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<ChatSuggestion[]>([]);
  const [greetingSettled, setGreetingSettled] = useState(false);
  const [greetingPresent, setGreetingPresent] = useState(false);
  const [placeholderIndex, setPlaceholderIndex] = useState(0);
  const [timeZone, setTimeZone] = useState("UTC");
  const [suggestionLatch, dispatchSuggestionLatch] = useReducer(suggestionLatchReducer, initialSuggestionLatch);
  const [showPaySuccess, setShowPaySuccess] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef("");
  const sessionIdRef = useRef<string | null>(null);
  const sendingRef = useRef(false);
  const pendingRef = useRef<PendingTurn | null>(null);
  const draftBurstRef = useRef<UserBurstDraft | null>(null);
  const burstTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initRunRef = useRef(0);
  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revealRef = useRef<{
    localId: string;
    turnId?: string;
    fullText: string;
    bubbles: string[];
    revealedCount: number;
    runId: number;
  } | null>(null);
  const inFlightTurnRef = useRef<{
    turnId: string;
    userKey: string;
    userText: string;
    startedAt: number;
    references: SendReferences;
  } | null>(null);
  const supersededTurnIdRef = useRef<string | null>(null);
  const flushBurstRef = useRef<() => Promise<void>>(async () => {});
  const scheduleBurstFlushRef = useRef<(immediate?: boolean) => void>(() => {});
  const companionRef = useRef<Companion | null>(null);
  const initialBottomRef = useRef(false);
  const prependScrollRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
  const followBottomRef = useRef(true);
  const historyLoadingRef = useRef(false);
  const activeSendAbortRef = useRef<AbortController | null>(null);
  const activeGreetingAbortRef = useRef<AbortController | null>(null);
  const userSentInRunRef = useRef(false);
  const suggestionRequestRef = useRef(0);
  const suggestionLatchRef = useRef(false);
  companionRef.current = companion;
  inputRef.current = input;
  sessionIdRef.current = sessionId;

  const latchSuggestions = useCallback((type: "input" | "send") => {
    suggestionLatchRef.current = true;
    dispatchSuggestionLatch({ type });
  }, []);

  useEffect(() => {
    const zone = browserTimeZone();
    setTimeZone(zone);
  }, []);

  useEffect(() => {
    setPlaceholderIndex(0);
    const reduceMotion = typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduceMotion || copy.inputPlaceholders.length < 2) return;
    const timer = setInterval(() => {
      setPlaceholderIndex((current) => (current + 1) % copy.inputPlaceholders.length);
    }, 5000);
    return () => clearInterval(timer);
  }, [locale, copy.inputPlaceholders.length]);

  // 支付成功回跳：刷新配额 + 显示成功提示（5 秒后自动消失）
  useEffect(() => {
    if (params.get("payment") === "success") {
      setShowPaySuccess(true);
      loadQuota();
      const t = setTimeout(() => setShowPaySuccess(false), 5000);
      return () => clearTimeout(t);
    }
  }, []);

  useEffect(() => {
    if (companion) void trackProductEvent("chat_opened", { companionId: companion.id, locale });
  }, [companion?.id]);

  useEffect(() => {
    if (showPaywall) void trackProductEvent("paywall_viewed", { companionId: companion?.id, locale });
  }, [showPaywall]);

  const dreamIdParam = params.get("dream") || params.get("dream_id");
  useEffect(() => {
    if (!dreamIdParam || !userId) return;
    let active = true;
    fetch(`/api/dreams/${encodeURIComponent(dreamIdParam)}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.dream) return;
        const d = data.dream as Dream;
        setDreamContext(d);
        const title = d.title || (localeRef.current === "zh" ? "那场梦" : "that dream");
        setInput((prev) =>
          prev.trim()
            ? prev
            : fillCopy(chatCopy[localeRef.current].dreamStarter, { title }),
        );
      })
      .catch(() => {});
    return () => { active = false; };
  }, [dreamIdParam, userId]);

  const letterIdParam = params.get("letter") || params.get("letter_id");
  const letterQuoteParam = params.get("quote");
  useEffect(() => {
    if (!letterIdParam || !userId) return;
    let active = true;
    fetch(`/api/letters/${encodeURIComponent(letterIdParam)}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.letter) return;
        const letter = data.letter as LetterDetail;
        setLetterContext(letter);
        const title = letter.title || (localeRef.current === "zh" ? "那封信" : "your letter");
        const cleanQuote = letterQuoteParam ? letterQuoteParam.trim().slice(0, 120) : "";
        setInput((prev) =>
          prev.trim()
            ? prev
            : cleanQuote
              ? fillCopy(chatCopy[localeRef.current].letterQuoteStarter, { title, quote: cleanQuote })
              : fillCopy(chatCopy[localeRef.current].letterStarter, { title }),
        );
      })
      .catch(() => {});
    return () => { active = false; };
  }, [letterIdParam, letterQuoteParam, userId]);

  /* ── 主线历史、开场白与分页 ── */
  const isCurrentCompanion = useCallback((runId: number, companionId: string) => (
    initRunRef.current === runId && companionRef.current?.id === companionId
  ), []);

  /**
   * Stops an in-progress bubble reveal cleanly when the user sends a follow-up mid-reply:
   * - If still in initial pause (0 bubbles shown), removes the obsolete typing placeholder and returns
   *   its turnId so the server can exclude the superseded turn.
   * - If >=1 bubble was already shown, freezes on the shown bubbles without dumping remaining stale ones.
   */
  const interruptPendingReveal = useCallback((): string | null => {
    const active = revealRef.current;
    if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
    revealTimerRef.current = null;
    revealRef.current = null;
    setAmaraTyping(false);
    if (!active || active.runId !== initRunRef.current) return null;
    if (active.revealedCount <= 0) {
      setMessages((current) => current.filter((message) => message.localId !== active.localId));
      return active.turnId || null;
    }
    const frozenText = active.bubbles.slice(0, active.revealedCount).join("\n\n");
    setMessages((current) => current.map((message) => (
      message.localId === active.localId
        ? { ...message, content: frozenText || message.content, typing: false }
        : message
    )));
    return null;
  }, []);

  const clearBurstTimer = useCallback(() => {
    if (burstTimerRef.current) clearTimeout(burstTimerRef.current);
    burstTimerRef.current = null;
  }, []);

  const init = useCallback(async () => {
    if (!localeReady) return;
    const runId = ++initRunRef.current;
    const isCurrent = () => initRunRef.current === runId;
    activeSendAbortRef.current?.abort();
    activeSendAbortRef.current = null;
    activeGreetingAbortRef.current?.abort();
    activeGreetingAbortRef.current = null;
    userSentInRunRef.current = false;
    clearBurstTimer();
    draftBurstRef.current = null;
    sendingRef.current = false;
    pendingRef.current = null;
    historyLoadingRef.current = false;
    suggestionRequestRef.current += 1;
    if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
    revealTimerRef.current = null;
    revealRef.current = null;
    prependScrollRef.current = null;
    initialBottomRef.current = false;
    followBottomRef.current = true;
    companionRef.current = null;
    sessionIdRef.current = null;
    setInitLoading(true);
    setCompanion(null);
    setMessages([]);
    setSessionId(null);
    setLoading(false);
    setAmaraTyping(false);
    setSlowReplyHint("none");
    setHistoryLoading(false);
    setHasMore(false);
    setNextBefore(null);
    setSuggestions([]);
    setGreetingSettled(false);
    setGreetingPresent(false);
    setSendError("");

    if (!userId) {
      if (isCurrent()) setInitLoading(false);
      return;
    }

    try {
      const qRes = await fetch("/api/companion/quota");
      const qData = qRes.ok ? await qRes.json() : null;
      if (!isCurrent()) return;
      if (qData) setQuota(qData);
      const c = activeProfile;

      if (!c) {
        const createRes = await fetch("/api/companion/list", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            relationship_type: role,
            timezone: browserTimeZone(),
            locale: localeRef.current,
          }),
        });
        if (!createRes.ok) throw new Error("Could not create Amara");
        await reloadProfiles();
        return;
      }

      companionRef.current = c;
      setCompanion(c);
      setInitLoading(false);
      const timezone = browserTimeZone();
      const threadRes = await fetch(
        `/api/companion/thread?companion_id=${encodeURIComponent(c.id)}&timezone=${encodeURIComponent(timezone)}&limit=40`,
        { cache: "no-store" },
      );
      if (!isCurrent()) return;
      if (!threadRes.ok) throw new Error("Could not load conversation");
      const threadData = await threadRes.json() as {
        session_id: string;
        messages: Array<{ id: string; role: "user" | "assistant"; content: string; created_at?: string }>;
        has_more: boolean;
        next_before: string | null;
        greeting_due: boolean;
      };
      if (!isCurrent() || !threadData.session_id || !Array.isArray(threadData.messages)) return;

      const history = threadData.messages.map((message) => ({
        ...message,
        localId: `server:${message.id}`,
        animate: false,
      }));
      setSessionId(threadData.session_id);
      sessionIdRef.current = threadData.session_id;
      setHasMore(Boolean(threadData.has_more && threadData.next_before));
      setNextBefore(threadData.has_more ? threadData.next_before : null);
      initialBottomRef.current = true;
      followBottomRef.current = true;
      setMessages(history);

      if (threadData.greeting_due && !userSentInRunRef.current) {
        setAmaraTyping(true);
        const greetController = new AbortController();
        activeGreetingAbortRef.current = greetController;
        try {
          let storedLocale: string | null = null;
          try { storedLocale = window.localStorage.getItem("amara-locale"); } catch { /* use provider locale */ }
          const requestLocale = storedLocale === "zh" || storedLocale === "en" ? storedLocale : localeRef.current;
          const greetRes = await fetch("/api/companion/greeting", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: greetController.signal,
            body: JSON.stringify({ companion_id: c.id, locale: requestLocale, timezone }),
          });
          if (!isCurrent() || userSentInRunRef.current) {
            if (isCurrent() && !sendingRef.current) setAmaraTyping(false);
            return;
          }
          if (greetRes.ok) {
            const greetData = await greetRes.json() as {
              greeting: string | null;
              session_id: string;
              message_id?: string;
              created_at?: string;
            };
            if (!isCurrent() || userSentInRunRef.current) {
              if (isCurrent() && !sendingRef.current) setAmaraTyping(false);
              return;
            }
            if (greetData.session_id) {
              setSessionId(greetData.session_id);
              sessionIdRef.current = greetData.session_id;
            }
            const greeting = typeof greetData.greeting === "string" ? greetData.greeting.trim() : "";
            if (greeting) {
              setGreetingPresent(true);
              revealReplyBubbles(greeting, {
                id: greetData.message_id,
                created_at: greetData.created_at || new Date().toISOString(),
              }, runId);
            } else {
              setAmaraTyping(false);
            }
          } else {
            setAmaraTyping(false);
          }
        } catch (error) {
          if (isCurrent()) {
            if (!sendingRef.current) setAmaraTyping(false);
            if (!(error instanceof Error && error.name === "AbortError")) {
              console.error("开场白加载失败:", error);
            }
          }
        } finally {
          if (activeGreetingAbortRef.current === greetController) {
            activeGreetingAbortRef.current = null;
          }
        }
      }
    } catch (error) {
      if (!isCurrent()) return;
      console.error(error);
      setSendError(chatCopy[localeRef.current].errorGeneric);
    } finally {
      if (isCurrent()) {
        setGreetingSettled(true);
        setInitLoading(false);
      }
    }
  }, [userId, localeReady, role, activeProfile, reloadProfiles, clearBurstTimer]);

  useEffect(() => {
    void init();
    return () => {
      initRunRef.current += 1;
      activeSendAbortRef.current?.abort();
      activeGreetingAbortRef.current?.abort();
      activeGreetingAbortRef.current = null;
      clearBurstTimer();
      draftBurstRef.current = null;
      if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
      revealRef.current = null;
    };
  }, [init, clearBurstTimer]);

  /* 首屏直接定位底部；分页只补偿高度差；流式跟随仅在用户仍接近底部时发生。 */
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const prepend = prependScrollRef.current;
    if (prepend) {
      prependScrollRef.current = null;
      element.scrollTop = scrollTopAfterPrepend(prepend, element.scrollHeight);
      followBottomRef.current = isNearChatBottom(element);
      // Keep the request latched until the prepend has painted; otherwise the
      // pending scroll event at the old top can request the same cursor twice.
      historyLoadingRef.current = false;
      setHistoryLoading(false);
      return;
    }
    if (initialBottomRef.current) {
      initialBottomRef.current = false;
      element.scrollTo({ top: element.scrollHeight, behavior: "auto" });
      followBottomRef.current = true;
      return;
    }
    if (followBottomRef.current) element.scrollTop = element.scrollHeight;
  // Async suggestions change the viewport height after the first history paint.
  }, [messages, suggestions.length, suggestionLatch.latched, petState?.invite_turn_id, petState?.pet]);

  /**
   * Reveal companion replies bubble-by-bubble with a configurable 800-2500ms initial
   * typing pause (minus elapsed network time) and content-length dynamic pauses.
   */
  function revealReplyBubbles(
    text: string,
    server: { id?: string; turnId?: string; created_at: string; elapsedMs?: number; mamo?: MamoPresentation },
    runId: number,
    existingLocalId?: string,
  ) {
    if (runId !== initRunRef.current) return;
    if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
    revealTimerRef.current = null;
    revealRef.current = null;

    const fullText = normalizeChatReply(text, 4);
    const bubbles = splitChatReply(fullText);
    const localId = existingLocalId || (server.id ? `server:${server.id}` : `greeting:${runId}`);
    const reduceMotion = typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const upsert = (content: string, typing: boolean) => {
      const nextMessage: Message = {
        id: server.id,
        mamo: typing ? undefined : server.mamo,
        localId,
        role: "assistant",
        content,
        created_at: server.created_at,
        animate: true,
        typing,
      };
      setMessages((current) => {
        if (current.some((item) => item.localId === localId)) {
          return current.map((item) => item.localId === localId
            ? { ...item, ...nextMessage, id: server.id || item.id }
            : item);
        }
        return appendUniqueMessage(current, nextMessage);
      });
    };

    if (reduceMotion || bubbles.length === 0) {
      upsert(fullText, false);
      setAmaraTyping(false);
      if (draftBurstRef.current && !sendingRef.current) {
        scheduleBurstFlushRef.current(false);
      }
      return;
    }

    const initialDelay = computeInitialReplyPauseMs(bubbles[0], {
      elapsedMs: server.elapsedMs ?? 0,
    });

    const startBubbleSequence = () => {
      if (runId !== initRunRef.current) return;
      if (bubbles.length <= 1) {
        revealTimerRef.current = null;
        revealRef.current = null;
        upsert(fullText, false);
        setAmaraTyping(false);
        if (draftBurstRef.current && !sendingRef.current) {
          scheduleBurstFlushRef.current(false);
        }
        return;
      }

      upsert(bubbles[0], true);
      setAmaraTyping(true);
      revealRef.current = {
        localId,
        turnId: server.turnId,
        fullText,
        bubbles,
        revealedCount: 1,
        runId,
      };

      let nextIndex = 1;
      const scheduleNext = () => {
        const nextBubble = bubbles[nextIndex];
        revealTimerRef.current = setTimeout(() => {
          if (runId !== initRunRef.current || revealRef.current?.localId !== localId) return;
          const shown = bubbles.slice(0, nextIndex + 1).join("\n\n");
          const hasMoreBubbles = nextIndex + 1 < bubbles.length;
          if (revealRef.current) {
            revealRef.current.revealedCount = nextIndex + 1;
          }
          setMessages((current) => current.map((item) => (
            item.localId === localId
              ? { ...item, content: hasMoreBubbles ? shown : fullText, typing: hasMoreBubbles, mamo: hasMoreBubbles ? undefined : server.mamo }
              : item
          )));
          nextIndex += 1;
          if (hasMoreBubbles) {
            scheduleNext();
            return;
          }
          revealTimerRef.current = null;
          revealRef.current = null;
          setAmaraTyping(false);
          if (draftBurstRef.current && !sendingRef.current) {
            scheduleBurstFlushRef.current(false);
          }
        }, replyBubbleDelay(nextBubble));
      };
      scheduleNext();
    };

    if (initialDelay > 0) {
      upsert("", true);
      setAmaraTyping(true);
      revealRef.current = {
        localId,
        turnId: server.turnId,
        fullText,
        bubbles,
        revealedCount: 0,
        runId,
      };
      revealTimerRef.current = setTimeout(startBubbleSequence, initialDelay);
      return;
    }

    startBubbleSequence();
  }

  const loadEarlier = useCallback(async () => {
    const companionId = companion?.id;
    const cursor = nextBefore;
    if (!companionId || !sessionId || !cursor || historyLoadingRef.current) return;
    const runId = initRunRef.current;
    historyLoadingRef.current = true;
    // Loading earlier is an explicit reading action; streaming must not pull the
    // viewport back down before the prepend compensation is applied. A real
    // scroll back to the bottom re-enables following in handleTimelineScroll.
    followBottomRef.current = false;
    setHistoryLoading(true);
    try {
      const response = await fetch(
        `/api/companion/thread?companion_id=${encodeURIComponent(companionId)}&timezone=${encodeURIComponent(browserTimeZone())}&limit=40&before=${encodeURIComponent(cursor)}`,
        { cache: "no-store" },
      );
      if (!response.ok) throw new Error("Could not load earlier messages");
      const data = await response.json() as {
        messages: Array<{ id: string; role: "user" | "assistant"; content: string; created_at?: string }>;
        has_more: boolean;
        next_before: string | null;
      };
      if (!isCurrentCompanion(runId, companionId)) return;
      const older = Array.isArray(data.messages) ? data.messages.map((message) => ({
        ...message,
        localId: `server:${message.id}`,
        animate: false,
      })) : [];
      const element = scrollRef.current;
      if (element) {
        prependScrollRef.current = { scrollHeight: element.scrollHeight, scrollTop: element.scrollTop };
      }
      setMessages((current) => prependUniqueMessages(current, older));
      setHasMore(Boolean(data.has_more && data.next_before));
      setNextBefore(data.has_more ? data.next_before : null);
    } catch (error) {
      if (isCurrentCompanion(runId, companionId)) console.error("更早消息加载失败:", error);
    } finally {
      if (isCurrentCompanion(runId, companionId) && !prependScrollRef.current) {
        historyLoadingRef.current = false;
        setHistoryLoading(false);
      }
    }
  }, [companion?.id, nextBefore, sessionId, isCurrentCompanion]);

  function handleTimelineScroll() {
    const element = scrollRef.current;
    if (!element) return;
    followBottomRef.current = isNearChatBottom(element);
    if (element.scrollTop <= 96) void loadEarlier();
  }

  useEffect(() => {
    const companionId = companion?.id;
    if (!companionId || !greetingSettled || greetingPresent) {
      setSuggestions([]);
      return;
    }
    const runId = initRunRef.current;
    const requestId = ++suggestionRequestRef.current;
    const requestLocale = locale;
    let active = true;
    setSuggestions([]);
    fetch(`/api/companion/suggestions?companion_id=${encodeURIComponent(companionId)}&locale=${requestLocale}&timezone=${encodeURIComponent(browserTimeZone())}`, { cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => {
        if (!active || requestId !== suggestionRequestRef.current || !isCurrentCompanion(runId, companionId)
          || localeRef.current !== requestLocale || suggestionLatchRef.current) return;
        const incoming = Array.isArray(data?.suggestions) ? data.suggestions as ChatSuggestion[] : [];
        setSuggestions(normalizeChatSuggestions(incoming));
      })
      .catch(() => { /* Suggestions never block conversation. */ });
    return () => { active = false; };
  }, [companion?.id, locale, greetingSettled, greetingPresent, isCurrentCompanion]);

  /* ── 发送：支持用户连续发多条短气泡（停手 2 秒合包），请求中允许排队追发 ── */
  const flushBurst = useCallback(async () => {
    const draft = draftBurstRef.current;
    const companionId = companionRef.current?.id;
    const activeSessionId = sessionIdRef.current;
    if (!draft || !companionId || !activeSessionId || sendingRef.current) return;

    clearBurstTimer();
    draftBurstRef.current = null;

    const text = joinUserBurst(draft.parts);
    if (!text) return;

    const runId = initRunRef.current;
    const requestLocale = localeRef.current;
    interruptPendingReveal();
    followBottomRef.current = true;
    sendingRef.current = true;
    setLoading(true);
    setSendError("");
    const requestStartedAt = Date.now();
    const supersedeTurnId = supersededTurnIdRef.current;
    supersededTurnIdRef.current = null;

    const activeDreamId = draft.references.dream_id;
    const activeLetterId = draft.references.letter_id;
    const activeEphemeral = Boolean(draft.references.ephemeral);
    const key = `amara_pending:${companionId}`;
    const controller = new AbortController();
    activeSendAbortRef.current = controller;
    const timeout = setTimeout(() => controller.abort(), 35000);
    const slowTimer = setTimeout(() => {
      if (isCurrentCompanion(runId, companionId)) {
        setSlowReplyHint((prev) => (prev === "none" ? "slow" : prev));
      }
    }, 12000);
    const userKey = draft.localId;
    let replyKey = "";
    let requestPayload = "";
    let turnId = "";
    let requestDispatched = false;
    let recoverableTransportError = false;
    let rememberTurn: ((sid: string) => void) | null = null;

    const deliverSavedReply = (
      savedReply: string,
      meta: { sessionId?: string | null; userMessageId?: string; replyId?: string; mamo?: MamoPresentation },
    ) => {
      if (meta.sessionId) {
        setSessionId(meta.sessionId);
        sessionIdRef.current = meta.sessionId;
        rememberTurn?.(meta.sessionId);
      }
      if (meta.mamo?.effect === "invite" || petState?.invite_turn_id) void refreshPet();
      const replyIso = new Date().toISOString();
      setMessages((current) => {
        let foundUser = false;
        let foundReply = false;
        const confirmed = current.map((message) => {
          if (message.localId === userKey) {
            foundUser = true;
            return { ...message, id: meta.userMessageId, content: text };
          }
          if (message.localId === replyKey) {
            foundReply = true;
            return { ...message, id: meta.replyId, created_at: replyIso };
          }
          return message;
        });
        if (!foundUser) confirmed.push({ id: meta.userMessageId, localId: userKey, role: "user", content: text, created_at: draft.createdAt, animate: true });
        if (!foundReply) confirmed.push({ id: meta.replyId, localId: replyKey, role: "assistant", content: "", created_at: replyIso, animate: true, typing: true });
        return confirmed;
      });
      revealReplyBubbles(
        savedReply,
        {
          id: meta.replyId,
          mamo: meta.mamo,
          turnId,
          created_at: replyIso,
          elapsedMs: Date.now() - requestStartedAt,
        },
        runId,
        replyKey,
      );
      if (inFlightTurnRef.current?.turnId === turnId) inFlightTurnRef.current = null;
      if (pendingRef.current?.id === turnId) pendingRef.current = null;
      try { sessionStorage.removeItem(key); } catch { /* private browsing */ }
    };

    try {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
      const fingerprint = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      let pending = pendingRef.current;
      try { pending ||= JSON.parse(sessionStorage.getItem(key) || "null") as PendingTurn | null; } catch { /* private browsing */ }
      const retry = Boolean(pending
        && pending.fingerprint === fingerprint
        && pending.session === activeSessionId
        && pending.dream_id === activeDreamId
        && pending.letter_id === activeLetterId
        && Boolean(pending.ephemeral) === activeEphemeral
        && pending.locale === requestLocale);
      turnId = retry && pending ? pending.id : crypto.randomUUID();
      replyKey = `turn:${turnId}:assistant`;
      const remember = (sid: string) => {
        pendingRef.current = {
          fingerprint,
          id: turnId,
          session: sid,
          dream_id: activeDreamId,
          letter_id: activeLetterId,
          ephemeral: activeEphemeral || undefined,
          locale: requestLocale,
        };
        try { sessionStorage.setItem(key, JSON.stringify(pendingRef.current)); } catch { /* use in-memory identity */ }
      };
      rememberTurn = remember;
      remember(activeSessionId);
      if (!isCurrentCompanion(runId, companionId)) return;

      const replyStartIso = new Date().toISOString();
      setMessages((current) => {
        const cleaned = current.filter((message) => message.localId !== replyKey);
        const userIndex = cleaned.findIndex((message) => message.localId === userKey);
        const typingPlaceholder: Message = {
          localId: replyKey,
          role: "assistant",
          content: "",
          created_at: replyStartIso,
          animate: true,
          typing: true,
        };
        if (userIndex >= 0) {
          return [
            ...cleaned.slice(0, userIndex + 1),
            typingPlaceholder,
            ...cleaned.slice(userIndex + 1),
          ];
        }
        return [
          ...cleaned,
          { localId: userKey, role: "user", content: text, created_at: draft.createdAt, animate: true },
          typingPlaceholder,
        ];
      });

      requestPayload = JSON.stringify({
        message: text,
        companion_id: companionId,
        session_id: activeSessionId,
        dream_id: activeDreamId || undefined,
        letter_id: activeLetterId || undefined,
        ephemeral: activeEphemeral || undefined,
        client_turn_id: turnId,
        supersede_turn_id: supersedeTurnId || undefined,
        locale: requestLocale,
        timezone: browserTimeZone(),
      });
      inFlightTurnRef.current = {
        turnId,
        userKey,
        userText: text,
        startedAt: requestStartedAt,
        references: {
          dream_id: activeDreamId,
          letter_id: activeLetterId,
          ephemeral: activeEphemeral || undefined,
        },
      };

      const localizeServerError = (problem: { code?: string; error?: string }, status: number) => {
        const c = chatCopy[requestLocale];
        if (problem.code === "RATE_LIMITED" || status === 429) return c.rateLimitedError;
        if (problem.code === "busy") return c.replyInProgressError;
        if (problem.code === "conflict") return c.conflictError;
        if (
          problem.code === "PROTECTION_UNAVAILABLE" ||
          problem.code === "TURN_BEGIN_FAILED" ||
          problem.code === "TURN_CONTEXT_FAILED" ||
          status === 503
        ) {
          return c.serviceUnavailableError;
        }
        return problem.error || c.errorGeneric;
      };

      requestDispatched = true;
      recoverableTransportError = true;
      let response = await fetch("/api/companion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: requestPayload,
      });
      // R3: If server reports 409 busy (in-flight turn completing), poll with the same
      // client_turn_id so the completed reply returns seamlessly instead of surfacing an error.
      let busyPollAttempts = 0;
      while (response.status === 409 && busyPollAttempts < 4) {
        const problem = await response.json().catch(() => ({})) as { code?: string; error?: string };
        if (problem.code !== "busy") {
          recoverableTransportError = false;
          throw Error(localizeServerError(problem, 409));
        }
        busyPollAttempts += 1;
        await new Promise((resolve) => setTimeout(resolve, 2500));
        if (!isCurrentCompanion(runId, companionId) || controller.signal.aborted) return;
        response = await fetch("/api/companion", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: requestPayload,
        });
      }
      if (!isCurrentCompanion(runId, companionId)) return;
      if (!response.ok || !response.body) {
        recoverableTransportError = response.status === 409 || response.status >= 500;
        const problem = await response.json().catch(() => ({})) as { code?: string; error?: string };
        throw Error(localizeServerError(problem, response.status));
      }
      const sid = response.headers.get("x-session-id");
      if (sid) {
        setSessionId(sid);
        sessionIdRef.current = sid;
        remember(sid);
      }
      // Persistence and output review complete before this stream arrives. Pop
      // each saved bubble with a natural typing pause instead of a typewriter.
      let mamo: MamoPresentation | undefined;
      const savedReply = await readSavedReply(response, chatCopy[requestLocale].networkError, undefined,
        event => { mamo = event; });
      if (!isCurrentCompanion(runId, companionId)) return;

      deliverSavedReply(savedReply, {
        mamo,
        sessionId: sid,
        userMessageId: response.headers.get("x-user-message-id") || undefined,
        replyId: response.headers.get("x-reply-message-id") || undefined,
      });
    } catch (error) {
      if (!isCurrentCompanion(runId, companionId)) return;
      if (controller.signal.aborted && inFlightTurnRef.current?.turnId !== turnId) {
        // Intentionally aborted by mid-reply user follow-up; do not surface error or restore stale input.
        return;
      }
      const isTimeoutOrStreamDrop =
        recoverableTransportError &&
        requestDispatched &&
        Boolean(requestPayload) &&
        ((error instanceof Error && error.name === "AbortError") ||
          (error instanceof Error && error.message === chatCopy[requestLocale].networkError) ||
          (error instanceof TypeError));
      if (isTimeoutOrStreamDrop) {
        setSlowReplyHint("recovering");
        const recovered = await recoverPersistedReply({
          fetchImpl: fetch,
          requestPayload,
          networkError: chatCopy[requestLocale].networkError,
          isCancelled: () => !isCurrentCompanion(runId, companionId),
        });
        if (recovered && isCurrentCompanion(runId, companionId)) {
          deliverSavedReply(recovered.reply, recovered);
          return;
        }
      }
      if (!isCurrentCompanion(runId, companionId)) return;
      setAmaraTyping(false);
      setMessages((current) => current.filter((message) => message.localId !== userKey && message.localId !== replyKey));
      // R3: Preserve the exact `\n\n` burst delimiter on restore so retrying keeps the same SHA-256 fingerprint & client_turn_id.
      setInput((current) => (current.trim() ? current : joinUserBurst(draft.parts)));
      if (activeDreamId) {
        setDreamContext((current) => current || { id: activeDreamId, title: null });
      }
      if (activeLetterId) {
        setLetterContext((current) => current || { id: activeLetterId, title: "" });
      }
      setSendError(error instanceof Error && error.name !== "AbortError"
        ? error.message
        : chatCopy[requestLocale].networkError);
    } finally {
      clearTimeout(timeout);
      clearTimeout(slowTimer);
      if (activeSendAbortRef.current === controller) activeSendAbortRef.current = null;
      if (inFlightTurnRef.current?.turnId === turnId) inFlightTurnRef.current = null;
      if (isCurrentCompanion(runId, companionId)) {
        sendingRef.current = false;
        setLoading(false);
        setSlowReplyHint("none");
        if (!revealRef.current) setAmaraTyping(false);
        if (draftBurstRef.current && !revealRef.current) {
          scheduleBurstFlushRef.current(false);
        }
      }
    }
  }, [clearBurstTimer, interruptPendingReveal, isCurrentCompanion, petState?.invite_turn_id, refreshPet]);

  const scheduleBurstFlush = useCallback((immediate = false) => {
    clearBurstTimer();
    const draft = draftBurstRef.current;
    if (!draft || sendingRef.current) return;

    const delay = nextUserBurstDelayMs(draft, {
      nowMs: Date.now(),
      immediate,
    });
    if (delay === 0) {
      void flushBurstRef.current();
      return;
    }

    const runId = initRunRef.current;
    const checkAndFlush = () => {
      burstTimerRef.current = null;
      if (runId !== initRunRef.current) return;
      const latestDraft = draftBurstRef.current;
      if (!latestDraft || sendingRef.current) return;
      const extraDelay = nextUserBurstDelayMs(latestDraft, {
        nowMs: Date.now(),
        hasDraftInput: inputRef.current.trim().length > 0,
      });
      if (extraDelay > 0) {
        burstTimerRef.current = setTimeout(checkAndFlush, extraDelay);
        return;
      }
      void flushBurstRef.current();
    };
    burstTimerRef.current = setTimeout(checkAndFlush, delay);
  }, [clearBurstTimer]);

  flushBurstRef.current = flushBurst;
  scheduleBurstFlushRef.current = scheduleBurstFlush;

  const sendMessage = useCallback((
    rawText: string,
    references?: SendReferences,
    options?: { immediate?: boolean },
  ) => {
    const text = rawText.trim();
    const companionId = companionRef.current?.id;
    const activeSessionId = sessionIdRef.current;
    if (!text || !companionId || !activeSessionId) return;

    // Cancel any in-flight proactive greeting so a stale opening line can never
    // arrive and append below the user's message or Amara's live reply.
    userSentInRunRef.current = true;
    if (activeGreetingAbortRef.current) {
      activeGreetingAbortRef.current.abort();
      activeGreetingAbortRef.current = null;
      setAmaraTyping(false);
    }

    latchSuggestions("send");
    followBottomRef.current = true;
    setSendError("");

    const activeDream: DreamContext | null = references
      ? references.dream_id
        ? dreamContext?.id === references.dream_id ? dreamContext : { id: references.dream_id, title: null }
        : null
      : dreamContext;
    const activeLetter: LetterContext | null = references
      ? references.letter_id
        ? letterContext?.id === references.letter_id ? letterContext : { id: references.letter_id, title: "" }
        : null
      : letterContext;
    if (activeDream && dreamContext?.id === activeDream.id) setDreamContext(null);
    if (activeLetter && letterContext?.id === activeLetter.id) setLetterContext(null);

    if (!references) setInput("");

    // Mid-reply interruption: if Amara is still generating, waiting in initial pause,
    // or revealing bubbles, abort/freeze the outdated reply cleanly and merge any
    // un-answered in-flight message with the user's new follow-up.
    const inFlight = inFlightTurnRef.current;
    const plan = planMidReplyInterruption({
      inFlightTurnId: inFlight?.turnId || null,
      inFlightUserText: inFlight?.userText || null,
      pendingRevealReplyId: revealRef.current?.turnId || revealRef.current?.localId || null,
      revealedBubbleCount: revealRef.current?.revealedCount ?? 0,
      totalRevealBubbles: revealRef.current?.bubbles.length ?? 0,
    });
    if (plan.abortInFlightRequest && inFlight) {
      inFlightTurnRef.current = null;
      supersededTurnIdRef.current = plan.supersedeTurnId;
      activeSendAbortRef.current?.abort();
      activeSendAbortRef.current = null;
      sendingRef.current = false;
      setLoading(false);
      setAmaraTyping(false);
      setSlowReplyHint("none");
      const staleReplyKey = `turn:${inFlight.turnId}:assistant`;
      setMessages((current) => current.filter((m) => m.localId !== staleReplyKey && m.localId !== inFlight.userKey));
      if (inFlight.userText && !draftBurstRef.current) {
        draftBurstRef.current = appendToUserBurst(null, {
          text: inFlight.userText,
          nowMs: inFlight.startedAt,
          nowIso: new Date(inFlight.startedAt).toISOString(),
          createLocalId: () => inFlight.userKey,
          references: inFlight.references,
        });
      }
    } else if (plan.cancelPendingReveal) {
      const discardedTurnId = interruptPendingReveal();
      if (discardedTurnId) {
        supersededTurnIdRef.current = discardedTurnId;
      }
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const isNewBurst = !draftBurstRef.current;
    const nextDraft = appendToUserBurst(draftBurstRef.current, {
      text,
      nowMs,
      nowIso,
      createLocalId: () => `burst:${crypto.randomUUID()}`,
      references: {
        dream_id: activeDream?.id || undefined,
        letter_id: activeLetter?.id || undefined,
        ephemeral: (references?.ephemeral ?? ephemeralMode) || undefined,
      },
    });
    if (!nextDraft) return;
    draftBurstRef.current = nextDraft;

    const mergedContent = joinUserBurst(nextDraft.parts);
    setMessages((current) => {
      if (isNewBurst || !current.some((message) => message.localId === nextDraft.localId)) {
        return [
          ...current,
          {
            localId: nextDraft.localId,
            role: "user",
            content: mergedContent,
            created_at: nextDraft.createdAt,
            animate: true,
          },
        ];
      }
      return current.map((message) => (
        message.localId === nextDraft.localId
          ? { ...message, content: mergedContent, animate: true }
          : message
      ));
    });

    if (!sendingRef.current) {
      scheduleBurstFlush(Boolean(options?.immediate));
    }
  }, [dreamContext, letterContext, ephemeralMode, interruptPendingReveal, latchSuggestions, scheduleBurstFlush]);

  function handleSend() {
    sendMessage(input);
  }

  const loadQuota = useCallback(async (): Promise<Quota | null> => {
    try {
      const r = await fetch("/api/companion/quota");
      if (!r.ok) return null;
      const data = await r.json() as Quota;
      setQuota(data);
      return data;
    } catch (error) {
      console.error("会员状态刷新失败:", error);
      return null;
    }
  }, []);

  const timelineEntries = buildChatTimeline(messages, { locale, timeZone });
  const shownSuggestions = visibleChatSuggestions({
    greetingPresent,
    latched: suggestionLatch.latched,
    messages,
    suggestions,
  });

  if (!session) {
    return (
      <div className="flex h-screen h-[100dvh] items-center justify-center overflow-hidden px-6" style={{ background: "#F8F5EF" }}>
        <div className="w-full max-w-[720px] text-center" style={{ color: "#282621" }}>
          <p className="mb-6 text-lg leading-relaxed" style={{ letterSpacing: 2 }}>{copy.loginRequired}</p>
          <Link href="/login" className="inline-flex min-h-11 items-center justify-center rounded-xl px-8 py-3 font-medium text-white transition duration-200 hover:-translate-y-px hover:bg-[#893F31] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A34F3D]/20 active:scale-[0.98] motion-reduce:transform-none" style={{ letterSpacing: 2, background: "#A34F3D" }}>{copy.login}</Link>
        </div>
      </div>
    );
  }

  if (initLoading) return <ChatLoading surprise={Boolean(petState && !petState.pet && !petState.declined)} />;

  return (
    <div className="relative flex h-screen h-[100dvh] min-w-0 flex-col overflow-hidden" style={{ background: "#F8F5EF" }}>
      <div className="pointer-events-none fixed inset-0 z-0" style={{ background: "radial-gradient(ellipse 60% 42% at 50% 100%, rgba(163,79,61,0.035) 0%, transparent 70%)" }} />

      {/* Header */}
      <header className="relative z-10 shrink-0 border-b border-[#DED7CC]/80 px-3 pb-2.5 pt-[max(10px,env(safe-area-inset-top))] sm:px-5 sm:pb-3 sm:pt-3" style={{ background: "rgba(248,245,239,0.82)", backdropFilter: "blur(20px) saturate(120%)", WebkitBackdropFilter: "blur(20px) saturate(120%)" }}>
        <div className="mx-auto grid w-full max-w-[720px] grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-1 sm:gap-3">
          <Link href="/app" aria-label={copy.back} className="flex h-11 w-11 items-center justify-center rounded-full text-2xl text-[#6E685F] no-underline transition duration-200 hover:-translate-y-px hover:bg-[#EEE9E1] hover:text-[#A34F3D] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A34F3D]/15 active:scale-[0.98] motion-reduce:transform-none">&lsaquo;</Link>
          <div className="flex min-w-0 items-center justify-center gap-2.5">
            <div className="relative h-9 w-9 shrink-0">
              <div className="h-9 w-9 rounded-full border border-[#D8C7B7]" style={{ background: "radial-gradient(circle at 35% 35%, #FFFDF8, #E7D6C7)", boxShadow: "0 3px 12px rgba(91,65,47,0.08)" }} />
              <div className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-[#F8F5EF] bg-[#6F8B5E] motion-reduce:!animate-none" style={{ boxShadow: "0 0 5px rgba(111,139,94,0.25)", animation: "statusPulse 3s ease-in-out infinite" }} />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-medium leading-tight" style={{ letterSpacing: 2.5, color: "#282621" }}>Amara</div>
              <div className="mt-1 truncate text-[11px] font-light leading-tight transition-colors" style={{ letterSpacing: 1, color: (loading || amaraTyping) ? "#A34F3D" : "#756F66" }}>
                {(loading || amaraTyping)
                  ? (slowReplyHint === "recovering"
                      ? copy.recoveringReply
                      : slowReplyHint === "slow"
                        ? copy.slowThinking
                        : copy.typing)
                  : copy.loverTagline}
              </div>
            </div>
          </div>
          <div className="flex items-center justify-end gap-0.5 sm:gap-2 [&_button]:min-h-11 [&_button]:min-w-11">
            <LocaleToggle />
            <button
              type="button"
              onClick={() => setShowMyDrawer(true)}
              aria-label={copy.myAccount}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#6E685F] transition duration-200 hover:-translate-y-px hover:bg-[#EEE9E1] hover:text-[#A34F3D] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A34F3D]/15 active:scale-[0.98] motion-reduce:transform-none"
            >
              <User className="h-5 w-5" />
            </button>
          </div>
        </div>
      </header>

      {/* 支付成功提示 */}
      {showPaySuccess && (
        <div className="relative z-10 px-4 py-2 text-center text-xs leading-relaxed" style={{ color: "#805A25", letterSpacing: 0.6, background: "#FFF1D6" }}>
          {copy.paymentSuccess}
        </div>
      )}

      {/* 消息列表 */}
      <div
        ref={scrollRef}
        onScroll={handleTimelineScroll}
        className="relative z-10 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 pb-8 pt-5 sm:px-6 sm:pt-7"
        style={{ overflowAnchor: "none" }}
      >
        <div className="mx-auto w-full max-w-[720px]">
          {hasMore && (
            <div className="mb-4 flex justify-center">
              <button
                type="button"
                onClick={() => void loadEarlier()}
                disabled={historyLoading}
                className="min-h-11 rounded-full border border-[#DED7CC] bg-[#FFFDF8]/70 px-5 text-xs text-[#6E685F] transition hover:bg-[#F1ECE4] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A34F3D]/15 disabled:cursor-wait disabled:opacity-60 motion-reduce:transform-none"
              >
                {historyLoading ? copy.loadingEarlier : copy.loadEarlier}
              </button>
            </div>
          )}
          {timelineEntries.map((entry, entryIndex) => {
            if (entry.type === "date") {
              return (
                <div key={entry.key} className="my-5 flex items-center gap-4 sm:my-6">
                  <span className="h-px flex-1 bg-[#DED7CC]/70" />
                  <span className="text-[11px] font-light" style={{ color: "#817A70", letterSpacing: 1.5 }}>{entry.label}</span>
                  <span className="h-px flex-1 bg-[#DED7CC]/70" />
                </div>
              );
            }

            const msg = entry.message;
            const isUser = msg.role === "user";
            const bubbles = splitChatReply(msg.content);
            const showTyping = !isUser && Boolean(msg.typing || bubbles.length === 0);
            const prevEntry = entryIndex > 0 ? timelineEntries[entryIndex - 1] : null;
            const afterDate = prevEntry?.type === "date";
            const topGapClass = entryIndex === 0 || afterDate
              ? ""
              : entry.showTime
                ? "mt-5"
                : entry.groupedWithPrevious
                  ? "mt-1.5"
                  : "mt-4";

            return (
              <div key={entry.key} className={topGapClass}>
                {entry.showTime && entry.timeLabel && (
                  <div className={`${afterDate ? "-mt-2 mb-3.5" : "mb-3"} flex justify-center`}>
                    <span className="rounded-full bg-[#EFEAE2]/85 px-2.5 py-0.5 text-[11px] tabular-nums text-[#8A8277]" style={{ letterSpacing: 0.4 }}>
                      {entry.timeLabel}
                    </span>
                  </div>
                )}
                <article className={`flex min-w-0 items-start gap-2.5 ${isUser ? "justify-end" : "justify-start"}`}>
                  {!isUser && (
                    entry.groupedWithPrevious ? (
                      <div aria-hidden="true" className="h-7 w-7 shrink-0" />
                    ) : (
                      <div
                        aria-hidden="true"
                        className="mt-0.5 h-7 w-7 shrink-0 rounded-full border border-[#D8C7B7]"
                        style={{ background: "radial-gradient(circle at 35% 35%, #FFFDF8, #E7D6C7)", boxShadow: "0 2px 8px rgba(91,65,47,0.06)" }}
                      />
                    )
                  )}
                  <div
                    className={`flex min-w-0 flex-col space-y-1.5 ${isUser ? "max-w-[84%] items-end sm:max-w-[520px]" : "max-w-[82%] items-start sm:max-w-[520px]"}`}
                    style={{ overflowWrap: "anywhere" }}
                  >
                    {bubbles.map((bubble, index) => (
                      <div
                        key={`${msg.localId}:bubble:${index}`}
                        data-chat-bubble={isUser ? "user" : "assistant"}
                        className={`w-fit max-w-full px-3.5 py-2.5 motion-reduce:!animate-none sm:px-4 ${bubbleCornerClass(isUser, index, bubbles.length)} ${
                          isUser
                            ? "bg-[#EAE2D7] text-[#2F2B25]"
                            : "border border-[#E5DDD1] bg-[#FFFDF8] text-[#302C26] shadow-[0_1px_2px_rgba(91,65,47,0.04)]"
                        }`}
                        style={{
                          animation: msg.animate ? "bubblePop 0.22s cubic-bezier(0.22, 1, 0.36, 1)" : "none",
                        }}
                      >
                        <p className="whitespace-pre-wrap break-words text-[15px] leading-[1.68]" style={{ letterSpacing: 0.12 }}>
                          {bubble}
                        </p>
                      </div>
                    ))}
                    {!isUser && !showTyping && msg.mamo && companion && (
                      msg.mamo.effect === "invite"
                        ? <AdoptionCard companionId={companion.id} turnId={msg.mamo.turnId}
                            active={!ephemeralMode && entryIndex === timelineEntries.length - 1} />
                        : petState?.pet && (
                          <Link href="/pet" aria-label={locale === "zh" ? "打开宠物" : "Open Pet"}
                            className="block w-fit rounded-xl focus-visible:ring-2 focus-visible:ring-brand">
                            <Mamo pose={msg.mamo.effect} className="w-[76px] text-brand" />
                          </Link>
                        )
                    )}
                    {showTyping && (
                      <div
                        className="flex h-10 w-fit items-center gap-1.5 rounded-[18px] rounded-bl-[5px] border border-[#E5DDD1] bg-[#FFFDF8] px-4 shadow-[0_1px_2px_rgba(91,65,47,0.04)] motion-reduce:!animate-none"
                        role="status"
                        data-typing-indicator="true"
                        aria-label={locale === "zh" ? "Amara 正在输入" : "Amara is typing"}
                        style={{ animation: "bubblePop 0.2s cubic-bezier(0.22, 1, 0.36, 1)" }}
                      >
                        {[0, 1, 2].map((dot) => (
                          <span
                            key={dot}
                            className="h-1.5 w-1.5 rounded-full bg-[#B87964] opacity-55 animate-pulse motion-reduce:!animate-none"
                            style={{ animationDelay: `${dot * 0.24}s`, animationDuration: "1.4s" }}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </article>
              </div>
            );
          })}
        </div>
      </div>

      {sendError && <p role="alert" className="relative z-10 mx-auto w-full max-w-[720px] px-5 py-2 text-center text-sm leading-relaxed text-red-800">{sendError}</p>}
      {/* 输入框 */}
      <div className="relative z-10 shrink-0 border-t border-[#DED7CC]/70 px-3 pb-[max(14px,env(safe-area-inset-bottom))] pt-3 sm:px-6 sm:pb-[max(18px,env(safe-area-inset-bottom))] sm:pt-4" style={{ background: "rgba(241,236,228,0.88)", backdropFilter: "blur(18px)", WebkitBackdropFilter: "blur(18px)" }}>
        <div className="pointer-events-none absolute -top-5 left-0 right-0 h-5" style={{ background: "linear-gradient(180deg, transparent, rgba(241,236,228,0.88))" }} />
        {shownSuggestions.length > 0 && (
          <div className="mx-auto mb-3 flex w-full max-w-[720px] flex-wrap gap-2" role="group" aria-label={copy.suggestionsLabel}>
            {shownSuggestions.map((suggestion, index) => (
              <button
                key={suggestion.id}
                type="button"
                disabled={!sessionId}
                onClick={() => sendMessage(suggestion.text, {
                  dream_id: suggestion.dream_id,
                  letter_id: suggestion.letter_id,
                }, { immediate: true })}
                className="min-h-11 max-w-full rounded-full border px-4 py-2 text-left text-[13px] leading-5 text-[#5F5951] transition hover:border-[#C9B7A8] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A34F3D]/15 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transform-none"
                style={{
                  background: ["#F3E9E1", "#E9EEE7", "#ECEAF3"][index % 3],
                  borderColor: ["#E5D6CA", "#D5DFD2", "#DCD7E8"][index % 3],
                }}
              >
                {suggestion.text}
              </button>
            ))}
          </div>
        )}
        {dreamContext && (
          <div className="mx-auto mb-2.5 flex w-full max-w-[720px] items-center justify-between gap-3 rounded-xl border border-[#d9c3b3] bg-[#faf2e8] px-3.5 py-2 text-xs text-[#6f483b]">
            <span className="flex min-w-0 items-center gap-2">
              <MoonStar className="h-3.5 w-3.5 shrink-0 text-[#a34f3d]" aria-hidden="true" />
              <span className="truncate font-medium">
                {copy.dreamBadge} · {dreamContext.title || (locale === "zh" ? "无题梦境" : "Untitled Dream")}
              </span>
            </span>
            <button
              type="button"
              onClick={() => setDreamContext(null)}
              aria-label={copy.cancel}
              className="shrink-0 rounded-full p-1 text-[#8a6a5c] hover:bg-[#efe2d4] hover:text-[#5c362a]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        {letterContext && (
          <div className="mx-auto mb-2.5 flex w-full max-w-[720px] items-center justify-between gap-3 rounded-xl border border-[#d9c3b3] bg-[#fffaf1] px-3.5 py-2 text-xs text-[#6f483b]">
            <span className="flex min-w-0 items-center gap-2">
              <Mail className="h-3.5 w-3.5 shrink-0 text-[#a34f3d]" aria-hidden="true" />
              <span className="truncate font-medium">
                {copy.letterBadge} · {letterContext.title || (locale === "zh" ? "那封信" : "Your letter")}
              </span>
            </span>
            <button
              type="button"
              onClick={() => setLetterContext(null)}
              aria-label={copy.cancel}
              className="shrink-0 rounded-full p-1 text-[#8a6a5c] hover:bg-[#efe2d4] hover:text-[#5c362a]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        {ephemeralMode && (
          <div className="mx-auto mb-2.5 flex w-full max-w-[720px] items-center justify-between gap-3 rounded-xl border border-[#d6d0c6] bg-[#f4efe7] px-3.5 py-2 text-xs text-[#5d574f]">
            <span className="flex min-w-0 items-center gap-2">
              <EyeOff className="h-3.5 w-3.5 shrink-0 text-[#7d7367]" aria-hidden="true" />
              <span className="truncate">{copy.ephemeralBanner}</span>
            </span>
            <button
              type="button"
              onClick={() => setEphemeralMode(false)}
              className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium text-[#7d7367] hover:bg-[#e7e0d5] hover:text-[#3e3a34]"
            >
              {copy.ephemeralTurnOff}
            </button>
          </div>
        )}
        <div className="mx-auto flex w-full max-w-[720px] items-center rounded-[22px] border border-[#D8CFC2] bg-[#FFFDF8] shadow-[0_4px_20px_rgba(91,65,47,0.05)] transition duration-200 focus-within:border-[#B87964] focus-within:ring-4 focus-within:ring-[#A34F3D]/10">
          <button
            type="button"
            onClick={() => setEphemeralMode((current) => !current)}
            aria-pressed={ephemeralMode}
            aria-label={copy.ephemeralToggle}
            title={copy.ephemeralToggle}
            className={`ml-1.5 flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A34F3D]/15 ${
              ephemeralMode
                ? "bg-[#ebe4d9] font-medium text-[#5a5045]"
                : "text-[#8e857a] hover:bg-[#f4efe7] hover:text-[#5d554b]"
            }`}
          >
            <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{copy.ephemeralToggle}</span>
          </button>
          <input
            value={input}
            onChange={(event) => { latchSuggestions("input"); setInput(event.target.value); }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                handleSend();
              }
            }}
            placeholder={copy.inputPlaceholders[placeholderIndex % copy.inputPlaceholders.length]}
            className="h-12 min-w-0 flex-1 rounded-l-[22px] bg-transparent px-4 text-base font-light leading-6 text-[#282621] outline-none placeholder:text-[#91887D] sm:px-5"
          />
          <button
            type="button"
            onClick={handleSend}
            disabled={!input.trim() || !companion || !sessionId}
            aria-label={copy.send}
            className="mr-1 flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[#A34F3D] bg-[#A34F3D] text-[#FFFDF8] transition duration-200 hover:-translate-y-px hover:bg-[#893F31] hover:shadow-[0_5px_16px_rgba(163,79,61,0.18)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A34F3D]/20 active:scale-[0.98] disabled:cursor-not-allowed disabled:hover:translate-y-0 disabled:hover:bg-[#A34F3D] disabled:hover:shadow-none disabled:active:scale-100 motion-reduce:transform-none"
            style={{ opacity: !input.trim() || !companion || !sessionId ? 0.4 : 1 }}
          >
            <Send className="h-[18px] w-[18px]" />
          </button>
        </div>
        <p className="mx-auto mt-2 w-full max-w-[720px] text-center text-[11px] font-light opacity-75" style={{ color: "#817A70", letterSpacing: 0.3, lineHeight: 1.5 }}>
          {copy.aiDisclosure}
        </p>
      </div>

      {/* 付费墙 */}
      {showPaywall && <Paywall onClose={() => { setShowPaywall(false); loadQuota(); }} />}

      {/* "我的" 抽屉 */}
      {showMyDrawer && (
        <MyDrawer
          quota={quota}
          companion={companion}
          onNicknameSaved={(nick) => setCompanion((prev) => (prev ? { ...prev, user_nickname: nick } : prev))}
          onClose={() => setShowMyDrawer(false)}
          onShowPaywall={() => { setShowMyDrawer(false); setShowPaywall(true); }}
        />
      )}
    </div>
  );
}

/* ── "我的" 抽屉 ── */
function MyDrawer({ quota, companion, onNicknameSaved, onClose, onShowPaywall }: {
  quota: Quota | null;
  companion: Companion | null;
  onNicknameSaved: (nick: string) => void;
  onClose: () => void;
  onShowPaywall: () => void;
}) {
  const { supabaseClient } = useSessionContext();
  const { locale } = useLocale();
  const copy = chatCopy[locale];
  const accent = "#A34F3D";
  const accentRgb = "163, 79, 61";
  const [editingNick, setEditingNick] = useState(false);
  const [nickInput, setNickInput] = useState("");
  const [savingNick, setSavingNick] = useState(false);
  const [nickError, setNickError] = useState("");

  const startEditNick = () => {
    setNickInput(companion?.user_nickname || "");
    setNickError("");
    setEditingNick(true);
  };

  const saveNick = async () => {
    const nick = nickInput.trim();
    if (!companion || savingNick) return;
    if (nick.length < 1 || nick.length > 12) {
      setNickError(copy.nicknameLength);
      return;
    }
    setSavingNick(true);
    setNickError("");
    try {
      const res = await fetch("/api/companion/manage", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companion_id: companion.id, user_nickname: nick }),
      });
      if (!res.ok) throw new Error();
      onNicknameSaved(nick);
      setEditingNick(false);
    } catch {
      setNickError(copy.saveFailed);
    } finally {
      setSavingNick(false);
    }
  };

  const handleLogout = async () => {
    // 清理 amara_* sessionStorage：pending 重试身份和引用都属于用户作用域数据，
    // 换号登录后不能残留，也不靠后端校验代替本地清理。
    try {
      const keys = Object.keys(sessionStorage).filter((k) => k.startsWith("amara_"));
      keys.forEach((k) => sessionStorage.removeItem(k));
    } catch { /* ignore */ }
    await supabaseClient.auth.signOut();
    // 跳 /?logged_out=1：首页 useEffect 检测到此 query 直接 return，跳过自动跳 /chat 逻辑。
    // 不赌 onAuthStateChange 异步清 session 的窗口期，用显式标志一刀切死弹回链路。
    window.location.href = "/?logged_out=1";
  };

  const membershipLabel = () => {
    if (!quota) return copy.memberLoading;
    if (!quota.isMember) return copy.free;
    const typeMap: Record<string, string> = copy.planNames;
    const typeName = typeMap[quota.membershipType || ""] || quota.membershipType || copy.active;
    if (quota.expiresAt) {
      const date = formatDate(quota.expiresAt, false, locale, true);
      return `${typeName} · ${fillCopy(copy.until, { date })}`;
    }
    return typeName;
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end" style={{ background: "rgba(40,38,33,0.25)", backdropFilter: "blur(4px)" }} onClick={onClose} role="dialog" aria-modal="true" aria-label={copy.myAccount}>
      <div
        className="flex h-full w-80 max-w-[85vw] flex-col overflow-y-auto overflow-x-hidden motion-reduce:!animate-none"
        style={{ background: "#F8F5EF", borderLeft: "1px solid #DED7CC", animation: "drawerIn 0.3s cubic-bezier(0.22, 1, 0.36, 1)" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-5" style={{ borderBottom: "1px solid #DED7CC" }}>
          <div className="text-sm font-normal" style={{ letterSpacing: 3, color: "#282621" }}>{copy.myAccount}</div>
          <button type="button" onClick={onClose} aria-label={copy.closeAccount} className="flex h-11 w-11 items-center justify-center rounded-full text-[#6E685F] transition duration-200 hover:bg-[#F1ECE4] hover:text-[#A34F3D] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A34F3D]/15 active:scale-[0.98] motion-reduce:transform-none">
            <X style={{ width: 18, height: 18 }} />
          </button>
        </div>

        {/* 会员状态卡片 */}
        <div className="m-4 rounded-2xl p-4" style={{ background: "#FFFDF8", border: "1px solid #E0D7CB" }}>
          <div className="mb-3 flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full" style={{ background: `rgba(${accentRgb}, 0.10)`, border: `1px solid rgba(${accentRgb}, 0.22)` }}>
              <Crown style={{ width: 18, height: 18, color: accent }} />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-medium" style={{ color: "#282621" }}>{copy.membership}</div>
              <div className="mt-0.5 text-xs" style={{ color: quota?.isMember ? accent : "#756F66" }}>
                {membershipLabel()}
              </div>
            </div>
          </div>
          <Link
            href="/memories"
            onClick={onClose}
            className="flex min-h-11 w-full items-center justify-between rounded-xl px-4 py-3 text-left text-sm text-[#49453E] transition hover:bg-[#F1ECE4] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A34F3D]/10 active:scale-[0.98] motion-reduce:transform-none"
            style={{ letterSpacing: 1 }}
          >
            {locale === "zh" ? "长期记忆管理" : "Long-term Memories"}
            <ChevronRight style={{ width: 16, height: 16, opacity: 0.55 }} />
          </Link>
          {!quota?.isMember && (
            <>
              <p className="mb-3 text-xs leading-5 text-[#756F66]">{copy.freePlanNote}</p>
              <button
                type="button"
                onClick={onShowPaywall}
                className="min-h-11 w-full rounded-xl px-4 py-2.5 text-sm font-medium text-white transition duration-200 hover:-translate-y-px hover:bg-[#893F31] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A34F3D]/20 active:scale-[0.98] motion-reduce:transform-none"
                style={{ background: accent, letterSpacing: 1 }}
              >
                {copy.loverMemberCta}
              </button>
            </>
          )}
        </div>

        {/* 昵称卡片 */}
        <div className="mx-4 mb-4 rounded-2xl p-4" style={{ background: "#FFFDF8", border: "1px solid #E0D7CB" }}>
          <div className="mb-2 text-xs" style={{ letterSpacing: 2, color: "#817A70" }}>{copy.nicknameLabel}</div>
          {editingNick ? (
            <div>
              <div className="flex flex-wrap gap-2">
                <input
                  value={nickInput}
                  onChange={(e) => setNickInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") saveNick(); }}
                  maxLength={12}
                  autoFocus
                  placeholder={copy.nicknamePlaceholder}
                  className="h-11 w-full min-w-0 flex-1 rounded-xl border border-[#D8CFC2] bg-[#F8F5EF] px-3 text-base font-light text-[#282621] outline-none transition focus:border-[#B87964] focus:ring-4 focus:ring-[#A34F3D]/10 placeholder:text-[#91887D]"
                />
                <button
                  type="button"
                  onClick={saveNick}
                  disabled={savingNick}
                  className="min-h-11 flex-1 rounded-xl px-4 text-sm text-white transition hover:bg-[#893F31] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A34F3D]/20 active:scale-[0.98] disabled:cursor-wait motion-reduce:transform-none"
                  style={{ background: accent, opacity: savingNick ? 0.6 : 1, letterSpacing: 1 }}
                >
                  {savingNick ? "..." : copy.save}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingNick(false)}
                  className="min-h-11 flex-1 rounded-xl border border-[#D8CFC2] px-3 text-sm text-[#6E685F] transition hover:bg-[#F1ECE4] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A34F3D]/10 active:scale-[0.98] motion-reduce:transform-none"
                >
                  {copy.cancel}
                </button>
              </div>
              {nickError && <div className="mt-2 text-xs" style={{ color: "#A34F3D" }}>{nickError}</div>}
            </div>
          ) : (
            <button type="button" onClick={startEditNick} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg text-left focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A34F3D]/10">
              <span className="min-w-0 break-words text-sm font-light" style={{ letterSpacing: 1, color: "#37332D" }}>
                {companion?.user_nickname || copy.notSet}
              </span>
              <span className="shrink-0 text-xs" style={{ color: accent, letterSpacing: 1 }}>{copy.edit}</span>
            </button>
          )}
        </div>

        {/* 菜单项 */}
        <div className="space-y-1 px-4 pb-[max(16px,env(safe-area-inset-bottom))]">
          <Link
            href="/memories"
            onClick={onClose}
            className="flex min-h-11 w-full items-center justify-between rounded-xl px-4 py-3 text-left text-sm text-[#49453E] transition hover:bg-[#F1ECE4] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A34F3D]/10 active:scale-[0.98] motion-reduce:transform-none"
            style={{ letterSpacing: 1 }}
          >
            {locale === "zh" ? "长期记忆管理" : "Long-term Memories"}
            <ChevronRight style={{ width: 16, height: 16, opacity: 0.55 }} />
          </Link>
          {!quota?.isMember && (
            <button type="button" onClick={onShowPaywall} className="flex min-h-11 w-full items-center justify-between rounded-xl px-4 py-3 text-left text-sm text-[#49453E] transition hover:bg-[#F1ECE4] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A34F3D]/10 active:scale-[0.98] motion-reduce:transform-none" style={{ letterSpacing: 1 }}>
              {copy.viewPlans}
              <ChevronRight style={{ width: 16, height: 16, opacity: 0.55 }} />
            </button>
          )}
          <button
            type="button"
            onClick={handleLogout}
            className="flex min-h-11 w-full items-center gap-3 rounded-xl px-4 py-3 text-left text-sm text-[#5F5951] transition hover:bg-[#F1ECE4] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A34F3D]/10 active:scale-[0.98] motion-reduce:transform-none"
            style={{ letterSpacing: 1 }}
          >
            <LogOut style={{ width: 16, height: 16 }} />
            {copy.logout}
          </button>
        </div>

      </div>
    </div>
  );
}

/* ── 付费墙 ── */
function Paywall({ onClose }: { onClose: () => void }) {
  const { locale } = useLocale();
  const copy = chatCopy[locale];
  const [plans, setPlans] = useState<Plan[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [loadingPlans, setLoadingPlans] = useState(true);
  const [isPaying, setIsPaying] = useState(false);
  const [paymentError, setPaymentError] = useState("");
  const accent = "#A34F3D";
  const accentRgb = "163, 79, 61";
  const planNames: Record<string, string> = copy.planNames;
  const planPeriods: Record<string, string> = locale === "en"
    ? { plus_trial: "/ one week", plus_monthly: "/ month", plus_yearly: "/ year" }
    : { plus_trial: "/ 一周", plus_monthly: "/ 月", plus_yearly: "/ 年" };

  useEffect(() => {
    fetch("/api/pricing", { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        const available = ((data.plans || []) as Plan[]).filter((plan) => plan.tier === "plus" && plan.available);
        setPlans(available);
        if (available.length > 0) {
          const popular = available.find((plan) => plan.id === "plus_monthly");
          setSelected((popular || available[0]).id);
        }
      })
      .catch(() => {})
      .finally(() => setLoadingPlans(false));
  }, []);

  const selectedPlan = plans.find((p) => p.id === selected);
  const handleCheckout = async () => {
    if (!selectedPlan || isPaying) return;
    setIsPaying(true);
    setPaymentError("");
    void trackProductEvent("checkout_started", { locale, details: { planId: selectedPlan.id } });
    try {
      await openWaffoCheckout(selectedPlan.id, locale);
    } catch (error) {
      void trackProductEvent("checkout_failed", { locale, details: { planId: selectedPlan.id, reason: "checkout_request_failed" } });
      setPaymentError(error instanceof Error ? error.message : copy.paymentError);
      setIsPaying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto overflow-x-hidden p-3 sm:p-4" style={{ background: "rgba(40,38,33,0.35)", backdropFilter: "blur(12px)" }} onClick={onClose} role="dialog" aria-modal="true" aria-label={copy.paywallLoverTitle}>
      <div className="relative max-h-[90dvh] w-full max-w-md overflow-y-auto overflow-x-hidden rounded-3xl p-5 motion-reduce:!animate-none sm:p-7" style={{ background: "#FFFDF8", border: "1px solid #E0D7CB", boxShadow: "0 24px 80px rgba(40,38,33,0.16)", animation: "paywallIn 0.3s cubic-bezier(0.22, 1, 0.36, 1)" }} onClick={(e) => e.stopPropagation()}>
        <button type="button" onClick={onClose} aria-label={copy.cancel} className="absolute right-3 top-3 flex min-h-11 min-w-11 items-center justify-center rounded-full text-lg text-[#756F66] transition hover:bg-[#F1ECE4] hover:text-[#A34F3D] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A34F3D]/15 active:scale-[0.98] motion-reduce:transform-none">&times;</button>

        <div className="mb-6 text-center">
          <div className="mx-auto mb-4 flex h-10 w-10 items-center justify-center rounded-full" style={{ background: `rgba(${accentRgb}, 0.1)`, border: `1px solid rgba(${accentRgb}, 0.22)`, color: accent }}>
            <span className="text-lg">{"\u2665"}</span>
          </div>
          <h3 className="px-6 text-lg font-medium leading-relaxed" style={{ color: "#282621" }}>
            {copy.paywallLoverTitle}
          </h3>
          <p className="mt-3 whitespace-pre-line break-words text-sm leading-relaxed" style={{ color: "#6E685F" }}>
            {copy.paywallLoverBody}
          </p>
        </div>

        {loadingPlans ? (
          <div className="flex justify-center gap-2 py-8" role="status" aria-label={copy.memberLoading}>
            {[0, 1, 2].map((dot) => (
              <span key={dot} className="h-2 w-2 rounded-full bg-[#B87964] opacity-40 animate-pulse motion-reduce:!animate-none" style={{ animationDelay: `${dot * 0.24}s`, animationDuration: "1.8s" }} />
            ))}
          </div>
        ) : (
          <>
            <div className="mb-5 space-y-2">
              {plans.map((p) => (
                <button type="button" key={p.id} onClick={() => setSelected(p.id)} className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-3 text-left transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A34F3D]/15 active:scale-[0.98] motion-reduce:transform-none" style={{
                  border: selected === p.id ? `1px solid rgba(${accentRgb}, 0.4)` : "1px solid #DED7CC",
                  background: selected === p.id ? `rgba(${accentRgb}, 0.08)` : "#F8F5EF",
                }}>
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="break-words text-sm font-medium" style={{ color: "#282621" }}>{planNames[p.id] || p.name}</span>
                    {p.popular && <span className="rounded-full px-1.5 py-0.5 text-xs" style={{ background: accent, color: "#FFFDF8" }}>{copy.recommended}</span>}
                  </div>
                  <span className="text-sm font-semibold" style={{ color: "#282621" }}>
                    {formatUsd(p.price)}<span className="text-xs font-normal" style={{ color: "#756F66" }}>{planPeriods[p.id] || p.period}</span>
                    {p.regularPrice && <span className="ml-2 text-xs font-normal line-through" style={{ color: "#817A70" }}>{formatUsd(p.regularPrice)}</span>}
                  </span>
                  {p.offer === "new_user_plus_trial" && <span className="w-full text-xs leading-relaxed" style={{ color: accent }}>{copy.newUserOffer}</span>}
                </button>
              ))}
            </div>

            {selectedPlan ? (
              <div>
                <button
                  type="button"
                  onClick={() => void handleCheckout()}
                  disabled={isPaying}
                  className="flex min-h-12 w-full items-center justify-center rounded-2xl px-4 py-3 text-center text-sm font-semibold text-white transition duration-200 hover:-translate-y-px hover:bg-[#893F31] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A34F3D]/20 active:scale-[0.98] disabled:cursor-wait disabled:opacity-60 disabled:hover:translate-y-0 motion-reduce:transform-none"
                  style={{ background: accent, letterSpacing: 1 }}
                >
                  {isPaying ? "…" : fillCopy(copy.emailPurchase, { price: formatUsd(selectedPlan.price) })}
                </button>
                {paymentError && <p className="mt-3 text-center text-xs leading-relaxed" style={{ color: accent }} role="alert">{paymentError}</p>}
                <p className="mt-3 break-words text-center text-xs leading-relaxed" style={{ color: "#817A70" }}>
                  {copy.paymentNote}
                  <br /><a href={`mailto:${SUPPORT_EMAIL}`} className="inline-flex min-h-11 items-center justify-center underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A34F3D]/30">{copy.support}</a>
                </p>
                <Link href="/cancellation" className="mt-1 flex min-h-11 items-center justify-center rounded-lg text-xs font-medium underline underline-offset-4 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A34F3D]/15" style={{ color: accent }}>
                  {copy.cancelMembership}
                </Link>
              </div>
            ) : (
              <button type="button" onClick={() => setSelected(plans[0]?.id || "")} className="min-h-11 w-full rounded-xl px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#893F31] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A34F3D]/20 active:scale-[0.98] motion-reduce:transform-none" style={{ background: accent }}>
                {copy.choosePlan}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function ChatLoading({ surprise = false }: { surprise?: boolean }) {
  const { locale } = useLocale();
  return (
    <div className="relative flex h-screen h-[100dvh] min-w-0 flex-col overflow-hidden" style={{ background: "#F8F5EF" }} aria-busy="true">
      {surprise && <MamoEasterEgg variant="peek" />}
      <p className="sr-only" role="status">{chatCopy[locale].approaching}</p>
      <div className="flex h-full min-h-0 flex-col animate-pulse motion-reduce:!animate-none" aria-hidden="true">
        <header className="shrink-0 border-b border-[#DED7CC]/80 px-3 pb-3 pt-[max(10px,env(safe-area-inset-top))] sm:px-5 sm:pt-3" style={{ background: "rgba(248,245,239,0.82)", backdropFilter: "blur(20px)", WebkitBackdropFilter: "blur(20px)" }}>
          <div className="mx-auto grid w-full max-w-[720px] grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-1 sm:gap-3">
            <div className="h-11 w-11 rounded-full bg-[#ECE8E1]" />
            <div className="flex items-center justify-center gap-2.5">
              <div className="h-9 w-9 rounded-full bg-[#E4DED5]" />
              <div className="space-y-2">
                <div className="h-3 w-16 rounded-full bg-[#E4DED5]" />
                <div className="h-2 w-10 rounded-full bg-[#ECE8E1]" />
              </div>
            </div>
            <div className="flex gap-1 sm:gap-2">
              <div className="h-11 w-11 rounded-full bg-[#ECE8E1]" />
              <div className="h-11 w-11 rounded-full bg-[#ECE8E1]" />
            </div>
          </div>
          <div className="mx-auto mt-2 h-8 w-48 max-w-full rounded-full bg-[#ECE8E1]" />
        </header>

        <main className="flex-1 overflow-hidden px-4 pb-8 pt-7 sm:px-6">
          <div className="mx-auto w-full max-w-[720px]">
            <div className="mx-auto mb-9 h-2.5 w-12 rounded-full bg-[#E4DED5]" />
            <div className="space-y-9">
              <div>
                <div className="mb-3 h-2.5 w-20 rounded-full bg-[#E4DED5]" />
                <div className="space-y-3">
                  <div className="h-3.5 w-[88%] rounded-full bg-[#E4DED5]" />
                  <div className="h-3.5 w-[72%] rounded-full bg-[#E4DED5]" />
                  <div className="h-3.5 w-[46%] rounded-full bg-[#E4DED5]" />
                </div>
              </div>
              <div className="flex flex-col items-end">
                <div className="mb-3 h-2.5 w-16 rounded-full bg-[#E4DED5]" />
                <div className="h-24 w-[78%] max-w-[560px] rounded-[14px] bg-[#ECE8E1]" />
              </div>
              <div>
                <div className="mb-3 h-2.5 w-20 rounded-full bg-[#E4DED5]" />
                <div className="space-y-3">
                  <div className="h-3.5 w-[82%] rounded-full bg-[#E4DED5]" />
                  <div className="h-3.5 w-[58%] rounded-full bg-[#E4DED5]" />
                </div>
              </div>
            </div>
            <p className="mt-10 text-center text-xs font-light" style={{ color: "#817A70", letterSpacing: 1 }}>{chatCopy[locale].approaching}</p>
          </div>
        </main>

        <div className="shrink-0 border-t border-[#DED7CC]/70 px-3 pb-[max(14px,env(safe-area-inset-bottom))] pt-3 sm:px-6 sm:pb-[max(18px,env(safe-area-inset-bottom))] sm:pt-4" style={{ background: "rgba(241,236,228,0.88)" }}>
          <div className="mx-auto flex h-14 w-full max-w-[720px] items-center rounded-[22px] border border-[#DED7CC] bg-[#FFFDF8] px-4">
            <div className="h-3.5 flex-1 rounded-full bg-[#ECE8E1]" />
            <div className="ml-5 h-11 w-11 shrink-0 rounded-full bg-[#E4DED5]" />
          </div>
          <div className="mx-auto mt-3 h-2 w-56 max-w-[80%] rounded-full bg-[#E4DED5]" />
        </div>
      </div>
    </div>
  );
}

export default function ChatPage() {
  return (
    <Suspense fallback={<ChatLoading />}>
      <ChatInner />
    </Suspense>
  );
}
