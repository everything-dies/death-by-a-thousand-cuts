import type { ComponentType, ReactNode } from "react";
import { createContext, use, useReducer, useSyncExternalStore } from "react";
import type {
  MemoryRouterOpts,
  Params,
  RouteMatch,
  RouteObject,
} from "react-router";
import {
  createMemoryRouter,
  UNSAFE_RouteContext as RouteContext,
  useMatch,
} from "react-router";
import { RouterProvider } from "react-router/dom";
import { filter, firstValueFrom, fromEventPattern, startWith } from "rxjs";

import { ignore, subscribe } from "#framework/runtime/activity";
import { unsubscribe } from "#framework/runtime/queries";

import type { Props } from "./types.ts";

export type { Props } from "./types.ts";

// Context updates the retained route element when args change, without replacing the router.
export const Context = createContext<ReactNode>(null);

export const mergeParams = (params: Params, match: RouteMatch) => ({
  ...match,
  params: { ...params, ...match.params },
});

export const WithParameters = ({
  children,
  pattern,
}: {
  children: ReactNode;
  pattern: string;
}) => {
  const context = use(RouteContext);
  const matched = useMatch({ end: false, path: pattern });

  const matches = matched
    ? context.matches.map(mergeParams.bind(undefined, matched.params))
    : context.matches;

  return (
    <RouteContext value={{ ...context, matches }}>{children}</RouteContext>
  );
};

export const Render = ({ pattern }: { pattern?: string }) => {
  const children = use(Context);

  return pattern ? (
    <WithParameters pattern={pattern}>{children}</WithParameters>
  ) : (
    children
  );
};

export const renderRoute = (pattern: string, Component: ComponentType) => (
  <WithParameters pattern={pattern}>
    <Component />
  </WithParameters>
);

// Each outlet supplies its own route matches, so it needs the story parameters again.
export const loadWithParameters = async (
  pattern: string,
  load: () => Promise<{ Component: ComponentType }>,
) => {
  const { Component } = await load();

  return { Component: renderRoute.bind(undefined, pattern, Component) };
};

export const isInitialized = (router: ReturnType<typeof createMemoryRouter>) =>
  router.state.initialized;

export const wait = (router: ReturnType<typeof createMemoryRouter>) =>
  firstValueFrom(
    fromEventPattern<void>(router.subscribe.bind(router), unsubscribe).pipe(
      startWith(undefined),
      filter(isInitialized.bind(undefined, router)),
    ),
  );

export const createAt = (
  initialEntries: string[],
  routes: RouteObject[],
  options: Pick<MemoryRouterOpts, "getContext"> = {},
) => createMemoryRouter(routes, { ...options, initialEntries });

export const create = ({ initialEntries, routes }: Props) =>
  createAt(initialEntries, routes);

export const keep = (router: ReturnType<typeof create>) => router;

export const WithRoutes = (props: Props) => {
  const [router] = useReducer(keep, props, create);
  useSyncExternalStore(subscribe.bind(undefined, router), ignore, ignore);

  return (
    <Context value={props.children}>
      <RouterProvider router={router} />
    </Context>
  );
};
