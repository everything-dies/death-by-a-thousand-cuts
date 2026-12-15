import { InMemoryProvider, OpenFeature } from "@openfeature/web-sdk";
import { QueryClientProvider, useSuspenseQuery } from "@tanstack/react-query";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { Suspense } from "react";
import { createMemoryRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import { REHYDRATE } from "redux-persist";
import { expect, test, vi } from "vitest";
import { createActor, waitFor as waitForActor } from "xstate";

import { Catch } from "#framework/runtime/boundary.tsx";
import {
  callbacks,
  clearPendingFailures,
  describeError,
  failures,
  registerFailureListener,
  report,
  toasts,
} from "#framework/runtime/errors";
import type { Failure, FailureDetail, Info } from "#framework/runtime/errors";
import { useFailureListener } from "#framework/runtime/failure-listener";
import { load as loadMessages } from "#framework/runtime/i18n";
import { connect } from "#framework/runtime/platform";
import {
  locate as locateQuery,
  queries,
  read,
  sourceOf as sourceOfQuery,
} from "#framework/runtime/queries";
import { loadRouteError, useFailure } from "#framework/runtime/route";
import {
  key,
  listener,
  reportStorageError,
  store,
} from "#framework/runtime/session";
import { loadSkinModule } from "#framework/runtime/skins";
import { subscribe } from "#framework/runtime/snapshot";
import { connect as connectFlags } from "#framework/runtime/snapshot-flags";
import {
  build,
  inspect,
  keyOf,
  restore,
  save,
  useStatechart,
} from "#framework/runtime/statechart";
import { loadRegion, ToastOutlet } from "#framework/runtime/toasts.tsx";

export const receive = vi.fn<(event: Failure) => void>();

export const ignore = () => undefined;

export const fail = () => Promise.reject(new Error("Read refused"));

export const explode = () => {
  throw new Error("Render refused");
};

export const Failing = explode;

export const Reading = () => {
  const { data } = useSuspenseQuery(
    read(["framework", "read", "components/reading"], fail),
  );

  return <p>{data}</p>;
};

export const RouteFailure = () => {
  useFailure("components/routing");

  return <p>Route refused</p>;
};

export const isFailed = ({ status }: { status: string }) => status === "error";

export const describe = () => ({ working: { invoke: { src: fail } } });

export const verify = async (
  surface: Failure["detail"]["surface"],
  handled: boolean,
  trigger: () => Promise<void> | void,
) => {
  receive.mockClear();
  const disconnect = connect();
  failures.addEventListener("failure", receive);

  try {
    await trigger();
    await waitFor(expectOnce);
    expect(receive.mock.calls[0]?.[0].detail).toMatchObject({
      handled,
      surface,
    });
  } finally {
    cleanup();
    disconnect();
    failures.removeEventListener("failure", receive);
    queries.clear();
    toasts.clear();
  }
};

export const expectOnce = () => expect(receive).toHaveBeenCalledTimes(1);

export const renderFailure = async () => {
  const shown = render(
    <Catch folder="components/rendering" fallback={<p>Recovered</p>}>
      <Failing />
    </Catch>,
    { onCaughtError: callbacks.onCaughtError },
  );

  await shown.findByText("Recovered");
  expect(receive.mock.calls[0]?.[0].detail).toMatchObject({
    componentStack: expect.stringContaining("explode"),
    folder: "components/rendering",
    source: "boundary",
  });
};

export const readFailure = async () => {
  const shown = render(
    <QueryClientProvider client={queries}>
      <Catch folder="components/error-layer" fallback={<p>Read unavailable</p>}>
        <Suspense fallback={null}>
          <Reading />
        </Suspense>
      </Catch>
    </QueryClientProvider>,
    { onCaughtError: callbacks.onCaughtError },
  );

  await shown.findByText("Read unavailable");
  expect(receive.mock.calls[0]?.[0].detail).toMatchObject({
    folder: "components/reading",
    source: "async",
  });
};

export const writeFailure = async () => {
  const mutation = queries
    .getMutationCache()
    .build(queries, { mutationFn: fail });

  await expect(mutation.execute(undefined)).rejects.toThrow("Read refused");
};

export const routeFailure = async () => {
  const router = createMemoryRouter([
    {
      errorElement: <RouteFailure />,
      id: "components/routing",
      loader: fail,
      path: "/",
    },
  ]);

  const unsubscribe = subscribe(router, ignore);
  const shown = render(<RouterProvider router={router} />);

  try {
    await shown.findByText("Route refused");
    expect(receive.mock.calls[0]?.[0].detail).toMatchObject({
      folder: "components/routing",
      source: "route",
    });
  } finally {
    unsubscribe();
    router.dispose();
  }
};

export const handlerFailure = () => {
  const event = new ErrorEvent("error", {
    cancelable: true,
    colno: 7,
    error: new Error("Handler refused"),
    filename: "https://app.test/bundle.js",
    lineno: 42,
  });

  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
  expect(receive.mock.calls[0]?.[0].detail.location).toBe(
    "https://app.test/bundle.js:42:7",
  );
  expect(toasts.visibleToasts).toHaveLength(0);
};

export const promiseFailure = () => {
  const error = new Error("Promise refused");

  const event = Object.assign(
    new Event("unhandledrejection", { cancelable: true }),
    { reason: error },
  );

  window.dispatchEvent(event);
  callbacks.onUncaughtError(error);
  expect(event.defaultPrevented).toBe(false);
};

export const resourceFailure = () => {
  const image = new Image();
  image.src = "/missing.png";
  document.body.append(image);

  try {
    const event = new Event("error", { cancelable: true });
    image.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(receive.mock.calls[0]?.[0].detail).toMatchObject({
      location: expect.stringMatching(/^img:.*\/missing\.png$/u),
      source: "img",
    });
  } finally {
    image.remove();
  }
};

export const chartFailure = async () => {
  const { machine } = build(
    {
      id: "components/charting",
      services: {},
      states: describe,
      version: "test",
    },
    {},
  );

  const actor = createActor(machine, {
    input: {},
    inspect: inspect.bind(undefined, "components/charting", undefined),
  });

  actor.subscribe({ error: ignore });
  actor.start();

  try {
    await waitForActor(actor, isFailed).catch(ignore);
    await waitFor(expectOnce);
    expect(await receive.mock.calls[0]?.[0].detail.snapshot()).toMatchObject({
      chart: { status: "error" },
    });
  } finally {
    actor.stop();
  }
};

export async function verifyRenderFailure() {
  await verify("render", true, renderFailure);
  expect(receive).toHaveBeenCalledTimes(1);
}

test(
  "render reaches one observer with the React stack and folder",
  verifyRenderFailure,
);

export async function verifyReadFailure() {
  await verify("read", true, readFailure);
  expect(receive).toHaveBeenCalledTimes(1);
}

test("read reaches one observer through the error layer", verifyReadFailure);

export async function verifyWriteFailure() {
  await verify("write", true, writeFailure);
  expect(receive).toHaveBeenCalledTimes(1);
}

test(
  "write reaches one observer through the mutation cache",
  verifyWriteFailure,
);

export async function verifyRouteFailure() {
  await verify("route", true, routeFailure);
  expect(receive).toHaveBeenCalledTimes(1);
}

test("route keeps React Router's error flow", verifyRouteFailure);

export async function verifyHandlerFailure() {
  await verify("handler", false, handlerFailure);
  expect(receive).toHaveBeenCalledTimes(1);
}

test("handler preserves the platform's error flow", verifyHandlerFailure);

export async function verifyPromiseFailure() {
  await verify("promise", false, promiseFailure);
  expect(receive).toHaveBeenCalledTimes(1);
}

test(
  "promise preserves the platform's rejection flow and error identity",
  verifyPromiseFailure,
);

export async function verifyResourceFailure() {
  await verify("resource", false, resourceFailure);
  expect(receive).toHaveBeenCalledTimes(1);
}

test(
  "resource uses the capture phase without cancelling the event",
  verifyResourceFailure,
);

export async function verifyChartFailure() {
  await verify("chart", true, chartFailure);
  expect(receive).toHaveBeenCalledTimes(1);
}

test(
  "chart reports an actor failure that has no transition",
  verifyChartFailure,
);

export async function verifySnapshot() {
  await OpenFeature.setProviderAndWait(
    new InMemoryProvider({
      stockCount: {
        defaultVariant: "on",
        disabled: false,
        variants: { on: true },
      },
    }),
  );
  await OpenFeature.setContext({
    accessToken: "secret-context",
    role: "admin",
  });
  queries.setQueryData(["snapshot-read", { token: "secret-key" }], "cached");

  const mutation = queries
    .getMutationCache()
    .build(queries, { mutationFn: fail, mutationKey: ["snapshot-write"] });

  await expect(mutation.execute(undefined)).rejects.toThrow("Read refused");
  const router = createMemoryRouter([{ element: <p>Ready</p>, path: "*" }]);
  const disconnect = connect();
  const unsubscribe = subscribe(router, ignore);
  const readSession = vi.spyOn(store, "getState");
  const readQueries = vi.spyOn(queries.getQueryCache(), "getAll");
  const readFlags = vi.spyOn(OpenFeature, "getContext");
  receive.mockClear();
  failures.addEventListener("failure", receive);

  const disconnectFlags = connectFlags();

  try {
    report(new Error("Snapshot"));
    expect(readSession).not.toHaveBeenCalled();
    expect(readQueries).not.toHaveBeenCalled();
    expect(readFlags).not.toHaveBeenCalled();
    await router.navigate("/later?token=secret-address");
    const snapshot = await receive.mock.calls[0]?.[0].detail.snapshot();
    expect(snapshot).toMatchObject({
      flags: { context: { role: "admin" }, values: {} },
      reads: [{ error: null, key: ["snapshot-read", {}], status: "success" }],
      router: {
        location: { pathname: "/later" },
        navigation: { state: "idle" },
      },
      session: expect.any(Object),
      writes: [
        {
          error: { message: "Read refused" },
          key: ["snapshot-write"],
          status: "error",
        },
      ],
    });
    expect(JSON.stringify(snapshot)).not.toContain("secret-");
    expect(snapshot).not.toHaveProperty("chart");
  } finally {
    failures.removeEventListener("failure", receive);
    readSession.mockRestore();
    readQueries.mockRestore();
    readFlags.mockRestore();
    disconnectFlags();
    unsubscribe();
    disconnect();
    router.dispose();
    queries.clear();
    toasts.clear();
    await OpenFeature.setContext({});
  }
}

test(
  "snapshot reads every library lazily at call time and excludes tokens",
  verifySnapshot,
);

export const Charting = () => {
  useStatechart(
    {
      id: "components/charting",
      services: {},
      states: describe,
      version: "test",
    },
    {},
  );

  return <p>Working</p>;
};

export const renderChartFailure = async () => {
  const shown = render(
    <Catch folder="components/charting" fallback={<p>Chart unavailable</p>}>
      <Charting />
    </Catch>,
    { onCaughtError: callbacks.onCaughtError },
  );

  await shown.findByText("Chart unavailable");
  expect(await receive.mock.calls[0]?.[0].detail.snapshot()).toMatchObject({
    chart: { status: "error" },
  });
};

export async function verifyRenderChartFailure() {
  await verify("chart", true, renderChartFailure);
  expect(receive).toHaveBeenCalledTimes(1);
}

test(
  "a failed chart keeps the folder's error layer and reports only once",
  verifyRenderChartFailure,
);

export const unguardedRouteFailure = async () => {
  const router = createMemoryRouter([
    { id: "components/unguarded", loader: fail, path: "/" },
  ]);

  const unsubscribe = subscribe(router, ignore);
  const shown = render(<RouterProvider router={router} />);

  try {
    await shown.findByText("Unexpected Application Error!");
    expect(receive.mock.calls[0]?.[0].detail.folder).toBe(
      "components/unguarded",
    );
  } finally {
    unsubscribe();
    router.dispose();
  }
};

export async function verifyUnguardedRouteFailure() {
  await verify("route", true, unguardedRouteFailure);
  expect(receive).toHaveBeenCalledTimes(1);
}

test(
  "a route without an error element keeps React Router's default fallback",
  verifyUnguardedRouteFailure,
);

export const abort = (error: Error) => {
  throw error;
};

export const Initializing = ({ error }: { error: Error }) => {
  useStatechart(
    {
      context: abort.bind(undefined, error),
      id: "components/initializing",
      services: {},
      states: describe,
      version: "test",
    },
    {},
  );

  return <p>Initializing</p>;
};

export const initialize = async () => {
  const error = new Error("Initial chart failure");

  const router = createMemoryRouter([
    {
      element: (
        <Catch
          folder="components/initializing"
          fallback={<p>Initial chart unavailable</p>}
        >
          <Initializing error={error} />
        </Catch>
      ),
      path: "/",
    },
  ]);

  const shown = render(<RouterProvider router={router} />, {
    onCaughtError: catchInitialization,
  });

  try {
    await shown.findByText("Initial chart unavailable");
    expect(await receive.mock.calls[0]?.[0].detail.snapshot()).toMatchObject({
      chart: { status: "error" },
      router: { location: { pathname: "/" } },
    });
  } finally {
    router.dispose();
  }
};

export async function verifyInitialization() {
  await verify("chart", true, initialize);
  expect(receive).toHaveBeenCalledTimes(1);
}

test(
  "an initial actor failure reports its persisted snapshot and router before subscription",
  verifyInitialization,
);

export const catchInitialization = (cause: unknown, info: Info) => {
  expect(receive).not.toHaveBeenCalled();
  callbacks.onCaughtError(cause, info);
};

export const recoverableFailure = () => {
  callbacks.onRecoverableError(new Error("Hydration mismatch"), {
    componentStack: "\n    at Recovered",
  });
  expect(receive.mock.calls[0]?.[0].detail).toMatchObject({
    componentStack: "\n    at Recovered",
    handled: true,
    inline: true,
    source: "recoverable",
    surface: "render",
  });
  expect(toasts.visibleToasts).toHaveLength(0);
};

export async function verifyRecoverableError() {
  await verify("render", true, recoverableFailure);
  expect(receive).toHaveBeenCalledTimes(1);
}

test(
  "React recoverable errors reach observers inline without raising a toast",
  verifyRecoverableError,
);

export function verifyFrozenAndReentrancy() {
  receive.mockClear();
  const frozen = Object.freeze(new Error("Frozen pipeline error"));

  const throwFromObserver = () => {
    report(new Error("Re-entrant observer error"));
    throw new Error("Observer threw");
  };

  failures.addEventListener("failure", receive);
  failures.addEventListener("failure", throwFromObserver);

  try {
    report(frozen, { inline: true, surface: "read" });
    report(frozen, { inline: true, surface: "read" });
    expect(receive).toHaveBeenCalledTimes(1);
    expect(receive.mock.calls[0]?.[0].detail.error).toBe(frozen);
  } finally {
    failures.removeEventListener("failure", throwFromObserver);
    failures.removeEventListener("failure", receive);
    toasts.clear();
  }
}

test(
  "frozen errors deduplicate and re-entrant observer reports do not recurse",
  verifyFrozenAndReentrancy,
);

export const describeHandled = () => ({
  loading: { invoke: { onError: { target: "recovered" }, src: fail } },
  recovered: {},
});

export const isRecovered = ({ value }: { value: unknown }) =>
  value === "recovered";

export const handledChartFailure = async () => {
  const { machine } = build(
    {
      id: "components/handled-chart",
      services: {},
      states: describeHandled,
      version: "test",
    },
    {},
  );

  const actor = createActor(machine, {
    input: {},
    inspect: inspect.bind(undefined, "components/handled-chart", undefined),
  });

  actor.start();

  try {
    await waitForActor(actor, isRecovered);
    await waitFor(expectOnce);
    expect(receive.mock.calls[0]?.[0].detail).toMatchObject({
      folder: "components/handled-chart",
      handled: true,
      inline: true,
      source: expect.stringMatching(/^recovered:xstate\.error\.actor\./u),
      surface: "chart",
    });
    expect(toasts.visibleToasts).toHaveLength(0);
    expect(await receive.mock.calls[0]?.[0].detail.snapshot()).toMatchObject({
      chart: { status: "active" },
    });
  } finally {
    actor.stop();
  }
};

export async function verifyHandledChartFailure() {
  await verify("chart", true, handledChartFailure);
  expect(receive).toHaveBeenCalledTimes(1);
}

test(
  "a handled statechart invoke.onError still reports inline to observers",
  verifyHandledChartFailure,
);

export const rejectChunk = () => Promise.reject(new Error("Chunk missing"));

export const fallbackView = () => <p>Fallback</p>;

export async function verifyAssetFallbacks() {
  receive.mockClear();
  failures.addEventListener("failure", receive);

  try {
    const skin = await loadSkinModule(
      "components/skin-probe",
      { default: rejectChunk },
      "default",
    );

    expect(skin).toEqual({ fallback: true });

    const messages = await loadMessages(
      {
        i18n: { default: { title: "Title" } },
        path: "components/i18n-probe",
        translations: { "pt-BR": rejectChunk },
      },
      "pt-BR",
    );

    expect(messages).toMatchObject({ fallback: true, locale: "pt-BR" });

    const routeError = await loadRouteError(
      "components/route-probe",
      rejectChunk,
      fallbackView,
    );

    expect(routeError).toEqual({ Component: fallbackView, fallback: true });
    expect(receive).toHaveBeenCalledTimes(3);
    expect(
      receive.mock.calls.map(([event]) => ({
        folder: event.detail.folder,
        inline: event.detail.inline,
        source: event.detail.source,
        surface: event.detail.surface,
      })),
    ).toEqual([
      {
        folder: "components/skin-probe",
        inline: true,
        source: "skin:default",
        surface: "resource",
      },
      {
        folder: "components/i18n-probe",
        inline: true,
        source: "i18n:pt-BR",
        surface: "resource",
      },
      {
        folder: "components/route-probe",
        inline: true,
        source: "route:error",
        surface: "resource",
      },
    ]);
    expect(toasts.visibleToasts).toHaveLength(0);
  } finally {
    failures.removeEventListener("failure", receive);
    toasts.clear();
  }
}

test(
  "skin, i18n, and lazy route-error fallbacks report resource failures inline",
  verifyAssetFallbacks,
);

export const triggerListenerError = () => {
  throw new Error("Listener failure");
};

export async function verifySessionPipeline() {
  receive.mockClear();
  failures.addEventListener("failure", receive);

  const stop = listener.startListening({
    effect: triggerListenerError,
    type: "test/trigger-listener-error",
  });

  try {
    store.dispatch({ type: "test/trigger-listener-error" });
    reportStorageError(new Error("Storage quota exceeded"));
    store.dispatch({
      err: new Error("Corrupt storage"),
      key,
      type: REHYDRATE,
    });
    await waitFor(() => expect(receive).toHaveBeenCalledTimes(3));
    expect(
      receive.mock.calls.map(([event]) => ({
        folder: event.detail.folder,
        inline: event.detail.inline,
        message: event.detail.error.message,
        source: event.detail.source,
        surface: event.detail.surface,
      })),
    ).toEqual([
      {
        folder: "framework/session",
        inline: true,
        message: "Listener failure",
        source: "listener:effect",
        surface: "handler",
      },
      {
        folder: "framework/session",
        inline: true,
        message: "Storage quota exceeded",
        source: "persist:write",
        surface: "resource",
      },
      {
        folder: "framework/session",
        inline: true,
        message: "Corrupt storage",
        source: "persist:rehydrate",
        surface: "resource",
      },
    ]);
    expect(toasts.visibleToasts).toHaveLength(0);
  } finally {
    stop();
    failures.removeEventListener("failure", receive);
    toasts.clear();
  }
}

test(
  "Redux listener, storage write, and rehydration failures report to observers",
  verifySessionPipeline,
);

export const findBody = () => document.body;

export const explodeToast = () => {
  throw new Error("Toast notification crashed");
};

export const triggerToast = async () => {
  toasts.add(new Error("Original write error"));
  await loadRegion();
};

export async function verifyToastBoundary() {
  receive.mockClear();
  failures.addEventListener("failure", receive);

  const shown = render(
    <div>
      <p>App stays mounted</p>
      <ToastOutlet
        className="toasts"
        getContainer={findBody}
        notification={explodeToast}
        title="Errors"
      />
    </div>,
    { onCaughtError: callbacks.onCaughtError },
  );

  try {
    await act(triggerToast);
    await waitFor(expectOnce);
    expect(shown.getByText("App stays mounted")).toBeTruthy();
    const detail = receive.mock.calls[0]?.[0].detail;
    expect(detail?.error.message).toBe("Toast notification crashed");
    expect(detail).toMatchObject({
      folder: "framework/toasts",
      handled: true,
      inline: true,
      source: "toast-region",
      surface: "render",
    });
  } finally {
    shown.unmount();
    failures.removeEventListener("failure", receive);
    toasts.clear();
  }
}

test(
  "a failing toast outlet reports inline without unmounting the root app",
  verifyToastBoundary,
);

export function verifyOperationQueryAndCauseChain() {
  const key = [
    "framework",
    "read",
    "operation",
    "services/products/index.ts",
    "search",
    [{ page: 1 }],
  ] as const;

  expect(locateQuery(key)).toBe("services/products");
  expect(sourceOfQuery(key)).toBe("services/products.search");
  expect(locateQuery(["framework", "read", "components/products"])).toBe(
    "components/products",
  );
  expect(sourceOfQuery(["framework", "read", "components/products"])).toBe(
    "async",
  );

  const root = Object.assign(new Error("Upstream 502"), {
    code: "ERR_BAD_GATEWAY",
    method: "PATCH",
    path: "/api/products/1",
    status: 502,
  });

  const wrapped = new Error("Stock save failed", { cause: root });

  expect(describeError(wrapped)).toMatchObject({
    cause: {
      code: "ERR_BAD_GATEWAY",
      message: "Upstream 502",
      method: "PATCH",
      name: "Error",
      path: "/api/products/1",
      status: 502,
    },
    message: "Stock save failed",
    name: "Error",
  });

  const circular = new Error("Circular root");
  Object.defineProperty(circular, "cause", {
    configurable: true,
    value: circular,
  });
  expect(describeError(circular).message).toBe("Circular root");
}

test(
  "operation query coordinates and recursive cause chains preserve where and why",
  verifyOperationQueryAndCauseChain,
);

export const rejectQuota = () => {
  throw new Error("Quota exceeded");
};

export function verifyStatechartPersistenceDiagnostics() {
  receive.mockClear();
  failures.addEventListener("failure", receive);
  const key = keyOf("components/corrupt-chart", "1");
  sessionStorage.setItem(key, "{not-valid-json");

  const { machine } = build(
    {
      id: "components/corrupt-chart",
      persist: true,
      services: {},
      states: describeHandled,
      version: "1",
    },
    {},
  );

  const actor = createActor(machine, { input: {} });

  const setItem = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(rejectQuota);

  try {
    expect(restore(key, "components/corrupt-chart")).toBeUndefined();
    const failSave = vi.fn<(cause: unknown) => void>();
    save(key, machine, failSave, actor.getSnapshot());
    expect(failSave).toHaveBeenCalledTimes(1);
    report(failSave.mock.calls[0]?.[0]);

    expect(receive).toHaveBeenCalledTimes(3);
    expect(receive.mock.calls[0]?.[0].detail).toMatchObject({
      folder: "components/corrupt-chart",
      handled: true,
      inline: true,
      source: "persist:parse",
      surface: "chart",
    });
    expect(receive.mock.calls[2]?.[0].detail).toMatchObject({
      folder: "components/corrupt-chart",
      source: "persist:save",
      surface: "chart",
    });
  } finally {
    setItem.mockRestore();
    sessionStorage.removeItem(key);
    failures.removeEventListener("failure", receive);
    toasts.clear();
  }
}

test(
  "persisted statechart parse and storage failures report exact persistence sources",
  verifyStatechartPersistenceDiagnostics,
);

export const ScopedListener = ({
  folder,
  onFailure,
}: {
  folder: string;
  onFailure: (failure: FailureDetail) => Promise<void> | void;
}) => {
  useFailureListener(folder, onFailure);

  return null;
};

export function verifyFailureLayerScopingAndToastSuppression() {
  const calls: string[] = [];

  const handleRow = (failure: FailureDetail) => {
    calls.push(`row:${failure.folder ?? "app"}`);
    failure.preventToast();
  };

  const handleOrders = (failure: FailureDetail) => {
    calls.push(`orders:${failure.folder ?? "app"}`);
  };

  const handleProducts = (failure: FailureDetail) => {
    calls.push(`products:${failure.folder ?? "app"}`);
  };

  const handleRoot = (failure: FailureDetail) => {
    calls.push(`root:${failure.folder ?? "app"}`);
  };

  const shown = render(
    <div>
      <ScopedListener folder="components/root" onFailure={handleRoot} />
      <ScopedListener
        folder="components/app/routes/products"
        onFailure={handleProducts}
      />
      <ScopedListener
        folder="components/app/routes/orders"
        onFailure={handleOrders}
      />
      <ScopedListener
        folder="components/app/routes/orders/components/row"
        onFailure={handleRow}
      />
    </div>,
  );

  try {
    report(new Error("Row failure"), {
      folder: "components/app/routes/orders/components/row",
      inline: false,
      surface: "write",
    });

    expect(calls).toEqual([
      "row:components/app/routes/orders/components/row",
      "orders:components/app/routes/orders/components/row",
      "root:components/app/routes/orders/components/row",
    ]);
    expect(toasts.visibleToasts).toHaveLength(0);

    calls.length = 0;
    report(new Error("Global startup failure"), {
      folder: "framework/session",
      inline: false,
      surface: "write",
    });
    expect(calls).toEqual(["root:framework/session"]);
    expect(toasts.visibleToasts).toHaveLength(1);
  } finally {
    shown.unmount();
    toasts.clear();
  }
}

test(
  "failure.ts listeners bubble innermost to root, isolate siblings, and let scoped handlers suppress toasts",
  verifyFailureLayerScopingAndToastSuppression,
);

export function verifyStartupFailureReplay() {
  clearPendingFailures();
  const replayed: string[] = [];

  report(new Error("Early failure 1"), {
    folder: "app",
    inline: true,
    source: "startup",
    surface: "handler",
  });
  report(new Error("Early failure 2"), {
    folder: "framework/session",
    inline: true,
    source: "persist:rehydrate",
    surface: "resource",
  });

  const detach = registerFailureListener("components/root", (failure) => {
    replayed.push(`${failure.folder ?? "app"}:${failure.error.message}`);
  });

  try {
    expect(replayed).toEqual([
      "app:Early failure 1",
      "framework/session:Early failure 2",
    ]);
  } finally {
    detach();
    toasts.clear();
  }
}

test(
  "failures emitted before components/root/failure.ts mounts replay once root attaches",
  verifyStartupFailureReplay,
);

export async function verifyFailureListenerIsolation() {
  const consoleError = vi.spyOn(console, "error").mockImplementation(ignore);
  const rootReceived: string[] = [];

  const detachSync = registerFailureListener("components/failing", () => {
    throw new Error("Sync listener crash");
  });

  const detachAsync = registerFailureListener("components/failing", () =>
    Promise.reject(new Error("Async listener crash")),
  );

  const detachRoot = registerFailureListener("components/root", (failure) => {
    rootReceived.push(failure.error.message);
  });

  try {
    report(new Error("Original failure"), {
      folder: "components/failing",
      inline: true,
      surface: "read",
    });

    await waitFor(() => expect(consoleError).toHaveBeenCalledTimes(2));
    expect(rootReceived).toEqual(["Original failure"]);
    expect(consoleError).toHaveBeenCalledWith(
      "[framework:failure] components/failing",
      expect.any(Error),
    );
  } finally {
    detachSync();
    detachAsync();
    detachRoot();
    consoleError.mockRestore();
    toasts.clear();
  }
}

test(
  "sync throws and async rejections inside failure.ts listeners are isolated and never recurse",
  verifyFailureListenerIsolation,
);
