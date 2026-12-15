import {
  distinctUntilChanged,
  EMPTY,
  firstValueFrom,
  fromEventPattern,
  map,
  merge,
  startWith,
  switchMap,
} from "rxjs";

import { isDeferredPending, subscribeDeferred } from "./deferred";
import { blocksIdle, queries } from "./queries";
import type { SnapshotRouter as Router } from "./types.ts";
import { unsubscribe } from "./unsubscribe";

export const isPending = ({ state }: { state: string }) => state !== "idle";

/** Whether tracked asynchronous work is pending. */
export const isBusy = (router?: Router): boolean =>
  queries.isFetching({ predicate: blocksIdle }) > 0 ||
  queries.isMutating() > 0 ||
  isDeferredPending() ||
  Boolean(
    router &&
    (!router.state.initialized ||
      isPending(router.state.navigation) ||
      Array.from(router.state.fetchers.values()).some(isPending)),
  );

export const nextFrame = () => new Promise<void>(scheduleFrame);

/** The browser's next idle period, when no task is queued; a task where there is none (WebKit). */
export const nextIdlePeriod = () => new Promise<void>(scheduleIdle);

export const wait = async () => {
  await nextFrame();
  await nextFrame();
  await nextIdlePeriod();
};

export const waitWhenQuiet = (busy: boolean) => (busy ? EMPTY : wait());

export const ignore = () => undefined;

/** Each wait owns its library subscriptions until two quiet frames and an idle period pass. */
export const whenIdle = (router?: Router): Promise<void> => {
  const reads = queries.getQueryCache();
  const writes = queries.getMutationCache();

  return firstValueFrom(
    merge(
      fromEventPattern(reads.subscribe.bind(reads), unsubscribe),
      fromEventPattern(writes.subscribe.bind(writes), unsubscribe),
      fromEventPattern(subscribeDeferred, unsubscribe),
      router
        ? fromEventPattern(router.subscribe.bind(router), unsubscribe)
        : EMPTY,
    ).pipe(
      startWith(undefined),
      map(isBusy.bind(undefined, router)),
      distinctUntilChanged(),
      switchMap(waitWhenQuiet),
    ),
  );
};

export const restore = (idle: () => Promise<void>) => {
  if (window.__framework?.idle === idle) window.__framework.idle = whenIdle;
};

/** React owns this binding for the mounted router; the router retains its own state. */
export const subscribe = (router: Router, _receive: () => void) => {
  const idle = whenIdle.bind(undefined, router);
  window.__framework ??= {};
  window.__framework.idle = idle;

  return restore.bind(undefined, idle);
};

if (typeof window !== "undefined") {
  window.__framework ??= {};
  window.__framework.idle = whenIdle;
}

export function scheduleFrame(
  resolve: (value: PromiseLike<void> | void) => void,
) {
  if (typeof requestAnimationFrame !== "undefined")
    requestAnimationFrame(resolveFrame.bind(undefined, resolve));
  else setTimeout(resolve, 16);
}

export function resolveFrame(
  resolve: (value: PromiseLike<void> | void) => void,
) {
  return resolve();
}

/**
 * A busy browser can withhold idle periods indefinitely; the platform's own `timeout` option then
 * runs the callback in the next idle period or after that time, whichever comes first.
 */
export const IDLE_DEADLINE = 1000;

export function scheduleIdle(
  resolve: (value: PromiseLike<void> | void) => void,
) {
  if (typeof requestIdleCallback !== "undefined")
    requestIdleCallback(resolveFrame.bind(undefined, resolve), {
      timeout: IDLE_DEADLINE,
    });
  else setTimeout(resolve, 0);
}
