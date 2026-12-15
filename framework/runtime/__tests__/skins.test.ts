import { configureStore, createListenerMiddleware } from "@reduxjs/toolkit";
import type { ConfigureStoreOptions } from "@reduxjs/toolkit";
import { QueryClient, queryOptions } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runInNewContext } from "node:vm";
import {
  createElement,
  lazy,
  memo,
  Suspense,
  use,
  useReducer,
  useSyncExternalStore,
} from "react";
import type { ComponentType } from "react";
import { Provider } from "react-redux";
import { REHYDRATE } from "redux-persist";
import ts from "typescript";

import { compileRender } from "#framework/plugin/fixture.ts";
import framework from "#framework/plugin/index.ts";
import { isObject, isText } from "#framework/runtime/errors";
import { Interim, useInterim } from "#framework/runtime/interim";
import { awaitSkins, trackSkin } from "#framework/runtime/skin-installation";
import { install } from "#framework/runtime/style";
import type { SkinLoaders, SkinModule } from "#framework/runtime/types";

export type State = { "settings/style/skin": string };

export type Folder = {
  refreshSkin0: (modules: (SkinModule | undefined)[]) => void;
  skins: SkinLoaders;
  stopFollowingSkin: () => void;
};

export type SkinsRuntime = {
  followRenderSkins: (
    path: string,
    loaders: Record<string, () => Promise<{ default: ComponentType }>>,
  ) => () => void;
  followSkins: (
    path: string,
    scope: string,
    loaders: SkinLoaders,
  ) => () => void;
  loadRenderSkinModule: (
    path: string,
    loaders: Record<string, () => Promise<{ default: ComponentType }>>,
    target: string,
  ) => Promise<{ Component?: ComponentType; fallback?: boolean }>;
  refreshRenderSkin: (
    path: string,
    loaders: Record<string, () => Promise<{ default: ComponentType }>>,
    name: string,
    module: { default: ComponentType },
  ) => void;
  refreshSkin: (
    path: string,
    scope: string,
    loaders: SkinLoaders,
    name: string,
    module: SkinModule,
  ) => void;
  resolveSkin: (loaders: SkinLoaders, state: State) => string | undefined;
  useRenderSkin: (
    path: string,
    loaders: Record<string, () => Promise<{ default: ComponentType }>>,
    Fallback: ComponentType,
  ) => ComponentType;
  useSkinReady: (path: string, scope: string, loaders: SkinLoaders) => void;
};

export const roots: string[] = [];
export const disposals: (() => void)[] = [];

export const readWhite = () => "color: white;";

export const readBlack = () => "color: black;";

export const readCyan = () => "color: cyan;";

export const readBlue = () => "color: blue;";

export const sheets = {
  dark: { default: readWhite },
  default: { default: readBlack },
};

export const state = (skin: string): State => ({
  "settings/style/skin": skin,
});

export const reduce = (
  current = state("default"),
  action: { payload?: string; type: string },
) => (action.payload ? state(action.payload) : current);

export const ignore = () => undefined;

export const readPadding = () => "padding: 1px;";

export const isReady = () => true;

export const dispose = (callback: () => void) => disposals.push(callback);

export const reset = () => {
  cleanup();
  disposals.splice(0).forEach(invoke);
  roots.splice(0).forEach(remove);
  document.head.querySelectorAll("style[data-component]").forEach(detach);
  vi.restoreAllMocks();
};

export const invoke = (callback: () => void) => callback();

export const remove = (root: string) =>
  rmSync(root, { force: true, recursive: true });

export const detach = (element: Element) => element.remove();

export const isFolder = <Value>(value: Value): value is Folder & Value =>
  typeof value === "object" &&
  value !== null &&
  "skins" in value &&
  "stopFollowingSkin" in value &&
  "refreshSkin0" in value &&
  typeof value.stopFollowingSkin === "function" &&
  typeof value.refreshSkin0 === "function";

export const isSkinsRuntime = (value: unknown): value is SkinsRuntime =>
  typeof value === "object" &&
  value !== null &&
  "followRenderSkins" in value &&
  "followSkins" in value &&
  "loadRenderSkinModule" in value &&
  "refreshRenderSkin" in value &&
  "refreshSkin" in value &&
  "resolveSkin" in value &&
  "useRenderSkin" in value &&
  "useSkinReady" in value &&
  typeof value.followRenderSkins === "function" &&
  typeof value.followSkins === "function" &&
  typeof value.loadRenderSkinModule === "function" &&
  typeof value.refreshRenderSkin === "function" &&
  typeof value.refreshSkin === "function" &&
  typeof value.resolveSkin === "function" &&
  typeof value.useRenderSkin === "function" &&
  typeof value.useSkinReady === "function";

export const prepend = (
  listener: ReturnType<typeof createListenerMiddleware<State>>,
  getDefaultMiddleware: Parameters<
    NonNullable<ConfigureStoreOptions<State>["middleware"]>
  >[0],
) => getDefaultMiddleware().prepend(listener.middleware);

export const loadSkinsRuntime = (context: Context): SkinsRuntime => {
  if (context.skinsRuntime) return context.skinsRuntime;

  const source = readFileSync("framework/runtime/skins.ts", "utf8");
  const evaluated = evaluate(context, source);

  if (!isSkinsRuntime(evaluated))
    throw new Error("Missing skins runtime exports");

  context.skinsRuntime = evaluated;

  return evaluated;
};

export const compile = (
  lazyRoute: boolean,
  skin = "default",
  includeDefault = true,
  interactive = false,
) => {
  const root = mkdtempSync(path.join(tmpdir(), "framework-skins-"));
  roots.push(root);

  const directory = path.join(
    root,
    lazyRoute ? "src/components/app/routes/report" : "src/components/app",
  );

  mkdirSync(directory, { recursive: true });
  writeFileSync(
    path.join(directory, "style.ts"),
    'export default () => "padding: 1px;";',
  );
  writeFileSync(
    path.join(directory, "render.tsx"),
    interactive
      ? 'import { createElement, useReducer } from "react"; export const increase = (count) => count + 1; export default ({ className }) => { const [count, increaseCount] = useReducer(increase, 0); return createElement("button", { className, onClick: increaseCount }, count); };'
      : 'import { createElement } from "react"; export default ({ className }) => createElement("p", { className }, "Ready");',
  );

  writeFileSync(
    path.join(directory, "placeholder.tsx"),
    'import { createElement } from "react"; export default ({ className }) => createElement("p", { className, role: "status" }, "Waiting");',
  );

  for (const [name, sheet] of Object.entries(sheets)) {
    if (!includeDefault && name === "default") continue;

    const folder = path.join(directory, "style/skins", name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      path.join(folder, "index.ts"),
      `export default () => ${JSON.stringify(sheet.default())};`,
    );
  }

  if (lazyRoute)
    writeFileSync(
      path.join(root, "src/components/app/render.tsx"),
      "export default () => null;",
    );

  const listener = createListenerMiddleware<State>();

  const store = configureStore({
    middleware: prepend.bind(undefined, listener),
    preloadedState: state(skin),
    reducer: reduce,
  });

  const plugin = framework({
    cwd: root,
    root: "src",
    runtime: "runtime/index.ts",
  });

  const code = compileRender(plugin, directory);

  if (!code) throw new Error("Missing generated folder");
  const requested: string[] = [];

  const context: Context = {
    directory,
    listener,
    plugin,
    queries: new QueryClient(),
    requested,
    store,
  };

  const folder = evaluate(
    context,
    code + "\nexport { refreshSkin0, skins, stopFollowingSkin };\n",
  );

  if (!isFolder(folder)) throw new Error("Missing skin functions");

  if (!isComponent(folder)) throw new Error("Missing component");

  const skinFolder = folder;
  const skinsRuntime = loadSkinsRuntime(context);

  return {
    code,
    directory,
    folder,
    listener,
    plugin,
    requested,
    skinFolder,
    skinsRuntime,
    store,
  };
};

export type Context = {
  directory: string;
  listener: ReturnType<typeof createListenerMiddleware<State>>;
  plugin: ReturnType<typeof framework>;
  queries: QueryClient;
  report?: (...args: unknown[]) => void;
  requested: string[];
  skinsRuntime?: SkinsRuntime;
  store: ReturnType<typeof configureStore<State>>;
};

export const isComponent = (
  value: unknown,
): value is { default: ComponentType } =>
  typeof value === "object" && value !== null && "default" in value;

export const read = (context: Context, file: string) => {
  const { directory, listener, plugin, queries, store } = context;

  if (file === "react")
    return {
      createElement,
      lazy,
      memo,
      Suspense,
      use,
      useReducer,
      useSyncExternalStore,
    };

  if (file === "@tanstack/react-query") return { queryOptions };

  if (file === "./errors.ts")
    return { isObject, isText, report: context.report ?? ignore };

  if (file === "redux-persist") return { REHYDRATE };

  if (file.endsWith("runtime/style.ts") || file === "./style.ts")
    return { install };

  if (file === "./queries.ts") return { queries };

  if (file === "./skin-installation.ts") return { trackSkin };

  if (file.endsWith("runtime/skins.ts")) return loadSkinsRuntime(context);

  if (file.endsWith("runtime/interim.ts")) return { Interim, useInterim };

  if (file.endsWith("session.ts"))
    return { isBootstrapped: isReady, listener, store };

  if (file === path.join(directory, "style.ts"))
    return { default: readPadding };

  if (file.includes("/skins/dark/")) return sheets.dark;

  if (file.includes("/skins/default/")) return sheets.default;

  if (
    file === path.join(directory, "render.tsx") ||
    file === path.join(directory, "placeholder.tsx")
  ) {
    const source = readFileSync(file, "utf8");

    const transformed =
      plugin.transform.call(
        {
          addWatchFile() {},
          environment: { config: { mode: "development" } },
          error: fail,
        },
        source,
        file,
      )?.code ?? source;

    return evaluate(context, transformed);
  }

  return { default: ignore };
};

export const request = (context: Context, file: string) => {
  context.requested.push(file);

  return Promise.resolve(read(context, file));
};

export const evaluate = (context: Context, source: string) => {
  const { outputText } = ts.transpileModule(
    source.replaceAll("import(", "request("),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  );

  const exports = {};
  runInNewContext(outputText.replaceAll("import.meta.hot", "hot"), {
    CSS,
    CustomEvent,
    document,
    exports,
    globalThis,
    hot: { accept: ignore, dispose },
    request: request.bind(undefined, context),
    require: read.bind(undefined, context),
  });

  return exports;
};

export const active = () =>
  document.head.querySelectorAll<HTMLStyleElement>(
    'style[data-component][data-skin][media="all"]',
  );

export const switchTo = (
  store: ReturnType<typeof compile>["store"],
  skin: string,
) => store.dispatch({ payload: skin, type: "switch" });

export const isDark = (file: string) => file.includes("/skins/dark/");

export const isDefault = (file: string) => file.includes("/skins/default/");

test("a folder without a read loads only its selected skin on demand and resolves unknown skins", async () => {
  const compiled = compile(false);
  const { code, requested, skinFolder, skinsRuntime } = compiled;
  const shown = render(show(compiled));
  await act(settle);
  expect(code).not.toContain("import * as skin");
  expect(code).toContain("loadSkin");
  expect(code).toContain("followSkins(");
  expect(code).toContain("import.meta.hot.dispose(stopFollowingSkin)");
  expect(code).not.toMatch(
    /querySkin|loadedSkins|useSuspenseQueries|useSelector|function Folder/,
  );
  expect(requested.filter(isDefault)).toHaveLength(1);
  expect(requested.filter(isDark)).toHaveLength(0);
  expect(shown.queryByRole("status")).toBeNull();
  expect(shown.getByText("Ready").hidden).toBe(false);
  expect(active()).toHaveLength(1);
  expect(active()[0]?.getAttribute("data-skin")).toBe("default");
  expect(skinsRuntime.resolveSkin(skinFolder.skins, state("missing"))).toBe(
    "default",
  );
  expect(skinsRuntime.resolveSkin(skinFolder.skins, state("toString"))).toBe(
    "default",
  );
});

export const finish = (resolve: () => void) => {
  setTimeout(resolve, 0);
};

export const settle = () => new Promise<void>(finish);

export async function verifySwitch() {
  const compiled = compile(false);
  const shown = render(show(compiled));
  await act(settle);
  expect(active()[0]?.textContent).toContain("color: black;");
  expect(compiled.requested.filter(isDefault)).toHaveLength(1);
  expect(compiled.requested.filter(isDark)).toHaveLength(0);

  await act(switchTo.bind(undefined, compiled.store, "dark"));
  await act(settle);
  expect(active()).toHaveLength(1);
  expect(active()[0]?.getAttribute("data-skin")).toBe("dark");
  expect(active()[0]?.textContent).toContain("color: white;");
  expect(active()[0]?.textContent).toMatch(/^@layer styles/);
  expect(compiled.requested.filter(isDark)).toHaveLength(1);

  const base = document.head.querySelector<HTMLStyleElement>(
    "style[data-component]:not([data-skin])",
  );

  expect(base?.textContent).toMatch(/^@layer styles/);
  expect(base?.textContent).toContain("padding: 1px;");
  expect(base?.media).toBe("");
  expect(shown.getByText("Ready").hidden).toBe(false);

  await act(switchTo.bind(undefined, compiled.store, "default"));
  expect(active()).toHaveLength(1);
  expect(active()[0]?.textContent).toContain("color: black;");
  expect(document.head.querySelectorAll("style[data-component]")).toHaveLength(
    3,
  );
  expect(compiled.requested).toHaveLength(2);

  await act(switchTo.bind(undefined, compiled.store, "dark"));
  expect(active()[0]?.textContent).toContain("color: white;");
  expect(compiled.requested).toHaveLength(2);
}

test(
  "a skin switch loads the selected skin once on demand and reuses the cache",
  verifySwitch,
);

export async function verifyInactiveHot() {
  const compiled = compile(false);
  await act(settle);
  const observer = new MutationObserver(ignore);
  observer.observe(document.head, {
    attributes: true,
    characterData: true,
    childList: true,
    subtree: true,
  });

  try {
    compiled.skinFolder.refreshSkin0([{ default: readCyan }]);
    expect(observer.takeRecords()).toEqual([]);
  } finally {
    observer.disconnect();
  }

  switchTo(compiled.store, "dark");
  expect(active()[0]?.textContent).toContain("color: cyan;");
}

test("an inactive skin edit changes no stylesheet", verifyInactiveHot);

export async function verifyHot() {
  const compiled = compile(false, "default", true, true);
  const shown = render(show(compiled));
  await act(settle);
  const button = shown.getByRole("button");
  act(button.click.bind(button));
  expect(button.textContent).toBe("1");
  act(
    compiled.skinFolder.refreshSkin0.bind(undefined, [{ default: readCyan }]),
  );
  expect(document.head.querySelector('[data-skin="dark"]')).toBeNull();
  await act(switchTo.bind(undefined, compiled.store, "dark"));
  expect(active()[0]?.textContent).toContain("color: cyan;");
  act(
    compiled.skinFolder.refreshSkin0.bind(undefined, [{ default: readBlue }]),
  );
  expect(active()[0]?.textContent).toContain("color: blue;");
  act(compiled.skinFolder.refreshSkin0.bind(undefined, [undefined]));
  await act(switchTo.bind(undefined, compiled.store, "default"));
  await act(switchTo.bind(undefined, compiled.store, "dark"));
  expect(active()[0]?.textContent).toContain("color: blue;");
  expect(shown.getByRole("button")).toBe(button);
  expect(button.textContent).toBe("1");
  expect(compiled.requested.filter(isDark)).toHaveLength(0);
}

test(
  "skin dependency hot updates preserve CSS and folder state across switches",
  verifyHot,
);

export const fail = () => {
  throw new Error("Skin transform failed");
};

afterEach(reset);

export const show = ({ folder, store }: ReturnType<typeof compile>) => {
  const props = { children: createElement(folder.default), store };

  return createElement(Provider, props);
};

test("a missing skin with no folder default renders without imports or active skin rules", async () => {
  const compiled = compile(false, "missing", false);
  const shown = render(show(compiled));
  await act(settle);

  expect(
    compiled.skinsRuntime.resolveSkin(
      compiled.skinFolder.skins,
      state("missing"),
    ),
  ).toBeUndefined();
  expect(compiled.requested).toEqual([]);
  expect(shown.queryByRole("status")).toBeNull();
  expect(shown.getByText("Ready").hidden).toBe(false);
  expect(active()).toHaveLength(1);
  expect(active()[0]?.textContent).toBe("");
  expect(active()[0]?.sheet?.cssRules).toHaveLength(0);
});

export async function verifyMissing() {
  const compiled = compile(false, "dark", false);
  render(show(compiled));
  await act(settle);
  expect(active()).toHaveLength(1);
  expect(active()[0]?.getAttribute("data-skin")).toBe("dark");
  await act(switchTo.bind(undefined, compiled.store, "default"));
  expect(
    compiled.skinsRuntime.resolveSkin(
      compiled.skinFolder.skins,
      state("default"),
    ),
  ).toBeUndefined();
  expect(
    document.head.querySelector('[data-skin="dark"]')?.getAttribute("media"),
  ).toBe("not all");
  expect(
    document.head.querySelector("style[data-component]:not([data-skin])")
      ?.textContent,
  ).toContain("padding: 1px;");
  expect(active()).toHaveLength(1);
  expect(active()[0]?.textContent).toBe("");
  expect(active()[0]?.sheet?.cssRules).toHaveLength(0);
  expect(compiled.requested.filter(isDark)).toHaveLength(1);
}

test(
  "selecting an unavailable skin disables the previous skin and preserves the base style",
  verifyMissing,
);

export async function verifyStored() {
  const compiled = compile(false, "dark");
  await act(settle);
  expect(active()).toHaveLength(1);
  expect(active()[0]?.getAttribute("data-skin")).toBe("dark");
  expect(active()[0]?.textContent).toContain("color: white;");
  expect(compiled.requested.filter(isDark)).toHaveLength(1);
  expect(compiled.requested.filter(isDefault)).toHaveLength(0);
}

test("a stored skin loads on demand without fetching default", verifyStored);

export async function verifyFollowing() {
  const { skinFolder, store } = compile(true);
  await act(settle);
  const append = vi.spyOn(document.head, "insertBefore");
  append.mockClear();
  await act(switchTo.bind(undefined, store, "dark"));
  await act(settle);
  expect(active()[0]?.getAttribute("data-skin")).toBe("dark");
  expect(append).toHaveBeenCalledTimes(1);
  skinFolder.stopFollowingSkin();
  await act(switchTo.bind(undefined, store, "default"));
  expect(active()[0]?.getAttribute("data-skin")).toBe("dark");
}

test("stopping ends the skin listener", verifyFollowing);

export function verifyCascadeOrder() {
  install({
    path: "components/root",
    rules: ".root a { color: black; }",
    skin: "default",
  });
  install({
    path: "components/child",
    rules: ".child { color: white; }",
    skin: "default",
  });
  install({
    path: "components/root",
    rules: ".root a { color: white; }",
    skin: "dark",
  });

  const sheets = Array.from(
    document.head.querySelectorAll<HTMLStyleElement>(
      "style[data-component][data-skin]",
    ),
  );

  const rootDark = sheets.findIndex(
    (sheet) =>
      sheet.dataset.component === "components/root" &&
      sheet.dataset.skin === "dark",
  );

  const childDefault = sheets.findIndex(
    (sheet) =>
      sheet.dataset.component === "components/child" &&
      sheet.dataset.skin === "default",
  );

  expect(rootDark).toBeGreaterThan(-1);
  expect(childDefault).toBeGreaterThan(rootDark);
}

test(
  "switching a parent skin keeps its stylesheet before descendant skins in head",
  verifyCascadeOrder,
);

export function verifyBottomUpMountOrder() {
  install({
    path: "components/app/routes/products/components/create-link",
    rules: ".create-link { color: white; }",
    skin: "default",
  });
  install({
    path: "components/app/routes/products",
    rules: ".products { color: gray; }",
    skin: "default",
  });
  install({
    path: "components/root",
    rules: ".root a { color: black; }",
    skin: "default",
  });

  const order = Array.from(
    document.head.querySelectorAll<HTMLStyleElement>(
      "style[data-component][data-skin]",
    ),
  ).map((sheet) => sheet.dataset.component);

  expect(order).toEqual([
    "components/root",
    "components/app/routes/products",
    "components/app/routes/products/components/create-link",
  ]);
}

test(
  "mounting descendant skins before root or ancestor skins still orders ancestors first",
  verifyBottomUpMountOrder,
);

export function verifyKeyframesHoisted() {
  install({
    path: "components/animated",
    rules:
      ".animated {\n  & { animation: fade 1s; }\n  @keyframes fade { from { opacity: 0; } to { opacity: 1; } }\n}",
    skin: "default",
  });

  const sheet = document.head.querySelector<HTMLStyleElement>(
    'style[data-component="components/animated"][data-skin="default"]',
  );

  const text = sheet?.textContent ?? "";

  expect(text).toMatch(
    /@layer styles \{\n\.animated \{\n\s*& \{ animation: fade 1s; \}\n\s*\}\n@keyframes fade \{ from \{ opacity: 0; \} to \{ opacity: 1; \} \}\n\}/,
  );
}

test(
  "scoped styles hoist @keyframes outside the component selector into @layer styles",
  verifyKeyframesHoisted,
);

export async function verifySingleListenerHub() {
  const listener = createListenerMiddleware<State>();
  const startListening = vi.spyOn(listener, "startListening");

  const store = configureStore({
    middleware: prepend.bind(undefined, listener),
    preloadedState: state("default"),
    reducer: reduce,
  });

  const context: Context = {
    directory: "",
    listener,
    plugin: framework({
      cwd: process.cwd(),
      root: "src",
      runtime: "runtime/index.ts",
    }),
    queries: new QueryClient(),
    requested: [],
    store,
  };

  const skinsRuntime = loadSkinsRuntime(context);

  const stopFirst = skinsRuntime.followSkins("components/one", ".one", {
    dark: () => Promise.resolve(sheets.dark),
    default: () => Promise.resolve(sheets.default),
  });

  const stopSecond = skinsRuntime.followSkins("components/two", ".two", {
    dark: () => Promise.resolve(sheets.dark),
    default: () => Promise.resolve(sheets.default),
  });

  expect(startListening).toHaveBeenCalledTimes(1);
  await act(settle);
  expect(active()).toHaveLength(2);
  stopFirst();
  await act(switchTo.bind(undefined, store, "dark"));
  await act(settle);
  expect(
    document.head
      .querySelector('style[data-component="components/one"][data-skin="dark"]')
      ?.getAttribute("media"),
  ).toBeUndefined();
  expect(
    document.head
      .querySelector('style[data-component="components/two"][data-skin="dark"]')
      ?.getAttribute("media"),
  ).toBe("all");
  stopSecond();
}

test(
  "multiple skinned folders share a single Redux listener and dispose independently",
  verifySingleListenerHub,
);

export async function verifyAtomicBatchSwitch() {
  const listener = createListenerMiddleware<State>();

  const store = configureStore({
    middleware: prepend.bind(undefined, listener),
    preloadedState: state("default"),
    reducer: reduce,
  });

  const context: Context = {
    directory: "",
    listener,
    plugin: framework({
      cwd: process.cwd(),
      root: "src",
      runtime: "runtime/index.ts",
    }),
    queries: new QueryClient(),
    requested: [],
    store,
  };

  const skinsRuntime = loadSkinsRuntime(context);
  let resolveSlow: (value: SkinModule) => void = ignore;

  const slowDark = new Promise<SkinModule>((resolve) => {
    resolveSlow = resolve;
  });

  const stopFast = skinsRuntime.followSkins("components/fast", ".fast", {
    dark: () => Promise.resolve(sheets.dark),
    default: () => Promise.resolve(sheets.default),
  });

  const stopSlow = skinsRuntime.followSkins("components/slow", ".slow", {
    dark: () => slowDark,
    default: () => Promise.resolve(sheets.default),
  });

  await act(settle);
  expect(
    Array.from(active()).map((sheet) => sheet.getAttribute("data-skin")),
  ).toEqual(["default", "default"]);

  await act(switchTo.bind(undefined, store, "dark"));
  await act(settle);

  expect(
    Array.from(active()).map((sheet) => sheet.getAttribute("data-skin")),
  ).toEqual(["default", "default"]);

  resolveSlow(sheets.dark);
  await act(settle);

  expect(
    Array.from(active()).map((sheet) => sheet.getAttribute("data-skin")),
  ).toEqual(["dark", "dark"]);

  stopFast();
  stopSlow();
}

test(
  "switching skins waits until all mounted folders finish loading before committing atomically",
  verifyAtomicBatchSwitch,
);

test("a late folder suspends until its skin is installed and route resources include the installation", async () => {
  const { skinsRuntime } = compile(false);
  let finish: (module: SkinModule) => void = ignore;

  const module = new Promise<SkinModule>((resolve) => {
    finish = resolve;
  });

  const loaders = { default: () => module };
  const path = "components/late";
  const scope = ".late";
  const stop = skinsRuntime.followSkins(path, scope, loaders);
  disposals.push(stop);

  const stylesheet = () =>
    document.head.querySelector(
      'style[data-component="components/late"][media="all"]',
    );

  const Late = () => {
    skinsRuntime.useSkinReady(path, scope, loaders);
    expect(stylesheet()).not.toBeNull();

    return createElement("p", null, "Styled content");
  };

  await act(async () => {
    render(
      createElement(
        Suspense,
        { fallback: "Waiting for skin" },
        createElement(Late),
      ),
    );
  });

  expect(screen.queryByText("Styled content")).toBeNull();
  expect(stylesheet()).toBeNull();
  await act(async () => {
    const ready = awaitSkins();
    finish(sheets.default);
    await ready;
    expect(stylesheet()).not.toBeNull();
  });
  expect(screen.getByText("Styled content")).toBeTruthy();
});

test("CSS skins and render skins switch atomically in the same batch without intermediate fallback flash", async () => {
  const listener = createListenerMiddleware<State>();

  const store = configureStore({
    middleware: prepend.bind(undefined, listener),
    preloadedState: state("default"),
    reducer: reduce,
  });

  const context: Context = {
    directory: "",
    listener,
    plugin: framework({
      cwd: process.cwd(),
      root: "src",
      runtime: "runtime/index.ts",
    }),
    queries: new QueryClient(),
    requested: [],
    store,
  };

  const skinsRuntime = loadSkinsRuntime(context);
  let resolveCssAlt: (value: SkinModule) => void = ignore;
  let resolveJsxAlt: (value: { default: ComponentType }) => void = ignore;
  let resolveCssDefault: (value: SkinModule) => void = ignore;
  let cssDefaultCalls = 0;

  const stopCss = skinsRuntime.followSkins("components/css", ".css", {
    alt: () =>
      new Promise<SkinModule>((resolve) => {
        resolveCssAlt = resolve;
      }),
    default: () => {
      cssDefaultCalls += 1;

      return cssDefaultCalls === 1
        ? Promise.resolve(sheets.default)
        : new Promise<SkinModule>((resolve) => {
            resolveCssDefault = resolve;
          });
    },
  });

  const FallbackView = () => createElement("p", null, "Fallback JSX");
  const AltView = () => createElement("p", null, "Alt JSX");

  const renderLoaders = {
    alt: () =>
      new Promise<{ default: ComponentType }>((resolve) => {
        resolveJsxAlt = resolve;
      }),
  };

  const stopRender = skinsRuntime.followRenderSkins(
    "components/jsx",
    renderLoaders,
  );

  const Host = () => {
    const Active = skinsRuntime.useRenderSkin(
      "components/jsx",
      renderLoaders,
      FallbackView,
    );

    return createElement(Active);
  };

  const activeSkin = () =>
    document.head
      .querySelector('style[data-component="components/css"][media="all"]')
      ?.getAttribute("data-skin");

  await act(settle);
  const rendered = render(
    createElement(
      Provider,
      { children: createElement(Host), store },
    ),
  );

  expect(activeSkin()).toBe("default");
  expect(rendered.getByText("Fallback JSX")).toBeTruthy();

  // Switch to "alt": CSS resolves first, render skin is still pending -> neither commits yet.
  await act(switchTo.bind(undefined, store, "alt"));
  resolveCssAlt(sheets.dark);
  await act(settle);
  expect(activeSkin()).toBe("default");
  expect(rendered.getByText("Fallback JSX")).toBeTruthy();

  // Resolve render skin: CSS and JSX commit together in the exact same batch.
  resolveJsxAlt({ default: AltView });
  await act(async () => {
    await awaitSkins();
  });
  expect(activeSkin()).toBe("alt");
  expect(rendered.getByText("Alt JSX")).toBeTruthy();

  // Switch back to "default" while CSS "default" is pending (invalidate cached CSS default first).
  context.queries.removeQueries({
    queryKey: ["framework", "skin", "components/css", "default"],
  });
  await act(switchTo.bind(undefined, store, "default"));
  await act(settle);
  // Render skin stays on "Alt JSX" with zero intermediate flash until CSS "default" finishes!
  expect(activeSkin()).toBe("alt");
  expect(rendered.getByText("Alt JSX")).toBeTruthy();

  resolveCssDefault(sheets.default);
  await act(async () => {
    await awaitSkins();
  });
  expect(activeSkin()).toBe("default");
  expect(rendered.getByText("Fallback JSX")).toBeTruthy();

  stopCss();
  stopRender();
});

test("a failing render skin chunk reports and degrades gracefully to Fallback", async () => {
  const listener = createListenerMiddleware<State>();

  const store = configureStore({
    middleware: prepend.bind(undefined, listener),
    preloadedState: state("alt"),
    reducer: reduce,
  });

  const reported: unknown[][] = [];

  const context: Context = {
    directory: "",
    listener,
    plugin: framework({
      cwd: process.cwd(),
      root: "src",
      runtime: "runtime/index.ts",
    }),
    queries: new QueryClient(),
    report: (...args: unknown[]) => reported.push(args),
    requested: [],
    store,
  };

  const skinsRuntime = loadSkinsRuntime(context);
  const boom = new Error("chunk failed");
  const loaders = {
    alt: () => Promise.reject(boom),
  };

  const result = await skinsRuntime.loadRenderSkinModule(
    "components/broken",
    loaders,
    "alt",
  );

  expect(result).toEqual({ fallback: true });
  expect(reported).toEqual([
    [
      boom,
      {
        folder: "components/broken",
        handled: true,
        inline: true,
        source: "render-skin:alt",
        surface: "resource",
      },
    ],
  ]);

  const FallbackView = () => createElement("p", null, "Safe fallback");

  const Host = () => {
    const Active = skinsRuntime.useRenderSkin(
      "components/broken",
      loaders,
      FallbackView,
    );

    return createElement(Active);
  };

  await act(async () => {
    render(
      createElement(
        Suspense,
        { fallback: "Loading" },
        createElement(Host),
      ),
    );
  });
  await act(settle);
  expect(screen.getByText("Safe fallback")).toBeTruthy();
});
