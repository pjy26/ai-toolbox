"use client";

import { useEffect, useRef, useState, type ComponentPropsWithoutRef } from "react";
import { Moon, Pause, Play, Sun, Sunset } from "lucide-react";
import { createBreeze } from "@/lib/coast-breeze";
import type { HomeCopy } from "@/lib/home-copy";
import sunset from "@/public/brand/tide-sunset.avif";
import s from "@/app/home.module.css";

export const times = [
  { name: "sunset", clock: "18:36", image: "/brand/tide-sunset.webp", Icon: Sunset },
  { name: "midnight", clock: "23:47", image: "/brand/tide-midnight.webp", Icon: Moon },
  { name: "morning", clock: "07:18", image: "/brand/tide-morning.webp", Icon: Sun },
] as const;

// Both the hero and the sample use the same browser-selected resource.
export function SceneImage({ src, ...props }: ComponentPropsWithoutRef<"img">) {
  return (
    <picture>
      {src === times[0].image && <source type="image/avif" srcSet={sunset.src} />}
      <img {...props} alt="" src={src} />
    </picture>
  );
}

export function Coast({ index, paused, requested, onReady, onError }: {
  index: number;
  paused: boolean;
  requested: number;
  onReady: (i: number) => void;
  onError: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [loaded, setLoaded] = useState([0]);
  useEffect(() => {
    if (loaded.includes(requested)) onReady(requested);
  }, [loaded, requested, onReady]);
  const active = useRef(index);
  useEffect(() => { active.current = index; }, [index]);

  useEffect(() => {
    if (paused) return;
    const el = canvas.current!;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    const paint = createBreeze();
    let visible = false, frame = 0, last = 0, time = 0;
    let pointer = 0, gust = 0;

    function tick(now: number) {
      frame = requestAnimationFrame(tick);
      if (now - last < 32) return;
      const dt = Math.min((now - last) / 1000, .06);
      time += dt;
      last = now;
      gust += (pointer - gust) * dt * 2;
      paint(ctx!, times[active.current].name, time, gust);
    }
    function run() {
      cancelAnimationFrame(frame);
      if (visible && !document.hidden) frame = requestAnimationFrame(tick);
    }
    function move(e: PointerEvent) {
      if (visible) pointer = e.clientX * 2 / window.innerWidth - 1;
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      run();
    });
    observer.observe(el);
    window.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("visibilitychange", run);
    return () => {
      cancelAnimationFrame(frame);
      ctx.clearRect(0, 0, el.width, el.height);
      observer.disconnect();
      window.removeEventListener("pointermove", move);
      document.removeEventListener("visibilitychange", run);
    };
  }, [paused]);

  return (
    <div className={s.landscape} aria-hidden="true">
      <link rel="preload" as="image" type="image/avif" href={sunset.src} fetchPriority="high" />
      {times.map(({ name, image }, i) => (
        <SceneImage key={name} data-active={index === i} fetchPriority="high"
          src={i === requested || loaded.includes(i) ? image : undefined}
          onError={() => { if (i === requested) onError(); }}
          onLoad={() => { if (!loaded.includes(i)) setLoaded(previous => [...previous, i]); }} />
      ))}
      <canvas ref={canvas} width="1672" height="941"/>
      <i className={s.shootingStar}/>
    </div>
  );
}

export function PaperPlane({ label, open }: { label: string; open: () => void }) {
  return (
    <button type="button" className={s.plane} aria-haspopup="dialog" onClick={open} title={label} aria-label={label}>
      <svg viewBox="0 0 256 118" fill="none" aria-hidden="true">
        <path className={s.trail} d="M1 95C51 115 132 94 123 60C115 33 78 61 107 79Q143 101 192 48"
          stroke="currentColor" strokeWidth="1.4" strokeDasharray="4 6" strokeLinecap="round" />
        <g stroke="#a66949" strokeLinejoin="round" strokeWidth="1.1">
          <path fill="#fffbec" d="M174 27L250 4L219 60L200 42Z"/>
          <path fill="#cf8b65" d="M192 38L195 56L250 4Z"/>
          <path fill="#e8ad86" d="M195 56L199 41L212 45Z"/>
          <path fill="#fff0d6" d="M199 41L250 4L219 60Z"/>
          <path fill="#fffdf6" d="M174 27L250 4L192 38Z"/>
        </g>
      </svg>
    </button>
  );
}

// Two swells of filtered noise, started only by the sound button.
function startOcean() {
  const context = new AudioContext();
  const bus = context.createGain();
  bus.gain.setValueAtTime(0, context.currentTime);
  bus.gain.linearRampToValueAtTime(.16, context.currentTime + 1.8);
  bus.connect(context.destination);
  const noise = context.createBuffer(1, context.sampleRate * 6, context.sampleRate);
  const channel = noise.getChannelData(0);
  for (let i = 0; i < channel.length; i++) channel[i] = Math.random() * 2 - 1;
  [460, 1320].forEach((frequency, i) => {
    const source = context.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = frequency;
    filter.Q.value = -.5;
    const volume = context.createGain();
    volume.gain.value = i ? .17 : .68;
    const swell = context.createOscillator();
    const depth = context.createGain();
    swell.frequency.value = i ? .16 : .103;
    depth.gain.value = volume.gain.value * .7;
    swell.connect(depth).connect(volume.gain);
    source.connect(filter).connect(volume).connect(bus);
    swell.start();
    source.start(0, i * 3);
  });
  return { context, bus };
}

export function SceneControls({ t, paused, toggle }: { t: HomeCopy; paused: boolean; toggle: () => void }) {
  const audio = useRef<ReturnType<typeof startOcean> | null>(null);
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
      const ocean = startOcean();
      audio.current = ocean;
      await ocean.context.resume();
      if (ocean === audio.current) setSound(true);
    } catch {
      silence();
      setUnavailable(true);
    }
  }
  return (
    <div className={s.controls}>
      <button type="button" onClick={play} aria-label={unavailable ? t.unavailable : t.sound} aria-pressed={sound} disabled={unavailable}>
        <span className={s.wave} aria-hidden="true"><i/><i/><i/><i/><i/></span>
        <span>{unavailable ? t.unavailable : t.sound}</span>
      </button>
      <button type="button" onClick={toggle} title={paused ? t.resume : t.pause} aria-label={paused ? t.resume : t.pause}>
        {paused ? <Play size={14} /> : <Pause size={15} fill="currentColor" />}
      </button>
    </div>
  );
}
