import type { Action } from "@reduxjs/toolkit";
import { queryOptions } from "@tanstack/react-query";
import type { ComponentType } from "react";
import { use, useSyncExternalStore } from "react";
import { REHYDRATE } from "redux-persist";

import { isObject, isText as isString, report } from "./errors.ts";
import { queries } from "./queries.ts";
import { isBootstrapped, listener, store } from "./session.ts";
import { trackSkin } from "./skin-installation.ts";
import { install } from "./style.ts";
import type {
  FlatSession,
  Passed,
  RegisteredRenderSkin,
  RegisteredSkin,
  RenderSkinEntry,
  RenderSkinLoaders,
  RenderSkinModule,
  SkinEntry,
  SkinLoaders,
  SkinModule,
} from "./types.ts";

export const readSkin = (state: FlatSession) =>
  isObject(state) &&
  "settings/style/skin" in state &&
  isString(state["settings/style/skin"])
    ? state["settings/style/skin"]
    : undefined;

export const hasSkinReady = (
  action: Action,
  state: FlatSession,
  previous: FlatSession,
) => action.type === REHYDRATE || readSkin(state) !== readSkin(previous);

export const resolveSkinName = (
  loaders: Record<string, unknown>,
  name: string | undefined,
) => {
  if (name && Object.hasOwn(loaders, name)) return name;

  return Object.hasOwn(loaders, "default") ? "default" : undefined;
};

export const resolveSkin = (
  loaders: Record<string, unknown>,
  state: FlatSession,
) => resolveSkinName(loaders, readSkin(state));

export const skinKey = (path: string, name: string) =>
  ["framework", "skin", path, name] as const;

export const renderSkinKey = (path: string, name: string) =>
  ["framework", "render-skin", path, name] as const;

export const decideSkinStaleTime = (entry: { state: { data: unknown } }) =>
  isObject(entry.state.data) && "fallback" in entry.state.data ? 0 : Infinity;

export const installSkin = (
  path: string,
  scope: string,
  name: string,
  module: SkinModule,
) => {
  install({
    path,
    rules: `${scope} {\n${module.default()}\n}`,
    skin: name,
  });
};

export const loadSkinModule = async (
  path: string,
  loaders: SkinLoaders,
  target: string,
): Promise<SkinEntry> => {
  const loader = loaders[target];

  if (!loader) return { fallback: true };

  try {
    const module = await loader();

    return { module };
  } catch (cause) {
    report(cause, {
      folder: path,
      handled: true,
      inline: true,
      source: `skin:${target}`,
      surface: "resource",
    });

    return { fallback: true };
  }
};

export const loadRenderSkinModule = async (
  path: string,
  loaders: RenderSkinLoaders,
  target: string,
): Promise<RenderSkinEntry> => {
  const loader = loaders[target];

  if (!loader) return { fallback: true };

  try {
    const module = await loader();

    return { Component: module.default };
  } catch (cause) {
    report(cause, {
      folder: path,
      handled: true,
      inline: true,
      source: `render-skin:${target}`,
      surface: "resource",
    });

    return { fallback: true };
  }
};

export const skinQuery = (path: string, loaders: SkinLoaders, target: string) =>
  queryOptions({
    queryFn: loadSkinModule.bind(undefined, path, loaders, target),
    queryKey: skinKey(path, target),
    retry: false,
    staleTime: decideSkinStaleTime,
  });

export const renderSkinQuery = (
  path: string,
  loaders: RenderSkinLoaders,
  target: string,
) =>
  queryOptions({
    queryFn: loadRenderSkinModule.bind(undefined, path, loaders, target),
    queryKey: renderSkinKey(path, target),
    retry: false,
    staleTime: decideSkinStaleTime,
  });

export const applySingleSkin = (
  entry: RegisteredSkin,
  target: string,
  loaded: SkinEntry,
) => {
  if (!registeredSkins.includes(entry)) return;

  const current = store.getState();

  if (resolveSkin(entry.loaders, current) !== target) return;

  if (loaded.module)
    installSkin(entry.path, entry.scope, target, loaded.module);
};

export const ignore = () => undefined;

export const useSkinReady = (
  path: string,
  scope: string,
  loaders: SkinLoaders,
) => {
  if (!isBootstrapped()) return;

  const target = resolveSkin(loaders, store.getState());

  if (!target) return;

  // Registered folders keep their current sheet until the skin batch commits.
  if (
    typeof document !== "undefined" &&
    document.head.querySelector(
      `style[data-component="${CSS.escape(path)}"][data-skin][media="all"]`,
    )
  )
    return;

  const options = skinQuery(path, loaders, target);

  const existing = queries.getQueryCache().find<SkinEntry>({
    exact: true,
    queryKey: options.queryKey,
  });

  const loaded =
    existing?.state.data ??
    use(existing?.promise ?? queries.fetchQuery(options));

  if (loaded.module) installSkin(path, scope, target, loaded.module);
};

export const switchRegisteredSkin = (entry: RegisteredSkin) => {
  const { loaders, path, scope } = entry;
  const state = store.getState();
  const target = resolveSkin(loaders, state);

  if (!target) {
    install({ path, rules: "", skin: readSkin(state) ?? "default" });

    return;
  }

  const cached = queries.getQueryData<SkinEntry>(skinKey(path, target));

  if (cached?.module) {
    installSkin(path, scope, target, cached.module);

    return;
  }

  trackSkin(
    queries
      .ensureQueryData(skinQuery(path, loaders, target))
      .then(applySingleSkin.bind(undefined, entry, target), ignore),
  );
};

export const resolveUpdatedSkin = (module: SkinModule) =>
  Promise.resolve(module);

export const resolveUpdatedRenderSkin = (module: RenderSkinModule) =>
  Promise.resolve(module);

export const refreshSkin = (
  path: string,
  scope: string,
  loaders: SkinLoaders,
  name: string,
  module: SkinModule,
) => {
  loaders[name] = resolveUpdatedSkin.bind(undefined, module);
  queries.setQueryData<SkinEntry>(skinKey(path, name), { module });

  if (resolveSkin(loaders, store.getState()) === name)
    installSkin(path, scope, name, module);
};

export const registeredSkins: RegisteredSkin[] = [];

export const registeredRenderSkins: RegisteredRenderSkin[] = [];

let skinVersion = 0;

let committedSkin: string | undefined;

let hasCommittedSkin = false;

const skinListeners = new Set<() => void>();

export const unsubscribeRenderSkin = (listenerCallback: () => void) => {
  skinListeners.delete(listenerCallback);
};

export const subscribeRenderSkin = (listenerCallback: () => void) => {
  skinListeners.add(listenerCallback);

  return unsubscribeRenderSkin.bind(undefined, listenerCallback);
};

export const readRenderSkinVersion = () => skinVersion;

export const notifyRenderSkinListeners = () => {
  skinVersion += 1;

  for (const notify of skinListeners) notify();
};

export const commitRenderSkin = (skin: string | undefined) => {
  committedSkin = skin;
  hasCommittedSkin = true;
  notifyRenderSkinListeners();
};

export const refreshRenderSkin = (
  path: string,
  loaders: RenderSkinLoaders,
  name: string,
  module: RenderSkinModule,
) => {
  loaders[name] = resolveUpdatedRenderSkin.bind(undefined, module);
  queries.setQueryData<RenderSkinEntry>(renderSkinKey(path, name), {
    Component: module.default,
  });

  const active = hasCommittedSkin ? committedSkin : readSkin(store.getState());

  if (resolveSkinName(loaders, active) === name) notifyRenderSkinListeners();
};

export const useRenderSkin = (
  path: string,
  loaders: RenderSkinLoaders,
  Fallback: ComponentType<Passed>,
): ComponentType<Passed> => {
  useSyncExternalStore(
    subscribeRenderSkin,
    readRenderSkinVersion,
    readRenderSkinVersion,
  );

  if (!isBootstrapped()) return Fallback;

  const active = hasCommittedSkin ? committedSkin : readSkin(store.getState());
  const target = resolveSkinName(loaders, active);

  if (!target) return Fallback;

  const options = renderSkinQuery(path, loaders, target);

  const existing = queries.getQueryCache().find<RenderSkinEntry>({
    exact: true,
    queryKey: options.queryKey,
  });

  const loaded =
    existing?.state.data ??
    use(existing?.promise ?? queries.fetchQuery(options));

  return loaded.Component ?? Fallback;
};

export const applyResolvedSkin = (
  entry: RegisteredSkin,
  state: FlatSession,
  loaded?: SkinEntry,
) => {
  if (!registeredSkins.includes(entry)) return;

  const { loaders, path, scope } = entry;
  const target = resolveSkin(loaders, state);

  if (!target) {
    install({ path, rules: "", skin: readSkin(state) ?? "default" });

    return;
  }

  const resolved =
    loaded ?? queries.getQueryData<SkinEntry>(skinKey(path, target));

  if (resolved?.module) installSkin(path, scope, target, resolved.module);
};

export const prepareSkinEntry = (
  state: FlatSession,
  entry: RegisteredSkin,
): Promise<SkinEntry> | undefined => {
  const target = resolveSkin(entry.loaders, state);

  if (!target) return undefined;

  const cached = queries.getQueryData<SkinEntry>(skinKey(entry.path, target));

  if (cached?.module) return undefined;

  return queries.ensureQueryData(skinQuery(entry.path, entry.loaders, target));
};

export const prepareRenderSkinEntry = (
  state: FlatSession,
  entry: RegisteredRenderSkin,
): Promise<RenderSkinEntry> | undefined => {
  const target = resolveSkin(entry.loaders, state);

  if (!target) return undefined;

  const cached = queries.getQueryData<RenderSkinEntry>(
    renderSkinKey(entry.path, target),
  );

  if (cached?.Component) return undefined;

  return queries.ensureQueryData(
    renderSkinQuery(entry.path, entry.loaders, target),
  );
};

export const commitSkinBatch = (
  expected: string | undefined,
  entries: readonly RegisteredSkin[],
  loaded: readonly (SkinEntry | RenderSkinEntry | undefined)[],
) => {
  const current = store.getState();

  if (readSkin(current) !== expected) return;

  for (const [index, entry] of entries.entries()) {
    const result = loaded[index];

    applyResolvedSkin(
      entry,
      current,
      result && "module" in result ? result : undefined,
    );
  }

  commitRenderSkin(expected);
};

export const dispatchSkinChange = (
  _action?: Action,
  api?: { getOriginalState(): FlatSession },
) => {
  const state = store.getState();
  const expected = readSkin(state);

  if (!hasCommittedSkin && api) {
    committedSkin = readSkin(api.getOriginalState());
    hasCommittedSkin = true;
  }

  const styleSnapshot = registeredSkins.slice();
  const renderSnapshot = registeredRenderSkins.slice();

  const pendingStyles = styleSnapshot.map(
    prepareSkinEntry.bind(undefined, state),
  );

  const pendingRenders = renderSnapshot.map(
    prepareRenderSkinEntry.bind(undefined, state),
  );

  if (!pendingStyles.some(Boolean) && !pendingRenders.some(Boolean)) {
    for (const entry of styleSnapshot) applyResolvedSkin(entry, state);
    commitRenderSkin(expected);

    return;
  }

  trackSkin(
    Promise.all([...pendingStyles, ...pendingRenders]).then(
      commitSkinBatch.bind(undefined, expected, styleSnapshot),
      ignore,
    ),
  );
};

listener.startListening({
  effect: dispatchSkinChange,
  predicate: hasSkinReady,
});

export const unfollowSkin = (entry: RegisteredSkin) => {
  const index = registeredSkins.indexOf(entry);

  if (index >= 0) registeredSkins.splice(index, 1);
};

export const unfollowRenderSkin = (entry: RegisteredRenderSkin) => {
  const index = registeredRenderSkins.indexOf(entry);

  if (index >= 0) registeredRenderSkins.splice(index, 1);
};

export const followSkins = (
  path: string,
  scope: string,
  loaders: SkinLoaders,
) => {
  const entry: RegisteredSkin = { loaders, path, scope };

  registeredSkins.push(entry);

  if (isBootstrapped()) switchRegisteredSkin(entry);

  return unfollowSkin.bind(undefined, entry);
};

export const followRenderSkins = (path: string, loaders: RenderSkinLoaders) => {
  const entry: RegisteredRenderSkin = { loaders, path };

  registeredRenderSkins.push(entry);

  if (isBootstrapped()) {
    const target = resolveSkin(loaders, store.getState());

    if (target) {
      const cached = queries.getQueryData<RenderSkinEntry>(
        renderSkinKey(path, target),
      );

      if (!cached?.Component)
        trackSkin(
          queries
            .ensureQueryData(renderSkinQuery(path, loaders, target))
            .then(ignore, ignore),
        );
    }
  }

  return unfollowRenderSkin.bind(undefined, entry);
};
