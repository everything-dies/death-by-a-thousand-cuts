import type { CSSProperties } from "react";

/** Brand overrides for the generated Storybook pages. Every value is any CSS color or font stack. */
export type Palette = Partial<Record<PaletteKey, string>>;

/** Neutral defaults built from CSS system colors, so pages follow the browser's light/dark scheme. */
export const DEFAULTS = {
  accent: "Highlight",
  accentInk: "color-mix(in srgb, Highlight 70%, CanvasText)",
  accentSurface: "color-mix(in srgb, Highlight 10%, Canvas)",
  fontBase: "system-ui, sans-serif",
  fontCode: "ui-monospace, monospace",
  ink: "CanvasText",
  inkMuted: "color-mix(in srgb, CanvasText 68%, Canvas)",
  inkSoft: "color-mix(in srgb, CanvasText 80%, Canvas)",
  inverseInk: "Canvas",
  line: "color-mix(in srgb, CanvasText 20%, Canvas)",
  lineSoft: "color-mix(in srgb, CanvasText 12%, Canvas)",
  lineStrong: "CanvasText",
  raised: "Canvas",
  success: "color-mix(in srgb, Highlight 55%, CanvasText)",
  successLine: "color-mix(in srgb, Highlight 30%, Canvas)",
  successSurface: "color-mix(in srgb, Highlight 12%, Canvas)",
  surface: "Canvas",
  surfaceAlt: "color-mix(in srgb, CanvasText 5%, Canvas)",
  surfaceStage: "color-mix(in srgb, CanvasText 3%, Canvas)",
} as const;

export type PaletteKey = keyof typeof DEFAULTS;

const PROPERTIES = new Map<string, string>(
  Object.keys(DEFAULTS).map((key) => [
    key,
    `--dbatc-${key.replaceAll(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`)}`,
  ]),
);

/** A style value that reads the palette's custom property and falls back to the neutral default. */
export const token = (key: PaletteKey) =>
  `var(${PROPERTIES.get(key)}, ${DEFAULTS[key]})`;

/** Custom properties for a palette, ready to spread on a page root's `style`. */
export const paletteStyle = (palette: Palette = {}): CSSProperties =>
  Object.fromEntries(
    Object.entries(palette).flatMap(([key, value]) => {
      const property = PROPERTIES.get(key);

      return property && value ? [[property, value]] : [];
    }),
  );
