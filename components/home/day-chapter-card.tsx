"use client";

import { useState } from "react";
import type { DayChapterCopy, DayScenarioCopy, DreamCopy, HomePageCopy, LateNightCopy } from "@/lib/home-copy";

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
  scenarioId,
  youLabel,
  amaraLabel,
  memoryPrefix,
}: {
  chapter: DayChapterCopy;
  scenarioId: string;
  youLabel: string;
  amaraLabel: string;
  memoryPrefix: string;
}) {
  const isDusk = chapter.id === "dusk";
  const trace = chapter.traces[0];
  const ruleColor = isDusk ? "border-[#3c271c]/15" : "border-[#201c18]/10";
  const mutedText = isDusk ? "text-[#4a392f]" : "text-[#5f564c]";
  const surfaceTint = isDusk ? "bg-[#fffaf3]/62" : "bg-[#fffdf9]/72";

  return (
    <div
      key={`${scenarioId}-${chapter.id}`}
      className="trace-crossfade mx-auto w-full max-w-2xl"
    >
      <h2
        className={`border-b pb-4 font-editorial text-2xl font-normal tabular-nums tracking-[-0.024em] text-[#1f1b17] sm:text-[1.9rem] ${ruleColor}`}
      >
        {chapter.headline}
      </h2>

      <div className="mt-8 space-y-7">
        {/* User message */}
        <div
          className={`max-w-[50ch] rounded-2xl px-5 py-4 ${surfaceTint}`}
          style={{ boxShadow: "var(--surface-ring-light)" }}
        >
          <p className={`text-xs ${mutedText}`}>
            {youLabel}
            <span className="ml-2 tabular-nums opacity-80">{chapter.userTime}</span>
          </p>
          <p className="mt-1.5 text-[15.5px] leading-[1.8] text-[#2f2923]">
            {chapter.userText}
          </p>
        </div>

        {/* Amara response */}
        <div className="max-w-[56ch] pl-1 sm:pl-2">
          <p className="flex items-center gap-2 text-xs font-medium text-[#8f3b1e]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#9e4323]" aria-hidden="true" />
            <span>{amaraLabel}</span>
            <span className={`font-normal tabular-nums ${mutedText}`}>{chapter.amaraTime}</span>
          </p>

          <p className="mt-2.5 font-editorial text-[20px] leading-[1.85] text-[#1b1714] sm:text-[22px]">
            <HighlightedSpeech
              text={chapter.amaraText}
              phrase={trace?.highlightPhrase ?? ""}
              isDusk={isDusk}
            />
          </p>

          {trace && (
            <p className={`mt-5 text-xs leading-6 ${mutedText}`}>
              <span className="font-medium text-[#8f3b1e]">{memoryPrefix}</span>
              <span aria-hidden="true" className="mx-1.5 opacity-50">·</span>
              <span>{trace.when}</span>
              <span aria-hidden="true" className="mx-1.5 opacity-50">·</span>
              <span>{trace.title}</span>
            </p>
          )}
        </div>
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
      className="trace-crossfade mx-auto w-full max-w-2xl text-[#f4eee5]"
    >
      <h2 className="border-b border-white/15 pb-4 font-editorial text-2xl font-normal tabular-nums tracking-[-0.024em] text-[#faf5ed] sm:text-[1.9rem]">
        {lateNight.headline}
      </h2>

      <div className="mt-9 space-y-8">
        <div
          className="max-w-[48ch] rounded-2xl bg-white/[0.045] px-5 py-4"
          style={{ boxShadow: "var(--surface-ring-dark)" }}
        >
          <p className="text-xs text-[#c8c3bb]">
            {youLabel}
            <span className="ml-2 tabular-nums opacity-80">{lateNight.userTime}</span>
          </p>
          <p className="mt-1.5 text-[15.5px] leading-8 text-[#e6dfd5]">{lateNight.userText}</p>
        </div>

        <div className="max-w-[54ch] pl-1 sm:pl-2">
          <p className="flex items-center gap-2 text-xs font-medium text-[#e7be9f]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#e7be9f]" aria-hidden="true" />
            <span>{amaraLabel}</span>
            <span className="font-normal tabular-nums text-[#c7c2ba]">{lateNight.amaraTime}</span>
          </p>
          <p className="mt-2.5 font-editorial text-[21px] leading-[1.88] text-[#faf4ec] sm:text-[23px]">
            {lateNight.amaraText}
          </p>
        </div>
      </div>
    </div>
  );
}

export function DreamManuscript({
  t,
  dream,
  scenarios,
  activeScenarioIdx,
  onSelectScenario,
  onPulseSource,
}: {
  t: HomePageCopy;
  dream: DreamCopy;
  scenarios: DayScenarioCopy[];
  activeScenarioIdx: number;
  onSelectScenario: (idx: number) => void;
  onPulseSource: (idx: number) => void;
}) {
  const [expandedSourceIdx, setExpandedSourceIdx] = useState<number | null>(null);
  const selectedSource = expandedSourceIdx !== null ? dream.sources[expandedSourceIdx] : null;

  const handleToggleSource = (idx: number) => {
    setExpandedSourceIdx((prev) => (prev === idx ? null : idx));
    onPulseSource(idx);
  };

  return (
    <div key={`${scenarios[activeScenarioIdx]?.id ?? "crowd"}-dream`} className="trace-crossfade mx-auto w-full max-w-2xl text-[#f4eee5]">
      <article aria-labelledby="dream-manuscript-title">
        <div className="border-b border-white/15 pb-4">
          <h2
            id="dream-manuscript-title"
            className="font-editorial text-3xl font-normal leading-[1.22] tracking-[-0.025em] text-[#faf5ed] sm:text-[2.35rem]"
          >
            {dream.title}
          </h2>
          <p className="mt-2 text-xs tabular-nums text-[#d2c5b8]">
            {dream.time} · {dream.label}
          </p>
        </div>

        <p className="mt-7 font-editorial text-[18px] leading-[1.98] text-[#ede6dc] sm:text-[19.5px]">
          {dream.body}
        </p>

        {/* Quiet one-line dream source links (collapsed by default) */}
        <div className="mt-8 border-t border-white/12 pt-5 text-xs leading-6 text-[#c5bfb7]">
          <span className="mr-2 text-[#b8b2aa]">{dream.sourcesHeading}</span>
          {dream.sources.map((src, idx) => {
            const active = expandedSourceIdx === idx;
            return (
              <span key={src.id}>
                {idx > 0 && <span aria-hidden="true" className="mx-1.5 opacity-45">·</span>}
                <button
                  type="button"
                  aria-expanded={active}
                  onClick={() => handleToggleSource(idx)}
                  className={`underline-offset-4 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dfab8c] ${
                    active ? "text-[#f2d0b4] underline" : "text-[#d5cec5] hover:text-[#faf4ec] hover:underline"
                  }`}
                >
                  {src.label}
                </button>
              </span>
            );
          })}

          {selectedSource && (
            <p aria-live="polite" className="trace-crossfade mt-3 text-xs leading-6 text-[#e4dbd0]">
              {selectedSource.fragment}
            </p>
          )}
        </div>

        <p className="mt-6 text-xs leading-6 text-[#d8cfc4]">{dream.wakingHook}</p>
      </article>

      {/* Post-story subtle scenario switcher — zero Hero clutter */}
      <div className="mt-14 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-white/10 pt-6 text-xs text-[#b9b4ab]">
        <span>{t.scenarioSwitchPrompt}</span>
        <div className="flex flex-wrap items-center gap-3" role="group" aria-label={t.scenarioPickerAria}>
          {scenarios.map((item, idx) => {
            const active = idx === activeScenarioIdx;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setExpandedSourceIdx(null);
                  onSelectScenario(idx);
                }}
                className={`min-h-9 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dfab8c] ${
                  active
                    ? "font-medium text-[#f2d0b4] underline decoration-[#e7be9f]/60 underline-offset-4"
                    : "text-[#c2bdb4] hover:text-[#faf4ec]"
                }`}
              >
                {item.pillLabel}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
