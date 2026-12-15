import type { FetchQueryOptions } from "@tanstack/query-core";
import {
  useQueryErrorResetBoundary,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { createContext, createElement, Suspense, useContext } from "react";
import {
  UNSAFE_DataRouterContext,
  useLocation,
  useNavigate,
  useRevalidator,
  useRouteError,
} from "react-router";
import type { LoaderFunctionArgs, Location } from "react-router";

import { RAW_ROUTER } from "./constants";
import { isObject, report } from "./errors";
import { queries } from "./queries";
import { awaitSkins } from "./skin-installation";
import { emitRoutePageview } from "./telemetry-bus";
import type {
  GatedRouter,
  GatedState,
  LoadedRouteError,
  RouteErrorProps,
  RoutePreloader,
  RouterState,
  RouterSubscribeOptions,
  RouterSubscriber,
  SnapshotRouter,
} from "./types.ts";

export { queryOptions } from "@tanstack/react-query";
export { createBrowserRouter, Outlet } from "react-router";
export { RouterProvider } from "react-router/dom";

export { RAW_ROUTER } from "./constants";

/** The nearest folder's resolved route read. */
export const RouteData = createContext<unknown>(undefined);

export const unwrapRouter = (
  router: GatedRouter | undefined,
): SnapshotRouter | undefined =>
  router ? (router[RAW_ROUTER] ?? router) : undefined;

export const sameEntries = <Value>(
  left: null | Record<string, Value> | undefined,
  right: null | Record<string, Value> | undefined,
): boolean => {
  if (Object.is(left, right)) return true;

  if (!left || !right) return false;

  for (const key of Object.keys(left)) {
    if (!Object.is(left[key], right[key])) return false;
  }

  for (const key of Object.keys(right)) {
    if (!Object.is(left[key], right[key])) return false;
  }

  return true;
};

export const sameMatch = (
  right: RouterState["matches"],
  previous: RouterState["matches"][number],
  index: number,
) => {
  const next = right[index];

  if (!next) return false;

  return (
    previous.route.id === next.route.id &&
    previous.pathname === next.pathname &&
    sameEntries(previous.params, next.params)
  );
};

export const sameMatches = (
  left: RouterState["matches"],
  right: RouterState["matches"],
): boolean =>
  left.length === right.length && left.every(sameMatch.bind(undefined, right));

export const readsSearch = (
  searchRoutes: ReadonlySet<string>,
  match: RouterState["matches"][number],
) => searchRoutes.has(match.route.id);

export const isSearchOnlyNoop = (
  previous: RouterState,
  next: RouterState,
  searchRoutes: ReadonlySet<string>,
  deletedFetchers?: readonly string[],
): boolean =>
  previous.initialized &&
  next.initialized &&
  !previous.errors &&
  !next.errors &&
  previous.navigation.state === "idle" &&
  next.navigation.state === "idle" &&
  previous.revalidation === "idle" &&
  next.revalidation === "idle" &&
  previous.fetchers.size === 0 &&
  next.fetchers.size === 0 &&
  !deletedFetchers?.length &&
  previous.location.pathname === next.location.pathname &&
  previous.location.hash === next.location.hash &&
  Object.is(previous.location.state, next.location.state) &&
  sameMatches(previous.matches, next.matches) &&
  sameEntries(previous.loaderData, next.loaderData) &&
  sameEntries(previous.actionData, next.actionData) &&
  !next.matches.some(readsSearch.bind(undefined, searchRoutes));

export const readDelivered = (
  router: SnapshotRouter,
  state: GatedState,
  searchRoutes: ReadonlySet<string>,
) => {
  const current = router.state;

  if (
    current !== state.delivered &&
    !isSearchOnlyNoop(state.delivered, current, searchRoutes)
  )
    state.delivered = current;

  return state.delivered;
};

export const deliver = (
  state: GatedState,
  searchRoutes: ReadonlySet<string>,
  listener: RouterSubscriber,
  next: RouterState,
  options: RouterSubscribeOptions,
) => {
  if (
    isSearchOnlyNoop(
      state.delivered,
      next,
      searchRoutes,
      options.deletedFetchers,
    )
  )
    return;

  state.delivered = next;

  if (next.initialized && next.navigation.state === "idle")
    emitRoutePageview(next.location.pathname);

  listener(next, options);
};

export const subscribeGated = (
  router: SnapshotRouter,
  state: GatedState,
  searchRoutes: ReadonlySet<string>,
  listener: RouterSubscriber,
) => router.subscribe(deliver.bind(undefined, state, searchRoutes, listener));

/**
 * Gates RouterProvider notifications when a navigation only changes the URL search string
 * on routes whose compiled layers never read search or location.
 */
export const gateRouter = (
  router: SnapshotRouter,
  searchRoutes: ReadonlySet<string>,
): GatedRouter => {
  const state: GatedState = { delivered: router.state };
  const subscribe = subscribeGated.bind(undefined, router, state, searchRoutes);

  return {
    ...router,
    get basename() {
      return router.basename;
    },
    get future() {
      return router.future;
    },
    get manifest() {
      return router.manifest;
    },
    [RAW_ROUTER]: router,
    get routes() {
      return router.routes;
    },
    get state() {
      return readDelivered(router, state, searchRoutes);
    },
    subscribe,
    get window() {
      return router.window;
    },
  };
};

/**
 * A failed route import or a departure releases the navigation's critical reads. The loader
 * holds the composed signal itself: WebKit before 325360@main collects an `AbortSignal.any()`
 * result that only a `Request` follows, and that request then never aborts (WebKit bug 329251).
 */
export const prepare = <Value>(
  module: FetchQueryOptions<Value>,
  navigation: LoaderFunctionArgs,
) => {
  navigation.request.signal.throwIfAborted();
  const controller = new AbortController();
  void (
    queries.getQueryCache().find(module)?.promise ??
    queries.ensureQueryData(module)
  ).catch(controller.abort.bind(controller));

  return {
    ...navigation,
    signal: AbortSignal.any([navigation.request.signal, controller.signal]),
  };
};

export const retry = async (
  router: SnapshotRouter | undefined,
  location: Location<unknown>,
  navigate: ReturnType<typeof useNavigate>,
  reset: ReturnType<typeof useQueryErrorResetBoundary>["reset"],
  revalidate: ReturnType<typeof useRevalidator>["revalidate"],
) => {
  reset();
  await revalidate();

  if (
    router?.state.location.key !== location.key ||
    router.state.errors ||
    router.state.navigation.state !== "idle"
  )
    return;

  // A replacement location resets Router's boundary even when React batches revalidation.
  return navigate(location, {
    defaultShouldRevalidate: false,
    preventScrollReset: true,
    replace: true,
    state: location.state,
  });
};

export const preloader: RoutePreloader = {};

export const registerPreload = (run: () => Promise<void>) => {
  preloader.run = run;
};

export const registerSession = (restore: () => Promise<void>) => {
  preloader.restore = restore;
};

export const readPending = (entry: { promise?: Promise<unknown> }) =>
  entry.promise;

export const awaitResources = async () => {
  const messages = queries
    .getQueryCache()
    .findAll({ fetchStatus: "fetching", queryKey: ["framework", "messages"] })
    .map(readPending);

  await Promise.all([awaitSkins(), Promise.allSettled(messages)]);
};

export const prepareRoute = async () => {
  await (preloader.restore?.() ?? Promise.resolve());
  await Promise.all([awaitResources(), preloader.run?.() ?? Promise.resolve()]);
  await awaitResources();
};

export const readyRoute = async <Module>(module: Module) => {
  await awaitResources();

  return module;
};

export const decideErrorStaleTime = (entry: { state: { data: unknown } }) =>
  isObject(entry.state.data) &&
  "fallback" in entry.state.data &&
  entry.state.data.fallback
    ? 0
    : Infinity;

export const loadRouteError = async (
  folder: string,
  load: RouteErrorProps["load"],
  fallback: RouteErrorProps["fallback"],
): Promise<LoadedRouteError> => {
  try {
    const module = await load();
    await awaitResources();

    return { Component: module.default, fallback: false };
  } catch (cause) {
    report(cause, {
      folder,
      handled: true,
      inline: true,
      source: "route:error",
      surface: "resource",
    });

    return { Component: fallback, fallback: true };
  }
};

export function RouteFailureContent({
  fallback,
  folder,
  load,
}: RouteErrorProps) {
  const failure = useFailure(folder);

  const { data } = useSuspenseQuery({
    queryFn: loadRouteError.bind(undefined, folder, load, fallback),
    queryKey: ["framework:route-error", folder],
    retry: false,
    staleTime: decideErrorStaleTime,
  });

  return createElement(data.Component, failure);
}

export function RouteFailure(props: RouteErrorProps) {
  return createElement(
    Suspense,
    { fallback: null },
    createElement(RouteFailureContent, props),
  );
}

export const stripSlashes = (value: string) =>
  value.replaceAll(/^\/+|\/+$/gu, "");

export const matchRoute = (base: string, pathname: string, name: string) => {
  const prefix = stripSlashes(base);
  const current = stripSlashes(pathname);

  const relative =
    prefix && current.startsWith(`${prefix}/`)
      ? current.slice(prefix.length + 1)
      : current === prefix
        ? ""
        : current;

  return relative === stripSlashes(name);
};

export const useFailure = (_folder?: string) => {
  const context = useContext(UNSAFE_DataRouterContext);
  const error = useRouteError();
  const location = useLocation();
  const navigate = useNavigate();
  const { reset } = useQueryErrorResetBoundary();
  const { revalidate } = useRevalidator();

  return {
    error,
    resetErrorBoundary: retry.bind(
      undefined,
      unwrapRouter(context?.router),
      location,
      navigate,
      reset,
      revalidate,
    ),
  };
};
