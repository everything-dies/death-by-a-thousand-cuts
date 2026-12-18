import { create } from "storybook/theming/create";

import type { Palette } from "./palette.ts";

/**
 * Font stacks only. Colors come from Storybook's own `light` or `dark` base theme unless the palette
 * supplies them. Storybook's `create` spreads explicit `undefined` values over the base theme, so a
 * missing color must never be forwarded.
 */
export const THEME_DEFAULTS = {
  fontBase: "system-ui, sans-serif",
  fontCode: "ui-monospace, monospace",
} as const;

export const createTheme = ({
  base = "light",
  brandImage,
  brandTitle = "Component Workshop",
  brandUrl,
  palette = {},
}: {
  base?: "light" | "dark";
  brandImage?: string;
  brandTitle?: string;
  brandUrl?: string;
  palette?: Palette;
} = {}) =>
  create({
    ...(palette.surfaceAlt !== undefined
      ? {
          appBg: palette.surfaceAlt,
          barBg: palette.surfaceAlt,
          booleanBg: palette.surfaceAlt,
        }
      : {}),
    ...(palette.line !== undefined ? { appBorderColor: palette.line } : {}),
    ...(palette.surface !== undefined
      ? {
          appContentBg: palette.surface,
          buttonBg: palette.surface,
          inputBg: palette.surface,
          textInverseColor: palette.surface,
        }
      : {}),
    ...(palette.surfaceStage !== undefined
      ? { appPreviewBg: palette.surfaceStage }
      : {}),
    ...(palette.ink !== undefined
      ? {
          barHoverColor: palette.ink,
          booleanSelectedBg: palette.ink,
          colorSecondary: palette.ink,
          inputTextColor: palette.ink,
          textColor: palette.ink,
        }
      : {}),
    ...(palette.inkMuted !== undefined
      ? { barTextColor: palette.inkMuted, textMutedColor: palette.inkMuted }
      : {}),
    ...(palette.accent !== undefined
      ? { barSelectedColor: palette.accent, colorPrimary: palette.accent }
      : {}),
    ...(palette.lineStrong !== undefined
      ? { buttonBorder: palette.lineStrong, inputBorder: palette.lineStrong }
      : {}),
    appBorderRadius: 2,
    base,
    brandImage,
    brandTarget: "_self",
    brandTitle,
    brandUrl,
    fontBase: palette.fontBase ?? THEME_DEFAULTS.fontBase,
    fontCode: palette.fontCode ?? THEME_DEFAULTS.fontCode,
    inputBorderRadius: 2,
  });
