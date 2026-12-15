import { hashKey } from "@tanstack/query-core";
import { useQueries } from "@tanstack/react-query";
import type { UseQueryOptions } from "@tanstack/react-query";
import { createElement } from "react";

/**
 * A committed owner holds a read with one enabled observer, so that the last observer's departure
 * aborts the read, and a window focus reads a stale answer again. The observer never renders its
 * owner again and does not refetch on mount. A loader or suspended component starts the read.
 * A new key mounts a new observer, so an answer that arrived while the key changed does not read again.
 */
export const Observe = <Value>({
  options,
}: {
  options: UseQueryOptions<Value>;
}) => {
  const { subscribed, ...query } = options;
  useQueries({
    queries: [{ ...query, notifyOnChangeProps: [], refetchOnMount: false }],
    subscribed,
  });

  return null;
};

export const Hold = <Value>({ options }: { options: UseQueryOptions<Value> }) =>
  createElement(Observe<Value>, { key: hashKey(options.queryKey), options });
