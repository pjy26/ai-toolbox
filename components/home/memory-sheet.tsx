"use client";

import Link from "next/link";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { ArrowDown } from "lucide-react";
import type { DayScenarioCopy, HomePageCopy } from "@/lib/home-copy";
import { HighlightedSpeech } from "./day-chapter-card";
import { SheetLetter } from "./sheet-letter";
import { clamp01, lerp, smoothstep } from "./atmosphere-engine";

export interface MemorySheetHandle {
  setProgress: (progress: number) => void;
}

interface MemorySheetProps {
  t: HomePageCopy;
  scenario: DayScenarioCopy;
  primaryHref: string;
  primaryLabel: string;
  reducedMotion: boolean;
  onStartDay: () => void;
  onSelectScenario: (index: number) => void;
  onPulseSource: (index: number) => void;
}

export const MemorySheet = forwardRef<MemorySheetHandle, MemorySheetProps>(function MemorySheet(
  {
    t,
    scenario,
    primaryHref,
    primaryLabel,
    reducedMotion,
    onStartDay,
    onSelectScenario,
    onPulseSource,
  },
  ref,
) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const frontRef = useRef<HTMLDivElement | null>(null);
  const backRef = useRef<HTMLDivElement | null>(null);
  const hingeRefs = useRef<(HTMLDivElement | null)[]>([]);
  const progressRef = useRef(0);
  const applyProgressRef = useRef<((progress: number) => void) | null>(null);
  const [expandedSourceIdx, setExpandedSourceIdx] = useState<number | null>(null);

  useEffect(() => setExpandedSourceIdx(null), [scenario.id]);

  useImperativeHandle(ref, () => ({
    setProgress(progress: number) {
      progressRef.current = clamp01(progress);
      applyProgressRef.current?.(progressRef.current);
    },
  }));

  useEffect(() => {
    const apply = (rawProgress: number) => {
      const root = rootRef.current;
      if (!root) return;
      const p = clamp01(rawProgress);
      const opening1 = smoothstep(0.045, 0.18, p);
      const opening2 = smoothstep(0.24, 0.38, p);
      const opening3 = smoothstep(0.42, 0.56, p);
      const closing = smoothstep(0.655, 0.765, p);
      const turn = smoothstep(0.765, 0.845, p);
      const backRead = smoothstep(0.855, 0.9, p);
      const letterOpen = smoothstep(0.925, 0.99, p);

      const angles = [
        lerp(lerp(lerp(178, 0, opening1), 176, closing), 0, letterOpen),
        lerp(lerp(-178, 0, opening2), -176, closing),
        lerp(lerp(178, 0, opening3), 176, closing),
      ];
      const openingStarts = [0.045, 0.24, 0.42];
      hingeRefs.current.forEach((hinge, index) => {
        if (!hinge) return;
        hinge.style.transform = `rotateY(${angles[index].toFixed(3)}deg)`;
        const hiddenBeforeOpening = p < openingStarts[index];
        const hiddenInsideClosedCover = p >= 0.765 && (index !== 0 || p < 0.925);
        hinge.style.visibility = hiddenBeforeOpening || hiddenInsideClosedCover ? "hidden" : "visible";
      });

      const panelWidth = root.offsetWidth;
      const focus = (
        smoothstep(0.1, 0.21, p) * 0.93 +
        smoothstep(0.29, 0.42, p) * 0.93 +
        smoothstep(0.48, 0.58, p) * 0.93
      ) * (1 - closing);
      let x = -focus * panelWidth;
      const y = 0;
      const orbit = Math.sin(p * Math.PI * 4) * 7 * (1 - closing);
      const rotateX = reducedMotion ? 0 : lerp(9, 3, smoothstep(0, 0.6, p)) * (1 - backRead * 0.7);
      const rotateZ = reducedMotion ? 0 : lerp(-2.2, 0, smoothstep(0, 0.58, p));
      const compact = window.innerWidth < 640;
      const openScale = compact ? 0.94 : 0.86;
      const scale = lerp(lerp(1.02, openScale, smoothstep(0.05, 0.58, p)), compact ? 1 : 0.98, closing);
      const transform = (translateX: number) => `translate3d(${translateX.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotateX(${rotateX.toFixed(3)}deg) rotateY(${(orbit + turn * 180).toFixed(3)}deg) rotateZ(${rotateZ.toFixed(3)}deg) scale(${scale.toFixed(4)})`;
      root.style.transform = transform(x);

      const activeIndex = p < 0.24 ? 0 : p < 0.42 ? 1 : 2;
      const activeFace = p >= 0.925
        ? root.querySelector<HTMLElement>(".sheet-letter-back")
        : p >= 0.045 && p < 0.765
          ? root.querySelector<HTMLElement>(`.sheet-chapter-${activeIndex}`)
          : null;
      if (activeFace) {
        const bounds = activeFace.getBoundingClientRect();
        const focusWeight = p >= 0.925 ? letterOpen : 1 - closing;
        const correction = (window.innerWidth / 2 - (bounds.left + bounds.width / 2)) * focusWeight;
        x += correction / scale;
        root.style.transform = transform(x);
      }
      root.style.setProperty("--sheet-light", `${Math.round(lerp(12, 88, p))}%`);
      root.dataset.side = turn > 0.5 ? "back" : "front";
      root.dataset.phase = p >= 0.925 ? "letter" : p >= 0.765 ? "night" : "day";
      if (frontRef.current) frontRef.current.style.pointerEvents = p < 0.08 ? "auto" : "none";
      if (backRef.current) backRef.current.style.pointerEvents = p > 0.84 && p < 0.925 ? "auto" : "none";
      const letterBack = root.querySelector<HTMLElement>(".sheet-letter-back");
      if (letterBack) letterBack.style.pointerEvents = p > 0.975 ? "auto" : "none";
    };

    applyProgressRef.current = apply;
    apply(progressRef.current);
    const resize = () => apply(progressRef.current);
    window.addEventListener("resize", resize, { passive: true });
    return () => {
      applyProgressRef.current = null;
      window.removeEventListener("resize", resize);
    };
  }, [reducedMotion]);

  return (
    <div className="memory-sheet-stage">
      <div ref={rootRef} className="memory-sheet" data-side="front">
        <div className="sheet-panel sheet-cover">
          <div ref={frontRef} className="sheet-face sheet-front sheet-cover-front">
            <div className="sheet-folio">
              <span>{t.railStops[0].time}</span>
              <span>{t.railStops[0].label}</span>
            </div>
            <div className="sheet-cover-title">
              <h1>{t.heroTitle}</h1>
              <p>{t.heroSubtitle}</p>
            </div>
            <div className="sheet-cover-actions">
              <Link href={primaryHref} className="sheet-primary-action">{primaryLabel}</Link>
              <button type="button" onClick={onStartDay} className="sheet-text-action">
                <span>{t.enterDay}</span>
                <ArrowDown aria-hidden="true" />
              </button>
            </div>
            <div className="sheet-seed-memory">
              <span>{scenario.seedWhen}</span>
              <p>{scenario.seedQuote}</p>
            </div>
          </div>
          <div ref={backRef} className="sheet-face sheet-back sheet-story-back">
            <div className="sheet-back-inner">
              <section className="sheet-night-entry">
                <div className="sheet-folio">
                  <span>{scenario.lateNight.time}</span>
                  <span>{scenario.lateNight.period}</span>
                </div>
                <p className="sheet-dialogue-user"><span>{t.youLabel}</span>{scenario.lateNight.userText}</p>
                <p className="sheet-dialogue-amara"><span>{t.amaraLabel}</span>{scenario.lateNight.amaraText}</p>
              </section>
              <section className="sheet-dream-entry">
                <div className="sheet-folio">
                  <span>{scenario.dream.time}</span>
                  <span>{scenario.dream.label}</span>
                </div>
                <h2>{scenario.dream.title}</h2>
                <p className="sheet-dream-body">{scenario.dream.body}</p>
                <div className="sheet-dream-sources">
                  <span>{scenario.dream.sourcesHeading}</span>
                  {scenario.dream.sources.map((source, index) => (
                    <button
                      key={source.id}
                      type="button"
                      aria-expanded={expandedSourceIdx === index}
                      onClick={() => {
                        setExpandedSourceIdx((current) => current === index ? null : index);
                        onPulseSource(index);
                      }}
                    >
                      {source.label}
                    </button>
                  ))}
                </div>
                <p className="sheet-waking-hook" aria-live="polite">
                  {expandedSourceIdx !== null
                    ? scenario.dream.sources[expandedSourceIdx]?.fragment
                    : scenario.dream.wakingHook}
                </p>
                <div className="sheet-scenario-switch">
                  <span>{t.scenarioSwitchPrompt}</span>
                  <div role="group" aria-label={t.scenarioPickerAria}>
                    {t.scenarios.map((item, index) => (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={item.id === scenario.id}
                        onClick={() => onSelectScenario(index)}
                      >
                        {item.pillLabel}
                      </button>
                    ))}
                  </div>
                </div>
              </section>
            </div>
          </div>

          <ChapterHinge index={0} scenario={scenario} t={t} hingeRefs={hingeRefs} />
        </div>
      </div>
    </div>
  );
});


function ChapterHinge({
  index,
  scenario,
  t,
  hingeRefs,
}: {
  index: number;
  scenario: DayScenarioCopy;
  t: HomePageCopy;
  hingeRefs: { current: (HTMLDivElement | null)[] };
}): import("react").ReactNode {
  const chapter = scenario.chapters[index];
  if (!chapter) return null;
  return (
    <div
      ref={(element) => { hingeRefs.current[index] = element; }}
      className={`sheet-hinge sheet-hinge-${index + 1}`}
    >
      <div className="sheet-panel">
        <div className={`sheet-face sheet-front sheet-chapter-face sheet-chapter-${index}`}>
          <div className="sheet-folio">
            <span>{chapter.time}</span>
            <span>{chapter.period}</span>
          </div>
          <div className="sheet-chapter-number" aria-hidden="true">{String(index + 1).padStart(2, "0")}</div>
          <p className="sheet-dialogue-user"><span>{t.youLabel} · {chapter.userTime}</span>{chapter.userText}</p>
          <p className="sheet-dialogue-amara">
            <span>{t.amaraLabel} · {chapter.amaraTime}</span>
            <HighlightedSpeech text={chapter.amaraText} phrase={chapter.traces[0]?.highlightPhrase ?? ""} isDusk={chapter.id === "dusk"} />
          </p>
          {chapter.traces[0] && (
            <div className="sheet-crease-memory">
              <span>{t.memoryPrefix}</span>
              <p>{chapter.traces[0].when} · {chapter.traces[0].title}</p>
            </div>
          )}
        </div>
        {index === 0 ? (
          <div className="sheet-face sheet-back sheet-letter-back">
            <SheetLetter t={t} />
          </div>
        ) : (
          <div className="sheet-face sheet-back sheet-blank-back" aria-hidden="true" />
        )}
        <ChapterHinge index={index + 1} scenario={scenario} t={t} hingeRefs={hingeRefs} />
      </div>
    </div>
  );
}
