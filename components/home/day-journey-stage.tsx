"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { AmaraLogo } from "@/components/amara-brand";
import { LocaleToggle } from "@/components/locale-provider";
import type { HomePageCopy } from "@/lib/home-copy";
import { AtmosphereCanvas, type AtmosphereCanvasHandle } from "./atmosphere-canvas";
import { MemorySheet, type MemorySheetHandle } from "./memory-sheet";
import { clamp01 } from "./atmosphere-engine";

interface DayJourneyStageProps {
  t: HomePageCopy;
  primaryHref: string;
  primaryLabel: string;
  signedIn: boolean;
}

const AUTOPLAY_STOPS = [0.18, 0.38, 0.56, 0.87, 1];
const AUTOPLAY_DWELL_MS = 4200;

export function DayJourneyStage({ t, primaryHref, primaryLabel, signedIn }: DayJourneyStageProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const atmosphereRef = useRef<AtmosphereCanvasHandle | null>(null);
  const sheetRef = useRef<MemorySheetHandle | null>(null);
  const progressRef = useRef(0);
  const glideCancelRef = useRef<(() => void) | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [isNightChrome, setIsNightChrome] = useState(false);
  const [isAutoPlaying, setIsAutoPlaying] = useState(false);
  const [activeScenarioIdx, setActiveScenarioIdx] = useState(0);
  const activeScenario = t.scenarios[activeScenarioIdx] ?? t.scenarios[0];

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  const scrollToProgress = useCallback((progress: number, durationMs = 760) => {
    const stage = stageRef.current;
    if (!stage) return;
    if (glideCancelRef.current) {
      glideCancelRef.current();
      glideCancelRef.current = null;
    }
    const stageTop = stage.getBoundingClientRect().top + window.scrollY;
    const distance = Math.max(0, stage.offsetHeight - window.innerHeight);
    const targetY = Math.round(stageTop + clamp01(progress) * distance);
    if (reducedMotion) {
      window.scrollTo({ top: targetY, behavior: "auto" });
      return;
    }
    const startY = window.scrollY;
    const delta = targetY - startY;
    if (Math.abs(delta) < 2) return;
    const startTime = performance.now();
    let raf = 0;
    let cancelled = false;
    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      window.cancelAnimationFrame(raf);
      window.removeEventListener("wheel", cancel);
      window.removeEventListener("touchstart", cancel);
      window.removeEventListener("keydown", onKeyCancel);
    };
    const onKeyCancel = (event: KeyboardEvent) => {
      if (["Escape", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) cancel();
    };
    window.addEventListener("wheel", cancel, { passive: true });
    window.addEventListener("touchstart", cancel, { passive: true });
    window.addEventListener("keydown", onKeyCancel);
    glideCancelRef.current = cancel;
    const step = (now: number) => {
      if (cancelled) return;
      const local = clamp01((now - startTime) / durationMs);
      const eased = 1 - Math.pow(1 - local, 3.4);
      window.scrollTo({ top: startY + delta * eased, behavior: "instant" as ScrollBehavior });
      if (local < 1) raf = window.requestAnimationFrame(step);
      else {
        cancel();
        glideCancelRef.current = null;
      }
    };
    raf = window.requestAnimationFrame(step);
  }, [reducedMotion]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    let pending = false;
    let lastNight = false;
    const sync = () => {
      pending = false;
      const stageTop = stage.getBoundingClientRect().top + window.scrollY;
      const distance = Math.max(1, stage.offsetHeight - window.innerHeight);
      const progress = clamp01((window.scrollY - stageTop) / distance);
      progressRef.current = progress;
      atmosphereRef.current?.setProgress(progress);
      sheetRef.current?.setProgress(progress);
      const night = progress >= 0.67;
      if (night !== lastNight) {
        lastNight = night;
        setIsNightChrome(night);
      }
    };
    const onScroll = () => {
      if (pending) return;
      pending = true;
      window.requestAnimationFrame(sync);
    };
    sync();
    const resizeObserver = new ResizeObserver(sync);
    resizeObserver.observe(stage);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", sync, { passive: true });
    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", sync);
      if (glideCancelRef.current) glideCancelRef.current();
    };
  }, []);

  useEffect(() => {
    if (!isAutoPlaying) return;
    let timer: number | null = null;
    let nextIndex = AUTOPLAY_STOPS.findIndex((stop) => stop > progressRef.current + 0.025);
    if (nextIndex === -1) {
      setIsAutoPlaying(false);
      return;
    }
    const go = () => {
      scrollToProgress(AUTOPLAY_STOPS[nextIndex]);
      timer = window.setTimeout(() => {
        nextIndex += 1;
        if (nextIndex >= AUTOPLAY_STOPS.length) {
          setIsAutoPlaying(false);
        } else {
          go();
        }
      }, AUTOPLAY_DWELL_MS);
    };
    go();
    const interrupt = () => setIsAutoPlaying(false);
    const interruptByKey = (event: KeyboardEvent) => {
      if (["Escape", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(event.key)) interrupt();
    };
    window.addEventListener("wheel", interrupt, { passive: true });
    window.addEventListener("touchmove", interrupt, { passive: true });
    window.addEventListener("keydown", interruptByKey);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener("wheel", interrupt);
      window.removeEventListener("touchmove", interrupt);
      window.removeEventListener("keydown", interruptByKey);
    };
  }, [isAutoPlaying, scrollToProgress]);

  const handleSelectScenario = (index: number) => {
    setActiveScenarioIdx(index);
    atmosphereRef.current?.pulseSource(0);
    scrollToProgress(0.12);
  };

  return (
    <div ref={stageRef} className="home-day-film relative h-[760dvh]">
      <div className="sticky top-0 h-[100dvh] w-full overflow-hidden">
        <div className="pointer-events-none absolute inset-0">
          <AtmosphereCanvas ref={atmosphereRef} reducedMotion={reducedMotion} />
        </div>
        <div aria-hidden="true" className={`sheet-atmosphere-shade ${isNightChrome ? "sheet-atmosphere-shade-night" : ""}`} />

        <header className={`sheet-header ${isNightChrome ? "sheet-header-night" : ""}`}>
          <button
            type="button"
            aria-label="Amara home"
            onClick={() => {
              setIsAutoPlaying(false);
              scrollToProgress(0);
            }}
            className="sheet-brand"
          >
            <AmaraLogo theme={isNightChrome ? "night" : "day"} height={25} decorative />
          </button>
          <div className="sheet-header-actions">
            <LocaleToggle tone={isNightChrome ? "dark" : "light"} />
            <Link href={primaryHref} className="sheet-sign-in">{signedIn ? t.openSpace : t.signIn}</Link>
          </div>
        </header>

        <MemorySheet
          ref={sheetRef}
          t={t}
          scenario={activeScenario}
          primaryHref={primaryHref}
          primaryLabel={primaryLabel}
          reducedMotion={reducedMotion}
          onStartDay={() => setIsAutoPlaying(true)}
          onSelectScenario={handleSelectScenario}
          onPulseSource={(index) => atmosphereRef.current?.pulseSource(index)}
        />

        <button
          type="button"
          aria-pressed={isAutoPlaying}
          onClick={() => setIsAutoPlaying((value) => !value)}
          className={`sheet-play-control ${isNightChrome ? "sheet-play-control-night" : ""}`}
        >
          {isAutoPlaying ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
          <span>{isAutoPlaying ? t.autoPlayPause : t.autoPlayStart}</span>
        </button>
      </div>
    </div>
  );
}
