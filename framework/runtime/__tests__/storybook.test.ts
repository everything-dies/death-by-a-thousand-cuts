import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { setupServer } from "msw/node";
import { setTimeout as delay } from "node:timers/promises";
import { createElement, use } from "react";
import { createRoot } from "react-dom/client";
import { ErrorBoundary } from "react-error-boundary";
import {
  createContext,
  RouterContextProvider,
  RouterProvider,
  useNavigate,
} from "react-router";
import { firstValueFrom, Subject } from "rxjs";

import { ignore, subscribe } from "#framework/runtime/activity";
import { queries } from "#framework/runtime/queries";
import { observe, verify } from "#framework/storybook/errors.ts";
import { Suspense } from "#framework/storybook/react.ts";
import { ready, verify as verifyReady } from "#framework/storybook/ready.ts";
import { createAt, wait, WithRoutes } from "#framework/storybook/router.tsx";
import { refuse } from "#framework/storybook/unhandled.ts";

export const Refuse = (): never => {
  throw new Error("Story failed");
};

export function verifyCaught() {
  const element = document.createElement("div");
  const root = createRoot(element);

  const story = createElement(
    ErrorBoundary,
    { fallback: createElement("p", null, "Something went wrong") },
    createElement(Refuse),
  );

  observe();
  act(root.render.bind(root, story));
  expect(element.textContent).toBe("Something went wrong");
  expect(verify).toThrow(/not be called/);
  act(root.unmount.bind(root));

  observe();
  expect(verify).not.toThrow();
}

test(
  "the story check rejects a caught render error and accepts a clean render",
  verifyCaught,
);

export const complete = async (run: () => void) => {
  run();
};

export const Show = () => createElement("p", null, "Route ready");

export const Empty = () => null;

export const load = (module: Promise<{ Component: typeof Show }>) => module;

export async function verifyHydration() {
  const source = new Subject<{ Component: typeof Show }>();
  const module = firstValueFrom(source);

  const router = createAt(
    ["/observatory"],
    [
      {
        children: [
          {
            HydrateFallback: Empty,
            lazy: load.bind(undefined, module),
            path: "observatory",
          },
        ],
      },
    ],
  );

  const shown = render(createElement(RouterProvider, { router }));
  const stop = subscribe(router, ignore);

  try {
    expect(router.state.initialized).toBe(false);
    await act(
      complete.bind(undefined, source.next.bind(source, { Component: Show })),
    );
    await ready({ canvasElement: shown.container });
    expect(shown.getByText("Route ready")).toBeDefined();
  } finally {
    stop();
    shown.unmount();
    router.dispose();
  }
}

test(
  "the story tracks router initialization while its hydration fallback is empty",
  verifyHydration,
);

export const Read = ({ request }: { request: Promise<string> }) =>
  createElement("p", null, use(request));

export async function verifyPending() {
  const source = new Subject<string>();
  const request = firstValueFrom(source);
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(
    complete.bind(
      undefined,
      root.render.bind(
        root,
        createElement(
          Suspense,
          { fallback: null },
          createElement(Read, { request }),
        ),
      ),
    ),
  );

  try {
    await expect(ready({ canvasElement: container })).rejects.toThrow(
      "placeholder",
    );
    await act(
      complete.bind(undefined, source.next.bind(source, "Ready fixture")),
    );
    await ready({ canvasElement: container });
    expect(container.textContent).toBe("Ready fixture");
  } finally {
    await act(complete.bind(undefined, root.unmount.bind(root)));
  }
}

test(
  "the story ready check rejects an unresolved read with an empty fallback",
  verifyPending,
);

export const finish = (state: { done: boolean }) => {
  state.done = true;
};

// A folder that decides access shows nothing while its read is pending: no placeholder marks it.
export async function verifyTracked() {
  const source = new Subject<string>();

  const decision = queries.fetchQuery({
    queryFn: firstValueFrom.bind(undefined, source),
    queryKey: ["storybook", "access"],
    retry: false,
  });

  const state = { done: false };

  expect(verifyReady.bind(undefined, document.createElement("div"))).toThrow(
    "pending reads",
  );

  const checked = ready({
    canvasElement: document.createElement("div"),
  }).then(finish.bind(undefined, state));

  await delay(100);
  expect(state.done).toBe(false);
  source.next("Decided");
  await decision;
  await checked;
  expect(state.done).toBe(true);
}

test(
  "the story ready check waits for the framework's tracked reads while nothing shows",
  verifyTracked,
);

export const read = async () =>
  (await fetch("http://localhost:5180/api/missing")).text();

export const settle = async (request: Promise<string>) => {
  await request;
};

export async function verifyUnhandled() {
  const server = setupServer();
  server.listen({ onUnhandledFrame: refuse });
  observe();

  try {
    const request = read();
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(
      complete.bind(
        undefined,
        root.render.bind(
          root,
          createElement(
            ErrorBoundary,
            { fallback: createElement("p", null, "Read failed") },
            createElement(
              Suspense,
              { fallback: null },
              createElement(Read, { request }),
            ),
          ),
        ),
      ),
    );

    try {
      await act(settle.bind(undefined, request));
      await ready({ canvasElement: container });
      expect(verify).toThrow(/not be called/);
    } finally {
      await act(complete.bind(undefined, root.unmount.bind(root)));
    }
  } finally {
    server.close();
  }
}

test(
  "the story error check rejects a read without an MSW handler",
  verifyUnhandled,
);

export async function verifySettings() {
  await verifyRouter();

  const { synchronize } = await import("#framework/storybook/session.ts");
  const { key, store } = await import("#framework/runtime/session");
  const previous = store.getState();
  const dispatch = vi.spyOn(store, "dispatch");

  try {
    for (const skin of ["default", "saas", "atelier"]) {
      await synchronize({ globals: { locale: "pt-BR", mode: "dark", skin } });
      expect(
        (store.getState() as unknown as Record<string, unknown>)[
          "settings/i18n/locale"
        ],
      ).toBe("pt-BR");
      expect(
        (store.getState() as unknown as Record<string, unknown>)[
          "settings/style/mode"
        ],
      ).toBe("dark");
      expect(
        (store.getState() as unknown as Record<string, unknown>)[
          "settings/style/skin"
        ],
      ).toBe(skin);
    }

    await synchronize({ globals: { locale: "en-US", mode: "light" } });
    expect(
      (store.getState() as unknown as Record<string, unknown>)[
        "settings/i18n/locale"
      ],
    ).toBe("en-US");
    expect(
      (store.getState() as unknown as Record<string, unknown>)[
        "settings/style/skin"
      ],
    ).toBe("atelier");
    expect(
      (store.getState() as unknown as Record<string, unknown>)[
        "settings/style/mode"
      ],
    ).toBe("light");
    await synchronize({ globals: { skin: "default" } });
    expect(
      (store.getState() as unknown as Record<string, unknown>)[
        "settings/i18n/locale"
      ],
    ).toBe("en-US");
    expect(
      (store.getState() as unknown as Record<string, unknown>)[
        "settings/style/skin"
      ],
    ).toBe("default");
    expect(
      (store.getState() as unknown as Record<string, unknown>)[
        "settings/style/mode"
      ],
    ).toBe("light");
    dispatch.mockClear();
    await synchronize({ globals: { locale: "", mode: null, skin: 12 } });
    expect(dispatch).not.toHaveBeenCalled();
  } finally {
    dispatch.mockRestore();
    store.dispatch({ key, payload: previous, type: "persist/REHYDRATE" });
  }
}

export async function verifyFlushing() {
  const warning = vi.spyOn(console, "warn");

  try {
    await verifyRouter();
    expect(warning).not.toHaveBeenCalled();
  } finally {
    warning.mockRestore();
  }
}

test(
  "the story router honors flushSync navigation without warnings",
  verifyFlushing,
);

test(
  "the toolbars write valid language and skin values independently",
  verifySettings,
);

export const advance = (navigate: ReturnType<typeof useNavigate>) =>
  navigate("/next", { flushSync: true });

export const Navigate = () => {
  const navigate = useNavigate();

  return createElement(
    "button",
    { onClick: advance.bind(undefined, navigate) },
    "Next",
  );
};

export const verifyRouter = async () => {
  const shown = render(
    createElement(WithRoutes, {
      initialEntries: ["/"],
      routes: [
        { element: createElement(Navigate), path: "/" },
        { element: createElement("p", null, "Next page"), path: "/next" },
      ],
    }),
  );

  try {
    fireEvent.click(shown.getByRole("button", { name: "Next" }));
    expect(await shown.findByText("Next page")).toBeDefined();
    shown.rerender(
      createElement(WithRoutes, {
        initialEntries: ["/"],
        routes: [
          { element: createElement("p", null, "Replacement"), path: "/" },
        ],
      }),
    );
    expect(shown.getByText("Next page")).toBeDefined();
    expect(shown.queryByText("Replacement")).toBeNull();
  } finally {
    cleanup();
  }
};

export async function verifyContext() {
  const value = createContext(0);
  const context = new RouterContextProvider();
  context.set(value, 7);

  const router = createAt(
    ["/"],
    [
      {
        Component: Show,
        loader: ({ context }) => context.get(value),
        path: "/",
      },
    ],
    { getContext: () => context },
  );

  try {
    await act(wait.bind(undefined, router));
    expect(router.state.loaderData["0"]).toBe(7);
  } finally {
    router.dispose();
  }
}

test(
  "the story router forwards loader dependencies through Router context",
  verifyContext,
);
