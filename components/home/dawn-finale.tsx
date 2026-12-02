"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Lock, RotateCcw, Unlock } from "lucide-react";
import type { HomePageCopy } from "@/lib/home-copy";
import type { Locale } from "@/lib/i18n";
import { moodWeatherMeta, type MoodWeatherCode } from "@/lib/insights-types";

interface DawnFinaleProps {
  t: HomePageCopy;
  locale: Locale;
  primaryHref: string;
  primaryLabel: string;
}

const MOOD_OKLCH: Record<MoodWeatherCode, { orb: string; halo: string }> = {
  cloudy: { orb: "oklch(0.76 0.014 252)", halo: "oklch(0.76 0.014 252 / 0.22)" },
  rain: { orb: "oklch(0.7 0.068 242)", halo: "oklch(0.7 0.068 242 / 0.26)" },
  starry_quiet: { orb: "oklch(0.74 0.065 302)", halo: "oklch(0.74 0.065 302 / 0.25)" },
  warm_breeze: { orb: "oklch(0.78 0.064 138)", halo: "oklch(0.78 0.064 138 / 0.24)" },
  sunny: { orb: "oklch(0.82 0.095 62)", halo: "oklch(0.82 0.095 62 / 0.28)" },
};

export function DawnFinale({ t, locale, primaryHref, primaryLabel }: DawnFinaleProps) {
  const f = t.finale;
  const [letterOpened, setLetterOpened] = useState(false);
  const [showWhisper, setShowWhisper] = useState(true);
  const [activeMoodIdx, setActiveMoodIdx] = useState(4);

  // Tactile memory control: Lock + Emil Kowalski asymmetric Hold-to-Forget (clip-path)
  const [isLocked, setIsLocked] = useState(true);
  const [isForgotten, setIsForgotten] = useState(false);
  const [isHolding, setIsHolding] = useState(false);
  const holdTimerRef = useRef<number | null>(null);

  const clearHoldTimer = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    setIsHolding(false);
  };

  useEffect(() => () => clearHoldTimer(), []);

  const beginHoldForget = () => {
    if (isLocked || isForgotten || holdTimerRef.current !== null) return;
    setIsHolding(true);
    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      setIsHolding(false);
      setIsForgotten(true);
    }, 650);
  };

  const handleToggleLock = () => {
    clearHoldTimer();
    setIsLocked((prev) => !prev);
  };

  const activeMoodDay = f.moodDays[activeMoodIdx] ?? f.moodDays[0];
  const activeMoodMeta = moodWeatherMeta(activeMoodDay.code, locale);
  const activeMoodPalette = MOOD_OKLCH[activeMoodDay.code];

  return (
    <div
      className="relative overflow-x-clip text-[#f4eee5]"
      style={{
        background:
          "linear-gradient(180deg, oklch(0.165 0.017 262) 0%, oklch(0.18 0.017 260) 52%, oklch(0.195 0.018 258) 100%)",
      }}
    >
      {/* Restrained pre-dawn horizon edge bridging cleanly from the midnight dream stage */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-56"
        style={{
          background:
            "radial-gradient(66% 100% at 50% 0%, oklch(0.62 0.11 38 / 0.15) 0%, oklch(0.5 0.05 320 / 0.05) 48%, transparent 100%)",
        }}
      />

      {/* 1. LETTERS — Tactile wax-sealed stationery & crossed-out hesitation */}
      <section
        id="letters"
        aria-labelledby="finale-letters-heading"
        className="relative mx-auto max-w-6xl scroll-mt-24 px-6 pb-20 pt-24 sm:px-10 lg:px-16 lg:pb-28 lg:pt-32"
      >
        <div className="grid items-start gap-12 lg:grid-cols-[0.88fr_1.12fr] lg:gap-16">
          <div className="min-w-0">
            <h2
              id="finale-letters-heading"
              className="max-w-lg font-editorial text-3xl font-normal leading-[1.22] tracking-[-0.025em] text-[#faf4ec] sm:text-[2.55rem]"
            >
              {f.lettersHeading}
            </h2>
            <p className="mt-5 max-w-[50ch] text-[15px] leading-[1.85] text-[#cec9c0]">
              {f.lettersBody}
            </p>

            <div className="mt-9 divide-y divide-white/10 border-y border-white/10">
              {f.letterModes.map((mode) => (
                <div key={mode.title} className="py-4">
                  <h3 className="font-editorial text-[19px] text-[#f6efe5]">{mode.title}</h3>
                  <p className="mt-1.5 text-sm leading-6 text-[#c2bdb4]">{mode.body}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Physical Sealed Envelope -> Warm Unfolded Letter Sheet */}
          <div className="min-w-0">
            {!letterOpened ? (
              <div
                className="relative overflow-hidden rounded-2xl p-8 sm:p-11"
                style={{
                  background:
                    "linear-gradient(160deg, oklch(0.22 0.018 260) 0%, oklch(0.19 0.017 258) 100%)",
                  boxShadow:
                    "0 0 0 1px oklch(1 0 0 / 0.1), 0 24px 48px -24px oklch(0.05 0.01 260 / 0.7)",
                }}
              >
                {/* Crisp geometric envelope fold creases */}
                <svg
                  viewBox="0 0 600 220"
                  fill="none"
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-44 w-full opacity-45"
                  preserveAspectRatio="none"
                >
                  <path
                    d="M0 0 L300 166 L600 0"
                    stroke="oklch(0.8 0.06 46 / 0.35)"
                    strokeWidth="1"
                  />
                  <path
                    d="M0 220 L220 124 M600 220 L380 124"
                    stroke="oklch(0.8 0.06 46 / 0.14)"
                    strokeWidth="1"
                  />
                </svg>

                <div className="relative flex min-h-[330px] flex-col items-center justify-center text-center sm:min-h-[370px]">
                  {/* Heading leads first — zero eyebrow kicker above h3 */}
                  <h3 className="font-editorial text-2xl font-normal text-[#faf4ec] sm:text-3xl">
                    {f.sealedTitle}
                  </h3>
                  <p className="mt-2 text-xs text-[#e2bfa9]">{f.letterSetting}</p>
                  <p className="mt-3 max-w-sm text-sm leading-6 text-[#c7c2ba]">
                    {f.sealedPrompt}
                  </p>

                  {/* Embossed Terracotta Wax Seal */}
                  <button
                    type="button"
                    onClick={() => setLetterOpened(true)}
                    className="home-pressable group mt-9 inline-flex flex-col items-center gap-3.5 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dfab8c] focus-visible:ring-offset-4 focus-visible:ring-offset-[#191f2c]"
                  >
                    <span
                      className="relative flex h-[74px] w-[74px] items-center justify-center rounded-full transition-transform duration-200 ease-out group-hover:-translate-y-0.5"
                      style={{
                        background:
                          "radial-gradient(circle at 32% 28%, oklch(0.57 0.13 38) 0%, oklch(0.46 0.125 34) 68%, oklch(0.38 0.1 32) 100%)",
                        boxShadow:
                          "0 8px 20px -4px oklch(0.08 0.02 30 / 0.65), inset 0 1px 1px oklch(0.85 0.08 48 / 0.35), inset 0 -2px 4px oklch(0.25 0.06 30 / 0.45)",
                      }}
                    >
                      <span
                        aria-hidden="true"
                        className="absolute inset-2 rounded-full border border-[#f8dcc9]/35"
                      />
                      <span className="font-editorial text-xl italic text-[#fdf4ea]" aria-hidden="true">
                        A
                      </span>
                    </span>
                    <span className="text-xs font-medium text-[#ecc7b0] transition-colors duration-150 group-hover:text-[#faf2e8]">
                      {f.breakSeal}
                    </span>
                  </button>
                </div>
              </div>
            ) : (
              <article
                className="wax-letter-unfold rounded-2xl bg-[#f6efe5] p-8 text-[#24201c] sm:p-11"
                style={{
                  boxShadow:
                    "0 24px 52px -24px oklch(0.05 0.01 260 / 0.75), inset 0 1px 0 oklch(1 0 0 / 0.65)",
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#dfd4c6] pb-4">
                  <span className="text-xs font-medium text-[#833921]">{f.letterSetting}</span>
                  <button
                    type="button"
                    onClick={() => setLetterOpened(false)}
                    className="home-pressable min-h-9 text-xs font-medium text-[#5c5349] underline decoration-[#bda994] underline-offset-4 hover:text-[#24201c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9e4323]"
                  >
                    {f.reseal}
                  </button>
                </div>

                <div className="mt-6 space-y-5 font-editorial text-[16.5px] leading-[1.92] text-[#2a2520]">
                  <p>{f.letterP1}</p>

                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => setShowWhisper((v) => !v)}
                      aria-expanded={showWhisper}
                      className="inline text-left text-[#6e6056] line-through decoration-[#9e4323]/80 decoration-[1.5px] transition-colors duration-150 hover:text-[#3d342d] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9e4323]"
                    >
                      {f.letterStruck}
                    </button>
                    {showWhisper && (
                      <p className="font-ui text-xs leading-5 text-[#833921]">
                        {f.letterStruckWhisper}
                      </p>
                    )}
                  </div>

                  <p>{f.letterP2}</p>
                </div>

                <p className="mt-8 text-right font-editorial text-lg italic text-[#833921]">
                  {f.letterSign}
                </p>
              </article>
            )}
          </div>
        </div>
      </section>

      {/* 2. MULTIDIMENSIONAL UNDERSTANDING — Continuous Mood Horizon + Growth Shift */}
      <section
        aria-labelledby="finale-insights-heading"
        className="mx-auto max-w-6xl border-t border-white/10 px-6 py-20 sm:px-10 lg:px-16 lg:py-28"
      >
        <div className="grid gap-8 lg:grid-cols-[0.88fr_1.12fr] lg:items-end lg:gap-16">
          <h2
            id="finale-insights-heading"
            className="max-w-lg font-editorial text-3xl font-normal leading-[1.22] tracking-[-0.025em] text-[#faf4ec] sm:text-[2.5rem]"
          >
            {f.insightsHeading}
          </h2>
          <p className="max-w-[54ch] text-[15px] leading-[1.85] text-[#cec9c0]">{f.insightsBody}</p>
        </div>

        {/* Continuous 5-Day Atmospheric Mood Horizon */}
        <div className="mt-12">
          <p className="text-xs font-medium text-[#e5be9f]">{f.moodLabel}</p>

          <div className="relative mt-7">
            <span
              aria-hidden="true"
              className="absolute inset-x-4 top-5 h-px bg-white/15 sm:inset-x-10"
            />
            <div className="relative grid grid-cols-5 gap-2" role="group" aria-label={f.moodLabel}>
              {f.moodDays.map((item, idx) => {
                const active = idx === activeMoodIdx;
                const palette = MOOD_OKLCH[item.code];
                const meta = moodWeatherMeta(item.code, locale);
                return (
                  <button
                    key={item.day}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setActiveMoodIdx(idx)}
                    onMouseEnter={() => setActiveMoodIdx(idx)}
                    className="home-pressable group flex min-h-14 flex-col items-center text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dfab8c]"
                  >
                    <span className="relative flex h-10 w-10 items-center justify-center">
                      <span
                        aria-hidden="true"
                        className="absolute inset-1 rounded-full transition-transform duration-200"
                        style={{
                          backgroundColor: palette.halo,
                          transform: active ? "scale(1.35)" : "scale(0.8)",
                        }}
                      />
                      <span
                        aria-hidden="true"
                        className="relative h-3 w-3 rounded-full transition-transform duration-200"
                        style={{
                          backgroundColor: palette.orb,
                          transform: active ? "scale(1.2)" : "scale(1)",
                        }}
                      />
                    </span>
                    <span
                      className={`mt-2 text-xs transition-colors duration-150 ${
                        active ? "font-medium text-[#faf4ec]" : "text-[#c2bdb4] group-hover:text-[#f0eae0]"
                      }`}
                    >
                      {item.day}
                    </span>
                    <span className="mt-1 hidden text-[11px] text-[#b5b0a7] sm:inline">
                      {meta.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Selected day readout with leading color orb (zero one-sided border) */}
          <div
            key={activeMoodDay.day}
            aria-live="polite"
            className="trace-crossfade mt-7 inline-flex flex-wrap items-center gap-x-3.5 gap-y-1 rounded-2xl bg-white/[0.045] px-5 py-3 text-sm"
            style={{ boxShadow: "var(--surface-ring-dark)" }}
          >
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: activeMoodPalette.orb }}
            />
            <span className="font-editorial text-lg text-[#faf4ec]">{activeMoodMeta.label}</span>
            <span className="text-[#cfc9c0]">{activeMoodDay.note}</span>
          </div>
        </div>

        {/* Pure Editorial Two-Column Growth Shift */}
        <div className="mt-14 border-t border-white/10 pt-9">
          <p className="text-xs font-medium text-[#e5be9f]">{f.growthLabel}</p>
          <div className="mt-5 grid gap-8 md:grid-cols-2 md:gap-14">
            <div>
              <p className="text-xs text-[#beb9b0]">{f.growthBeforeLabel}</p>
              <p className="mt-2 max-w-[44ch] text-[15px] leading-8 text-[#d0cbc2]">
                {f.growthBefore}
              </p>
            </div>
            <div className="md:border-l md:border-white/15 md:pl-14">
              <p className="text-xs font-medium text-[#e7be9f]">{f.growthAfterLabel}</p>
              <p className="mt-2 max-w-[44ch] font-editorial text-[18px] leading-[1.82] text-[#faf4ec]">
                {f.growthAfter}
              </p>
            </div>
          </div>
          <p className="mt-7 font-editorial text-[15.5px] italic text-[#d8c4b4]">{f.comfortNote}</p>
        </div>
      </section>

      {/* 3. YOUR SAY — Unified Memory Sovereignty Surface (zero nested cards) */}
      <section
        id="your-say"
        aria-labelledby="finale-control-heading"
        className="mx-auto max-w-6xl scroll-mt-24 border-t border-white/10 px-6 py-20 sm:px-10 lg:px-16 lg:py-28"
      >
        <div className="grid items-start gap-12 lg:grid-cols-[1.02fr_0.98fr] lg:gap-16">
          <div className="min-w-0">
            <h2
              id="finale-control-heading"
              className="max-w-lg font-editorial text-3xl font-normal leading-[1.22] tracking-[-0.025em] text-[#faf4ec] sm:text-[2.5rem]"
            >
              {f.controlHeading}
            </h2>
            <p className="mt-5 max-w-[52ch] text-[15px] leading-[1.85] text-[#cec9c0]">
              {f.controlBody}
            </p>

            <div className="mt-8 divide-y divide-white/10 border-y border-white/10">
              {f.controlPoints.map((point) => (
                <div key={point.title} className="py-4">
                  <h3 className="text-sm font-medium text-[#faf4ec]">{point.title}</h3>
                  <p className="mt-1 text-xs leading-6 text-[#c4bfb6]">{point.body}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Single unified surface with hairline internal rhythm */}
          <div
            className="rounded-2xl bg-white/[0.04] p-6 sm:p-8"
            style={{ boxShadow: "var(--surface-ring-dark)" }}
            aria-describedby="home-local-demo-note"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-medium text-[#e5be9f]">{f.memorySampleLabel}</span>
              <span className="text-xs text-[#c4bfb6]">
                {isLocked ? f.lockedHint : f.unlockedHint}
              </span>
            </div>

            {/* Live memory fragment readout separated by clean hairlines rather than a nested card */}
            <div
              aria-live="polite"
              className="my-5 flex min-h-[84px] items-center border-y border-white/10 py-5"
            >
              <p
                className={`font-editorial text-[18px] leading-7 transition-colors duration-200 ${
                  isForgotten ? "italic text-[#b8b3aa]" : "text-[#faf4ec]"
                }`}
              >
                {isForgotten ? f.previewForgotten : f.previewMemory}
              </p>
            </div>

            {/* Lock/Unlock with contextual icon blur-scale + Asymmetric Hold-to-Forget */}
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleToggleLock}
                aria-pressed={isLocked}
                className="home-pressable inline-flex min-h-11 items-center gap-2.5 rounded-xl bg-white/[0.07] pl-3.5 pr-4 text-xs font-medium text-[#faf4ec] shadow-[var(--surface-ring-dark)] hover:bg-white/[0.12] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dfab8c]"
              >
                <span className="relative flex h-4 w-4 items-center justify-center" aria-hidden="true">
                  <Lock
                    style={{ transitionTimingFunction: "cubic-bezier(0.2, 0, 0, 1)" }}
                    className={`absolute h-3.5 w-3.5 text-[#e7be9f] transition-[transform,opacity,filter] duration-200 ${
                      isLocked
                        ? "scale-100 opacity-100 blur-0"
                        : "scale-[0.25] opacity-0 blur-[4px]"
                    }`}
                    strokeWidth={1.75}
                  />
                  <Unlock
                    style={{ transitionTimingFunction: "cubic-bezier(0.2, 0, 0, 1)" }}
                    className={`absolute h-3.5 w-3.5 text-[#e7be9f] transition-[transform,opacity,filter] duration-200 ${
                      isLocked
                        ? "scale-[0.25] opacity-0 blur-[4px]"
                        : "scale-100 opacity-100 blur-0"
                    }`}
                    strokeWidth={1.75}
                  />
                </span>
                <span>{isLocked ? f.unlockAction : f.lockAction}</span>
              </button>

              {!isForgotten ? (
                <button
                  type="button"
                  disabled={isLocked}
                  onPointerDown={(e) => {
                    if (e.pointerType === "mouse" && e.button !== 0) return;
                    try {
                      e.currentTarget.setPointerCapture(e.pointerId);
                    } catch {
                      // Synthetic events without an active pointerId fall back cleanly.
                    }
                    beginHoldForget();
                  }}
                  onMouseDown={(e) => {
                    if (e.button !== 0) return;
                    beginHoldForget();
                  }}
                  onPointerUp={(e) => {
                    try {
                      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                        e.currentTarget.releasePointerCapture(e.pointerId);
                      }
                    } catch {
                      // Ignore release errors on non-captured synthetic pointers.
                    }
                    clearHoldTimer();
                  }}
                  onMouseUp={clearHoldTimer}
                  onPointerCancel={clearHoldTimer}
                  onLostPointerCapture={clearHoldTimer}
                  onBlur={clearHoldTimer}
                  onContextMenu={(e) => e.preventDefault()}
                  onKeyDown={(e) => {
                    if ((e.key === "Enter" || e.key === " ") && !isLocked) {
                      e.preventDefault();
                      clearHoldTimer();
                      setIsForgotten(true);
                    }
                  }}
                  className="home-pressable relative inline-flex min-h-11 touch-none select-none items-center justify-center overflow-hidden rounded-xl bg-white/[0.05] px-5 text-xs font-medium text-[#f0e8dc] shadow-[var(--surface-ring-dark)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dfab8c] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <span
                    aria-hidden="true"
                    data-holding={isHolding ? "true" : "false"}
                    className="hold-fill-overlay pointer-events-none absolute inset-0 bg-[#9e4323]"
                  />
                  <span
                    className={`relative z-10 inline-grid place-items-center transition-colors duration-150 ${
                      isHolding ? "text-[#fffaf4]" : "text-inherit"
                    }`}
                  >
                    <span
                      aria-hidden={isHolding}
                      className={`col-start-1 row-start-1 ${isHolding ? "invisible" : "visible"}`}
                    >
                      {f.holdToForget}
                    </span>
                    <span
                      aria-hidden={!isHolding}
                      className={`col-start-1 row-start-1 ${isHolding ? "visible" : "invisible"}`}
                    >
                      {f.holdingForget}
                    </span>
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsForgotten(false)}
                  className="home-pressable inline-flex min-h-11 items-center gap-2 rounded-xl bg-white/[0.07] px-4 text-xs font-medium text-[#ecc7b0] shadow-[var(--surface-ring-dark)] hover:bg-white/[0.12] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dfab8c]"
                >
                  <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>{f.restorePreview}</span>
                </button>
              )}
            </div>

            <p id="home-local-demo-note" className="mt-5 text-xs leading-5 text-[#b9b4ab]">
              {f.localDemo}
            </p>
          </div>
        </div>

        {/* Quiet Bilingual, Multi-device & Honest Membership Band */}
        <div className="mt-14 grid gap-6 border-t border-white/10 pt-9 lg:grid-cols-2 lg:gap-16">
          <div>
            <h3 className="font-editorial text-2xl font-normal text-[#faf4ec]">
              {f.bilingualHeading}
            </h3>
            <p className="mt-2.5 max-w-[54ch] text-sm leading-7 text-[#c7c2ba]">
              {f.bilingualBody}
            </p>
          </div>
          <div className="flex items-center">
            <p className="max-w-[54ch] text-sm leading-7 text-[#e3c4ae]">{f.membershipLine}</p>
          </div>
        </div>
      </section>

      {/* 4. FIRST LIGHT CLOSING CTA */}
      <section className="relative mx-auto max-w-4xl px-6 pb-20 pt-16 text-center sm:px-10 lg:pb-28 lg:pt-24">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-80"
          style={{
            background:
              "radial-gradient(62% 88% at 50% 100%, oklch(0.6 0.115 38 / 0.22) 0%, oklch(0.45 0.05 30 / 0.06) 52%, transparent 100%)",
          }}
        />

        <div className="relative">
          <h2 className="font-editorial text-4xl font-normal leading-[1.16] tracking-[-0.025em] text-[#faf5ed] sm:text-5xl">
            {f.closingTitle}
          </h2>
          <p className="mx-auto mt-5 max-w-[44ch] text-base leading-8 text-[#cfc9c0]">
            {f.closingBody}
          </p>

          <div className="mt-8 flex flex-col items-center justify-center gap-5 sm:flex-row">
            <Link
              href={primaryHref}
              className="home-cta-primary inline-flex min-h-12 w-full items-center justify-center rounded-full px-9 text-sm font-medium text-[#fffaf4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e3a888] focus-visible:ring-offset-2 focus-visible:ring-offset-[#1a1d26] sm:w-auto"
            >
              {primaryLabel}
            </Link>
            <Link
              href="/pricing"
              className="home-pressable inline-flex min-h-11 items-center px-3 text-sm font-medium text-[#e2dbd0] underline decoration-white/30 underline-offset-8 hover:text-[#faf4ec] hover:decoration-[#dfab8c]"
            >
              {f.viewPricing}
            </Link>
          </div>
          <p className="mt-6 text-xs text-[#b8b3aa]">{t.adultNote}</p>
        </div>
      </section>

      {/* MINIMAL FOOTER */}
      <footer className="relative border-t border-white/10">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-6 py-8 text-xs text-[#c2bdb4] sm:px-10 md:flex-row md:items-center md:justify-between lg:px-16">
          <Link
            href="/"
            className="inline-flex min-h-10 items-center gap-2.5 text-[#faf4ec] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dfab8c]"
            aria-label="Amara home"
          >
            <span
              className="flex h-5 w-5 items-center justify-center rounded-full border border-[#e7be9f]"
              aria-hidden="true"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[#e7be9f]" />
            </span>
            <span className="font-editorial text-xl tracking-[-0.025em]">Amara</span>
          </Link>

          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <Link href="/privacy" className="py-1.5 transition-colors duration-150 hover:text-[#faf4ec]">
              {f.privacy}
            </Link>
            <Link href="/terms" className="py-1.5 transition-colors duration-150 hover:text-[#faf4ec]">
              {f.terms}
            </Link>
            <Link href="/cancellation" className="py-1.5 transition-colors duration-150 hover:text-[#faf4ec]">
              {f.cancellation}
            </Link>
            <Link href="/content-policy" className="py-1.5 transition-colors duration-150 hover:text-[#faf4ec]">
              {f.contentPolicy}
            </Link>
            <Link href="/contact" className="py-1.5 transition-colors duration-150 hover:text-[#faf4ec]">
              {f.contact}
            </Link>
          </div>

          <p>© Amara</p>
        </div>
      </footer>
    </div>
  );
}
