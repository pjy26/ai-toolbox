type Aura = { x: number; y: number; burst: number; time: number };
const tau = 2 * Math.PI;
const colors = ["119,163,255", "255,135,172", "255,197,122"];

// Each filament is a section of a folded, slowly rotating shell.
// Draw in a fixed coordinate space so the same shape works at every pixel density.
export function paintAura(ctx: CanvasRenderingContext2D, { x, y, time, burst }: Aura) {
  const t = time * .46;
  const scale = ctx.canvas.width / 500;
  ctx.setTransform(scale, 0, 0, scale, scale * 250, scale * 250);
  ctx.clearRect(-250, -250, 500, 500);
  ctx.save();
  ctx.translate(x * 12, y * 11 + Math.sin(t * 1.5) * 4);
  ctx.rotate(-.42 + .2 * Math.sin(t) + x * .15);
  const breath = 1 + .035 * Math.sin(t * 2.1) + burst * .12;
  ctx.scale(breath, breath);

  function glow(a: number, b: number, r: number, color: string, opacity: number) {
    const g = ctx.createRadialGradient(a, b, 0, a, b, r);
    g.addColorStop(0, "rgba(" + color + "," + opacity + ")");
    g.addColorStop(1, "rgba(" + color + ",0)");
    ctx.fillStyle = g;
    ctx.fillRect(a-r, b-r, r*2, r*2);
  }

  const body = ctx.createRadialGradient(10, -18, 2, 0, 0, 146);
  body.addColorStop(0, "#5049b1a8");
  body.addColorStop(.66, "#383a9bad");
  body.addColorStop(.85, "#5f4cbb8e");
  body.addColorStop(1, "#6684ff00");
  ctx.fillStyle = body;
  ctx.fillRect(-150, -150, 300, 300);
  ctx.globalCompositeOperation = "lighter";
  glow(0, -32, 215, "109,82,211", .27);
  glow(-74, -51, 112, colors[0], .54);
  glow(65, 65, 119, colors[1], .53);
  glow(-33, 81, 96, colors[2], .33);
  glow(22 + x * 24, -18 + y * 24, 116, "138,116,234", .29);

  // Blend a set of broad silk bands and fine ribs at slightly different depths.
  for (let layer = 0; layer < 4; layer++) {
    const offset = layer * 1.73;
    const angle = t * (layer % 2 ? .44 : -.6) + offset + y * .17;
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const tilt = .83 + .43 * Math.sin(t * .83 + offset) + y * .28 + burst * .35;
    const gradient = ctx.createLinearGradient(-48, -123, 38, 120);
    gradient.addColorStop(0, "#90caff");
    gradient.addColorStop(.26, layer % 2 ? "#c085ff" : "#5386ff");
    gradient.addColorStop(.54, layer % 2 ? "#f690cc" : "#9387ff");
    gradient.addColorStop(.79, "#ff9283");
    gradient.addColorStop(1, "#ffcb77");
    ctx.strokeStyle = gradient;
    for (let rib = 0; rib <= 38; rib++) {
      const f = rib / 38;
      const curl = f * 1.1 + t * .9 + offset;
      ctx.beginPath();
      for (let i = 0; i <= 126; i++) {
        const a = i * tau / 126;
        const wave = .27 * Math.sin(2 * a + curl) + .12 * Math.cos(3 * a - t * .54 + offset);
        const lat = (f - .5) * .83 + wave + .12 * Math.sin(4 * a - t + f * 2);
        const r = 125 + 7 * Math.sin(a * 3 - curl) + 4 * Math.cos(2*a + t) + burst * 9 * Math.sin(a * 6 + t);
        const px = r * Math.cos(lat) * Math.cos(a);
        const py = r * (Math.cos(lat) * Math.sin(a) * Math.cos(tilt) + Math.sin(lat) * Math.sin(tilt));
        ctx.lineTo(ca * px - sa * py, sa * px + ca * py);
      }
      ctx.closePath();
      ctx.lineWidth = rib % 4 === 0 ? .65 : 3.6;
      ctx.globalAlpha = (rib % 4 === 0 ? .23 : .052) * (.66 + .32 * Math.cos((f-.5)*6));
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  if (burst > 0) glow(0, 0, 150, "255,216,173", burst * .55);
  for (let i = 0; i < 760; i++) {
    const a = i * 2.39996 + t * (.035 + i%11 * .012);
    const h = Math.sin(i * 52.71);
    const r = 129 + (i % 7 === 0 ? 64 : 14) * h + 6 * Math.sin(3*a + t) + burst * (35 + 17*h);
    const px = r * Math.cos(a), py = r * Math.sin(a) * (.96 + .09 * Math.cos(a * 2 + t));
    const alpha = .5 + .5 * Math.sin(t * (2 + i%4) + i);
    if (i % 39 === 0) glow(px, py, 6, "255,209,163", alpha * .48);
    ctx.fillStyle = "#ffe9d1";
    ctx.globalAlpha = alpha * .82;
    const size = i % 27 === 0 ? 1.9 : .92;
    ctx.fillRect(px, py, size, size);
  }
  ctx.restore();
}
