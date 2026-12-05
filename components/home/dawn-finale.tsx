"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Lock, RotateCcw, Unlock } from "lucide-react";
import type { HomePageCopy } from "@/lib/home-copy";

interface DawnFinaleProps {
  t: HomePageCopy;
  primaryHref: string;
  primaryLabel: string;
}

export function DawnFinale({ t, primaryHref, primaryLabel }: DawnFinaleProps) {
  const f = t.finale;
  const [letterOpened, setLetterOpened] = useState(false);

  // Start unlocked so visitor can immediately feel Hold-to-Forget in one gesture
  const [isLocked, setIsLocked] = useState(false);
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

  return (
    <div
      className="relative overflow-x-clip text-[#f4eee5]"
      style={{
        background:
          "linear-gradient(180deg, oklch(0.165 0.017 262) 0%, oklch(0.18 0.017 260) 52%, oklch(0.195 0.018 258) 100%)",
      }}
    >
      {/* Subtle horizon warmth bridging from the midnight dream stage */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-48"
        style={{
          background:
            "radial-gradient(66% 100% at 50% 0%, oklch(0.62 0.11 38 / 0.14) 0%, oklch(0.5 0.05 320 / 0.04) 48%, transparent 100%)",
        }}
      />

      {/* 1. HER LETTER — Tactile wax seal & crossed-out hesitation */}
      <section
        id="letters"
        aria-labelledby="finale-letters-heading"
        className="relative mx-auto max-w-2xl scroll-mt-24 px-6 pb-20 pt-24 sm:px-10 lg:pb-28 lg:pt-32"
      >
        <h2
          id="finale-letters-heading"
          className="font-editorial text-3xl font-normal leading-[1.22] tracking-[-0.025em] text-[#faf4ec] sm:text-[2.35rem]"
        >
          {f.lettersHeading}
        </h2>
        <p className="mt-4 max-w-[48ch] text-[15px] leading-[1.85] text-[#cec9c0]">
          {f.lettersBody}
        </p>

        <div className="mt-8">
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
              <svg
                viewBox="0 0 600 220"
                fill="none"
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-40 w-full opacity-40"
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

              <div className="relative flex min-h-[290px] flex-col items-center justify-center text-center sm:min-h-[320px]">
                <h3 className="font-editorial text-2xl font-normal text-[#faf4ec] sm:text-[1.75rem]">
                  {f.sealedTitle}
                </h3>
                <p className="mt-2 text-xs text-[#e2bfa9]">{f.letterSetting}</p>

                <button
                  type="button"
                  onClick={() => setLetterOpened(true)}
                  className="home-pressable group mt-8 inline-flex flex-col items-center gap-3.5 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dfab8c] focus-visible:ring-offset-4 focus-visible:ring-offset-[#191f2c]"
                >
                  <span
                    className="relative flex h-[72px] w-[72px] items-center justify-center rounded-full transition-transform duration-200 ease-out group-hover:-translate-y-0.5"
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
              className="wax-letter-unfold rounded-2xl bg-[#f6efe5] p-7 text-[#24201c] sm:p-10"
              style={{
                boxShadow:
                  "0 24px 52px -24px oklch(0.05 0.01 260 / 0.75), inset 0 1px 0 oklch(1 0 0 / 0.65)",
              }}
            >
              <div className="flex items-center justify-between gap-3 border-b border-[#dfd4c6] pb-3.5">
                <span className="text-xs font-medium text-[#833921]">{f.letterSetting}</span>
                <button
                  type="button"
                  onClick={() => setLetterOpened(false)}
                  className="home-pressable min-h-9 text-xs font-medium text-[#5c5349] underline decoration-[#bda994] underline-offset-4 hover:text-[#24201c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9e4323]"
                >
                  {f.reseal}
                </button>
              </div>

              <div className="mt-6 space-y-5 font-editorial text-[16.5px] leading-[1.9] text-[#2a2520]">
                <p>{f.letterP1}</p>

                <div className="space-y-1.5">
                  <p className="text-[#6e6056] line-through decoration-[#9e4323]/80 decoration-[1.5px]">
                    {f.letterStruck}
                  </p>
                  <p className="font-ui text-xs leading-5 text-[#833921]">
                    {f.letterStruckWhisper}
                  </p>
                </div>

                <p>{f.letterP2}</p>
              </div>

              <p className="mt-7 text-right font-editorial text-lg italic text-[#833921]">
                {f.letterSign}
              </p>
            </article>
          )}
        </div>

        <p className="mt-5 text-xs leading-6 text-[#b9b4ab]">
          {f.letterModes.join(" · ")}
        </p>
      </section>

      {/* 2. YOURS TO KEEP — Single Hold-to-Forget Control Surface */}
      <section
        id="your-say"
        aria-labelledby="finale-control-heading"
        className="mx-auto max-w-2xl scroll-mt-24 border-t border-white/10 px-6 py-20 sm:px-10 lg:py-28"
      >
        <h2
          id="finale-control-heading"
          className="font-editorial text-3xl font-normal leading-[1.22] tracking-[-0.025em] text-[#faf4ec] sm:text-[2.35rem]"
        >
          {f.controlHeading}
        </h2>
        <p className="mt-4 max-w-[48ch] text-[15px] leading-[1.85] text-[#cec9c0]">
          {f.controlBody}
        </p>

        <div
          className="mt-8 rounded-2xl bg-white/[0.04] p-6 sm:p-8"
          style={{ boxShadow: "var(--surface-ring-dark)" }}
        >
          <div
            aria-live="polite"
            className="flex min-h-[76px] items-center border-b border-white/10 pb-5"
          >
            <p
              className={`font-editorial text-[18px] leading-8 transition-colors duration-200 ${
                isForgotten ? "italic text-[#b8b3aa]" : "text-[#faf4ec]"
              }`}
            >
              {isForgotten ? f.previewForgotten : f.previewMemory}
            </p>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-3">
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
                className="home-pressable relative inline-flex min-h-11 touch-none select-none items-center justify-center overflow-hidden rounded-xl bg-white/[0.08] px-5 text-xs font-medium text-[#faf4ec] shadow-[var(--surface-ring-dark)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dfab8c] disabled:cursor-not-allowed disabled:opacity-45"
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
                className="home-pressable inline-flex min-h-11 items-center gap-2 rounded-xl bg-white/[0.08] px-4 text-xs font-medium text-[#ecc7b0] shadow-[var(--surface-ring-dark)] hover:bg-white/[0.12] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dfab8c]"
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>{f.restorePreview}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleToggleLock}
              aria-pressed={isLocked}
              className="home-pressable inline-flex min-h-11 items-center gap-2 rounded-xl bg-white/[0.04] px-3.5 text-xs text-[#cfc9c0] hover:bg-white/[0.09] hover:text-[#faf4ec] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dfab8c]"
            >
              {isLocked ? (
                <Lock className="h-3.5 w-3.5 text-[#e7be9f]" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Unlock className="h-3.5 w-3.5 text-[#c7c2ba]" strokeWidth={1.75} aria-hidden="true" />
              )}
              <span>{isLocked ? f.unlockAction : f.lockAction}</span>
            </button>

            {isLocked && <span className="text-xs text-[#c7c2ba]">{f.lockedHint}</span>}
          </div>
        </div>

        <p className="mt-5 text-xs leading-6 text-[#b9b4ab]">
          {f.controlTags.join(" · ")}
        </p>
      </section>

      {/* 3. QUIET CLOSING CTA */}
      <section className="relative mx-auto max-w-2xl px-6 pb-20 pt-14 text-center sm:px-10 lg:pb-24 lg:pt-20">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-72"
          style={{
            background:
              "radial-gradient(62% 88% at 50% 100%, oklch(0.6 0.115 38 / 0.2) 0%, oklch(0.45 0.05 30 / 0.05) 52%, transparent 100%)",
          }}
        />

        <div className="relative">
          <h2 className="font-editorial text-3xl font-normal leading-[1.18] tracking-[-0.025em] text-[#faf5ed] sm:text-5xl">
            {f.closingTitle}
          </h2>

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
        </div>
      </section>

      {/* MINIMAL FOOTER — single home for disclaimers & legal links */}
      <footer className="relative border-t border-white/10">
        <div className="mx-auto max-w-6xl space-y-5 px-6 py-8 text-xs text-[#b9b4ab] sm:px-10 lg:px-16">
          <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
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

          <div className="space-y-1 border-t border-white/[0.08] pt-4 text-[11.5px] leading-5 text-[#9e9990]">
            <p>{f.footerNote}</p>
            <p>{t.adultNote}</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
