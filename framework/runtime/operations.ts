import { QueryObserver } from "@tanstack/query-core";
import type { QueryFunctionContext, QueryKey } from "@tanstack/query-core";

import { queries } from "./queries";

export const ignore = () => undefined;

export const isSignal = <Value>(value: Value): value is AbortSignal & Value =>
  Object.prototype.toString.call(value) === "[object AbortSignal]";

export const isInput = <Value>(value: Value) => !isSignal(value);

export const replace = <Value>(signal: AbortSignal, value: Value) =>
  isSignal(value) ? signal : value;

export const call = <Value>(
  operation: (...parameters: unknown[]) => Promise<Value>,
  parameters: unknown[],
  { signal }: QueryFunctionContext,
) => operation(...parameters.map(replace.bind(undefined, signal)));

export const release = (signal: AbortSignal, stop: () => void) => {
  signal.removeEventListener("abort", stop);
  stop();
};

/** Each pending folder observes the operation, so only the last departure cancels its request. */
export const invoke = <Value>(
  prefix: QueryKey,
  operation: (...parameters: unknown[]) => Promise<Value>,
  context: QueryFunctionContext,
  ...parameters: unknown[]
) => {
  const { signal } = context;
  signal.throwIfAborted();

  const options = {
    meta: { frameworkOperation: true },
    queryFn: (call<Value>).bind(undefined, operation, parameters),
    queryKey: [...prefix, parameters.filter(isInput)],
    retry: false,
    // A new folder reuses the operation's answer. A folder refetch asks for fresh data.
    staleTime:
      queries.getQueryData(context.queryKey) === undefined ? Infinity : 0,
  };

  const observer = new QueryObserver(queries, { ...options, enabled: false });
  const stop = observer.subscribe(ignore);
  signal.addEventListener("abort", stop, { once: true });

  return queries
    .fetchQuery(options)
    .finally(release.bind(undefined, signal, stop));
};
