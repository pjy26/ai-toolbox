export type Rgb = [number, number, number];
export type Oklch = [number, number, number]; // [L (0..1), C (0..0.4), H (0..360)]

export interface AtmosphereState {
  bgTop: Rgb;
  bgBottom: Rgb;
  inkPrimary: Rgb;
  inkSecondary: Rgb;
  inkMuted: Rgb;
  accent: Rgb;
  /** 0 = full daylight, 1 = full midnight */
  nightFactor: number;
  /** Normalized viewport coordinates of solar light center */
  sunX: number;
  sunY: number;
  /** 0..1 visibility of solar light + terracotta ring */
  sunStrength: number;
  /** 0..1 visibility of bottom pre-dawn glow */
  preDawnGlow: number;
  /** 0..1 visibility of dusk horizon wash */
  duskWash: number;
  /** 0..1 convergence of central midnight dream breathing ring */
  dreamRingStrength: number;
  /** 0..1 progress of daytime motes drifting toward center */
  moteConvergence: number;
  /** 0..1 visibility of subtle pre-dawn rim at night's end */
  nightEndRim: number;
  /** Formatted clock display interpolated across the journey */
  clockLabel: string;
}

export function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function linearToSrgb(c: number): number {
  const clamped = clamp01(c);
  const v = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.round(clamp01(v) * 255);
}

/** Exact OKLCH -> sRGB conversion (Björn Ottosson OKLab inverse matrix). */
export function oklchToRgb([L, C, H]: Oklch): Rgb {
  const rad = (H * Math.PI) / 180;
  const a = C * Math.cos(rad);
  const b = C * Math.sin(rad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const rLin = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  return [linearToSrgb(rLin), linearToSrgb(gLin), linearToSrgb(bLin)];
}

/** Perceptually uniform OKLCH interpolation along shortest hue arc (eliminates RGB muddy gray drift). */
export function lerpOklch(a: Oklch, b: Oklch, t: number): Oklch {
  let dh = ((b[2] - a[2] + 540) % 360) - 180;
  if (dh < -180) dh += 360;
  const hue = (a[2] + dh * t + 360) % 360;
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), hue];
}

export function rgbCss([r, g, b]: Rgb, alpha?: number): string {
  return alpha === undefined ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

interface OklchSkyStop {
  p: number;
  top: Oklch;
  bottom: Oklch;
}

const OKLCH_SKY_STOPS: OklchSkyStop[] = [
  // 0.00 Pre-dawn warm cotton paper
  { p: 0.0, top: [0.976, 0.008, 78], bottom: [0.953, 0.015, 64] },
  // 0.16 Morning crisp luminous alabaster
  { p: 0.16, top: [0.98, 0.006, 82], bottom: [0.956, 0.014, 70] },
  // 0.38 Afternoon warm diffused cream
  { p: 0.38, top: [0.962, 0.014, 74], bottom: [0.924, 0.028, 62] },
  // 0.52 Late afternoon golden drift
  { p: 0.52, top: [0.922, 0.026, 62], bottom: [0.858, 0.048, 50] },
  // 0.60 Dusk restrained terracotta-amber (keeps L > 0.78 so dark ink stays APCA |Lc| > 72)
  { p: 0.6, top: [0.875, 0.036, 52], bottom: [0.782, 0.062, 42] },
  // 0.66 Velvet twilight transition corridor (indigo-plum, never muddy gray)
  { p: 0.66, top: [0.31, 0.036, 305], bottom: [0.23, 0.03, 282] },
  // 0.72 Midnight charcoal slate arrival
  { p: 0.72, top: [0.168, 0.018, 262], bottom: [0.206, 0.024, 258] },
  // 0.88 Deep dream obsidian-indigo
  { p: 0.88, top: [0.155, 0.017, 264], bottom: [0.194, 0.023, 259] },
  // 1.00 Night's end pre-dawn horizon edge
  { p: 1.0, top: [0.165, 0.017, 262], bottom: [0.202, 0.021, 268] },
];

function sampleOklchSky(progress: number): { top: Rgb; bottom: Rgb } {
  const p = clamp01(progress);
  for (let i = 0; i < OKLCH_SKY_STOPS.length - 1; i += 1) {
    const a = OKLCH_SKY_STOPS[i];
    const b = OKLCH_SKY_STOPS[i + 1];
    if (p >= a.p && p <= b.p) {
      const localT = smoothstep(a.p, b.p, p);
      return {
        top: oklchToRgb(lerpOklch(a.top, b.top, localT)),
        bottom: oklchToRgb(lerpOklch(a.bottom, b.bottom, localT)),
      };
    }
  }
  const last = OKLCH_SKY_STOPS[OKLCH_SKY_STOPS.length - 1];
  return { top: oklchToRgb(last.top), bottom: oklchToRgb(last.bottom) };
}

function formatClock(progress: number): string {
  const p = clamp01(progress);
  const format = (minutes: number) => {
    const wrapped = Math.round(minutes) % (24 * 60);
    return `${String(Math.floor(wrapped / 60)).padStart(2, "0")}:${String(wrapped % 60).padStart(2, "0")}`;
  };
  if (p < 0.09) return "06:30";
  if (p < 0.21) return format(lerp(6 * 60 + 30, 8 * 60 + 15, smoothstep(0.09, 0.21, p)));
  if (p < 0.29) return "08:15";
  if (p < 0.42) return format(lerp(8 * 60 + 15, 14 * 60 + 40, smoothstep(0.29, 0.42, p)));
  if (p < 0.48) return "14:40";
  if (p < 0.58) return format(lerp(14 * 60 + 40, 19 * 60 + 20, smoothstep(0.48, 0.58, p)));
  if (p < 0.65) return "19:20";
  if (p < 0.75) return format(lerp(19 * 60 + 20, 23 * 60 + 45, smoothstep(0.65, 0.75, p)));
  if (p < 0.81) return "23:45";
  if (p < 0.91) return format(lerp(23 * 60 + 45, 26 * 60 + 18, smoothstep(0.81, 0.91, p)));
  return "02:18";
}

export function evaluateAtmosphere(rawProgress: number): AtmosphereState {
  const p = clamp01(rawProgress);
  const { top: bgTop, bottom: bgBottom } = sampleOklchSky(p);

  // Clean polarity handoff strictly in the 0.61 -> 0.69 twilight corridor
  const nightFactor = smoothstep(0.61, 0.69, p);

  const inkPrimary = oklchToRgb(lerpOklch([0.21, 0.012, 62], [0.945, 0.012, 76], nightFactor));
  const inkSecondary = oklchToRgb(lerpOklch([0.44, 0.016, 62], [0.76, 0.012, 74], nightFactor));
  const inkMuted = oklchToRgb(lerpOklch([0.58, 0.014, 62], [0.6, 0.01, 260], nightFactor));
  const accent = oklchToRgb(lerpOklch([0.5, 0.125, 36], [0.74, 0.088, 42], nightFactor));

  // Sweeping celestial arc framed cleanly in upper open space across asymmetric dialogue
  const arcT = clamp01((p - 0.08) / 0.58);
  const inv = 1 - arcT;
  const sunX = inv * inv * 0.16 + 2 * inv * arcT * 0.54 + arcT * arcT * 0.85;
  const sunY = inv * inv * 0.64 + 2 * inv * arcT * 0.08 + arcT * arcT * 0.76;

  const preDawnGlow = 1 - smoothstep(0.02, 0.16, p);
  const sunStrength = smoothstep(0.06, 0.16, p) * (1 - smoothstep(0.6, 0.71, p));
  const duskWash = smoothstep(0.42, 0.59, p) * (1 - smoothstep(0.64, 0.73, p));
  const dreamRingStrength = smoothstep(0.69, 0.8, p) * (1 - smoothstep(0.94, 1.0, p) * 0.42);
  const moteConvergence = smoothstep(0.68, 0.83, p);
  const nightEndRim = smoothstep(0.88, 1.0, p);

  return {
    bgTop,
    bgBottom,
    inkPrimary,
    inkSecondary,
    inkMuted,
    accent,
    nightFactor,
    sunX,
    sunY,
    sunStrength,
    preDawnGlow,
    duskWash,
    dreamRingStrength,
    moteConvergence,
    nightEndRim,
    clockLabel: formatClock(p),
  };
}

/**
 * Smooth editorial beat envelope with subtle blur bridge (Emil Kowalski crossfade blur <= 8px).
 */
export function evaluateBeat(
  progress: number,
  inStart: number,
  inEnd: number,
  outStart: number,
  outEnd: number,
): { opacity: number; y: number; blur: number; active: boolean } {
  if (progress <= inStart || progress >= outEnd) {
    return { opacity: 0, y: progress <= inStart ? 20 : -20, blur: 7, active: false };
  }
  const enter = smoothstep(inStart, inEnd, progress);
  const exit = 1 - smoothstep(outStart, outEnd, progress);
  const opacity = Math.min(enter, exit);

  let y = 0;
  let blur = 0;
  if (progress < inEnd) {
    y = lerp(22, 0, enter);
    blur = lerp(6, 0, enter);
  } else if (progress > outStart) {
    const outT = smoothstep(outStart, outEnd, progress);
    y = lerp(0, -24, outT);
    blur = lerp(0, 7, outT);
  }

  return { opacity, y, blur, active: opacity > 0.04 };
}
