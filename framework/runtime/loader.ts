import type {
  QueryObserverOptions,
  QueryObserverResult,
} from "@tanstack/query-core";
import { QueryObserver } from "@tanstack/query-core";
import { createContext, RouterContextProvider } from "react-router";

import { toError } from "./errors";
import { queries } from "./queries";
import type { Dependencies } from "./types.ts";

export type { Dependencies } from "./types.ts";

export const Clients = createContext<Dependencies>({});

export const provide = (clientsRef: { current: Dependencies }) => {
  const context = new RouterContextProvider();
  context.set(Clients, clientsRef.current);

  return context;
};

export const receive = <Value>(
  resolve: (value: Value) => void,
  reject: (reason: Error) => void,
  result: QueryObserverResult<Value>,
) => {
  if (result.isSuccess) resolve(result.data);
  else if (result.data !== undefined) resolve(result.data);
  else if (result.isError && !result.isFetching) reject(result.error);
};

export const abort = (
  signal: AbortSignal,
  reject: (reason: Error) => void,
  stop: () => void,
) => {
  stop();
  reject(toError(signal.reason));
};

export const release = (
  signal: AbortSignal | undefined,
  cancel: () => void,
  stop: () => void,
) => {
  signal?.removeEventListener("abort", cancel);
  stop();
};

/** A temporary observer owns the request until its first result or departure. */
export const read = <Value>(
  options: QueryObserverOptions<Value>,
  signal?: AbortSignal,
) => {
  signal?.throwIfAborted();
  const observer = new QueryObserver(queries, { ...options, enabled: false });

  return new Promise<Value>(
    (wait<Value>).bind(undefined, options, signal, observer),
  );
};

export const wait = <Value>(
  options: QueryObserverOptions<Value>,
  signal: AbortSignal | undefined,
  observer: QueryObserver<Value>,
  resolve: (value: Value) => void,
  reject: (reason: Error) => void,
) => {
  const receiveResult = (receive<Value>).bind(undefined, resolve, reject);
  const stop = observer.subscribe(receiveResult);
  const cancel = signal ? abort.bind(undefined, signal, reject, stop) : stop;
  signal?.addEventListener("abort", cancel, { once: true });

  const ensured = queries.ensureQueryData({
    ...options,
    revalidateIfStale: true,
  });

  receiveResult(observer.getCurrentResult());
  void ensured.catch(reject);

  const cleanup = release.bind(undefined, signal, cancel, stop);
  // Cached data returns at once. Its background refresh retains ownership until it settles.
  void (observer.getCurrentQuery().promise ?? ensured).then(cleanup, cleanup);
};
