"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import {
  mountAmaraMotion,
  type AmaraMotionHandle,
  type AmaraMotionState,
  type AmaraMotionTheme,
} from "@/lib/amara-motion";

export interface AmaraMotionLogoHandle {
  setState: (mode?: AmaraMotionState, progress?: number, ms?: number) => void;
  replay: () => void;
  color: (name?: AmaraMotionTheme) => void;
}

interface AmaraMotionLogoProps {
  theme?: AmaraMotionTheme;
  autoplay?: boolean;
  symbolOnly?: boolean;
  clickableReplay?: boolean;
  replayLabel?: string;
  className?: string;
  onReady?: () => void;
  onReplay?: () => void;
}

export const AmaraMotionLogo = forwardRef<AmaraMotionLogoHandle, AmaraMotionLogoProps>(
  function AmaraMotionLogo(
    {
      theme = "day",
      autoplay = true,
      symbolOnly = false,
      clickableReplay = true,
      replayLabel = "Amavey",
      className = "",
      onReady,
      onReplay,
    },
    ref,
  ) {
    const hostRef = useRef<HTMLDivElement>(null);
    const handleRef = useRef<AmaraMotionHandle | null>(null);
    const initialThemeRef = useRef(theme);
    const initialAutoplayRef = useRef(autoplay);
    const onReadyRef = useRef(onReady);
    onReadyRef.current = onReady;

    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;
      const instance = mountAmaraMotion(host, {
        theme: initialThemeRef.current,
        autoplay: initialAutoplayRef.current,
        symbolOnly,
      });
      handleRef.current = instance;
      onReadyRef.current?.();
      return () => {
        instance.destroy();
        handleRef.current = null;
      };
    }, [symbolOnly]);

    useEffect(() => {
      handleRef.current?.color(theme);
    }, [theme]);

    useImperativeHandle(
      ref,
      () => ({
        setState(mode = "idle", progress = 0.5, ms?: number) {
          handleRef.current?.setState(mode, progress, ms);
        },
        replay() {
          handleRef.current?.replay();
        },
        color(name = "day") {
          handleRef.current?.color(name);
        },
      }),
      [],
    );

    const aspectClass = symbolOnly ? "aspect-square" : "aspect-[544/112]";

    if (clickableReplay) {
      return (
        <button
          type="button"
          onClick={() => {
            handleRef.current?.replay();
            onReplay?.();
          }}
          aria-label={replayLabel}
          className={`inline-block cursor-pointer border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#9E4323] ${aspectClass} ${className}`.trim()}
        >
          <div ref={hostRef} className="h-full w-full" />
        </button>
      );
    }

    return (
      <div ref={hostRef} className={`${aspectClass} ${className}`.trim()} />
    );
  },
);
