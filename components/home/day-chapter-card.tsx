"use client";

import Link from "next/link";
import { MoonStar, Sparkles } from "lucide-react";
import type { DayChapterCopy, DreamCopy, HomePageCopy, LateNightCopy } from "@/lib/home-copy";

/** Highlights a recalled phrase inside Amara's response with a warm terracotta underline wash. */
export function HighlightedSpeech({
  text,
  phrase,
  isDusk,
}: {
  text: string;
  phrase: string;
  isDusk: boolean;
}) {
  if (!phrase) return <>{text}</>;
  const idx = text.indexOf(phrase);
  if (idx === -1) return <>{text}</>;
  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + phrase.length);
  const after = text.slice(idx + phrase.length);

  return (
    <>
      {before}
      <mark
        className={`rounded-[3px] px-1 text-inherit transition-colors duration-200 ${
          isDusk
            ? "bg-[#9e4323]/[0.15] underline decoration-[#83351c]/65 decoration-[1.5px] underline-offset-[5px]"
            : "bg-[#9e4323]/[0.1] underline decoration-[#9e4323]/55 decoration-[1.5px] underline-offset-[5px]"
        }`}
      >
        {match}
      </mark>
      {after}
    </>
  );
}

export function DayChapterSpread({
  chapter,
  chapterIdx,
  scenarioId,
  activeTraceIdx,
  onSelectTrace,
  youLabel,
  amaraLabel,
  memoryLinkLabel,
  exampleBadge,
}: {
  chapter: DayChapterCopy;
  chapterIdx: number;
  scenarioId: string;
  activeTraceIdx: number;
  onSelectTrace: (chapterIdx: number, traceIdx: number) => void;
  youLabel: string;
  amaraLabel: string;
  memoryLinkLabel: string;
  exampleBadge: string;
}) {
  const isDusk = chapter.id === "dusk";
  const selectedTrace = chapter.traces[activeTraceIdx] ?? chapter.traces[0];
  const ruleColor = isDusk ? "border-[#3c271c]/15" : "border-[#201c18]/10";
  const mutedText = isDusk ? "text-[#4a392f]" : "text-[#5f564c]";
  const surfaceTint = isDusk ? "bg-[#fffaf3]/60" : "bg-[#fffdf9]/70";

  return (
    <div
      key={`${scenarioId}-${chapter.id}`}
      className="trace-crossfade mx-auto w-full max-w-6xl"
    >
      {/* Lead with the heading cleanly (zero eyebrow kicker above h2) */}
      <div className="max-w-3xl">
        <h2 className="font-editorial text-[1.75rem] font-normal leading-[1.24] tracking-[-0.024em] text-[#1f1b17] sm:text-[2.25rem]">
          {chapter.headline}
        </h2>

        {/* Time & chapter setting bar beneath the heading */}
        <div className={`mt-4 flex flex-wrap items-baseline justify-between gap-3 border-b pb-4 ${ruleColor}`}>
          <div className="flex items-baseline gap-3.5">
            <span className="font-editorial text-2xl font-normal tabular-nums tracking-[-0.025em] text-[#9e4323] sm:text-3xl">
              {chapter.time}
            </span>
            <span className={`text-xs sm:text-[13px] ${mutedText}`}>{chapter.period}</span>
          </div>
          <span className={`text-[11px] ${mutedText}`}>{exampleBadge}</span>
        </div>
      </div>

      <div className="mt-8 grid items-start gap-8 lg:grid-cols-[minmax(0,1.28fr)_minmax(0,0.72fr)] lg:gap-12">
        {/* Spoken exchange — immediately visible from default, zero unmounted/opacity-0 gaps */}
        <div className="min-w-0 space-y-6">
          {/* User message */}
          <div
            className={`max-w-[54ch] rounded-2xl px-5 py-4 ${surfaceTint}`}
            style={{ boxShadow: "var(--surface-ring-light)" }}
          >
            <p className={`text-xs font-medium ${mutedText}`}>
              {youLabel}
              <span className="ml-2 font-normal tabular-nums">{chapter.userTime}</span>
            </p>
            <p className="mt-1.5 text-[15px] leading-[1.8] text-[#2f2923] sm:text-[15.5px]">
              {chapter.userText}
            </p>
          </div>

          {/* Amara response */}
          <div className="max-w-[58ch] pl-1 sm:pl-3">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#8f3b1e]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#9e4323]" aria-hidden="true" />
              <span>{amaraLabel}</span>
              <span className={`font-normal tabular-nums ${mutedText}`}>{chapter.amaraTime}</span>
              <span
                className={`ml-1 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                  isDusk
                    ? "bg-[#9e4323]/[0.14] text-[#7a2f16]"
                    : "bg-[#9e4323]/[0.09] text-[#8c3b1f]"
                }`}
              >
                <Sparkles className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                <span>{selectedTrace.when}</span>
              </span>
            </div>

            <p className="mt-2.5 font-editorial text-[19px] leading-[1.85] text-[#1b1714] sm:text-[21px]">
              <HighlightedSpeech
                text={chapter.amaraText}
                phrase={selectedTrace.highlightPhrase}
                isDusk={isDusk}
              />
            </p>

            <p className={`mt-5 text-xs ${mutedText}`}>{chapter.footnote}</p>
          </div>
        </div>

        {/* Connected Memory Resonance Panel (tappable on mobile & desktop, zero nested cards) */}
        <aside
          className={`min-w-0 rounded-2xl p-5 sm:p-6 ${surfaceTint}`}
          style={{ boxShadow: "var(--surface-ring-light)" }}
          aria-label={memoryLinkLabel}
        >
          <div className={`flex items-center justify-between gap-2 border-b pb-3 text-xs ${ruleColor}`}>
            <span className="font-medium text-[#8f3b1e]">{memoryLinkLabel}</span>
            <span className="tabular-nums text-[#695f54]">
              {activeTraceIdx + 1} / {chapter.traces.length}
            </span>
          </div>

          <div className={`divide-y ${isDusk ? "divide-[#3c271c]/15" : "divide-[#201c18]/10"}`}>
            {chapter.traces.map((trace, tIdx) => {
              const selected = activeTraceIdx === tIdx;
              return (
                <button
                  key={trace.id}
                  type="button"
                  onClick={() => onSelectTrace(chapterIdx, tIdx)}
                  aria-pressed={selected}
                  className="home-pressable group block w-full py-4 text-left first:pt-4 last:pb-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9e4323]"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span
                      className={`inline-flex items-center gap-2 font-medium transition-colors duration-150 ${
                        selected ? "text-[#8f3b1e]" : `${mutedText} group-hover:text-[#201c18]`
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`h-2 w-2 rounded-full transition-transform duration-150 ${
                          selected ? "scale-110 bg-[#9e4323]" : "bg-[#201c18]/25"
                        }`}
                      />
                      <span>{trace.label}</span>
                    </span>
                    <span className={`text-[11px] ${mutedText}`}>{trace.when}</span>
                  </div>

                  <p
                    className={`mt-1.5 font-editorial text-[16px] leading-6 transition-colors duration-150 ${
                      selected ? "text-[#1e1a16]" : "text-[#494139] group-hover:text-[#1e1a16]"
                    }`}
                  >
                    {trace.title}
                  </p>

                  <p
                    className={`mt-1 text-xs leading-6 transition-opacity duration-150 ${mutedText} ${
                      selected ? "opacity-100" : "opacity-75 group-hover:opacity-95"
                    }`}
                  >
                    {trace.detail}
                  </p>
                </button>
              );
            })}
          </div>
        </aside>
      </div>
    </div>
  );
}

export function LateNightSpread({
  lateNight,
  scenarioId,
  youLabel,
  amaraLabel,
}: {
  lateNight: LateNightCopy;
  scenarioId: string;
  youLabel: string;
  amaraLabel: string;
}) {
  return (
    <div
      key={`${scenarioId}-night`}
      className="trace-crossfade mx-auto w-full max-w-3xl text-[#f4eee5]"
    >
      {/* Heading first — no eyebrow kicker */}
      <h2 className="font-editorial text-[1.8rem] font-normal leading-[1.24] tracking-[-0.024em] text-[#faf5ed] sm:text-[2.3rem]">
        {lateNight.headline}
      </h2>

      <div className="mt-4 flex items-baseline gap-3.5 border-b border-white/15 pb-4">
        <span className="font-editorial text-2xl font-light tabular-nums tracking-[-0.025em] text-[#e7be9f] sm:text-3xl">
          {lateNight.time}
        </span>
        <span className="text-xs text-[#c7c2ba]">{lateNight.period}</span>
      </div>

      <div className="mt-8 space-y-7">
        <div
          className="max-w-[50ch] rounded-2xl bg-white/[0.045] px-5 py-4"
          style={{ boxShadow: "var(--surface-ring-dark)" }}
        >
          <p className="text-xs font-medium text-[#c8c3bb]">
            {youLabel}
            <span className="ml-2 font-normal tabular-nums">{lateNight.userTime}</span>
          </p>
          <p className="mt-1.5 text-[15px] leading-8 text-[#e6dfd5]">{lateNight.userText}</p>
        </div>

        <div className="max-w-[54ch] pl-1 sm:pl-3">
          <p className="flex items-center gap-2 text-xs font-medium text-[#e7be9f]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#e7be9f]" aria-hidden="true" />
            <span>{amaraLabel}</span>
            <span className="font-normal tabular-nums text-[#c7c2ba]">{lateNight.amaraTime}</span>
          </p>
          <p className="mt-2.5 font-editorial text-[20px] leading-[1.85] text-[#faf4ec] sm:text-[22px]">
            {lateNight.amaraText}
          </p>
        </div>
      </div>

      <p className="mt-9 text-xs leading-6 text-[#b9b5ae]">{lateNight.driftCaption}</p>
    </div>
  );
}

export function DreamManuscript({
  t,
  dream,
  scenarioId,
  activeSourceIdx,
  onSelectSource,
  primaryHref,
  primaryLabel,
}: {
  t: HomePageCopy;
  dream: DreamCopy;
  scenarioId: string;
  activeSourceIdx: number;
  onSelectSource: (idx: number) => void;
  primaryHref: string;
  primaryLabel: string;
}) {
  const selectedSource = dream.sources[activeSourceIdx] ?? dream.sources[0];

  return (
    <div key={`${scenarioId}-dream`} className="trace-crossfade mx-auto w-full max-w-3xl text-[#f4eee5]">
      <article aria-labelledby="dream-manuscript-title">
        {/* Heading leads cleanly */}
        <h2
          id="dream-manuscript-title"
          className="font-editorial text-3xl font-normal leading-[1.2] tracking-[-0.025em] text-[#faf5ed] sm:text-[2.6rem]"
        >
          {dream.title}
        </h2>

        <div className="mt-4 flex flex-wrap items-baseline justify-between gap-3 border-b border-white/15 pb-4">
          <div className="flex items-center gap-3">
            <span className="font-editorial text-2xl font-light tabular-nums tracking-[-0.025em] text-[#e7be9f] sm:text-3xl">
              {dream.time}
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#e3bca0]">
              <MoonStar className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>{dream.label}</span>
            </span>
          </div>
          <span className="text-xs text-[#c2beb7]">{dream.boundary}</span>
        </div>

        <p className="mt-6 max-w-[60ch] font-editorial text-[17.5px] leading-[1.95] text-[#ede6dc] sm:text-[19.5px]">
          {dream.body}
        </p>

        {/* Interactive REM trace anchors */}
        <div className="mt-8 border-t border-white/15 pt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-medium text-[#d8d2c9]">{dream.sourcesHeading}</span>
            <div
              className="flex flex-wrap gap-2"
              role="group"
              aria-label={dream.sourcesHeading}
            >
              {dream.sources.map((src, idx) => {
                const active = idx === activeSourceIdx;
                return (
                  <button
                    key={src.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onSelectSource(idx)}
                    className={`home-pressable min-h-10 rounded-full px-3.5 text-xs font-medium transition-[background-color,color,box-shadow,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dfab8c] ${
                      active
                        ? "bg-[#e7be9f]/20 text-[#faf3ea] shadow-[0_0_0_1px_oklch(0.78_0.07_48/0.45)]"
                        : "bg-white/[0.06] text-[#c5c0b8] hover:bg-white/[0.12] hover:text-[#f4eee5]"
                    }`}
                  >
                    {src.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div
            key={selectedSource.id}
            aria-live="polite"
            className="trace-crossfade mt-4 rounded-2xl bg-white/[0.045] px-5 py-4 text-xs leading-6"
            style={{ boxShadow: "var(--surface-ring-dark)" }}
          >
            <p className="text-[#f2ece2]">
              <span className="mr-2 font-medium text-[#e7be9f]">{selectedSource.when}</span>
              {selectedSource.fragment}
            </p>
            <p className="mt-1.5 text-[#c7c2ba]">{selectedSource.echo}</p>
          </div>
        </div>

        <div className="mt-6 flex flex-col gap-1.5 border-t border-white/10 pt-4 text-xs leading-6">
          <p className="text-[#e2dbd0]">
            <span className="mr-2 font-medium text-[#e7be9f]">{dream.wakingLabel}</span>
            {dream.wakingHook}
          </p>
          <p className="text-[11.5px] text-[#b5b1aa]">{dream.disclaimer}</p>
        </div>
      </article>

      {/* Peak-End Mid-Page Conversion Bridge right after waking from the dream */}
      <div
        className="mt-14 rounded-2xl bg-white/[0.045] p-6 sm:p-8"
        style={{ boxShadow: "var(--surface-ring-dark)" }}
      >
        <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="max-w-lg">
            <h3 className="font-editorial text-2xl font-normal leading-snug text-[#faf4ec]">
              {t.midCtaHeading}
            </h3>
            <p className="mt-2 text-sm leading-6 text-[#cbc6be]">{t.midCtaBody}</p>
            <p className="mt-2 text-xs text-[#e3bca0]">{t.midCtaFreeNote}</p>
          </div>

          <div className="shrink-0">
            <Link
              href={primaryHref}
              className="home-cta-primary inline-flex min-h-12 items-center justify-center rounded-full px-7 text-sm font-medium text-[#fffaf4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e3a888] focus-visible:ring-offset-2 focus-visible:ring-offset-[#181c26]"
            >
              {primaryLabel}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
