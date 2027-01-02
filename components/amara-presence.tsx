"use client";

import { useCallback, useEffect, useRef } from "react";
import { mountAmaraMotion, type AmaraMotionHandle, type AmaraMotionTheme } from "@/lib/amara-motion";

export type AmaraPresenceMode = "idle" | "listening" | "thinking" | "ephemeral";

export interface AmaraPresenceProps {
  mode?: AmaraPresenceMode;
  /** 0..1 progress while the user is composing text, guiding subtle gaze follow. */
  listenProgress?: number;
  /** Monotonic counter incremented when a reply arrives with a parenthetical micro-cue. */
  cueBeat?: number;
  size?: number;
  theme?: AmaraMotionTheme;
  autoplay?: boolean;
  interactive?: boolean;
  decorative?: boolean;
  ariaLabel?: string;
  className?: string;
}

/**
 * Living non-anthropomorphic presence symbol for Amavey.
 * Expresses listening, thinking, private-mode restraint, and fleeting cue micro-reactions
 * purely through gaze focus, subtle 1°–3° head tilt, and natural idle blinks—leaving ample
 * negative space for the user's own projection without freezing her into a 2D anime portrait.
 */
export function AmaraPresence({
  mode = "idle",
  listenProgress = 0.5,
  cueBeat = 0,
  size = 32,
  theme,
  autoplay = false,
  interactive = true,
  decorative = false,
  ariaLabel = "Amavey",
  className = "",
}: AmaraPresenceProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<AmaraMotionHandle | null>(null);
  const modeRef = useRef<AmaraPresenceMode>(mode);
  const progressRef = useRef<number>(listenProgress);
  const transientTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevCueBeatRef = useRef<number>(cueBeat);

  modeRef.current = mode;
  progressRef.current = listenProgress;

  const resolvedTheme: AmaraMotionTheme = theme ?? (mode === "ephemeral" ? "incognito" : "day");

  const applyRestingMode = useCallback((targetMode: AmaraPresenceMode, progress: number) => {
    const handle = handleRef.current;
    if (!handle) return;
    if (targetMode === "listening") {
      handle.setState("listening", progress);
    } else if (targetMode === "thinking") {
      handle.setState("thinking", 0.5);
    } else if (targetMode === "ephemeral") {
      handle.setState("ephemeral", 0.5);
    } else {
      handle.setState("idle", 0.5);
    }
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const instance = mountAmaraMotion(host, {
      theme: resolvedTheme,
      autoplay,
      symbolOnly: true,
    });
    handleRef.current = instance;
    if (!autoplay) {
      applyRestingMode(modeRef.current, progressRef.current);
    }
    return () => {
      if (transientTimerRef.current) {
        clearTimeout(transientTimerRef.current);
        transientTimerRef.current = null;
      }
      instance.destroy();
      handleRef.current = null;
    };
    // Mount once; theme & state updates run smoothly via imperative handle below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoplay, applyRestingMode]);

  useEffect(() => {
    handleRef.current?.color(resolvedTheme);
  }, [resolvedTheme]);

  useEffect(() => {
    if (transientTimerRef.current) {
      clearTimeout(transientTimerRef.current);
      transientTimerRef.current = null;
    }
    applyRestingMode(mode, listenProgress);
  }, [mode, listenProgress, applyRestingMode]);

  // Fleeting knowing glance whenever a new reply cue lands.
  useEffect(() => {
    if (cueBeat === prevCueBeatRef.current) return;
    prevCueBeatRef.current = cueBeat;
    const handle = handleRef.current;
    if (!handle || cueBeat <= 0) return;
    if (transientTimerRef.current) clearTimeout(transientTimerRef.current);
    handle.setState("cue", 0.5, 190);
    transientTimerRef.current = setTimeout(() => {
      transientTimerRef.current = null;
      applyRestingMode(modeRef.current, progressRef.current);
    }, 460);
  }, [cueBeat, applyRestingMode]);

  // Occasional natural blink during calm idle presence (paused when tab is hidden or reduced motion is preferred).
  useEffect(() => {
    if (mode !== "idle") return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (media.matches) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let reopenTimer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const scheduleNextBlink = () => {
      if (cancelled) return;
      const delayMs = 7600 + Math.floor(Math.random() * 5200);
      timer = setTimeout(() => {
        if (cancelled || document.hidden || media.matches || modeRef.current !== "idle" || transientTimerRef.current) {
          scheduleNextBlink();
          return;
        }
        handleRef.current?.setState("blink", 0.5, 115);
        reopenTimer = setTimeout(() => {
          if (!cancelled && modeRef.current === "idle" && !transientTimerRef.current) {
            handleRef.current?.setState("idle", 0.5, 150);
          }
          scheduleNextBlink();
        }, 145);
      }, delayMs);
    };

    scheduleNextBlink();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (reopenTimer) clearTimeout(reopenTimer);
    };
  }, [mode]);

  const handleTap = () => {
    if (!interactive) return;
    const handle = handleRef.current;
    if (!handle) return;
    if (transientTimerRef.current) clearTimeout(transientTimerRef.current);
    handle.setState("hello", 0.5, 210);
    transientTimerRef.current = setTimeout(() => {
      transientTimerRef.current = null;
      applyRestingMode(modeRef.current, progressRef.current);
    }, 620);
  };

  const haloColor = resolvedTheme === "incognito" ? "rgba(92, 109, 126, 0.22)" : "rgba(163, 79, 61, 0.20)";
  const isThinking = mode === "thinking";

  const symbolNode = (
    <span
      className="relative inline-flex shrink-0 items-center justify-center select-none"
      style={{ width: size, height: size }}
      data-presence-mode={mode}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute -inset-1 rounded-full transition-[opacity,transform] duration-300 [transition-timing-function:cubic-bezier(0.23,1,0.32,1)] motion-reduce:animate-none motion-reduce:transition-none ${
          isThinking ? "scale-105 opacity-100 animate-pulse" : "scale-95 opacity-0"
        }`}
        style={{
          background: `radial-gradient(circle, ${haloColor} 0%, transparent 72%)`,
          animationDuration: isThinking ? "1.8s" : undefined,
        }}
      />
      <div
        ref={hostRef}
        className="relative z-10 h-full w-full"
      >
        <img
          src="/brand/amara-symbol-day.svg"
          alt=""
          aria-hidden="true"
          width={size}
          height={size}
          decoding="async"
          draggable={false}
          className="block h-full w-full select-none"
        />
      </div>
    </span>
  );

  if (interactive && !decorative) {
    return (
      <button
        type="button"
        onClick={handleTap}
        aria-label={ariaLabel}
        className={`inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 transition-transform duration-150 [transition-timing-function:cubic-bezier(0.23,1,0.32,1)] active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A34F3D]/30 motion-reduce:transform-none ${className}`.trim()}
      >
        {symbolNode}
      </button>
    );
  }

  return (
    <span
      role={decorative ? undefined : "img"}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : ariaLabel}
      className={`inline-flex shrink-0 items-center justify-center ${className}`.trim()}
    >
      {symbolNode}
    </span>
  );
}
