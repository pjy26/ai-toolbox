"use client";

import { ArrowDown, Play, Sparkles } from "lucide-react";
import type { DayScenarioCopy, HomePageCopy } from "@/lib/home-copy";

interface HeroThreadPreviewProps {
  t: HomePageCopy;
  scenarios: DayScenarioCopy[];
  activeScenarioIdx: number;
  onSelectScenario: (idx: number) => void;
  onFollowDay: () => void;
  onToggleAutoPlay: () => void;
  isAutoPlaying: boolean;
}

export function HeroThreadPreview({
  t,
  scenarios,
  activeScenarioIdx,
  onSelectScenario,
  onFollowDay,
  onToggleAutoPlay,
  isAutoPlaying,
}: HeroThreadPreviewProps) {
  const scenario = scenarios[activeScenarioIdx] ?? scenarios[0];
  const morning = scenario.chapters[0];
  const firstTrace = morning.traces[0];

  const highlightedReply = (() => {
    const phrase = firstTrace?.highlightPhrase ?? "";
    if (!phrase) return morning.amaraText;
    const idx = morning.amaraText.indexOf(phrase);
    if (idx === -1) return morning.amaraText;
    return (
      <>
        {morning.amaraText.slice(0, idx)}
        <mark className="rounded-[3px] bg-[#9e4323]/[0.11] px-1 text-inherit underline decoration-[#9e4323]/55 decoration-[1px] underline-offset-[5px]">
          {morning.amaraText.slice(idx, idx + phrase.length)}
        </mark>
        {morning.amaraText.slice(idx + phrase.length)}
      </>
    );
  })();

  return (
    <div
      className="rounded-2xl bg-[#fdfbf7]/90 p-5 backdrop-blur-md sm:p-7"
      data-translucent="true"
      style={{ boxShadow: "var(--surface-ring-light)" }}
    >
      {/* Scenario switcher tabs */}
      <div className="flex flex-col gap-3 border-b border-[#201c18]/[0.08] pb-4">
        <div className="flex items-center justify-between gap-3 text-xs text-[#5e554b]">
          <span>{t.scenarioPrompt}</span>
          <span className="font-editorial text-sm tabular-nums text-[#8c3d22]">08:15 → 02:18</span>
        </div>

        <div
          role="tablist"
          aria-label={t.scenarioPickerAria}
          className="flex flex-wrap gap-2"
        >
          {scenarios.map((item, idx) => {
            const selected = idx === activeScenarioIdx;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onSelectScenario(idx)}
                className={`home-pressable min-h-10 rounded-full px-3.5 text-xs font-medium transition-[background-color,color,box-shadow,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9e4323] ${
                  selected
                    ? "bg-[#9e4323] text-[#fffaf4] shadow-[0_2px_8px_-2px_oklch(0.44_0.12_36/0.4)]"
                    : "bg-[#201c18]/[0.05] text-[#4e463d] hover:bg-[#201c18]/[0.09] hover:text-[#201c18]"
                }`}
              >
                {item.pillLabel}
              </button>
            );
          })}
        </div>
      </div>

      {/* Live morphing preview for the chosen morning thread */}
      <div key={scenario.id} className="trace-crossfade pt-4">
        {/* Recalled past memory pill */}
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium text-[#8c3d22]">
            <Sparkles className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>{scenario.seedWhen}</span>
          </span>
          <span className="text-[11px] text-[#665d53]">{scenario.moodSummary}</span>
        </div>
        <p className="mt-1.5 font-editorial text-[15px] italic leading-6 text-[#4a4138]">
          {scenario.seedQuote}
        </p>

        {/* Compact 08:15 exchange */}
        <div className="mt-4 space-y-3.5 border-t border-[#201c18]/[0.08] pt-4">
          <div>
            <p className="text-[11px] font-medium text-[#665d53]">
              {t.youLabel}
              <span className="ml-2 font-normal tabular-nums">{morning.userTime}</span>
            </p>
            <p className="mt-1 text-[13.5px] leading-6 text-[#38312a]">{morning.userText}</p>
          </div>

          <div>
            <p className="flex items-center gap-1.5 text-[11px] font-medium text-[#8c3d22]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#9e4323]" aria-hidden="true" />
              <span>{t.amaraLabel}</span>
              <span className="ml-1 font-normal tabular-nums text-[#665d53]">{morning.amaraTime}</span>
            </p>
            <p className="mt-1 font-editorial text-[16px] leading-[1.75] text-[#1e1a16]">
              {highlightedReply}
            </p>
          </div>
        </div>

        {/* Direct actions: step down into 08:15 or auto-stroll */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#201c18]/[0.08] pt-4">
          <button
            type="button"
            onClick={onFollowDay}
            className="home-pressable group inline-flex min-h-10 items-center gap-2 text-xs font-medium text-[#8c3d22] hover:text-[#6e2d17] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9e4323]"
          >
            <span>{t.heroFollowAction}</span>
            <ArrowDown
              className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-y-0.5"
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            onClick={onToggleAutoPlay}
            aria-pressed={isAutoPlaying}
            className="home-pressable inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[#201c18]/[0.055] px-3.5 text-xs font-medium text-[#3b342d] hover:bg-[#201c18]/[0.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9e4323]"
          >
            <Play className="h-3 w-3 text-[#9e4323]" strokeWidth={2} aria-hidden="true" />
            <span>{isAutoPlaying ? t.autoPlayPause : t.autoPlayStart}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
