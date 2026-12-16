/// <reference path="./storage.d.ts" />

import type { Action, Reducer } from "@reduxjs/toolkit";
import {
  combineSlices,
  configureStore,
  createListenerMiddleware,
} from "@reduxjs/toolkit";
import type { ReactNode } from "react";
import { createElement } from "react";
import { Provider } from "react-redux";
import type { Storage } from "redux-persist";
import {
  createMigrate,
  FLUSH,
  PAUSE,
  PERSIST,
  persistReducer,
  persistStore,
  PURGE,
  REGISTER,
  REHYDRATE,
} from "redux-persist";
import storageModule from "redux-persist/lib/storage/index.js";
import type { ModuleNamespace } from "vite/types/hot.d.ts";

import type {} from "#framework/storybook/vite.d.ts";

import { SESSION_STORAGE_KEY } from "./constants.ts";
import { isObject, report } from "./errors.ts";
import { reducer } from "./reducers.ts";
import type { Defaults, Slice } from "./session-types.ts";
import type { FlatSession, SliceActions, SlicePath } from "./types.ts";

const storage =
  "default" in storageModule
    ? (storageModule.default as Storage)
    : storageModule;

/** Where Redux Persist keeps the whole session, as the owner's store did. */
export const key =
  import.meta.env?.FRAMEWORK_SESSION_STORAGE_KEY ?? SESSION_STORAGE_KEY;

export const ignoredActions = [
  FLUSH,
  PAUSE,
  PERSIST,
  PURGE,
  REGISTER,
  REHYDRATE,
];

export const reportListenerError = (
  cause: unknown,
  { raisedBy }: { raisedBy: string },
) => {
  report(cause, {
    folder: "framework/session",
    handled: true,
    inline: true,
    source: `listener:${raisedBy}`,
    surface: "handler",
  });
};

export const reportStorageError = (cause: unknown) => {
  report(cause, {
    folder: "framework/session",
    handled: true,
    inline: true,
    source: "persist:write",
    surface: "resource",
  });
};

export const hasRehydrateError = (action: Action) =>
  action.type === REHYDRATE &&
  isObject(action) &&
  "err" in action &&
  Boolean(action.err);

export const reportRehydrateError = (action: Action) => {
  if (isObject(action) && "err" in action && action.err)
    report(action.err, {
      folder: "framework/session",
      handled: true,
      inline: true,
      source: "persist:rehydrate",
      surface: "resource",
    });
};

export const listener = createListenerMiddleware<FlatSession>({
  onError: reportListenerError,
});

listener.startListening({
  effect: reportRehydrateError,
  predicate: hasRehydrateError,
});

export const middleware = (getDefaultMiddleware: Defaults) =>
  getDefaultMiddleware({ serializableCheck: { ignoredActions } }).prepend(
    listener.middleware,
  );

/**
 * Redux DevTools, through the browser extension, in development only:
 * the extension shows this store by name, and where each action was dispatched from.
 */
export const devTools = import.meta.env?.DEV && {
  name: import.meta.env?.FRAMEWORK_SESSION_DEVTOOLS_NAME ?? "Framework session",
  trace: true,
};

/** Version 1 replaces the obsolete nested persistence format. */
export const reset = () => undefined;

export const migrate = createMigrate({ 1: reset });

export const persist = (adapter: Storage, reducer: Reducer<FlatSession>) =>
  persistReducer<FlatSession>(
    {
      key,
      migrate,
      storage: adapter,
      version: 1,
      writeFailHandler: reportStorageError,
    },
    reducer,
  );

export const create = (
  adapter: Storage,
  reducer: Reducer<FlatSession> = combineSlices(),
) =>
  configureStore({
    devTools,
    middleware,
    reducer: persist(adapter, reducer),
  });

export const store = create(storage, reducer);

// Restores the stored session into the store, and stores it again as it changes.
export const persistor = persistStore(store);

export const isBootstrapped = () => persistor.getState().bootstrapped;

export const waitBootstrap = (resolve: () => void) => {
  if (isBootstrapped()) {
    resolve();

    return;
  }

  const stop = persistor.subscribe(
    finishBootstrap.bind(undefined, resolve, unsubscribeBootstrap),
  );

  function unsubscribeBootstrap() {
    stop();
  }
};

export const finishBootstrap = (resolve: () => void, stop: () => void) => {
  if (!isBootstrapped()) return;

  stop();
  resolve();
};

export const restoreSession = () =>
  isBootstrapped() ? Promise.resolve() : new Promise<void>(waitBootstrap);

export const configure = (reducer: Reducer<FlatSession>) => {
  store.replaceReducer(persist(storage, reducer));
  persistor.persist();
};

export const inject = (
  reducer: ReturnType<typeof combineSlices>,
  module: undefined | { frameworkSlice: Slice },
) => {
  if (module) reducer.inject(module.frameworkSlice, { overrideExisting: true });
};

export const refresh = (
  reducer: ReturnType<typeof combineSlices>,
  modules: Array<undefined | { frameworkSlice: Slice }>,
) => {
  modules.forEach(inject.bind(undefined, reducer));
  store.dispatch({ type: "@@framework/session/update" });
};

export const readSlice = <Path extends SlicePath>(
  path: Path,
): FlatSession[Path] => store.getState()[path];

export const writeSlice = <
  Path extends SlicePath,
  Action extends keyof SliceActions<Path> & string,
>(
  path: Path,
  action: Action,
  payload: SliceActions<Path>[Action],
) => store.dispatch({ payload, type: `${path}/${action}` });

export const session = {
  read: readSlice,
  write: writeSlice,
};

/** The provider the framework renders around Root, so every layer's `session` read reaches the store. */
export const Session = (props: { children: ReactNode }) =>
  createElement(Provider, { ...props, store });

export { combine } from "./reducers.ts";

export type { Defaults, Slice } from "./session-types.ts";
export type { SliceActions, SlicePath } from "./types.ts";

export const hasReducer = (
  module: ModuleNamespace | undefined,
): module is ModuleNamespace & { reducer: Reducer<FlatSession> } =>
  typeof module === "object" &&
  module !== null &&
  "reducer" in module &&
  typeof module.reducer === "function";

export const replace = (module: ModuleNamespace | undefined) => {
  if (hasReducer(module)) configure(module.reducer);
};

if (import.meta.hot) import.meta.hot.accept("./reducers.ts", replace);
