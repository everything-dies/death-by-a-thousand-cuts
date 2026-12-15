import type {
  MutationCacheConfig,
  Query,
  QueryFunctionContext,
  QueryKey,
  QueryMeta,
  QueryObserverOptions,
} from "@tanstack/query-core";
import {
  experimental_streamedQuery,
  MutationCache,
  QueryCache,
  QueryClient,
} from "@tanstack/query-core";

import {
  isFunction,
  isObject,
  isText as isString,
  mark,
  markFailure,
  report as notify,
  partOf,
} from "./errors";
import type { Stream } from "./types.ts";

export { QueryClientProvider, useQueryErrorResetBoundary } from "@tanstack/react-query";

export type { Stream } from "./types.ts";

export { unsubscribe } from "./unsubscribe";

export const blocksIdle = ({ meta, state: { data } }: Query) =>
  meta?.frameworkLive !== true || data === undefined;

/** Folder queries report their operation failures. The cache reports other background failures. */
export const report = (
  cause: Error,
  {
    meta,
    queryKey,
    state: { data },
  }: { meta?: QueryMeta; queryKey?: QueryKey; state: { data: unknown } },
) => {
  if (queryKey?.[0] === "framework" && queryKey[1] !== "read") return;

  const folder = locate(queryKey);
  const source = sourceOf(queryKey);
  mark("read", cause, folder, source);

  if (data !== undefined && !meta?.frameworkOperation)
    notify(cause, { folder, source, surface: "read" });
};

export const folderOf = (meta: QueryMeta | undefined) =>
  isString(meta?.frameworkFolder) ? meta.frameworkFolder : undefined;

export const sourceOfMeta = (meta: QueryMeta | undefined) =>
  isString(meta?.frameworkSource) ? meta.frameworkSource : undefined;

export const reject: NonNullable<MutationCacheConfig["onError"]> = (
  cause,
  _variables,
  _result,
  mutation,
) =>
  notify(cause, {
    folder: folderOf(mutation.meta),
    inline: mutation.meta?.frameworkInline === true,
    source: sourceOfMeta(mutation.meta),
    surface: mutation.meta?.frameworkHandler
      ? (partOf(cause) ?? "handler")
      : "write",
  });

export const queries = new QueryClient({
  mutationCache: new MutationCache({ onError: reject }),
  queryCache: new QueryCache({ onError: report }),
});

/** The compiler replaces this marker with the imported read's query options. */
export const identify = <Value>(
  _source: (...parameters: never[]) => Value,
): Value extends CallableFunction
  ? { queryKey: QueryKey }
  : QueryObserverOptions<Awaited<Value>> => {
  throw new Error("identify needs the framework compiler.");
};

export const take = <Value>(_previous: null | Value, current: Value) => current;

export const open = <Value>(
  source: AsyncIterable<Value>,
  { signal }: QueryFunctionContext,
) => {
  signal.throwIfAborted();

  return source;
};

export const isStreaming = <Value>(
  value: AsyncIterable<Value> | Value,
): value is AsyncIterable<Value> =>
  isObject(value) &&
  Symbol.asyncIterator in value &&
  isFunction(value[Symbol.asyncIterator]);

export const resolve = <Value>(
  context: QueryFunctionContext,
  stream: Stream<Value>,
  value: AsyncIterable<Value> | Value,
) =>
  isStreaming(value)
    ? experimental_streamedQuery<Value, null | Value>({
        initialValue: null,
        reducer: stream.reducer ?? take,
        refetchMode: "append",
        streamFn: (open<Value>).bind(undefined, value),
      })(context)
    : value;

export const run = <Value>(
  stream: Stream<Value>,
  load: (
    context: QueryFunctionContext,
  ) => Promise<AsyncIterable<Value> | Value>,
  context: QueryFunctionContext,
) =>
  load(context)
    .then((resolve<Value>).bind(undefined, context, stream))
    .catch(markFailure.bind(undefined, "read"));

export const read = <Value, Selected = null | Value>(
  queryKey: QueryKey,
  load: (
    context: QueryFunctionContext,
  ) => Promise<AsyncIterable<Value> | Value>,
  stream: Stream<Value> = {},
  options: {
    meta?: QueryMeta;
    select?: (value: null | Value) => Selected;
  } = {},
  live = false,
) => {
  const prepared = {
    ...options,
    queryFn: (run<Value>).bind(undefined, stream, load),
    queryKey,
    retry: false as const,
  };

  return live
    ? { ...prepared, meta: { ...options.meta, frameworkLive: true } }
    : prepared;
};

export const stripIndex = (file: string) =>
  file.replace(/\/index\.[jt]sx?$/u, "");

export const locate = (key: QueryKey | undefined) => {
  if (key?.[0] !== "framework" || key[1] !== "read") return undefined;

  if (key[2] === "operation" && isString(key[3])) return stripIndex(key[3]);

  return isString(key[2]) ? key[2] : undefined;
};

export const sourceOf = (key: QueryKey | undefined) => {
  if (key?.[0] !== "framework" || key[1] !== "read") return undefined;

  if (key[2] === "operation" && isString(key[3]) && isString(key[4]))
    return `${stripIndex(key[3])}.${key[4]}`;

  return isString(key[2]) ? "async" : undefined;
};
