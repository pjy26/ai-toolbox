import type { Activity } from "./amara-agency";

export const TICK_MS = 15 * 60_000;
export type InnerState = {
  tick: number;
  curiosity: number;
  expression: number;
  creativity: number;
  mood: number;
  tone: "quiet" | "steady" | "bright";
  focus: "rest" | "observe" | "compose" | "express";
};

const clamp = (x: number) => Math.max(0, Math.min(100, Math.round(x)));
const wave = (t: number, period: number) => Math.sin(2 * Math.PI * t / period);

// Slow variation with continuous interpolation. Every host replays identical
// independent stimuli. There is no user ID, location or chat text in this clock.
function drift(t: number, span: number, salt: number) {
  const point = (i: number) => {
    let x = Math.imul(i + salt, 0x45d9f3b);
    x = Math.imul(x ^ x >>> 16, 0x45d9f3b);
    return ((x ^ x >>> 16) >>> 0) / 2147483648 - 1;
  };
  const i = Math.floor(t / span);
  const u = t / span - i;
  return point(i) + (point(i + 1) - point(i)) * u * u * (3 - 2 * u);
}

type Drives = Pick<InnerState, "curiosity" | "expression" | "creativity" | "mood">;

// Replay two days of quarter-hour transitions. After 192 steps, the initial
// condition is negligible. A bounded replay also handles long server outages.
function evolve(tick: number): Drives {
  let curiosity = 54, expression = 42, creativity = 47, mood = 58;
  for (let t = tick - 191; t <= tick; t++) {
    const daytime = wave(t - 4, 96);
    const observing = drift(t, 19, 73);
    const making = drift(t, 27, 811);
    const sociable = drift(t, 14, 97);
    const calm = drift(t, 48, 223);
    const nextMood = 59 + 21 * calm + 7 * daytime + 0.12 * (creativity - 50);
    const nextCuriosity = 57 + 32 * observing + 10 * wave(t, 61) - 0.16 * (expression - 45);
    const nextCreativity = 48 + 28 * making + 0.5 * (curiosity - 50) + 7 * wave(t, 142);
    const nextExpression = 43 + 24 * sociable + 0.34 * (creativity - 50) + 0.4 * (mood - 54) + 11 * daytime;
    curiosity += (nextCuriosity - curiosity) * 0.22;
    expression += (nextExpression - expression) * 0.28;
    creativity += (nextCreativity - creativity) * 0.15;
    mood += (nextMood - mood) * 0.12;
  }
  return { curiosity, expression, creativity, mood };
}

// The cache holds only public, clock-driven values. Previews and activity
// overlays never write to this object.
let current: { tick: number; base: Drives } | undefined;
export function advanceClock(now = Date.now()) {
  const tick = Math.floor(now / TICK_MS);
  if (!current || current.tick !== tick) current = { tick, base: evolve(tick) };
  return current.tick;
}

export function startInnerClock(
  subscribe: (tick: number) => void = () => {}, now = Date.now,
  interval = 30_000,
) {
  let last: number | undefined;
  function advance() {
    const tick = advanceClock(now());
    if (tick !== last) { last = tick; subscribe(tick); }
  }
  advance();
  const timer = setInterval(advance, interval);
  timer.unref();
  return () => clearInterval(timer);
}

export function innerState(now: number, events: Activity[] = []): InnerState {
  const tick = Math.floor(now / TICK_MS);
  const base = current?.tick === tick ? current.base : evolve(tick);
  let c = 0, e = 0, k = 0, m = 0;
  for (const event of events.slice(0, 24)) {
    const age = (now - Date.parse(event.at)) / 3_600_000;
    if (!Number.isFinite(age) || age < 0 || age > 48) continue;
    const quick = Math.exp(-age / 2), slow = Math.exp(-age / 9);
    if (event.offered) e -= 13 * quick;
    if (event.move === "explore") { c -= 7 * quick; k += 7 * slow; }
    if (event.move === "develop") { c += 7 * slow; k += 4 * slow; }
    if (event.move === "create") { k -= 12 * quick; m += 5 * slow; c += 3 * slow; }
    if (event.move === "connect") { m += 6 * slow; e += 4 * quick; }
    if (event.move === "listen" || event.move === "stop") e -= 18 * quick;
    if (event.move === "reconsider") c += 9 * slow;
  }
  const saturate = (x: number) => 20 * Math.tanh(x / 20);
  const mood = clamp(base.mood + saturate(m));
  const expression = clamp(base.expression + saturate(e));
  const curiosity = clamp(base.curiosity + saturate(c));
  const creativity = clamp(base.creativity + saturate(k));
  const tone = mood < 46 ? "quiet" : mood > 68 ? "bright" : "steady";
  const focus = Math.max(expression, curiosity, creativity) < 46 ? "rest"
    : creativity > Math.max(expression, curiosity) ? "compose"
    : expression > curiosity ? "express" : "observe";
  return { tick, curiosity, expression, creativity, mood, tone, focus };
}
