import type { Rules } from "./types.ts";

export type { Rules } from "./types.ts";

export const tier = (path: string) =>
  path.startsWith("framework/") ? 0 : path === "components/root" ? 1 : 2;

export const depth = (path: string) => path.split("/").length;

export const compare = (left: string, right: string) =>
  tier(left) - tier(right) ||
  depth(left) - depth(right) ||
  (left < right ? -1 : left > right ? 1 : 0);

export const precedes = (path: string, element: HTMLStyleElement) =>
  compare(path, element.dataset.component ?? "") < 0;

export const position = (path: string, escaped: string, skin?: string) => {
  if (skin) {
    const peer = document.head.querySelector<HTMLStyleElement>(
      `style[data-component="${escaped}"][data-skin]`,
    );

    if (peer) return peer.nextSibling;

    return (
      Array.from(
        document.head.querySelectorAll<HTMLStyleElement>(
          "style[data-component][data-skin]",
        ),
      ).find(precedes.bind(undefined, path)) ?? null
    );
  }

  return (
    Array.from(
      document.head.querySelectorAll<HTMLStyleElement>(
        "style[data-component]:not([data-skin])",
      ),
    ).find(precedes.bind(undefined, path)) ??
    document.head.querySelector("style[data-component][data-skin]")
  );
};

export const KEYFRAMES = /@keyframes\s+[^{]+\{(?:[^{}]|\{[^{}]*\})*\}/gu;

export const collectKeyframe = (keyframes: string[], match: string) => {
  keyframes.push(match);

  return "";
};

export const hoistKeyframes = (rules: string) => {
  if (!rules.includes("@keyframes")) return rules;

  const keyframes: string[] = [];

  const body = rules.replaceAll(
    KEYFRAMES,
    collectKeyframe.bind(undefined, keyframes),
  );

  return keyframes.length ? `${body}\n${keyframes.join("\n")}` : rules;
};

export const install = ({ path, rules, skin }: Rules) => {
  if (typeof document === "undefined") return;

  const escaped = CSS.escape(path);

  const layer = skin
    ? `[data-skin="${CSS.escape(skin)}"]`
    : ":not([data-skin])";

  const existing = document.head.querySelector<HTMLStyleElement>(
    `style[data-component="${escaped}"]${layer}`,
  );

  const sheet = existing ?? document.createElement("style");
  const content = rules ? `@layer styles {\n${hoistKeyframes(rules)}\n}` : "";
  sheet.dataset.component = path;

  if (sheet.textContent !== content) sheet.textContent = content;

  if (skin) {
    sheet.dataset.skin = skin;

    for (const previous of Array.from(
      document.head.querySelectorAll<HTMLStyleElement>(
        `style[data-component="${escaped}"][data-skin]`,
      ),
    ))
      if (previous !== sheet) previous.media = "not all";

    sheet.media = "all";
  }

  const peer =
    skin && !existing
      ? document.head.querySelector<HTMLStyleElement>(
          `style[data-component="${escaped}"][data-skin]`,
        )
      : null;

  if (!existing)
    document.head.insertBefore(
      sheet,
      peer ? peer.nextSibling : position(path, escaped, skin),
    );
};
