// Particle coordinates follow the illustration, including its crop on narrow screens.
const tau = Math.PI * 2;
const colors = {
  sunset: ["#fffae2", "#ffc5a3", "#fff9ea", "#f99573"],
  morning: ["#ffffff", "#fff7c8", "#ffffee", "#ecdfaa"],
  midnight: ["#ffdd98", "#fffac9", "#c6dbff"],
};

export type CoastTime = keyof typeof colors;

export function createBreeze() {
  const motes = Array.from({ length: 36 }, () => ({
    start: Math.random(),
    level: Math.random(),
    speed: .018 + Math.random() * .039,
    size: .35 + Math.random() ** 3,
    phase: Math.random() * tau,
  }));
  const lights = Array.from({ length: 125 }, () => ({
    u: Math.random() + Math.random() - 1,
    v: Math.random(),
    phase: Math.random() * tau,
    speed: 1.4 + Math.random() * 2.6,
  }));

  return function paint(ctx: CanvasRenderingContext2D, scene: CoastTime, t: number, gust: number) {
    const { width, height } = ctx.canvas;
    const palette = colors[scene];
    const night = scene === "midnight";
    const center = scene === "morning" ? .755 : .702;
    const horizon = night ? 574 : scene === "morning" ? 542 : 552;
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    ctx.scale(width / 1672, height / 941);

    // Ripples of reflected light spread out toward the viewer.
    ctx.fillStyle = night ? "#ffefdd" : "#fffef4";
    for (const l of lights) {
      const wave = Math.sin(l.phase + t * l.speed);
      if (wave < .35) continue;
      const y = l.v * (night ? 89 : 136);
      const x = center * 1672 + l.u * (50 + y * .66);
      ctx.globalAlpha = (wave - .35) * (night ? .65 : 1.1);
      ctx.beginPath();
      ctx.ellipse(x + wave * 4, horizon + y, 1 + wave * 6, .5 + l.v, 0, 0, tau);
      ctx.fill();
    }

    for (const [i, p] of motes.entries()) {
      const spin = p.phase + t * (1.6 + p.size);
      const x = (p.start + t * p.speed * (night ? .25 : 1)) % 1;
      const y = p.level * 910 + Math.sin(spin * .4) * 26 + Math.cos(p.phase + t * .7) * 38;
      const fade = Math.min(1, x * 16, (1 - x) * 16) * (x < .41 ? .26 : 1);
      ctx.save();
      ctx.translate(x * 1672 + gust * p.size * 24, y);
      ctx.fillStyle = palette[i % palette.length];
      if (night || i % 3) {
        // Distant motes catch the sun, or glow like fireflies after dark.
        ctx.globalAlpha = fade * (.46 + .44 * Math.sin(spin * .7));
        ctx.beginPath();
        ctx.arc(0, 0, 2.2 * p.size, 0, tau);
        ctx.fill();
        ctx.globalAlpha *= .18;
        ctx.beginPath();
        ctx.arc(0, 0, 5 * p.size, 0, tau);
        ctx.fill();
      } else {
        // A petal rolls edge-on, catches a gust and turns over again.
        ctx.rotate(.9 * Math.sin(spin * .64) + spin * .33 + gust * .3);
        ctx.scale(p.size, p.size * Math.cos(spin));
        ctx.globalAlpha = .48 * fade;
        ctx.beginPath();
        ctx.moveTo(-10, 0);
        ctx.bezierCurveTo(-3, -6, 9, -7, 10, -3);
        ctx.bezierCurveTo(11, 4, 0, 6, -10, 0);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  };
}
