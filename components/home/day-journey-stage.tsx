"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, Pause, Play } from "lucide-react";
import { LocaleToggle } from "@/components/locale-provider";
import type { HomePageCopy } from "@/lib/home-copy";
import { AtmosphereCanvas, type AtmosphereCanvasHandle } from "./atmosphere-canvas";
import { clamp01, evaluateAtmosphere } from "./atmosphere-engine";
import { DayChapterSpread, DreamManuscript, LateNightSpread } from "./day-chapter-card";
import { HeroThreadPreview } from "./hero-thread-preview";

interface DayJourneyStageProps {
  t: HomePageCopy;
  primaryHref: string;
  primaryLabel: string;
  signedIn: boolean;
}

interface SkyLandmark {
  y: number;
  p: number;
}

const STOP_THRESHOLDS = [0.11, 0.32, 0.5, 0.66, 0.81];
const AUTOPLAY_DWELL_MS = 3500;

function stopIndexForProgress(progress: number): number {
  for (let i = 0; i < STOP_THRESHOLDS.length; i += 1) {
    if (progress < STOP_THRESHOLDS[i]) return i;
  }
  return STOP_THRESHOLDS.length;
}

export function DayJourneyStage({
  t,
  primaryHref,
  primaryLabel,
  signedIn,
}: DayJourneyStageProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<AtmosphereCanvasHandle | null>(null);

  const dawnRef = useRef<HTMLElement | null>(null);
  const morningRef = useRef<HTMLElement | null>(null);
  const afternoonRef = useRef<HTMLElement | null>(null);
  const duskRef = useRef<HTMLElement | null>(null);
  const twilightBridgeRef = useRef<HTMLDivElement | null>(null);
  const nightRef = useRef<HTMLElement | null>(null);
  const dreamRef = useRef<HTMLElement | null>(null);

  const scrubberFillRef = useRef<HTMLSpanElement | null>(null);
  const clockRef = useRef<HTMLSpanElement | null>(null);
  const landmarksRef = useRef<SkyLandmark[]>([
    { y: 0, p: 0 },
    { y: 1000, p: 1 },
  ]);
  const progressRef = useRef(0);
  const glideCancelRef = useRef<(() => void) | null>(null);

  const [reducedMotion, setReducedMotion] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const [isNightChrome, setIsNightChrome] = useState(false);
  const [activeStop, setActiveStop] = useState(0);
  const [activeScenarioIdx, setActiveScenarioIdx] = useState(0);
  const [isAutoPlaying, setIsAutoPlaying] = useState(false);

  const scenarios = t.scenarios;
  const activeScenario = scenarios[activeScenarioIdx] ?? scenarios[0];

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  /** Interruptible exponential scroll glide to any section element. */
  const scrollToElement = useCallback(
    (el: HTMLElement | null, durationMs = 540) => {
      if (!el) return;

      if (glideCancelRef.current) {
        glideCancelRef.current();
        glideCancelRef.current = null;
      }

      const headerOffset = el === dawnRef.current ? 0 : 88;
      const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      const targetY = clampValue(
        Math.round(el.getBoundingClientRect().top + window.scrollY - headerOffset),
        0,
        maxScroll,
      );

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

      const onKeyCancel = (e: KeyboardEvent) => {
        if (["Escape", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(e.key)) {
          cancel();
        }
      };

      window.addEventListener("wheel", cancel, { passive: true });
      window.addEventListener("touchstart", cancel, { passive: true });
      window.addEventListener("keydown", onKeyCancel);
      glideCancelRef.current = cancel;

      const step = (now: number) => {
        if (cancelled) return;
        const k = clamp01((now - startTime) / durationMs);
        const eased = 1 - Math.pow(1 - k, 3.2);
        window.scrollTo({ top: startY + delta * eased, behavior: "instant" as ScrollBehavior });
        if (k < 1) {
          raf = window.requestAnimationFrame(step);
        } else {
          cancel();
          glideCancelRef.current = null;
        }
      };

      raf = window.requestAnimationFrame(step);
    },
    [reducedMotion],
  );

  const stopElementByIndex = useCallback((idx: number): HTMLElement | null => {
    const refs = [dawnRef, morningRef, afternoonRef, duskRef, nightRef, dreamRef];
    return refs[idx]?.current ?? dawnRef.current;
  }, []);

  const handleJumpStop = useCallback(
    (stopIdx: number) => {
      setIsAutoPlaying(false);
      scrollToElement(stopElementByIndex(stopIdx), 540);
    },
    [scrollToElement, stopElementByIndex],
  );

  const handleJumpSelector = useCallback(
    (selector: string) => {
      setIsAutoPlaying(false);
      const target = document.querySelector<HTMLElement>(selector);
      scrollToElement(target, 560);
    },
    [scrollToElement],
  );

  // Measure real section geometry and keep sky progress 1:1 with native scroll
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    let rafPending = false;
    let lastNight = false;
    let lastStop = 0;
    let lastScrolled = false;

    const measureLandmarks = () => {
      const vh = Math.max(1, window.innerHeight);
      const scrollY = window.scrollY;
      const topOf = (el: HTMLElement | null) =>
        el ? el.getBoundingClientRect().top + scrollY : 0;
      const bottomOf = (el: HTMLElement | null) =>
        el ? el.getBoundingClientRect().bottom + scrollY : 0;

      const stageTop = topOf(stage);
      const stageBottom = bottomOf(stage);
      const twilightTop = topOf(twilightBridgeRef.current);
      const twilightBottom = bottomOf(twilightBridgeRef.current);

      const rawStops: SkyLandmark[] = [
        { y: stageTop, p: 0.0 },
        { y: topOf(morningRef.current) - vh * 0.24, p: 0.21 },
        { y: topOf(afternoonRef.current) - vh * 0.24, p: 0.42 },
        { y: topOf(duskRef.current) - vh * 0.24, p: 0.56 },
        { y: twilightTop - vh * 0.42, p: 0.59 },
        { y: twilightBottom - vh * 0.48, p: 0.7 },
        { y: topOf(nightRef.current) - vh * 0.18, p: 0.75 },
        { y: topOf(dreamRef.current) - vh * 0.2, p: 0.88 },
        { y: Math.max(stageTop + 200, stageBottom - vh), p: 1.0 },
      ];

      const monotonic: SkyLandmark[] = [];
      for (const item of rawStops) {
        const minY = monotonic.length === 0 ? 0 : monotonic[monotonic.length - 1].y + 20;
        monotonic.push({ y: Math.max(minY, Math.round(item.y)), p: item.p });
      }
      landmarksRef.current = monotonic;
    };

    const evaluateProgressAtScroll = (y: number): number => {
      const pts = landmarksRef.current;
      if (pts.length < 2) return 0;
      if (y <= pts[0].y) return pts[0].p;
      const last = pts[pts.length - 1];
      if (y >= last.y) return last.p;

      for (let i = 0; i < pts.length - 1; i += 1) {
        const a = pts[i];
        const b = pts[i + 1];
        if (y >= a.y && y <= b.y) {
          const tLocal = clamp01((y - a.y) / Math.max(1, b.y - a.y));
          return a.p + (b.p - a.p) * tLocal;
        }
      }
      return last.p;
    };

    const syncFromScroll = () => {
      rafPending = false;
      const y = window.scrollY;
      const p = evaluateProgressAtScroll(y);
      progressRef.current = p;

      canvasRef.current?.setProgress(p);
      const atmo = evaluateAtmosphere(p);

      if (clockRef.current && clockRef.current.textContent !== atmo.clockLabel) {
        clockRef.current.textContent = atmo.clockLabel;
      }
      if (scrubberFillRef.current) {
        scrubberFillRef.current.style.transform = `scaleX(${clamp01(p).toFixed(4)})`;
      }

      const nextScrolled = y > 16;
      if (nextScrolled !== lastScrolled) {
        lastScrolled = nextScrolled;
        setIsScrolled(nextScrolled);
      }

      const nextNight = p >= 0.65;
      if (nextNight !== lastNight) {
        lastNight = nextNight;
        setIsNightChrome(nextNight);
      }

      const nextStop = stopIndexForProgress(p);
      if (nextStop !== lastStop) {
        lastStop = nextStop;
        setActiveStop(nextStop);
      }
    };

    const onScroll = () => {
      if (!rafPending) {
        rafPending = true;
        window.requestAnimationFrame(syncFromScroll);
      }
    };

    const handleResize = () => {
      measureLandmarks();
      syncFromScroll();
    };

    measureLandmarks();
    syncFromScroll();

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(stage);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", handleResize, { passive: true });

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", handleResize);
      if (glideCancelRef.current) glideCancelRef.current();
    };
  }, [activeScenarioIdx]);

  // Guided interruptible Auto-Play across the day
  useEffect(() => {
    if (!isAutoPlaying) return;

    let timerId: number | null = null;
    let currentIdx = stopIndexForProgress(progressRef.current);

    const initialTarget = currentIdx === 0 || currentIdx >= 5 ? 1 : currentIdx;
    if (initialTarget !== currentIdx) {
      currentIdx = initialTarget;
      scrollToElement(stopElementByIndex(currentIdx), 560);
    }

    const scheduleNext = () => {
      timerId = window.setTimeout(() => {
        if (currentIdx >= 5) {
          setIsAutoPlaying(false);
          return;
        }
        currentIdx += 1;
        scrollToElement(stopElementByIndex(currentIdx), 580);
        if (currentIdx >= 5) {
          timerId = window.setTimeout(() => setIsAutoPlaying(false), 1000);
        } else {
          scheduleNext();
        }
      }, AUTOPLAY_DWELL_MS);
    };

    scheduleNext();

    const yieldImmediately = () => {
      if (glideCancelRef.current) {
        glideCancelRef.current();
        glideCancelRef.current = null;
      }
      setIsAutoPlaying(false);
    };

    const interruptByKey = (e: KeyboardEvent) => {
      if (["Escape", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(e.key)) {
        yieldImmediately();
      }
    };

    window.addEventListener("wheel", yieldImmediately, { passive: true });
    window.addEventListener("touchmove", yieldImmediately, { passive: true });
    window.addEventListener("keydown", interruptByKey);

    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
      window.removeEventListener("wheel", yieldImmediately);
      window.removeEventListener("touchmove", yieldImmediately);
      window.removeEventListener("keydown", interruptByKey);
    };
  }, [isAutoPlaying, scrollToElement, stopElementByIndex]);

  const handleSelectScenario = (idx: number) => {
    setActiveScenarioIdx(idx);
    canvasRef.current?.pulseSource(0);
    scrollToElement(morningRef.current, 540);
  };

  const toggleAutoPlay = () => {
    setIsAutoPlaying((prev) => !prev);
  };

  const startDayFromHero = () => {
    setIsAutoPlaying(true);
  };

  const headerTone = isNightChrome ? "dark" : "light";

  return (
    <div ref={stageRef} className="relative">
      {/* Sticky OKLCH Living Sky Canvas */}
      <div className="pointer-events-none sticky top-0 z-0 -mb-[100dvh] h-[100dvh] w-full overflow-hidden">
        <AtmosphereCanvas ref={canvasRef} reducedMotion={reducedMotion} />
      </div>

      {/* Minimal Sticky Top Bar (3 links + Sign in) */}
      <HeaderBar
        t={t}
        tone={headerTone}
        scrolled={isScrolled}
        primaryHref={primaryHref}
        signedIn={signedIn}
        onJumpStop={handleJumpStop}
        onJumpSelector={handleJumpSelector}
      />

      <div className="relative z-10">
        {/* 0. Hero — zero upfront operation, direct positioning */}
        <section
          id="chapter-dawn"
          ref={dawnRef}
          className="flex min-h-[calc(100dvh-5rem)] flex-col justify-center px-6 pb-16 pt-8 sm:px-10 sm:pb-20 lg:px-16"
        >
          <div className="mx-auto grid w-full max-w-5xl items-center gap-12 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:gap-16">
            <div className="max-w-xl">
              <h1 className="font-editorial text-[2.35rem] font-normal leading-[1.15] tracking-[-0.028em] text-[#201c18] sm:text-5xl lg:text-[3.4rem] lg:leading-[1.14]">
                {t.heroTitle}
              </h1>
              <p className="mt-5 max-w-[42ch] text-[16px] leading-[1.82] text-[#524a41] sm:mt-6 sm:text-[17px]">
                {t.heroSubtitle}
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-6 sm:mt-9">
                <Link
                  href={primaryHref}
                  className="home-cta-primary inline-flex min-h-12 items-center justify-center rounded-full px-8 text-sm font-medium text-[#fffaf4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9e4323] focus-visible:ring-offset-2 focus-visible:ring-offset-[#faf7f2]"
                >
                  {primaryLabel}
                </Link>
                <button
                  type="button"
                  onClick={startDayFromHero}
                  className="home-pressable group inline-flex min-h-11 items-center gap-2 border-b border-[#9e4323]/40 pb-1 text-sm font-medium text-[#463e36] hover:border-[#9e4323] hover:text-[#201c18] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9e4323]"
                >
                  <span>{t.enterDay}</span>
                  <ChevronDown
                    className="h-3.5 w-3.5 text-[#9e4323] transition-transform duration-150 group-hover:translate-y-0.5"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </button>
              </div>
            </div>

            <HeroThreadPreview t={t} scenario={activeScenario} />
          </div>
        </section>

        {/* 1..3. Daytime Chapters (Single-column quiet narrative) */}
        {activeScenario.chapters.map((chapter, idx) => {
          const sectionRef = idx === 0 ? morningRef : idx === 1 ? afternoonRef : duskRef;
          return (
            <section
              key={chapter.id}
              id={`chapter-${chapter.id}`}
              ref={sectionRef}
              className="scroll-mt-24 px-6 py-20 sm:px-10 sm:py-28 lg:px-16"
            >
              <DayChapterSpread
                chapter={chapter}
                scenarioId={activeScenario.id}
                youLabel={t.youLabel}
                amaraLabel={t.amaraLabel}
                memoryPrefix={t.memoryPrefix}
              />
            </section>
          );
        })}

        {/* Twilight Horizon Corridor */}
        <div
          ref={twilightBridgeRef}
          aria-hidden="true"
          className="h-[24vh] sm:h-[30vh]"
        />

        {/* 4. Late Night */}
        <section
          id="chapter-night"
          ref={nightRef}
          className="scroll-mt-24 px-6 py-24 sm:px-10 sm:py-32 lg:px-16"
        >
          <LateNightSpread
            lateNight={activeScenario.lateNight}
            scenarioId={activeScenario.id}
            youLabel={t.youLabel}
            amaraLabel={t.amaraLabel}
          />
        </section>

        {/* 5. Dream */}
        <section
          id="chapter-dream"
          ref={dreamRef}
          className="scroll-mt-24 px-6 pb-24 pt-20 sm:px-10 sm:pb-32 sm:pt-28 lg:px-16"
        >
          <DreamManuscript
            t={t}
            dream={activeScenario.dream}
            scenarios={scenarios}
            activeScenarioIdx={activeScenarioIdx}
            onSelectScenario={handleSelectScenario}
            onPulseSource={(idx) => canvasRef.current?.pulseSource(idx)}
          />
        </section>
      </div>

      {/* Slim Floating Time Dock — progress bar + clock + play/pause only */}
      <nav
        aria-label={t.railAria}
        data-night={isNightChrome ? "true" : "false"}
        className="pointer-events-none sticky bottom-4 z-30 px-4 pb-2 sm:bottom-6"
      >
        <div
          data-translucent="true"
          className={`pointer-events-auto mx-auto flex max-w-xs items-center gap-3.5 rounded-full px-3.5 py-2 backdrop-blur-xl transition-[background-color,color,box-shadow] duration-200 ${
            isNightChrome
              ? "bg-[#151822]/88 text-[#faf4ec] shadow-[0_0_0_1px_oklch(1_0_0/0.12),0_14px_32px_-12px_oklch(0.05_0.01_260/0.7)]"
              : "bg-[#fcfaf5]/88 text-[#201c18] shadow-[0_0_0_1px_oklch(0_0_0/0.08),0_12px_28px_-12px_oklch(0.2_0.02_50/0.16)]"
          }`}
        >
          <button
            type="button"
            onClick={toggleAutoPlay}
            aria-pressed={isAutoPlaying}
            className={`home-pressable inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b86649] ${
              isNightChrome
                ? "bg-white/[0.12] text-[#faf4ec] hover:bg-white/[0.18]"
                : "bg-[#9e4323]/[0.1] text-[#7a3118] hover:bg-[#9e4323]/[0.16]"
            }`}
          >
            {isAutoPlaying ? (
              <Pause className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
            ) : (
              <Play className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
            )}
            <span>{isAutoPlaying ? t.autoPlayPause : t.autoPlayStart}</span>
          </button>

          <div
            className={`relative h-[2px] flex-1 overflow-hidden rounded-full ${
              isNightChrome ? "bg-white/15" : "bg-[#201c18]/12"
            }`}
          >
            <span
              ref={scrubberFillRef}
              aria-hidden="true"
              className={`absolute inset-0 origin-left transition-colors duration-200 ${
                isNightChrome ? "bg-[#e7be9f]" : "bg-[#9e4323]"
              }`}
              style={{ transform: "scaleX(0)" }}
            />
          </div>

          <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap pr-1 text-xs tabular-nums">
            <span ref={clockRef} className="font-medium">
              06:30
            </span>
            <span className={isNightChrome ? "text-[#cfc9c0]" : "text-[#5f564c]"}>
              {t.railStops[activeStop]?.label}
            </span>
          </div>
        </div>
      </nav>
    </div>
  );
}

function clampValue(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function HeaderBar({
  t,
  tone,
  scrolled,
  primaryHref,
  signedIn,
  onJumpStop,
  onJumpSelector,
}: {
  t: HomePageCopy;
  tone: "light" | "dark";
  scrolled: boolean;
  primaryHref: string;
  signedIn: boolean;
  onJumpStop: (stopIdx: number) => void;
  onJumpSelector: (selector: string) => void;
}) {
  const isDark = tone === "dark";
  const showSurface = scrolled || isDark;

  return (
    <header
      data-translucent={showSurface ? "true" : undefined}
      data-night={isDark ? "true" : "false"}
      className={`sticky top-0 z-30 transition-[background-color,color,box-shadow] duration-200 ${
        isDark ? "text-[#faf4ec]" : "text-[#201c18]"
      } ${
        showSurface
          ? isDark
            ? "bg-[#151822]/90 shadow-[0_1px_0_oklch(1_0_0/0.09)] backdrop-blur-md"
            : "bg-[#fcfaf5]/90 shadow-[0_1px_0_oklch(0_0_0/0.065)] backdrop-blur-md"
          : ""
      }`}
    >
      <div className="mx-auto flex h-20 max-w-6xl items-center justify-between gap-4 px-6 sm:px-10 lg:px-16">
        <button
          type="button"
          onClick={() => onJumpStop(0)}
          className={`home-pressable inline-flex min-h-11 items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b86649] ${
            isDark ? "text-[#faf4ec]" : "text-[#201c18]"
          }`}
          aria-label="Amara home"
        >
          <span
            className={`flex h-5 w-5 items-center justify-center rounded-full border transition-colors duration-200 ${
              isDark ? "border-[#e7be9f]" : "border-[#9e4323]"
            }`}
            aria-hidden="true"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full transition-colors duration-200 ${
                isDark ? "bg-[#e7be9f]" : "bg-[#9e4323]"
              }`}
            />
          </span>
          <span className="font-editorial text-[24px] tracking-[-0.025em]">Amara</span>
        </button>

        <nav
          className={`hidden items-center gap-8 text-[13.5px] transition-colors duration-200 md:flex ${
            isDark ? "text-[#d2cdc4]" : "text-[#574e45]"
          }`}
          aria-label={t.navAria}
        >
          <button
            type="button"
            onClick={() => onJumpStop(1)}
            className={`min-h-10 px-1 transition-colors duration-150 ${
              isDark ? "hover:text-[#faf4ec]" : "hover:text-[#201c18]"
            }`}
          >
            {t.navDay}
          </button>
          <a
            href="#letters"
            onClick={(e) => {
              e.preventDefault();
              onJumpSelector("#letters");
            }}
            className={`inline-flex min-h-10 items-center px-1 transition-colors duration-150 ${
              isDark ? "hover:text-[#faf4ec]" : "hover:text-[#201c18]"
            }`}
          >
            {t.navLetters}
          </a>
          <a
            href="#your-say"
            onClick={(e) => {
              e.preventDefault();
              onJumpSelector("#your-say");
            }}
            className={`inline-flex min-h-10 items-center px-1 transition-colors duration-150 ${
              isDark ? "hover:text-[#faf4ec]" : "hover:text-[#201c18]"
            }`}
          >
            {t.navControl}
          </a>
        </nav>

        <div className="flex items-center gap-3 sm:gap-4">
          <LocaleToggle tone={tone} />
          <Link
            href={primaryHref}
            className={`home-pressable inline-flex min-h-10 items-center rounded-full px-4 text-xs font-medium sm:px-5 sm:text-[13px] ${
              isDark
                ? "bg-white/[0.12] text-[#faf4ec] shadow-[var(--surface-ring-dark)] hover:bg-white/[0.18]"
                : "bg-[#201c18]/[0.06] text-[#7a3118] shadow-[var(--surface-ring-light)] hover:bg-[#201c18]/[0.1]"
            }`}
          >
            {signedIn ? t.openSpace : t.signIn}
          </Link>
        </div>
      </div>
    </header>
  );
}
