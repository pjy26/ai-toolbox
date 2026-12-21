"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { paintAura } from "@/lib/amara-aura";
import type { HomeCopy } from "@/lib/home-copy";
import s from "@/app/home.module.css";

export function Presence({ paused, phase, label, onTouch }: {
  paused: boolean; phase: number; label: string; onTouch: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const clock = useRef(0);
  const pulse = useRef(0);
  const pointer = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const el = canvas.current!;
    if (paused) pulse.current = 0;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    let visible = false;
    let frame = 0;
    let previous = 0;
    let x = 0, y = 0;

    function draw() {
      paintAura(ctx!, { ...pointer.current, time: clock.current, burst: pulse.current });
    }
    function tick(now: number) {
      frame = requestAnimationFrame(tick);
      if (now - previous < 1000 / 31) return;
      const dt = Math.min((now - previous) / 1000, .055);
      previous = now;
      clock.current += dt;
      pulse.current = Math.max(0, pulse.current - 1.35 * dt);
      pointer.current.x += (x - pointer.current.x) * dt * 4;
      pointer.current.y += (y - pointer.current.y) * dt * 4;
      draw();
    }
    function run() {
      cancelAnimationFrame(frame);
      if (visible && !document.hidden && !paused) frame = requestAnimationFrame(tick);
    }
    function resize() {
      const size = Math.min(860, Math.round(el.clientWidth * Math.min(2, window.devicePixelRatio)));
      if (el.width !== size) el.width = el.height = size;
      draw();
      el.dataset.rendered = "true";
    }
    function move(e: PointerEvent) {
      if (visible && !paused) {
        x = 2 * e.clientX / window.innerWidth - 1;
        y = 2 * e.clientY / window.innerHeight - 1;
      }
    }
    const bounds = new ResizeObserver(resize);
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      run();
    });
    resize();
    observer.observe(el);
    bounds.observe(el);
    window.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("visibilitychange", run);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      bounds.disconnect();
      window.removeEventListener("pointermove", move);
      document.removeEventListener("visibilitychange", run);
    };
  }, [paused]);

  return (
    <button type="button" aria-label={label} title={label} className={s.presence} data-phase={phase}
      onClick={() => {
        if (!paused) pulse.current = 1;
        onTouch();
      }}>
      <canvas aria-hidden="true" ref={canvas} width="600" height="600" />
    </button>
  );
}

// A slowly changing chord with soft bell harmonics. Nothing is created until
// the listener opts in, and closing the scene releases the audio context.
function startMusic() {
  const context = new AudioContext();
  const bus = context.createGain();
  bus.gain.setValueAtTime(0, context.currentTime);
  bus.gain.linearRampToValueAtTime(.055, context.currentTime + 1.5);
  bus.connect(context.destination);
  const notes = [146.83, 220, 293.66, 369.99, 440, 554.37, 659.26, 880];
  notes.forEach((hz, i) => {
    const voice = context.createOscillator();
    const volume = context.createGain();
    const lfo = context.createOscillator();
    const depth = context.createGain();
    const amount = .25 / (1 + i * .55);
    voice.frequency.value = hz;
    volume.gain.value = amount;
    lfo.frequency.value = .027 + i * .009;
    depth.gain.value = amount * .98;
    lfo.connect(depth).connect(volume.gain);
    voice.connect(volume).connect(bus);
    lfo.start();
    voice.start();
  });
  return { context, bus };
}

export function SceneControls({ t, paused, toggle }: { t: HomeCopy; paused: boolean; toggle: () => void }) {
  const audio = useRef<ReturnType<typeof startMusic> | null>(null);
  const [sound, setSound] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  function silence() {
    const current = audio.current;
    if (!current) return;
    audio.current = null;
    const { context, bus } = current;
    bus.gain.cancelScheduledValues(context.currentTime);
    bus.gain.setTargetAtTime(0, context.currentTime, .05);
    window.setTimeout(() => void context.close(), 300);
  }
  useEffect(() => {
    const hide = () => {
      if (document.hidden) {
        silence();
        setSound(false);
      }
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      silence();
    };
  }, []);

  async function play() {
    if (audio.current) {
      silence();
      setSound(false);
      return;
    }
    try {
      const music = startMusic();
      audio.current = music;
      await music.context.resume();
      if (music === audio.current) setSound(true);
    } catch {
      silence();
      setUnavailable(true);
    }
  }
  return (
    <div className={s.controls}>
      <button type="button" onClick={play} aria-pressed={sound} disabled={unavailable}>
        <span className={s.wave} aria-hidden="true"><i/><i/><i/><i/><i/></span>
        {unavailable ? t.unavailable : t.sound}
      </button>
      <button type="button" onClick={toggle} title={paused ? t.resume : t.pause} aria-label={paused ? t.resume : t.pause}>
        {paused ? <Play size={14} /> : <Pause size={14} />}
      </button>
    </div>
  );
}
