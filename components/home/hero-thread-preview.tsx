"use client";

import type { DayScenarioCopy, HomePageCopy } from "@/lib/home-copy";
import { HighlightedSpeech } from "./day-chapter-card";

interface HeroThreadPreviewProps {
  t: HomePageCopy;
  scenario: DayScenarioCopy;
}

export function HeroThreadPreview({ t, scenario }: HeroThreadPreviewProps) {
  const morning = scenario.chapters[0];
  const primaryTrace = morning.traces[0];

  return (
    <div
      key={scenario.id}
      className="trace-crossfade rounded-2xl bg-[#fdfbf7]/90 p-6 backdrop-blur-md sm:p-8"
      data-translucent="true"
      style={{ boxShadow: "var(--surface-ring-light)" }}
    >
      <div className="space-y-5">
        <div>
          <p className="text-xs text-[#6b6257]">
            {t.youLabel}
            <span className="ml-2 tabular-nums opacity-75">{morning.userTime}</span>
          </p>
          <p className="mt-1.5 text-[15px] leading-[1.75] text-[#2f2923]">
            {morning.userText}
          </p>
        </div>

        <div className="border-t border-[#201c18]/[0.08] pt-5">
          <p className="flex items-center gap-2 text-xs font-medium text-[#8c3d22]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#9e4323]" aria-hidden="true" />
            <span>{t.amaraLabel}</span>
            <span className="font-normal tabular-nums text-[#6b6257]">{morning.amaraTime}</span>
          </p>
          <p className="mt-2 font-editorial text-[17.5px] leading-[1.82] text-[#1e1a16] sm:text-[18.5px]">
            <HighlightedSpeech
              text={morning.amaraText}
              phrase={primaryTrace?.highlightPhrase ?? ""}
              isDusk={false}
            />
          </p>
        </div>

        {primaryTrace && (
          <p className="border-t border-[#201c18]/[0.08] pt-4 text-xs leading-5 text-[#6b6257]">
            <span className="font-medium text-[#8c3d22]">{t.memoryPrefix}</span>
            <span aria-hidden="true" className="mx-1.5 opacity-50">·</span>
            <span>{primaryTrace.when}</span>
            <span aria-hidden="true" className="mx-1.5 opacity-50">·</span>
            <span>{primaryTrace.title}</span>
          </p>
        )}
      </div>
    </div>
  );
}
