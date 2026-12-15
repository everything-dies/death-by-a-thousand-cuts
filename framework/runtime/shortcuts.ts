import type {
  HotkeyChord,
  UseHotkeyCommonOptions,
  UseHotkeyDefinition,
} from "@tanstack/react-hotkeys";
import {
  parseHotkey,
  useHotkeys,
  validateHotkey,
} from "@tanstack/react-hotkeys";
import { use } from "react";

import { Context } from "./shortcut-scope";
import type { ShortcutProps as Props, Shortcut, Shortcuts } from "./types.ts";

export type { ShortcutProps as Props, Shortcut, Shortcuts } from "./types.ts";

export const OPTIONS = {
  capture: false,
  conflictBehavior: "error",
  ignoreDefaultPrevented: true,
  requireReset: true,
} satisfies UseHotkeyCommonOptions;

export const focus = (path: string, selector: string) => {
  const roots = Array.from(document.getElementsByClassName(path)).filter(
    isVisible,
  );

  const root = roots.find(contains) ?? roots[0];
  const target = root?.matches(selector) ? root : root?.querySelector(selector);

  if (!isElement(target)) return;

  target.focus();

  if (isInput(target)) target.select();
};

export const contains = (element: Element) =>
  element.contains(document.activeElement);

export const describe = (
  path: string,
  handlers: Record<string, (event: never) => void>,
  [hotkey, shortcut]: [string, Shortcut],
): UseHotkeyDefinition => {
  if (!isValid(hotkey))
    throw new Error(`${path}/shortcuts.ts: "${hotkey}" is not a valid hotkey.`);

  const parsed = parseHotkey(hotkey);

  if (parsed.key === "Escape" || parsed.code === "Escape")
    throw new Error(
      `${path}/shortcuts.ts: Escape belongs to React Aria overlays.`,
    );

  if (shortcut.run && !Object.values(handlers).includes(shortcut.run))
    throw new Error(
      `${path}/shortcuts.ts: "${hotkey}" must run a handler of this folder.`,
    );

  return {
    callback: shortcut.run ?? focus.bind(undefined, path, shortcut.focus),
    hotkey,
    options: {
      enabled: shortcut.when ?? true,
      meta: { group: path, name: shortcut.label },
    },
  };
};

export const prepare = (
  path: string,
  shortcuts: Shortcuts,
  handlers: Record<string, (event: never) => void> = {},
) => Object.entries(shortcuts).map(describe.bind(undefined, path, handlers));

export const isValid = (hotkey: string): hotkey is HotkeyChord => {
  const { valid, warnings } = validateHotkey(hotkey);

  return valid && !warnings.length;
};

export const isElement = (
  element: Element | null | undefined,
): element is HTMLElement =>
  element?.namespaceURI === "http://www.w3.org/1999/xhtml";

export const isInput = (element: HTMLElement): element is HTMLInputElement =>
  element.tagName === "INPUT";

export const isVisible = (element: Element) =>
  !element.closest('[inert], [aria-hidden="true"]') &&
  element.checkVisibility?.() !== false;

export const Register = ({ handlers, path, shortcuts }: Props) => {
  useHotkeys(prepare(path, shortcuts, handlers), {
    ...OPTIONS,
    scope: use(Context),
  });

  return null;
};

export default Register;
