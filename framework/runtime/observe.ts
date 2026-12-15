import type { QueryObserverResult } from "@tanstack/query-core";
import { notifyManager } from "@tanstack/query-core";
import {
  defer,
  distinctUntilChanged,
  filter,
  fromEventPattern,
  map,
  startWith,
} from "rxjs";

import type { Observed } from "./types.ts";
import { unsubscribe } from "./unsubscribe";

export type { Observed } from "./types.ts";

export const subscribe = (observer: Observed, receive: () => void) =>
  observer.subscribe(notifyManager.batchCalls(receive));

export const announce = ({ data }: QueryObserverResult) => ({
  data,
  type: "read",
});

/** XState receives the folder's current read and its later updates through its observable API. */
export const observe = (observer: Observed) =>
  defer(observeChanges.bind(undefined, observer));

export const observeChanges = (observer: Observed) =>
  fromEventPattern<void>(subscribe.bind(undefined, observer), unsubscribe).pipe(
    startWith(undefined),
    map(observer.getCurrentResult.bind(observer)),
    map(announce),
    filter(hasData),
    distinctUntilChanged(sameData),
  );

export const hasData = ({ data }: { data: unknown; type: string }): boolean =>
  data !== undefined;

export const sameData = (
  first: { data: unknown; type: string },
  second: { data: unknown; type: string },
) => first.data === second.data;
