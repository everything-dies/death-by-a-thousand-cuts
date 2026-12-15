import type { Action } from "@reduxjs/toolkit";
import { queryOptions } from "@tanstack/react-query";
import { use } from "react";
import { REHYDRATE } from "redux-persist";

import { isObject, isText as isString, report } from "./errors.ts";
import { queries } from "./queries.ts";
import { isBootstrapped, listener, store } from "./session.ts";
import { trackSkin } from "./skin-installation.ts";
import { install } from "./style.ts";
import type {
  FlatSession,
  RegisteredSkin,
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

export const resolveSkin = (loaders: SkinLoaders, state: FlatSession) => {
  const name = readSkin(state);

  if (name && Object.hasOwn(loaders, name)) return name;

  return Object.hasOwn(loaders, "default") ? "default" : undefined;
};

export const skinKey = (path: string, name: string) =>
  ["framework", "skin", path, name] as const;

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

export const skinQuery = (path: string, loaders: SkinLoaders, target: string) =>
  queryOptions({
    queryFn: loadSkinModule.bind(undefined, path, loaders, target),
    queryKey: skinKey(path, target),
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

export const commitSkinBatch = (
  expected: string | undefined,
  entries: readonly RegisteredSkin[],
  loaded: readonly (SkinEntry | undefined)[],
) => {
  const current = store.getState();

  if (readSkin(current) !== expected) return;

  for (const [index, entry] of entries.entries())
    applyResolvedSkin(entry, current, loaded[index]);
};

export const dispatchSkinChange = () => {
  const state = store.getState();
  const expected = readSkin(state);
  const snapshot = registeredSkins.slice();
  const pending = snapshot.map(prepareSkinEntry.bind(undefined, state));

  if (!pending.some(Boolean)) {
    for (const entry of snapshot) applyResolvedSkin(entry, state);

    return;
  }

  trackSkin(
    Promise.all(pending).then(
      commitSkinBatch.bind(undefined, expected, snapshot),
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
