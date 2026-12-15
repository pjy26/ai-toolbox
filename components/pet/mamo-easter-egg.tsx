"use client";

import { useEffect, useRef, useState } from "react";
import { Mamo } from "./mamo";
import styles from "./mamo.module.css";

// Decorative only. A single chance per surface per visit, no account telemetry.
export function MamoEasterEgg({ variant }: { variant: "ear" | "peek" }) {
  const [visible, setVisible] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!anchor.current?.parentElement?.getClientRects().length) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const key = "amara:peek:" + variant;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch { /* Storage is optional. */ }
    if (Math.random() < (variant === "ear" ? 0.32 : 0.2)) setVisible(true);
  }, [variant]);
  if (!visible) return <span ref={anchor} hidden />;
  return variant === "ear" ? (
    <svg aria-hidden="true" className={styles.logoEar} viewBox="0 0 40 68">
      <path fill="currentColor" d="M39 2C26 -1 4 18 2 42C0 63 17 72 23 60C21 38 25 19 39 2Z" />
    </svg>
  ) : <span className={styles.peek} aria-hidden="true"><Mamo pose="idle" className="w-24 text-brand" /></span>;
}
