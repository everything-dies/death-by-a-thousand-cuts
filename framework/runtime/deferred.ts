import type { ComponentType, Dispatch, ReactNode, SetStateAction } from "react";
import { createElement, useState, useSyncExternalStore } from "react";

import { blocksIdle, queries } from "./queries";
import { readyRoute } from "./route.ts";
import type {
  DeferredComponent,
  DeferredEntry,
  DeferredLoader,
  DeferredPendingState,
  DeferredProps,
} from "./types.ts";

export const entries = new Map<DeferredLoader, DeferredEntry>();

export const pendingLoads = new Set<DeferredPendingState>();

export const pendingListeners = new Set<() => void>();

export const ignore = () => undefined;

export const noopSubscribe = () => ignore;

export const readFalse = () => false;

export const notify = (listener: () => void) => {
  listener();
};

export const hasActiveReads = () =>
  queries.isFetching({ predicate: blocksIdle }) > 0;

export const isDeferredPending = () => pendingLoads.size > 0;

export const removePendingListener = (listener: () => void) => {
  pendingListeners.delete(listener);
};

export const subscribeDeferred = (listener: () => void) => {
  pendingListeners.add(listener);

  return removePendingListener.bind(undefined, listener);
};

export const beginPending = (state: DeferredPendingState) => {
  const wasEmpty = pendingLoads.size === 0;
  pendingLoads.add(state);

  if (wasEmpty) pendingListeners.forEach(notify);
};

export const endPending = (state: DeferredPendingState) => {
  if (!pendingLoads.delete(state)) return;

  if (pendingLoads.size === 0) pendingListeners.forEach(notify);
};

export const unsubscribe = (
  listeners: Set<() => void>,
  listener: () => void,
) => {
  listeners.delete(listener);
};

export const markReady = (setReady: Dispatch<SetStateAction<boolean>>) => {
  setReady(true);
};

export const cancelScheduled = (state: DeferredPendingState) => {
  state.cancelFrame();
  state.stopReads();
  state.detach();
  endPending(state);
};

export const scheduleAfterFrame = (run: () => void): (() => void) => {
  if (typeof requestAnimationFrame !== "undefined") {
    const id = requestAnimationFrame(run);

    return cancelAnimationFrame.bind(undefined, id);
  }

  const id = setTimeout(run, 0);

  return clearTimeout.bind(undefined, id);
};

export const subscribeReady = (
  has: () => boolean,
  subscribe: (listener: () => void) => () => void,
  setReady: Dispatch<SetStateAction<boolean>>,
) => {
  if (has()) {
    markReady(setReady);

    return ignore;
  }

  const state: DeferredPendingState = {
    cancelFrame: ignore,
    detach: ignore,
    stopReads: ignore,
  };

  const onReady = () => {
    if (!has()) {
      endPending(state);

      return;
    }

    // Keep pendingLoads busy until React commits the loaded component and detaches this store,
    // so whenIdle() resolves only after the mounted subtree and its passive effects are live.
    markReady(setReady);
  };

  const start = () => {
    state.cancelFrame = ignore;
    state.stopReads = ignore;
    state.detach = subscribe(onReady);
  };

  const checkSecondFrame = () => {
    state.cancelFrame = ignore;

    if (hasActiveReads()) {
      state.stopReads = queries.getQueryCache().subscribe(onCacheChange);

      return;
    }

    start();
  };

  const checkFirstFrame = () => {
    state.cancelFrame = ignore;

    if (hasActiveReads()) {
      state.stopReads = queries.getQueryCache().subscribe(onCacheChange);

      return;
    }

    state.cancelFrame = scheduleAfterFrame(checkSecondFrame);
  };

  const onCacheChange = () => {
    if (hasActiveReads()) return;

    state.stopReads();
    state.stopReads = ignore;
    state.cancelFrame = scheduleAfterFrame(checkFirstFrame);
  };

  beginPending(state);
  state.cancelFrame = scheduleAfterFrame(checkFirstFrame);

  return cancelScheduled.bind(undefined, state);
};

export const createEntry = <Props extends object>(
  load: DeferredLoader<Props>,
): DeferredEntry<Props> => {
  const cache = new Map<"component", ComponentType<Props>>();
  const pending = new Map<"promise", Promise<ComponentType<Props>>>();
  const listeners = new Set<() => void>();

  const onLoaded = (module: { default: ComponentType<Props> }) => {
    cache.set("component", module.default);
    pending.delete("promise");
    listeners.forEach(notify);

    return module.default;
  };

  const onRejected = () => {
    pending.delete("promise");
    listeners.forEach(notify);
  };

  const preload = (): Promise<ComponentType<Props>> => {
    const ready = cache.get("component");

    if (ready) return Promise.resolve(ready);

    const inflight = pending.get("promise");

    if (inflight) return inflight;

    const promise = load().then(readyRoute).then(onLoaded);

    promise.catch(onRejected);
    pending.set("promise", promise);

    return promise;
  };

  const subscribe = (listener: () => void) => {
    if (cache.has("component")) {
      listener();

      return ignore;
    }

    listeners.add(listener);
    preload().catch(ignore);

    return unsubscribe.bind(undefined, listeners, listener);
  };

  const has = () => cache.has("component");

  const read = () => cache.get("component") ?? null;

  return { has, preload, read, subscribe };
};

export const entryFor = (load: DeferredLoader): DeferredEntry => {
  const existing = entries.get(load);

  if (existing) return existing;

  const created = createEntry(load);
  entries.set(load, created);

  return created;
};

export const useDeferredEntry = <Props extends object>(
  entry: DeferredEntry<Props>,
) => {
  const [ready, setReady] = useState(false);
  const active = ready || entry.has();
  const Loaded = active ? entry.read() : null;

  useSyncExternalStore(
    Loaded
      ? noopSubscribe
      : subscribeReady.bind(undefined, entry.has, entry.subscribe, setReady),
    readFalse,
    readFalse,
  );

  return Loaded;
};

/**
 * Wraps a lazy component loader into a static component with a `.preload()` method so its
 * chunk, locale, and skin can resolve outside React's render phase and mount synchronously.
 */
export const deferred = <Props extends object = Record<never, never>>(
  load: DeferredLoader<Props>,
): DeferredComponent<Props> => {
  const entry = createEntry(load);

  const DeferredView = (props: Props): ReactNode => {
    const Loaded = useDeferredEntry(entry);

    return Loaded ? createElement(Loaded, props) : null;
  };

  return Object.assign(DeferredView, { preload: entry.preload });
};

/**
 * Loads a secondary component chunk and its active locale/skin resources once initial route
 * reads settle so startup paint and critical queries stay uncontended, then mounts in one
 * synchronous commit.
 */
export const Deferred = ({
  fallback = null,
  load,
}: DeferredProps): ReactNode => {
  const Loaded = useDeferredEntry(entryFor(load));

  return Loaded ? createElement(Loaded) : fallback;
};

export default Deferred;
