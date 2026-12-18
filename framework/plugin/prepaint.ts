import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Plugin, ResolvedConfig } from "vite";

import { SESSION_STORAGE_KEY } from "#framework/runtime/constants";
import folders from "#framework/shared/folders.cjs";

import { firstOptionOf, initialSkinOf } from "./pages.ts";
import type {
  PrepaintCanvas,
  PrepaintConfig,
  PrepaintSkin,
  RawSkinCanvas,
} from "./types.ts";

export const BASE_IMPORT_PATTERN =
  /import\s+\w+\s+from\s+["'][^"']*\/style\/skins\/([^"'/]+)(?:\/index)?(?:\.ts)?["']/u;

export const ROOT_CANVAS_PATTERN =
  /:root:has\(\s*&(?:\[data-mode=["']([^"']+)["']\])?\s*\)\s*\{([^}]*)\}/gu;

export const ROUTE_HUE_PATTERN =
  /:root:has\(\s*&(?:\[data-mode=["']([^"']+)["']\])?\s+[^)]*\[href\$="([^"]+)"\][^)]*\)\s*\{([^}]*)\}/gu;

export const HEAD_CLOSE_PATTERN = /<\/head>/iu;

export const ESCAPE_PATTERN = /[.*+?^${}()|[\]\\]/gu;

export const anchorPattern = (anchor: string) =>
  new RegExp(
    String.raw`<style\s+id="${anchor.replaceAll(ESCAPE_PATTERN, String.raw`\$&`)}"[\s\S]*?</style>`,
    "u",
  );

export const readDeclaration = (body: string, property: string) => {
  const match = new RegExp(`(?:^|[;\\s])${property}\\s*:\\s*([^;]+)`, "u").exec(
    body,
  );

  return match?.[1]?.trim();
};

export const compareRoutePrefix = (
  left: [string, string],
  right: [string, string],
) => right[0].length - left[0].length || left[0].localeCompare(right[0]);

export const assignDeclarations = (
  canvas: PrepaintCanvas,
  body: string,
  hueProperty?: string,
) => {
  const bg = readDeclaration(body, "background");
  const c = readDeclaration(body, "color-scheme");
  const h = hueProperty ? readDeclaration(body, hueProperty) : undefined;

  if (bg) canvas.bg = bg;

  if (c) canvas.c = c;

  if (h) canvas.h = h;
};

export const canvasFor = (
  base: PrepaintCanvas,
  modes: Map<string, PrepaintCanvas>,
  mode: string | undefined,
) => {
  if (!mode) return base;

  const canvas = modes.get(mode) ?? {};

  modes.set(mode, canvas);

  return canvas;
};

export const parseSkinCanvas = (
  source: string,
  hueProperty?: string,
): RawSkinCanvas => {
  const result: RawSkinCanvas = {};
  const modes = new Map<string, PrepaintCanvas>();
  const baseMatch = BASE_IMPORT_PATTERN.exec(source);

  if (baseMatch?.[1]) result.base = baseMatch[1];

  for (const [, mode, body] of source.matchAll(ROOT_CANVAS_PATTERN))
    assignDeclarations(canvasFor(result, modes, mode), body ?? "", hueProperty);

  for (const [, mode, route, body] of source.matchAll(ROUTE_HUE_PATTERN)) {
    const hue = hueProperty
      ? readDeclaration(body ?? "", hueProperty)
      : undefined;

    if (!route || !hue) continue;
    const canvas = canvasFor(result, modes, mode);

    canvas.r ??= {};
    canvas.r[route] = hue;
  }

  if (modes.size) result.m = Object.fromEntries(modes);

  return result;
};

export const mergeCanvas = (
  inherited: PrepaintCanvas,
  own: PrepaintCanvas,
): PrepaintCanvas => {
  const { bg, c, h } = { ...inherited, ...own };
  const routes = Object.entries({ ...inherited.r, ...own.r });

  return {
    ...(bg && { bg }),
    ...(c && { c }),
    ...(h && { h }),
    ...(routes.length && {
      r: Object.fromEntries(routes.sort(compareRoutePrefix)),
    }),
  };
};

export const resolveSkinCanvas = (
  name: string,
  skins: Map<string, RawSkinCanvas>,
  visited = new Set<string>(),
): PrepaintSkin => {
  const own = skins.get(name);

  if (!own || visited.has(name)) return {};

  visited.add(name);
  const inherited = own.base ? resolveSkinCanvas(own.base, skins, visited) : {};
  const canvas: PrepaintSkin = mergeCanvas(inherited, own);
  const modes = new Map(Object.entries(inherited.m ?? {}));

  for (const [mode, override] of Object.entries(own.m ?? {}))
    modes.set(mode, mergeCanvas(modes.get(mode) ?? {}, override));

  if (modes.size) canvas.m = Object.fromEntries(modes);

  return canvas;
};

export const completeModes = ({ m, ...base }: PrepaintSkin): PrepaintSkin => {
  if (!m) return base;

  const modes = new Map<string, PrepaintCanvas>();

  for (const [mode, override] of Object.entries(m))
    modes.set(mode, mergeCanvas(base, override));

  return { ...base, m: Object.fromEntries(modes) };
};

export const hasCanvasRule = ({ bg, c, h, m }: PrepaintSkin): boolean =>
  Boolean(bg ?? c ?? h) || Object.values(m ?? {}).some(hasCanvasRule);

export const normalizeBase = (base: string) => {
  if (!base || base === "/" || base === "./") return "";

  const trimmed = base.replace(/\/+$/u, "");

  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
};

export const extractPrepaint = (
  root: string,
  base: string,
  sessionStorageKey = SESSION_STORAGE_KEY,
  hueProperty?: string,
): null | PrepaintConfig => {
  const rootDirectory = path.join(root, "components/root");

  if (!existsSync(rootDirectory)) return null;

  const skinFiles = folders.listSkins(rootDirectory);

  if (!skinFiles.length) return null;

  const raw = new Map<string, RawSkinCanvas>();

  for (const { file, name } of skinFiles)
    if (file)
      raw.set(name, parseSkinCanvas(readFileSync(file, "utf8"), hueProperty));

  const resolved: Record<string, PrepaintSkin> = {};

  for (const { name } of skinFiles) {
    const canvas = resolveSkinCanvas(name, raw);

    if (hasCanvasRule(canvas)) resolved[name] = completeModes(canvas);
  }

  if (!Object.keys(resolved).length) return null;

  const mode = firstOptionOf(
    path.join(root, "store/slices/settings/style/mode"),
    "",
  );

  return {
    b: normalizeBase(base),
    d: initialSkinOf(root),
    k: `persist:${sessionStorageKey}`,
    ...(mode && { m: mode }),
    ...(hueProperty && { p: hueProperty }),
    s: resolved,
  };
};

export const buildPrepaintScript = (config: PrepaintConfig) => {
  const payload = JSON.stringify(config).replaceAll("<", String.raw`\u003c`);

  return `<script id="framework-prepaint">(()=>{try{var c=${payload},j;try{j=JSON.parse(localStorage.getItem(c.k))}catch{}function read(key){try{var v=JSON.parse(j[key]);if(typeof v==="string")return v}catch{}}var s=read("settings/style/skin"),m=read("settings/style/mode"),k=s!==undefined&&Object.hasOwn(c.s,s)?c.s[s]:c.s[c.d];if(!k)return;if(k.m){if(m!==undefined&&Object.hasOwn(k.m,m))k=k.m[m];else if(c.m!==undefined&&Object.hasOwn(k.m,c.m))k=k.m[c.m]}var p=location.pathname.replace(/\\/+$/,"")||"/";if(c.b&&(p===c.b||p.startsWith(c.b+"/")))p=p.slice(c.b.length)||"/";var h=k.h;if(k.r)for(var r in k.r)if(p===r||p.startsWith(r+"/")){h=k.r[r];break}var a=[];if(h&&c.p)a.push(c.p+":"+h);if(k.c)a.push("color-scheme:"+k.c);if(k.bg)a.push("background:"+k.bg);if(!a.length)return;var e=document.createElement("style");e.id="framework-prepaint-style";e.textContent="@layer reset{:root{"+a.join(";")+"}}";document.head.appendChild(e)}catch{}})()</script>`;
};

export const injectPrepaint = (
  html: string,
  script: string,
  anchor?: string,
) => {
  if (html.includes('id="framework-prepaint"')) return html;

  if (anchor) {
    const pattern = anchorPattern(anchor);

    return pattern.test(html)
      ? html.replace(pattern, `$&\n    ${script}`)
      : html;
  }

  return HEAD_CLOSE_PATTERN.test(html)
    ? html.replace(HEAD_CLOSE_PATTERN, `    ${script}\n  $&`)
    : html;
};

export const captureConfig = (
  state: { base: string; cwd: string },
  config: ResolvedConfig,
) => {
  state.base = config.base;
  state.cwd = config.root;
};

export const transformHtml = (
  source: string,
  options: PrepaintOptions,
  state: { base: string; cwd: string },
  html: string,
) => {
  const root = path.resolve(state.cwd, source);

  const config = extractPrepaint(
    root,
    state.base,
    options.sessionStorageKey,
    options.hueProperty,
  );

  return config
    ? injectPrepaint(html, buildPrepaintScript(config), options.anchor)
    : html;
};

export type PrepaintOptions = {
  anchor?: string;
  hueProperty?: string;
  sessionStorageKey?: string;
};

export default ({
  prepaintAnchor,
  prepaintHueProperty,
  root,
  sessionStorageKey,
}: {
  prepaintAnchor?: string;
  prepaintHueProperty?: string;
  root: string;
  sessionStorageKey?: string;
}): Plugin => {
  const state = { base: "/", cwd: process.cwd() };

  return {
    configResolved: captureConfig.bind(undefined, state),
    name: "framework:prepaint",
    transformIndexHtml: {
      handler: transformHtml.bind(
        undefined,
        root,
        {
          ...(prepaintAnchor && { anchor: prepaintAnchor }),
          ...(prepaintHueProperty && { hueProperty: prepaintHueProperty }),
          ...(sessionStorageKey && { sessionStorageKey }),
        },
        state,
      ),
      order: "pre",
    },
  };
};
