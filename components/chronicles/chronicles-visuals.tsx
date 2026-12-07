"use client";

import { useId, useState } from "react";
import type { Locale } from "@/lib/i18n";
import type { GentleRhythmPayload, HaloPayload, TideClockPayload } from "@/lib/chronicles";
import type { MoodWeatherCode } from "@/lib/insights-types";

/**
 * 1. IOS Intersecting Halo (Aron IOS + Apple State of Mind + Oura "One Big Thing")
 * Spatial metaphor replacing XP bars and intimacy percentages.
 * Never renders numeric percentages, level labels, or progression rules.
 */
export function IntersectingHalo({
  halo,
  companionName,
  userLabel,
  locale,
}: {
  halo: HaloPayload;
  companionName: string;
  userLabel: string;
  locale: Locale;
}) {
  const uid = useId().replace(/:/g, "");
  const [revealed, setRevealed] = useState(false);

  // Map damped overlap (0.14..0.86) smoothly to circle center distance.
  // Higher overlap -> centers draw closer together organically.
  const clamped = Math.max(0.14, Math.min(0.86, halo.overlap));
  const halfSep = Number((66 - clamped * 44).toFixed(1)); // 60px apart -> 28px apart
  const cxLeft = 160 - halfSep;
  const cxRight = 160 + halfSep;

  return (
    <div className="flex flex-col items-center text-center">
      <button
        type="button"
        onClick={() => setRevealed((v) => !v)}
        aria-expanded={revealed}
        className="group relative flex flex-col items-center rounded-3xl px-4 py-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#a34f3d]/35"
      >
        <svg
          viewBox="0 0 320 184"
          className="h-44 w-full max-w-[320px] overflow-visible sm:h-48"
          role="img"
          aria-label={
            locale === "zh"
              ? `${companionName} 与 ${userLabel} 的相交光环，轻点查看此刻的关系手记`
              : `Intersecting closeness halo for ${companionName} and ${userLabel}; click to read a quiet reflection`
          }
        >
          <defs>
            <radialGradient id={`halo-amara-${uid}`} cx="42%" cy="42%" r="62%">
              <stop offset="0%" stopColor="#cf856c" stopOpacity="0.62" />
              <stop offset="58%" stopColor="#e5b8a4" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#f3dfd2" stopOpacity="0.04" />
            </radialGradient>
            <radialGradient id={`halo-user-${uid}`} cx="58%" cy="46%" r="62%">
              <stop offset="0%" stopColor="#657f97" stopOpacity="0.52" />
              <stop offset="58%" stopColor="#adc0d1" stopOpacity="0.30" />
              <stop offset="100%" stopColor="#dde6ee" stopOpacity="0.04" />
            </radialGradient>
          </defs>

          {/* Subtle ambient paper ring */}
          <ellipse cx="160" cy="92" rx="134" ry="74" fill="none" stroke="#e4dbd0" strokeWidth="0.75" strokeDasharray="2 5" />

          {/* Left organic halo: Amara */}
          <g className="origin-center motion-safe:transition-transform motion-safe:duration-700 group-hover:scale-[1.02]">
            <circle
              cx={cxLeft}
              cy="92"
              r="64"
              fill={`url(#halo-amara-${uid})`}
              style={{ mixBlendMode: "multiply" }}
            />
            <circle
              cx={cxLeft}
              cy="92"
              r="63.5"
              fill="none"
              stroke="#c7836c"
              strokeOpacity="0.28"
              strokeWidth="1"
            />
          </g>

          {/* Right organic halo: User */}
          <g className="origin-center motion-safe:transition-transform motion-safe:duration-700 group-hover:scale-[1.02]">
            <circle
              cx={cxRight}
              cy="92"
              r="64"
              fill={`url(#halo-user-${uid})`}
              style={{ mixBlendMode: "multiply" }}
            />
            <circle
              cx={cxRight}
              cy="92"
              r="63.5"
              fill="none"
              stroke="#678198"
              strokeOpacity="0.28"
              strokeWidth="1"
            />
          </g>

          {/* Quiet peripheral labels */}
          <text
            x={Math.max(36, cxLeft - 38)}
            y="174"
            textAnchor="middle"
            className="fill-[#8b7a6f] text-[10px]"
          >
            {companionName}
          </text>
          <text
            x={Math.min(284, cxRight + 38)}
            y="174"
            textAnchor="middle"
            className="fill-[#6c7c8a] text-[10px]"
          >
            {userLabel}
          </text>
        </svg>

        <p className="mt-1 text-sm font-medium text-[#3b352e]">{halo.subtitle}</p>
        <span className="mt-1.5 text-xs text-[#8d8377] underline decoration-[#d3c7b8] underline-offset-4 transition-colors group-hover:text-[#7c4536]">
          {revealed
            ? locale === "zh"
              ? "收起这句手记"
              : "Hide note"
            : locale === "zh"
              ? "轻点光环，读一句此刻的默契"
              : "Tap the halo to read a quiet note"}
        </span>
      </button>

      {revealed && (
        <div
          className="mt-5 max-w-xl rounded-2xl border border-[#e3d7c8] bg-[#fffdf8] px-6 py-5 text-left shadow-[0_6px_24px_rgba(72,56,42,0.04)]"
          role="region"
          aria-live="polite"
        >
          <p className="text-[15px] leading-7 text-[#3f3932]">{halo.reflection}</p>
          <p className="mt-3 text-right text-xs text-[#94887b]">— {companionName}</p>
        </div>
      )}
    </div>
  );
}

/**
 * 2. 24-Hour Companion Tide Clock (Kirell Benzi radial circadian art)
 * Draws a calm 24-hour radial dial showing when conversations naturally gather,
 * with zero judgment on late-night or irregular hours.
 */
export function CompanionTideClock({
  tideClock,
  locale,
}: {
  tideClock: TideClockPayload;
  locale: Locale;
}) {
  const cx = 110;
  const cy = 110;
  const innerR = 46;
  const maxExt = 44;

  const cardinalLabels =
    locale === "zh"
      ? [
          { h: 0, label: "零点" },
          { h: 6, label: "清晨" },
          { h: 12, label: "午间" },
          { h: 18, label: "傍晚" },
        ]
      : [
          { h: 0, label: "00" },
          { h: 6, label: "06" },
          { h: 12, label: "12" },
          { h: 18, label: "18" },
        ];

  return (
    <div className="flex h-full flex-col justify-between rounded-2xl border border-[#e2d8cb] bg-[#fffdf8] p-6">
      <div>
        <h3 className="font-serif text-xl tracking-[-0.01em] text-[#282621]">
          {locale === "zh" ? "24 小时陪伴潮汐盘" : "24-Hour Tide Dial"}
        </h3>
        <p className="mt-1 text-xs leading-5 text-[#857c71]">
          {locale === "zh"
            ? "近 30 天里，我们最常相遇的时辰指纹"
            : "The hours our conversations have naturally gathered over the past 30 days"}
        </p>
      </div>

      <div className="my-5 flex justify-center">
        <svg
          viewBox="0 0 220 220"
          className="h-52 w-52"
          role="img"
          aria-label={locale === "zh" ? "24 小时对话时段环形分布" : "24-hour radial conversation rhythm"}
        >
          {/* Quiet concentric paper guides */}
          <circle cx={cx} cy={cy} r={innerR} fill="#faf6ef" stroke="#e4dbd0" strokeWidth="1" />
          <circle cx={cx} cy={cy} r={innerR + 22} fill="none" stroke="#ece4d9" strokeWidth="0.75" strokeDasharray="2 4" />
          <circle cx={cx} cy={cy} r={innerR + 44} fill="none" stroke="#efe8de" strokeWidth="0.75" />

          {/* 24 radial spokes */}
          {tideClock.weights.map((weight, hour) => {
            const angle = ((hour / 24) * Math.PI * 2) - Math.PI / 2;
            const isNight = hour >= 22 || hour < 6;
            const strokeColor = isNight ? "#5d738c" : "#b9795c";
            const x1 = cx + Math.cos(angle) * innerR;
            const y1 = cy + Math.sin(angle) * innerR;
            const length = weight > 0 ? 8 + weight * (maxExt - 8) : 5;
            const x2 = cx + Math.cos(angle) * (innerR + length);
            const y2 = cy + Math.sin(angle) * (innerR + length);

            return (
              <g key={hour}>
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={weight > 0 ? strokeColor : "#ddd4c8"}
                  strokeWidth={weight > 0 ? 2.2 : 1}
                  strokeLinecap="round"
                  strokeOpacity={weight > 0 ? 0.42 + weight * 0.52 : 0.7}
                />
                {weight > 0 && (
                  <circle
                    cx={x2}
                    cy={y2}
                    r={1.8 + weight * 2.1}
                    fill={strokeColor}
                    fillOpacity={0.55 + weight * 0.4}
                  />
                )}
              </g>
            );
          })}

          {/* Center quiet emblem */}
          <circle cx={cx} cy={cy} r="2.5" fill="#b79c8b" />

          {/* Cardinal markers */}
          {cardinalLabels.map(({ h, label }) => {
            const angle = ((h / 24) * Math.PI * 2) - Math.PI / 2;
            const lx = cx + Math.cos(angle) * (innerR + maxExt + 14);
            const ly = cy + Math.sin(angle) * (innerR + maxExt + 14);
            return (
              <text
                key={h}
                x={lx}
                y={ly + 3}
                textAnchor="middle"
                className="fill-[#8b8277] text-[10px]"
              >
                {label}
              </text>
            );
          })}
        </svg>
      </div>

      <p className="border-t border-[#ede5da] pt-4 text-xs leading-6 text-[#645c53]">
        {tideClock.caption}
      </p>
    </div>
  );
}

function weatherDotFill(weather: MoodWeatherCode | null): string {
  switch (weather) {
    case "sunny":
      return "#c68b54";
    case "warm_breeze":
      return "#6d8c65";
    case "cloudy":
      return "#8d949b";
    case "rain":
      return "#556f8c";
    case "starry_quiet":
      return "#796786";
    default:
      return "#7b9674";
  }
}

function smoothPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const midX = ((p0.x + p1.x) / 2).toFixed(1);
    d += ` C ${midX} ${p0.y.toFixed(1)}, ${midX} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

/**
 * 3. 30-Day Gentle Rhythm Band (Gentler Streak Activity Path)
 * Displays a soft, forgiving sage-moss ribbon and dashed trajectory across 30 days.
 * Quiet days glide calmly through the band as breathing room—zero warning red, zero streak guilt.
 */
export function GentleRhythmBand({
  rhythm,
  locale,
}: {
  rhythm: GentleRhythmPayload;
  locale: Locale;
}) {
  const uid = useId().replace(/:/g, "");
  const width = 520;
  const height = 170;
  const padX = 18;
  const padY = 20;
  const usableW = width - padX * 2;
  const usableH = height - padY * 2;

  const days = rhythm.days;
  const count = Math.max(2, days.length);

  const toX = (idx: number) => padX + (idx / (count - 1)) * usableW;
  const toY = (val: number) => padY + (1 - val) * usableH;

  const centerPts = days.map((d, i) => ({ x: toX(i), y: toY(d.intensity) }));
  const upperPts = days.map((d, i) => ({ x: toX(i), y: toY(d.bandHigh) }));
  const lowerPts = days.map((d, i) => ({ x: toX(i), y: toY(d.bandLow) }));

  const upperPath = smoothPath(upperPts);
  const lowerReversed = smoothPath([...lowerPts].reverse()).replace(/^M/, "L");
  const bandAreaPath = upperPts.length > 1 ? `${upperPath} ${lowerReversed} Z` : "";
  const trajectoryPath = smoothPath(centerPts);

  const firstDate = days[0]?.date?.slice(5) || "";
  const midDate = days[Math.floor(days.length / 2)]?.date?.slice(5) || "";
  const lastDate = days[days.length - 1]?.date?.slice(5) || "";

  return (
    <div className="flex h-full flex-col justify-between rounded-2xl border border-[#e2d8cb] bg-[#fffdf8] p-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-serif text-xl tracking-[-0.01em] text-[#282621]">
            {locale === "zh" ? "柔韧陪伴节律带" : "Gentle Rhythm Band"}
          </h3>
          <p className="mt-1 text-xs leading-5 text-[#857c71]">
            {locale === "zh"
              ? "记录自然起伏，也温柔包容每一次安静留白"
              : "Tracks your natural ebb and flow—quiet days belong here too"}
          </p>
        </div>
        {rhythm.quietDaysCount > 0 && (
          <span className="rounded-full border border-[#d9e3d5] bg-[#f1f6ef] px-3 py-1 text-[11px] text-[#4f674b]">
            {locale === "zh"
              ? `留白呼吸 ${rhythm.quietDaysCount} 天`
              : `${rhythm.quietDaysCount} breathing days`}
          </span>
        )}
      </div>

      <div className="my-5">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-44 w-full"
          role="img"
          aria-label={locale === "zh" ? "近 30 天柔韧陪伴节律带" : "30-day gentle companion rhythm band"}
        >
          <defs>
            <linearGradient id={`rhythm-band-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#dce7d7" stopOpacity="0.68" />
              <stop offset="55%" stopColor="#d1e0cc" stopOpacity="0.82" />
              <stop offset="100%" stopColor="#e5dfd3" stopOpacity="0.65" />
            </linearGradient>
          </defs>

          {/* Subtle horizontal breath lines */}
          <line x1={padX} y1={padY + usableH * 0.25} x2={width - padX} y2={padY + usableH * 0.25} stroke="#efe8de" strokeWidth="1" />
          <line x1={padX} y1={padY + usableH * 0.75} x2={width - padX} y2={padY + usableH * 0.75} stroke="#efe8de" strokeWidth="1" />

          {/* Soft sage-moss suitability band */}
          {bandAreaPath && (
            <path d={bandAreaPath} fill={`url(#rhythm-band-${uid})`} stroke="#9eb598" strokeOpacity="0.35" strokeWidth="1" />
          )}

          {/* Continuous forgiving dashed trajectory */}
          {trajectoryPath && (
            <path
              d={trajectoryPath}
              fill="none"
              stroke="#5b6f57"
              strokeWidth="1.8"
              strokeDasharray="4 4"
              strokeLinecap="round"
              strokeOpacity="0.72"
            />
          )}

          {/* Daily nodes: active days carry soft mood tint; quiet days are gentle mist dots */}
          {days.map((day, idx) => {
            const pt = centerPts[idx];
            if (!pt) return null;
            return (
              <circle
                key={day.date}
                cx={pt.x}
                cy={pt.y}
                r={day.isQuiet ? 2.4 : 3.6}
                fill={day.isQuiet ? "#fffdf8" : weatherDotFill(day.weather)}
                stroke={day.isQuiet ? "#bdb4a8" : "#fffdf8"}
                strokeWidth={day.isQuiet ? 1.2 : 1.4}
              >
                <title>
                  {day.date} ·{" "}
                  {day.isQuiet
                    ? locale === "zh"
                      ? "安静充电的留白日"
                      : "Quiet breathing-room day"
                    : locale === "zh"
                      ? "温柔相伴的日子"
                      : "Shared conversation day"}
                </title>
              </circle>
            );
          })}
        </svg>

        <div className="mt-1 flex items-center justify-between px-1 text-[11px] text-[#958b7f]">
          <span>{firstDate}</span>
          <span>{midDate}</span>
          <span>{locale === "zh" ? `今天 (${lastDate})` : `Today (${lastDate})`}</span>
        </div>
      </div>

      <p className="border-t border-[#ede5da] pt-4 text-xs leading-6 text-[#645c53]">
        {rhythm.summary}
      </p>
    </div>
  );
}
