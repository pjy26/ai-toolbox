"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { clamp01, evaluateAtmosphere, lerp, rgbCss, smoothstep } from "./atmosphere-engine";

export interface AtmosphereCanvasHandle {
  setProgress: (progress: number) => void;
  pulseSource: (index: number) => void;
}

interface Star {
  x: number;
  y: number;
  radius: number;
  depth: number;
  phase: number;
  speed: number;
}

interface DreamMote {
  startX: number;
  startY: number;
  ctrlX: number;
  ctrlY: number;
  size: number;
  delay: number;
  warm: boolean;
}

function createStars(count: number): Star[] {
  let seed = 4219;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  return Array.from({ length: count }, () => ({
    x: rand(),
    y: rand() * 0.88,
    radius: 0.55 + rand() * 1.1,
    depth: 0.25 + rand() * 0.75,
    phase: rand() * Math.PI * 2,
    speed: 0.35 + rand() * 0.85,
  }));
}

function createDreamMotes(count: number): DreamMote[] {
  let seed = 9137;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  return Array.from({ length: count }, (_, i) => {
    const side = i % 2 === 0 ? -1 : 1;
    const startX = 0.5 + side * (0.16 + rand() * 0.34);
    const startY = 0.22 + rand() * 0.54;
    const ctrlX = 0.5 + side * (0.08 + rand() * 0.16);
    const ctrlY = startY - 0.11 + (rand() - 0.5) * 0.16;
    return {
      startX,
      startY,
      ctrlX,
      ctrlY,
      size: 1.05 + rand() * 1.75,
      delay: rand() * 0.26,
      warm: rand() > 0.3,
    };
  });
}

export const AtmosphereCanvas = forwardRef<AtmosphereCanvasHandle, { reducedMotion?: boolean }>(
  function AtmosphereCanvas({ reducedMotion = false }, ref) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const progressRef = useRef(0);
    const pulseRef = useRef({ activeIndex: 0, energy: 0 });
    const renderStaticFrameRef = useRef<(() => void) | null>(null);
    // Spring-damped normalized pointer offset [-1..1] for living atmospheric light parallax
    const pointerTargetRef = useRef({ x: 0, y: 0 });
    const pointerSpringRef = useRef({ x: 0, y: 0, vx: 0, vy: 0 });

    useImperativeHandle(ref, () => ({
      setProgress(next: number) {
        const clamped = clamp01(next);
        if (Math.abs(clamped - progressRef.current) < 0.0001) return;
        progressRef.current = clamped;
        renderStaticFrameRef.current?.();
      },
      pulseSource(index: number) {
        pulseRef.current = { activeIndex: index, energy: 1 };
        renderStaticFrameRef.current?.();
      },
    }));

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) return;

      const isCompact = window.innerWidth < 768;
      const hasFinePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
      const stars = createStars(isCompact ? 38 : 74);
      const motes = createDreamMotes(isCompact ? 18 : 32);

      let width = 0;
      let height = 0;
      let dpr = 1;
      let rafId = 0;
      let running = false;
      let inViewport = true;
      let pageVisible = !document.hidden;
      let lastTime = performance.now();

      const paintFrame = (timeMs: number, dt: number) => {
        if (width <= 0 || height <= 0) return;

        // Critically-damped spring on pointer offset (stiffness 42, damping 13 -> silk-smooth inertia)
        if (!reducedMotion && hasFinePointer) {
          const sp = pointerSpringRef.current;
          const tg = pointerTargetRef.current;
          const ax = (tg.x - sp.x) * 42 - sp.vx * 13;
          const ay = (tg.y - sp.y) * 42 - sp.vy * 13;
          sp.vx += ax * dt;
          sp.vy += ay * dt;
          sp.x += sp.vx * dt;
          sp.y += sp.vy * dt;
        }

        const px = reducedMotion ? 0 : pointerSpringRef.current.x;
        const py = reducedMotion ? 0 : pointerSpringRef.current.y;
        const t = reducedMotion ? 0 : timeMs * 0.001;
        const p = progressRef.current;
        const atmo = evaluateAtmosphere(p);

        if (!reducedMotion && pulseRef.current.energy > 0.005) {
          pulseRef.current.energy *= Math.pow(0.05, dt);
        } else if (!reducedMotion) {
          pulseRef.current.energy = 0;
        }

        // 1. Perceptually uniform OKLCH vertical sky wash
        const skyGrad = ctx.createLinearGradient(0, 0, 0, height);
        skyGrad.addColorStop(0, rgbCss(atmo.bgTop));
        skyGrad.addColorStop(1, rgbCss(atmo.bgBottom));
        ctx.fillStyle = skyGrad;
        ctx.fillRect(0, 0, width, height);

        const minDim = Math.min(width, height);

        // 2. Pre-dawn terracotta horizon warmth biased gently right-bottom for asymmetric Hero balance
        if (atmo.preDawnGlow > 0.005) {
          const breathe = 1 + Math.sin(t * 0.85) * 0.025;
          const cx = width * (isCompact ? 0.5 : 0.68) + px * 16;
          const cy = height * (1.02 - p * 0.52) + py * 12;
          const rx = Math.max(width * 0.58, 360) * breathe;

          const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, rx);
          grad.addColorStop(0, `rgba(198, 102, 70, ${0.24 * atmo.preDawnGlow})`);
          grad.addColorStop(0.34, `rgba(220, 146, 112, ${0.12 * atmo.preDawnGlow})`);
          grad.addColorStop(0.68, `rgba(238, 198, 168, ${0.045 * atmo.preDawnGlow})`);
          grad.addColorStop(1, "rgba(250, 247, 242, 0)");
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, width, height);

          ctx.save();
          ctx.beginPath();
          ctx.arc(cx, cy + minDim * 0.04, minDim * 0.44 * breathe, Math.PI * 1.06, Math.PI * 1.92);
          ctx.strokeStyle = `rgba(176, 84, 54, ${0.22 * atmo.preDawnGlow})`;
          ctx.lineWidth = 1;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(cx, cy + minDim * 0.04, minDim * 0.54 * breathe, Math.PI * 1.12, Math.PI * 1.88);
          ctx.strokeStyle = `rgba(176, 84, 54, ${0.085 * atmo.preDawnGlow})`;
          ctx.lineWidth = 0.8;
          ctx.stroke();
          ctx.restore();
        }

        // 3. Solar diffused light field + eclipse-thin terracotta solar ring (0.08 -> 0.70)
        if (atmo.sunStrength > 0.005) {
          const sx = width * atmo.sunX + px * 20;
          const sy = height * atmo.sunY + py * 14;
          const duskMix = smoothstep(0.38, 0.61, p);
          const haloRadius = minDim * lerp(0.56, 0.76, duskMix);

          const outer = ctx.createRadialGradient(sx, sy, 0, sx, sy, haloRadius);
          const rCore = Math.round(lerp(255, 226, duskMix));
          const gCore = Math.round(lerp(250, 146, duskMix));
          const bCore = Math.round(lerp(238, 104, duskMix));
          const rMid = Math.round(lerp(236, 190, duskMix));
          const gMid = Math.round(lerp(190, 102, duskMix));
          const bMid = Math.round(lerp(150, 74, duskMix));

          outer.addColorStop(0, `rgba(${rCore}, ${gCore}, ${bCore}, ${0.72 * atmo.sunStrength})`);
          outer.addColorStop(0.28, `rgba(${rMid}, ${gMid}, ${bMid}, ${0.24 * atmo.sunStrength})`);
          outer.addColorStop(0.66, `rgba(${rMid}, ${gMid}, ${bMid}, ${0.06 * atmo.sunStrength})`);
          outer.addColorStop(1, `rgba(${rMid}, ${gMid}, ${bMid}, 0)`);
          ctx.fillStyle = outer;
          ctx.fillRect(0, 0, width, height);

          const ringPulse = 1 + Math.sin(t * 1.05) * 0.012;
          const ringRadius = minDim * lerp(0.105, 0.14, duskMix) * ringPulse;
          ctx.save();
          ctx.beginPath();
          ctx.arc(sx, sy, ringRadius, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(${Math.round(lerp(174, 156, duskMix))}, ${Math.round(lerp(80, 62, duskMix))}, ${Math.round(lerp(54, 46, duskMix))}, ${0.4 * atmo.sunStrength})`;
          ctx.lineWidth = 1.05;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(sx, sy, ringRadius * 1.42, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(186, 104, 74, ${0.11 * atmo.sunStrength})`;
          ctx.lineWidth = 0.75;
          ctx.stroke();

          const disc = ctx.createRadialGradient(sx, sy, 0, sx, sy, ringRadius * 0.96);
          disc.addColorStop(0, `rgba(255, 253, 247, ${0.55 * atmo.sunStrength})`);
          disc.addColorStop(0.75, `rgba(252, 238, 218, ${0.15 * atmo.sunStrength})`);
          disc.addColorStop(1, "rgba(255, 252, 245, 0)");
          ctx.fillStyle = disc;
          ctx.beginPath();
          ctx.arc(sx, sy, ringRadius, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        // 4. Restrained dusk terracotta-amber horizon band (0.42 -> 0.72)
        if (atmo.duskWash > 0.005) {
          const hy = height * 0.88;
          const horizon = ctx.createRadialGradient(
            width * 0.72 + px * 14,
            hy,
            0,
            width * 0.58,
            hy,
            Math.max(width * 0.85, 440),
          );
          horizon.addColorStop(0, `rgba(198, 102, 66, ${0.32 * atmo.duskWash})`);
          horizon.addColorStop(0.45, `rgba(146, 76, 74, ${0.13 * atmo.duskWash})`);
          horizon.addColorStop(1, "rgba(48, 38, 52, 0)");
          ctx.fillStyle = horizon;
          ctx.fillRect(0, 0, width, height);
        }

        // 5. Layered stardust with subtle depth parallax (0.63 -> 1.00)
        if (atmo.nightFactor > 0.02) {
          ctx.save();
          for (const star of stars) {
            const twinkle = 0.58 + 0.42 * Math.sin(t * star.speed + star.phase);
            const alpha = atmo.nightFactor * (0.11 + star.depth * 0.34) * twinkle;
            const driftY = reducedMotion ? 0 : (p - 0.7) * -16 * star.depth;
            const x = star.x * width - px * 8 * star.depth;
            const y = star.y * height + driftY - py * 6 * star.depth;
            ctx.beginPath();
            ctx.arc(x, y, star.radius, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(235, 228, 218, ${alpha.toFixed(3)})`;
            ctx.fill();
          }
          ctx.restore();
        }

        // 6. Converging luminous silk threads & motes into midnight dream center (0.68 -> 0.96)
        if (atmo.moteConvergence > 0.01 && p < 0.98) {
          const cx = width * 0.5 + px * 8;
          const cy = height * 0.5 + py * 6;
          const fadeOutAfterDream = 1 - smoothstep(0.92, 0.99, p);
          const pulseBoost = pulseRef.current.energy * 0.38;

          const threadOrigins: [number, number][] = [
            [width * 0.12, height * 0.32],
            [width * 0.88, height * 0.36],
            [width * 0.18, height * 0.76],
          ];
          const threadAlpha =
            smoothstep(0.7, 0.8, p) * fadeOutAfterDream * (0.24 + pulseBoost * 0.58);

          if (threadAlpha > 0.01) {
            ctx.save();
            threadOrigins.forEach(([ox, oy], idx) => {
              const isSelected = idx === pulseRef.current.activeIndex;
              const ctrlX = lerp(ox, cx, 0.5) + (idx === 1 ? -44 : 44);
              const ctrlY = lerp(oy, cy, 0.46) - 34;
              const g = ctx.createLinearGradient(ox, oy, cx, cy);
              const boost = isSelected ? 1.15 + pulseRef.current.energy * 0.95 : 0.65;
              g.addColorStop(0, "rgba(218, 160, 128, 0)");
              g.addColorStop(0.55, `rgba(220, 162, 130, ${(threadAlpha * 0.62 * boost).toFixed(3)})`);
              g.addColorStop(1, `rgba(242, 216, 196, ${(threadAlpha * boost).toFixed(3)})`);

              ctx.beginPath();
              ctx.moveTo(ox, oy);
              ctx.quadraticCurveTo(ctrlX, ctrlY, cx, cy);
              ctx.strokeStyle = g;
              ctx.lineWidth = isSelected ? 1.25 : 0.75;
              ctx.stroke();
            });
            ctx.restore();
          }

          ctx.save();
          for (const mote of motes) {
            const local = clamp01((atmo.moteConvergence - mote.delay) / (1 - mote.delay));
            if (local <= 0) continue;
            const eased = local * local * (3 - 2 * local);
            const inv = 1 - eased;
            const x =
              inv * inv * (mote.startX * width) +
              2 * inv * eased * (mote.ctrlX * width) +
              eased * eased * cx;
            const y =
              inv * inv * (mote.startY * height) +
              2 * inv * eased * (mote.ctrlY * height) +
              eased * eased * cy;

            const arcFade = Math.sin(eased * Math.PI) * fadeOutAfterDream;
            const alpha = arcFade * 0.66;
            if (alpha <= 0.01) continue;

            const glow = ctx.createRadialGradient(x, y, 0, x, y, mote.size * 5);
            if (mote.warm) {
              glow.addColorStop(0, `rgba(238, 188, 154, ${alpha.toFixed(3)})`);
              glow.addColorStop(1, "rgba(218, 152, 118, 0)");
            } else {
              glow.addColorStop(0, `rgba(204, 216, 238, ${(alpha * 0.85).toFixed(3)})`);
              glow.addColorStop(1, "rgba(176, 192, 224, 0)");
            }
            ctx.fillStyle = glow;
            ctx.beginPath();
            ctx.arc(x, y, mote.size * 5, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }

        // 7. Central midnight low-saturation breathing dream ring (0.69 -> 0.98)
        if (atmo.dreamRingStrength > 0.005) {
          const cx = width * 0.5 + px * 8;
          const cy = height * 0.5 + py * 6;
          const breathe = 1 + Math.sin(t * 0.82) * 0.025 + pulseRef.current.energy * 0.032;
          const baseRadius = Math.min(width * 0.42, height * 0.39, 360) * breathe;

          const dreamGlow = ctx.createRadialGradient(cx, cy, baseRadius * 0.2, cx, cy, baseRadius * 1.48);
          dreamGlow.addColorStop(
            0,
            `rgba(198, 150, 128, ${(0.08 + pulseRef.current.energy * 0.06) * atmo.dreamRingStrength})`,
          );
          dreamGlow.addColorStop(0.54, `rgba(128, 146, 180, ${0.052 * atmo.dreamRingStrength})`);
          dreamGlow.addColorStop(1, "rgba(15, 18, 26, 0)");
          ctx.fillStyle = dreamGlow;
          ctx.fillRect(0, 0, width, height);

          ctx.save();
          ctx.beginPath();
          ctx.arc(cx, cy, baseRadius, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(220, 178, 152, ${(0.25 + pulseRef.current.energy * 0.24) * atmo.dreamRingStrength})`;
          ctx.lineWidth = 1.05;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(cx, cy, baseRadius * 1.18, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(176, 190, 214, ${0.095 * atmo.dreamRingStrength})`;
          ctx.lineWidth = 0.75;
          ctx.stroke();
          ctx.restore();
        }

        // 8. Night's end restrained pre-dawn rim shimmer (0.88 -> 1.00)
        if (atmo.nightEndRim > 0.005) {
          const rim = ctx.createRadialGradient(
            width * 0.5,
            height * 1.06,
            0,
            width * 0.5,
            height * 1.06,
            Math.max(width * 0.72, 360),
          );
          rim.addColorStop(0, `rgba(196, 118, 86, ${0.18 * atmo.nightEndRim})`);
          rim.addColorStop(0.45, `rgba(140, 108, 116, ${0.075 * atmo.nightEndRim})`);
          rim.addColorStop(1, "rgba(15, 18, 26, 0)");
          ctx.fillStyle = rim;
          ctx.fillRect(0, 0, width, height);
        }
      };

      const stopLoop = () => {
        if (running) {
          window.cancelAnimationFrame(rafId);
          running = false;
        }
      };

      const tick = (timeMs: number) => {
        if (!inViewport || !pageVisible || reducedMotion) {
          running = false;
          return;
        }
        const dt = Math.min(0.05, Math.max(0.001, (timeMs - lastTime) / 1000));
        lastTime = timeMs;
        paintFrame(timeMs, dt);
        rafId = window.requestAnimationFrame(tick);
      };

      const syncLoop = () => {
        if (reducedMotion) {
          stopLoop();
          paintFrame(0, 0.016);
          return;
        }
        if (inViewport && pageVisible && !running) {
          running = true;
          lastTime = performance.now();
          rafId = window.requestAnimationFrame(tick);
        } else if (!inViewport || !pageVisible) {
          stopLoop();
        }
      };

      renderStaticFrameRef.current = () => {
        if (reducedMotion || !running) {
          paintFrame(performance.now(), 0.016);
        }
      };

      const resize = () => {
        const rect = canvas.getBoundingClientRect();
        width = Math.max(1, Math.round(rect.width));
        height = Math.max(1, Math.round(rect.height));
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        paintFrame(performance.now(), 0.016);
      };

      resize();
      const resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(canvas);

      const intersectionObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          inViewport = entry.isIntersecting;
          syncLoop();
        },
        { rootMargin: "120px 0px" },
      );
      intersectionObserver.observe(canvas);

      const handleVisibility = () => {
        pageVisible = !document.hidden;
        syncLoop();
      };
      document.addEventListener("visibilitychange", handleVisibility);

      const handlePointerMove = (e: PointerEvent) => {
        if (reducedMotion || !hasFinePointer || !inViewport) return;
        pointerTargetRef.current = {
          x: (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2,
          y: (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2,
        };
      };

      if (hasFinePointer && !reducedMotion) {
        window.addEventListener("pointermove", handlePointerMove, { passive: true });
      }

      syncLoop();

      return () => {
        stopLoop();
        renderStaticFrameRef.current = null;
        resizeObserver.disconnect();
        intersectionObserver.disconnect();
        document.removeEventListener("visibilitychange", handleVisibility);
        window.removeEventListener("pointermove", handlePointerMove);
      };
    }, [reducedMotion]);

    return (
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none h-full w-full"
      />
    );
  },
);
