import {
  QueryClientProvider,
  queryOptions,
  useQueryErrorResetBoundary,
  useSuspenseQuery,
} from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Script } from "node:vm";
import {
  createElement,
  Fragment,
  lazy,
  Suspense,
  use,
  useState,
  useSyncExternalStore,
} from "react";
import type { ComponentType, PropsWithChildren } from "react";
import { ErrorBoundary } from "react-error-boundary";
import type { FallbackProps } from "react-error-boundary";
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useLocation,
} from "react-router";
import type { LoaderFunctionArgs, RouterState } from "react-router";
import ts from "typescript";

import { provide } from "#framework/plugin/providers.ts";
import {
  ignore as ignoreActivity,
  subscribe as subscribeActivity,
} from "#framework/runtime/activity";
import { Catch } from "#framework/runtime/boundary.tsx";
import { Clients } from "#framework/runtime/clients";
import { markFailure, PART, partOf } from "#framework/runtime/errors";
import { Failure } from "#framework/runtime/failure";
import {
  provide as provideLoader,
  read as readLoader,
} from "#framework/runtime/loader";
import { queries } from "#framework/runtime/queries";
import {
  matchRoute,
  readyRoute,
  registerPreload,
  registerSession,
  RouteFailure,
  useFailure,
} from "#framework/runtime/route";
import { restoreSession } from "#framework/runtime/session";
import { ignore, subscribe } from "#framework/runtime/snapshot";

export const load = vi.fn<() => Promise<string>>();

export const refuse = () => Promise.reject(new Error("Unavailable"));

export const recover = () => Promise.resolve("Recovered");

export function Read() {
  const { data } = useSuspenseQuery(
    queryOptions({
      queryFn: load,
      queryKey: ["failure-test"],
      retry: false,
    }),
  );

  return createElement("p", null, data);
}

export const pass = ({ children }: PropsWithChildren) => children;

export type Provided = {
  FrameworkProviders?: ComponentType<PropsWithChildren>;
};

export const requireProvider = (source: string) => {
  switch (source) {
    case "/framework/runtime/activity-hook.ts":
    case "/framework/runtime/activity.ts":
      return { ignore: ignoreActivity, subscribe: subscribeActivity };
    case "/framework/runtime/boundary.tsx":
      return { Catch };
    case "/framework/runtime/clients.ts":
      return { Clients };
    case "/framework/runtime/environment.ts":
      return { Environment: pass };
    case "/framework/runtime/failure.ts":
      return { Failure };
    case "/framework/runtime/loader.ts":
      return { provide: provideLoader };
    case "/framework/runtime/queries.ts":
      return { queries };
    case "/framework/runtime/route.ts":
      return {
        matchRoute,
        readyRoute,
        registerPreload,
        registerSession,
        RouteFailure,
        useFailure,
      };
    case "/framework/runtime/session.ts":
      return { restoreSession, Session: pass };
    case "/framework/runtime/snapshot.ts":
      return { ignore, subscribe };
    case "@tanstack/react-query":
      return { QueryClientProvider, useQueryErrorResetBoundary };
    case "react":
      return {
        createElement,
        lazy,
        Suspense,
        use,
        useState,
        useSyncExternalStore,
      };
    case "react-error-boundary":
      return { ErrorBoundary };
    case "react-router":
      return {};
    case "react-router/dom":
      return {};
    default:
      throw new Error(`Unexpected provider import: ${source}`);
  }
};

export const compile = (): ComponentType<PropsWithChildren> => {
  const code = provide("/framework/runtime/index.ts", "export default Read;\n");

  const { outputText } = ts.transpileModule(code, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  });

  const provided: Provided = {};

  new Script(
    outputText.replaceAll("import.meta.env.BASE_URL", '"/"'),
  ).runInNewContext({
    exports: provided,
    Read,
    require: requireProvider,
  });

  const { FrameworkProviders } = provided;

  if (!FrameworkProviders) throw new Error("Missing generated providers");

  return FrameworkProviders;
};

export const clean = () => {
  cleanup();
  queries.clear();
  load.mockReset();
};

afterEach(clean);

export async function verifyReset() {
  verifyParts();

  load.mockImplementationOnce(refuse).mockImplementation(recover);
  const Providers = compile();
  const shown = render(createElement(Providers, null, createElement(Read)));
  const button = await shown.findByRole("button", { name: "Try again" });

  expect(shown.getByRole("alert").textContent).toContain(
    "Something went wrong.",
  );
  expect(load).toHaveBeenCalledTimes(1);
  fireEvent.click(button);
  expect(await shown.findByText("Recovered")).toBeDefined();
  expect(load).toHaveBeenCalledTimes(2);
  expect(shown.queryByRole("alert")).toBeNull();
  await verifyNested();
}

test(
  "the last error layer offers Try again and resets the boundary and failed queries",
  verifyReset,
);

export const verifyParts = () => {
  const failure = new Error("Read failed");

  expect(markFailure.bind(undefined, "read", failure)).toThrow(failure);
  expect(partOf(failure)).toBe("read");
  expect(partOf(new Error("Render failed"))).toBeUndefined();
  expect(partOf("read")).toBeUndefined();

  for (const part of ["render", "skin", "style", "unknown"]) {
    expect(
      partOf(Object.assign(new Error("Unmarked"), { [PART]: part })),
    ).toBeUndefined();
  }

  const frozen = Object.freeze(new Error("Frozen"));
  expect(markFailure.bind(undefined, "read", frozen)).toThrow(frozen);
  expect(partOf(frozen)).toBeUndefined();
};

export const childFolder = "components/parent/routes/:id";

export const LocalFailure = ({ resetErrorBoundary }: FallbackProps) =>
  createElement("button", { onClick: resetErrorBoundary }, "Retry local route");

export const readErrorLayer = () => Promise.resolve({ default: LocalFailure });

export const loadErrorLayer = vi.fn<typeof readErrorLayer>(readErrorLayer);

export const Recovered = () => createElement("p", null, "Recovered");

export const readModule = () => Promise.resolve({ default: Recovered });

export const loadModule = vi.fn<typeof readModule>();

export const moduleQuery = queryOptions({
  queryFn: loadModule,
  queryKey: ["framework:route", childFolder],
  retry: false,
});

export const selectComponent = ({
  default: Component,
}: Awaited<ReturnType<typeof readModule>>) => Component;

export const importChild = () =>
  queries.fetchQuery(moduleQuery).then(selectComponent);

export const Pending = () => null;

export const verifyNested = async () => {
  clean();
  loadErrorLayer.mockReset().mockImplementation(readErrorLayer);
  loadModule.mockReset();
  loadModule
    .mockRejectedValueOnce(new Error("Module unavailable"))
    .mockImplementation(readModule);

  const Providers = compile();

  const router = createMemoryRouter([
    {
      children: [
        {
          errorElement: createElement(RouteFailure, {
            fallback: Failure,
            folder: childFolder,
            load: loadErrorLayer,
          }),
          HydrateFallback: Pending,
          index: true,
          lazy: { Component: importChild },
        },
      ],
      element: createElement(
        Fragment,
        null,
        createElement("p", null, "Parent page"),
        createElement(Outlet),
      ),
      path: "/",
    },
  ]);

  const shown = render(
    createElement(Providers, null, createElement(RouterProvider, { router })),
  );

  try {
    const button = await shown.findByRole("button", {
      name: "Retry local route",
    });

    const parent = shown.getByText("Parent page");
    expect(shown.queryByRole("alert")).toBeNull();
    expect(loadModule).toHaveBeenCalledTimes(1);
    expect(loadErrorLayer).toHaveBeenCalledTimes(1);
    fireEvent.click(button);
    expect(await shown.findByText("Recovered")).toBeDefined();
    expect(shown.getByText("Parent page")).toBe(parent);
    expect(loadModule).toHaveBeenCalledTimes(2);
    expect(loadErrorLayer).toHaveBeenCalledTimes(1);
  } finally {
    shown.unmount();
    router.dispose();
  }
};

export async function verifyOfflineRouteError() {
  clean();
  loadErrorLayer
    .mockReset()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockImplementation(readErrorLayer);
  loadModule
    .mockReset()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockImplementation(readModule);

  const Providers = compile();

  const router = createMemoryRouter([
    {
      children: [
        {
          errorElement: createElement(RouteFailure, {
            fallback: Failure,
            folder: childFolder,
            load: loadErrorLayer,
          }),
          HydrateFallback: Pending,
          index: true,
          lazy: { Component: importChild },
        },
      ],
      element: createElement(
        Fragment,
        null,
        createElement("p", null, "Parent page"),
        createElement(Outlet),
      ),
      path: "/",
    },
  ]);

  const shown = render(
    createElement(Providers, null, createElement(RouterProvider, { router })),
  );

  try {
    const button = await shown.findByRole("button", { name: "Try again" });
    const parent = shown.getByText("Parent page");

    expect(shown.getByRole("alert").textContent).toContain(
      "Something went wrong.",
    );
    expect(loadErrorLayer).toHaveBeenCalledTimes(1);
    fireEvent.click(button);
    expect(await shown.findByText("Recovered")).toBeDefined();
    expect(shown.getByText("Parent page")).toBe(parent);
  } finally {
    shown.unmount();
    router.dispose();
  }
}

test(
  "when both a split route and its error layer fail to fetch, the framework fallback stays inside the parent and recovers",
  verifyOfflineRouteError,
);

export const routeRequest = vi.fn<() => Promise<string>>();

export const prepareRouteQuery = (search: string) => ({
  queryFn: routeRequest,
  queryKey: ["route-retry-recovery", search],
  retry: false,
  staleTime: Infinity,
});

export const ShowRoute = () => {
  const { search } = useLocation();
  const { data } = useSuspenseQuery(prepareRouteQuery(search));

  return createElement("p", { "data-testid": "route-value" }, data);
};

export const FailRoute = () => createElement(Failure, useFailure());

export const hideFallback = () => null;

export const loadRoute = ({ request: { signal, url } }: LoaderFunctionArgs) =>
  readLoader(prepareRouteQuery(new URL(url).search), signal);

export const finishNavigation = (resolve: () => void, state: RouterState) => {
  if (state.revalidation === "idle" && state.navigation.state === "idle")
    resolve();
};

export const retryRoute = async (
  scenario: string,
  router: ReturnType<typeof createMemoryRouter>,
  completed: Promise<void>,
) => {
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));

  if (scenario === "depart") await router.navigate("/other");
  await completed;
};

export const verifyRouteRecovered = (
  router: ReturnType<typeof createMemoryRouter>,
) => {
  expect(routeRequest).toHaveBeenCalledTimes(3);
  expect(
    queries.getQueryState(prepareRouteQuery("?q=lamp").queryKey)?.status,
  ).toBe("success");
  expect(screen.getByTestId("route-value").textContent).toBe("Lamp A");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(router.state.location).toMatchObject({
    hash: "#catalogue",
    pathname: "/items",
    search: "?q=lamp",
    state: { origin: "retry" },
  });
  expect(router.state.historyAction).toBe("REPLACE");
  expect(router.state.preventScrollReset).toBe(true);
};

export const verifyRouteRefused = (
  router: ReturnType<typeof createMemoryRouter>,
) => {
  expect(routeRequest).toHaveBeenCalledTimes(3);
  expect(screen.getByRole("alert")).toBeDefined();
  expect(router.state.historyAction).toBe("PUSH");
};

export const verifyRouteDeparted = (
  router: ReturnType<typeof createMemoryRouter>,
) => {
  expect(screen.getByText("Other page")).toBeDefined();
  expect(router.state.location.pathname).toBe("/other");
  expect(router.state.historyAction).toBe("PUSH");
};

export async function verifyUseFailureRetry(
  scenario: string,
  verify: typeof verifyRouteRecovered,
) {
  clean();
  routeRequest.mockReset().mockResolvedValue("Lamp A");
  const completed = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<string>();

  const router = createMemoryRouter(
    [
      {
        children: [
          {
            element: createElement(ShowRoute),
            errorElement: createElement(FailRoute),
            HydrateFallback: hideFallback,
            loader: loadRoute,
            path: "items",
          },
          { element: createElement("p", null, "Other page"), path: "other" },
        ],
        element: createElement(Outlet),
      },
    ],
    { initialEntries: ["/items"] },
  );

  const shown = render(
    createElement(
      QueryClientProvider,
      { client: queries },
      createElement(RouterProvider, { router }),
    ),
  );

  try {
    await screen.findByTestId("route-value");
    routeRequest.mockRejectedValue(new Error("The server answered 500."));
    await act(
      router.navigate.bind(router, "/items?q=lamp#catalogue", {
        state: { origin: "retry" },
      }),
    );
    await screen.findByRole("button", { name: "Try again" });

    if (scenario === "recover") routeRequest.mockResolvedValue("Lamp A");

    if (scenario === "depart") routeRequest.mockReturnValue(pending.promise);

    const stop = router.subscribe(
      finishNavigation.bind(undefined, completed.resolve),
    );

    try {
      await act(
        retryRoute.bind(undefined, scenario, router, completed.promise),
      );
      verify(router);

      return router.state.navigation.state;
    } finally {
      stop();
    }
  } finally {
    pending.resolve("Lamp A");
    shown.unmount();
    router.dispose();
  }
}

test.each([
  ["recover", verifyRouteRecovered],
  ["refuse", verifyRouteRefused],
  ["depart", verifyRouteDeparted],
] as const)(
  "useFailure retry preserves location and history semantics on %s",
  async (scenario, verify) => {
    expect(await verifyUseFailureRetry(scenario, verify)).toBe("idle");
  },
);
