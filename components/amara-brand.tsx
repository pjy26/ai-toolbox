import type { CSSProperties } from "react";

export type AmaraBrandTheme = "day" | "night" | "black" | "clay";

const LOGO_ASPECT = 544 / 112;

export function AmaraLogo({
  theme = "day",
  height = 26,
  className = "",
  decorative = false,
  style,
}: {
  theme?: AmaraBrandTheme;
  height?: number;
  className?: string;
  decorative?: boolean;
  style?: CSSProperties;
}) {
  const width = Math.round(height * LOGO_ASPECT);
  return (
    <img
      src={`/brand/amara-${theme}.svg`}
      alt={decorative ? "" : "Amavey"}
      aria-hidden={decorative ? true : undefined}
      width={width}
      height={height}
      decoding="async"
      draggable={false}
      style={{ height, width: "auto", ...style }}
      className={`block shrink-0 select-none ${className}`.trim()}
    />
  );
}

export function AmaraSymbol({
  theme = "day",
  size = 28,
  className = "",
  decorative = false,
}: {
  theme?: "day" | "night";
  size?: number;
  className?: string;
  decorative?: boolean;
}) {
  return (
    <img
      src={`/brand/amara-symbol-${theme}.svg`}
      alt={decorative ? "" : "Amavey"}
      aria-hidden={decorative ? true : undefined}
      width={size}
      height={size}
      decoding="async"
      draggable={false}
      className={`block shrink-0 select-none ${className}`.trim()}
    />
  );
}
