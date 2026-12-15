import type { Mutation, Query } from "@tanstack/query-core";

import {
  describeError,
  partOf,
  registerSnapshotEnricher,
  report,
} from "./errors";
import type {
  Failure,
  FailureDetail,
  SnapshotRouter as Router,
} from "./types.ts";

export type { SnapshotRouter as Router } from "./types.ts";

export const omit = <Value>(key: string, value: Value) => {
  if (/(?:tokens?|password|authorization|cookies?|secret)$/i.test(key))
    return undefined;

  if (value instanceof Error) return describeError(value);

  return value;
};

export const sanitize = async <Value>(value: Value) => {
  const { sanitizeWith } = await import("./snapshot-sanitize");

  return sanitizeWith(value, omit);
};

export const describe = ({ queryKey, state: { error, status } }: Query) => ({
  error: omit("", error),
  key: queryKey,
  status,
});

export const summarize = ({
  options: { mutationKey },
  state: { error, status },
}: Mutation) => ({ error: omit("", error), key: mutationKey, status });

export const read = async () => {
  const [{ queries }, { store }] = await Promise.all([
    import("./queries"),
    import("./session"),
  ]);

  return {
    reads: queries.getQueryCache().getAll().map(describe),
    session: store.getState(),
    writes: queries.getMutationCache().getAll().map(summarize),
  };
};

export const complete = async (previous: Failure["detail"]["snapshot"]) =>
  sanitize(Object.assign({}, await read(), await previous()));

export const capture = (detail: FailureDetail) => {
  detail.snapshot = complete.bind(undefined, detail.snapshot);
};

export const collectKey = (keys: string[], _value: string, key: string) => {
  keys.push(key);
};

export const redact = (search: string) => {
  const parameters = new URLSearchParams(search);

  // Keep the keys stable while deleting parameters.
  const keys: string[] = [];
  parameters.forEach(collectKey.bind(undefined, keys));

  for (const key of keys) {
    if (/(?:tokens?|password|authorization|cookies?|secret)$/i.test(key))
      parameters.delete(key);
  }

  const text = parameters.toString();

  return text ? `?${text}` : "";
};

export const locate = (location: Router["state"]["location"]) => ({
  hash: location.hash,
  key: location.key,
  pathname: location.pathname,
  search: redact(location.search),
});

export const navigate = (router: Router) => ({
  router: {
    location: locate(router.state.location),
    navigation: {
      location: router.state.navigation.location
        ? locate(router.state.navigation.location)
        : null,
      state: router.state.navigation.state,
    },
  },
});

export const include = async (
  router: Router,
  previous: Failure["detail"]["snapshot"],
) => Object.assign({}, await previous(), navigate(router));

export const extend = (router: Router, detail: FailureDetail) => {
  detail.snapshot = include.bind(undefined, router, detail.snapshot);
};

/** The platform owns the listener and React owns its subscription lifetime. */
export const subscribe = (router: Router, _receive: () => void) => {
  const stopSnapshot = registerSnapshotEnricher(extend.bind(undefined, router));

  const unsubscribe = router.subscribe(recover.bind(undefined, router));
  recover(router, router.state);

  return close.bind(undefined, stopSnapshot, unsubscribe);
};

export const ignore = () => undefined;

export const recover = (
  router: Router,
  { errors, initialized, navigation }: Router["state"],
) => {
  if (!initialized || navigation.state !== "idle") return;

  for (const [folder, error] of Object.entries(errors ?? {})) {
    report(error, {
      folder: folder.startsWith("components/") ? folder : undefined,
      handled: true,
      inline: true,
      snapshot: navigate.bind(undefined, router),
      source: "route",
      surface: partOf(error) ?? "route",
    });
  }
};

export const close = (stopSnapshot: () => void, unsubscribe: () => void) => {
  stopSnapshot();
  unsubscribe();
};
