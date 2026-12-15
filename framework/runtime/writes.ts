import type { QueryFilters, QueryKey } from "@tanstack/query-core";
import { hashKey } from "@tanstack/query-core";
import { useMutation } from "@tanstack/react-query";

import { markFailure, toError } from "./errors";
import { queries } from "./queries";
import type {
  WriteChange as Change,
  Kept,
  Location,
  WriteOperation as Operation,
  Read,
} from "./types.ts";

export type {
  WriteChange as Change,
  Kept,
  Location,
  WriteOperation as Operation,
  Read,
} from "./types.ts";

export const matches = (operation: Operation, [candidate]: Location) =>
  operation === candidate;

export const locate = (
  locations: readonly Location[],
  { operation }: { operation: Operation },
) => locations.find(matches.bind(undefined, operation))?.[1] ?? [];

export const select = (path: string) => ({
  queryKey: ["framework", "read", path],
});

export const collect = (
  locations: readonly Location[],
  read: { operation: Operation },
) => {
  const location = locations.find(matches.bind(undefined, read.operation));

  return [
    ...(location?.[2] ? [{ queryKey: location[2] }] : []),
    ...locate(locations, read).map(select),
  ];
};

export const apply = ([queryKey, answer]: Change) =>
  queries.setQueryData(queryKey, answer);

export const equals = (queryKey: QueryKey, [candidate]: Change) =>
  hashKey(queryKey) === hashKey(candidate);

export const update = <Parameters extends unknown[]>(
  read: Read<Parameters>,
  parameters: Parameters,
  changes: Change[],
  [queryKey, answer]: Change,
): Change[] => {
  if (answer === undefined || !read.update) return changes;

  const index = changes.findIndex(equals.bind(undefined, queryKey));
  const previous = index < 0 ? answer : changes[index]?.[1];

  try {
    changes[index < 0 ? changes.length : index] = [
      queryKey,
      read.update(previous, ...parameters),
    ];

    return changes;
  } catch (cause) {
    throw new Error(
      `The update for read ${read.operation.name} failed on folder answer ${JSON.stringify(queryKey)}.`,
      { cause },
    );
  }
};

export const show = <Parameters extends unknown[]>(
  locations: readonly Location[],
  parameters: Parameters,
  changes: Change[],
  reader: Read<Parameters>,
) => {
  return collect(locations, reader)
    .flatMap(read)
    .reduce((update<Parameters>).bind(undefined, reader, parameters), changes);
};

export const keep = ([queryKey]: Change): Kept => ({
  answer: queries.getQueryData(queryKey),
  queryKey,
});

export const stamp = (kept: Kept): Kept => ({
  ...kept,
  updatedAt: queries.getQueryState(kept.queryKey)?.dataUpdatedAt,
});

/** Puts a kept answer back, unless a newer write or read has stored another answer since. */
export const restore = ({ answer, queryKey, updatedAt }: Kept) => {
  if (queries.getQueryState(queryKey)?.dataUpdatedAt === updatedAt)
    queries.setQueryData(queryKey, answer);
};

export const rollback = <Parameters extends unknown[]>(
  _error: Error,
  _parameters: Parameters,
  kept: Kept[] | undefined,
) => (kept ?? []).forEach(restore);

export const prepare = async <Parameters extends unknown[]>(
  reads: readonly Read<Parameters>[],
  locations: readonly Location[],
  parameters: Parameters,
) => {
  await Promise.all(
    reads.flatMap(collect.bind(undefined, locations)).map(cancel),
  );

  const changes = reads.reduce<Change[]>(
    (show<Parameters>).bind(undefined, locations, parameters),
    [],
  );

  const kept = changes.map(keep);
  changes.forEach(apply);

  return kept.map(stamp);
};

export const settle = (
  reads: readonly {
    invalidate?: boolean;
    operation: Operation;
    reset?: boolean;
  }[],
  locations: readonly Location[],
) => Promise.all(reads.flatMap(refresh.bind(undefined, locations)));

/** Applies explicit resets, skips disabled invalidation, and marks other reads stale. */
export const refresh = (
  locations: readonly Location[],
  reader: { invalidate?: boolean; operation: Operation; reset?: boolean },
) => {
  if (reader.invalidate === false && !reader.reset) return [];

  return collect(locations, reader).map(reader.reset ? reset : invalidate);
};

export const invoke = <Parameters extends unknown[], Answer>(
  mutate: (parameters: Parameters) => Promise<Answer>,
  ...parameters: Parameters
) => mutate(parameters).catch(markFailure.bind(undefined, "write"));

export const call = async <Parameters extends unknown[], Answer>(
  operation: (...parameters: Parameters) => Promise<Answer>,
  parameters: Parameters,
) => {
  try {
    return await operation(...parameters);
  } catch (cause) {
    throw toError(cause);
  }
};

export const useWrite = <Parameters extends unknown[], Answer>(
  operation: (...parameters: Parameters) => Promise<Answer>,
  { reads }: { reads: readonly Read<Parameters>[] },
  locations: readonly Location[],
  inline = false,
  folder?: string,
  source?: string,
) => {
  const { mutateAsync } = useMutation<Answer, Error, Parameters, Kept[]>(
    {
      meta: {
        frameworkFolder: folder,
        frameworkInline: inline,
        frameworkSource: source,
      },
      mutationFn: (call<Parameters, Answer>).bind(undefined, operation),
      onError: rollback,
      onMutate: (prepare<Parameters>).bind(undefined, reads, locations),
      onSettled: settle.bind(undefined, reads, locations),
    },
    queries,
  );

  return (invoke<Parameters, Answer>).bind(undefined, mutateAsync);
};

export const read = (filters: QueryFilters) => queries.getQueriesData(filters);

export const cancel = (filters: QueryFilters) => queries.cancelQueries(filters);

export const invalidate = (filters: QueryFilters) =>
  queries.invalidateQueries(filters);

export const reset = (filters: QueryFilters) => queries.resetQueries(filters);
