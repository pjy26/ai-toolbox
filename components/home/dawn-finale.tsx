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
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-64"
        style={{
          background:
            "radial-gradient(66% 100% at 50% 0%, oklch(0.62 0.11 38 / 0.1) 0%, oklch(0.5 0.05 320 / 0.03) 48%, transparent 100%)",
        }}
      />

      <section
        id="your-say"
        aria-labelledby="finale-control-heading"
        className="relative mx-auto max-w-2xl scroll-mt-24 px-6 py-24 sm:px-10 lg:py-32"
      >
        <p className="mb-5 text-xs font-medium tracking-[0.14em] text-[#e2bfa9]">06:30 · {t.railStops[0].label}</p>
        <h2
          id="finale-control-heading"
          className="font-editorial text-3xl font-normal leading-[1.22] tracking-[-0.025em] text-[#faf4ec] sm:text-[2.35rem]"
        >
          {f.controlHeading}
        </h2>
        <p className="mt-4 max-w-[48ch] text-base leading-[1.85] text-[#d5cfc6]">
          {f.controlBody}
        </p>

        <div className="mt-10 border-y border-white/10 py-7">
          <div aria-live="polite" className="flex min-h-[76px] items-center">
            <p
              className={`font-editorial text-[20px] leading-8 transition-colors duration-200 ${
                isForgotten ? "italic text-[#b8b3aa]" : "text-[#faf4ec]"
              }`}
            >
              {isForgotten ? f.previewForgotten : f.previewMemory}
            </p>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3">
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
                className="home-pressable relative inline-flex min-h-11 touch-none select-none items-center justify-center overflow-hidden rounded-full bg-white/[0.08] px-5 text-xs font-medium text-[#faf4ec] shadow-[var(--surface-ring-dark)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dfab8c] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <span
                  aria-hidden="true"
                  data-holding={isHolding ? "true" : "false"}
                  className="hold-fill-overlay pointer-events-none absolute inset-0 bg-[#9e4323]"
                />
                <span className={`relative z-10 inline-grid place-items-center transition-colors duration-150 ${isHolding ? "text-[#fffaf4]" : "text-inherit"}`}>
                  <span aria-hidden={isHolding} className={`col-start-1 row-start-1 ${isHolding ? "invisible" : "visible"}`}>
                    {f.holdToForget}
                  </span>
                  <span aria-hidden={!isHolding} className={`col-start-1 row-start-1 ${isHolding ? "visible" : "invisible"}`}>
                    {f.holdingForget}
                  </span>
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setIsForgotten(false)}
                className="home-pressable inline-flex min-h-11 items-center gap-2 rounded-full bg-white/[0.08] px-4 text-xs font-medium text-[#ecc7b0] shadow-[var(--surface-ring-dark)] hover:bg-white/[0.12] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dfab8c]"
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>{f.restorePreview}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleToggleLock}
              aria-pressed={isLocked}
              className="home-pressable inline-flex min-h-11 items-center gap-2 rounded-full bg-white/[0.04] px-4 text-xs text-[#cfc9c0] hover:bg-white/[0.09] hover:text-[#faf4ec] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dfab8c]"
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

        <p className="mt-5 text-xs leading-6 text-[#c2bcb3]">{f.controlTags.join(" · ")}</p>
      </section>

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

      <footer className="relative border-t border-white/10">
        <div className="mx-auto max-w-6xl space-y-5 px-6 py-8 text-xs text-[#b9b4ab] sm:px-10 lg:px-16">
          <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
            <Link
              href="/"
              className="inline-flex min-h-10 items-center gap-2.5 text-[#faf4ec] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dfab8c]"
              aria-label="Amara home"
            >
              <span className="flex h-5 w-5 items-center justify-center rounded-full border border-[#e7be9f]" aria-hidden="true">
                <span className="h-1.5 w-1.5 rounded-full bg-[#e7be9f]" />
              </span>
              <span className="font-editorial text-xl tracking-[-0.025em]">Amara</span>
            </Link>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              <Link href="/privacy" className="py-1.5 transition-colors duration-150 hover:text-[#faf4ec]">{f.privacy}</Link>
              <Link href="/terms" className="py-1.5 transition-colors duration-150 hover:text-[#faf4ec]">{f.terms}</Link>
              <Link href="/cancellation" className="py-1.5 transition-colors duration-150 hover:text-[#faf4ec]">{f.cancellation}</Link>
              <Link href="/content-policy" className="py-1.5 transition-colors duration-150 hover:text-[#faf4ec]">{f.contentPolicy}</Link>
              <Link href="/contact" className="py-1.5 transition-colors duration-150 hover:text-[#faf4ec]">{f.contact}</Link>
            </div>
            <p>© Amara</p>
          </div>
          <div className="space-y-1 border-t border-white/[0.08] pt-4 text-[11.5px] leading-5 text-[#aaa49b]">
            <p>{f.footerNote}</p>
            <p>{t.adultNote}</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
