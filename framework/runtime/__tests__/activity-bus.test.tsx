import { act, cleanup, render } from "@testing-library/react";
import { QueryClient } from "@tanstack/query-core";

import {
  clearActivity,
  emitActivity,
  handleMutationEvent,
  handleQueryEvent,
  matchesActivity,
  registerActivityListener,
} from "#framework/runtime/activity-bus";
import { Activity } from "#framework/runtime/activity-view.tsx";
import type { ActivityEvent, ActivitySnapshot } from "#framework/runtime/types";

export const reset = () => {
  cleanup();
  clearActivity();
};

afterEach(reset);

test("cache activity uses write metadata and forwards numeric status codes", async () => {
  const client = new QueryClient();
  const events: ActivityEvent[] = [];
  const stop = registerActivityListener("components/root", (event) => events.push(event));
  const stopMutations = client.getMutationCache().subscribe(handleMutationEvent);
  const stopQueries = client.getQueryCache().subscribe(handleQueryEvent);

  try {
    await client.getMutationCache().build(client, {
      meta: { frameworkFolder: "components/app", frameworkSource: "services/orders.save" },
      mutationFn: async () => ({ statusCode: 201 }),
    }).execute(undefined);
    await client.fetchQuery({
      queryFn: async () => { throw Object.assign(new Error("private"), { statusCode: 404 }); },
      queryKey: ["framework", "read", "components/app"],
      retry: false,
    }).catch(() => undefined);

    expect(events.find((event) => event.kind === "write" && event.status === "settled"))
      .toMatchObject({ folder: "components/app", service: "services/orders.save", statusCode: 201 });
    expect(events.find((event) => event.kind === "read" && event.status === "failed"))
      .toMatchObject({ statusCode: 404 });
  } finally {
    stop();
    stopMutations();
    stopQueries();
    client.clear();
  }
});

test("matchesActivity supports declarative matchers, wildcards, folder scoping, and predicate functions", () => {
  const productWrite: ActivityEvent = {
    at: 1,
    attempt: 2,
    folder: "components/app/routes/products/components/product-row",
    id: "w-1",
    kind: "write",
    live: false,
    path: "/products/1",
    service: "products.stock",
    status: "pending",
    text: "PATCH /products/1",
  };

  const liveStream: ActivityEvent = {
    at: 2,
    folder: "components/app/routes/observatory/components/trams",
    id: "s-1",
    kind: "read",
    live: true,
    service: "trams.positions",
    status: "pending",
    text: "trams",
  };

  expect(
    matchesActivity(
      {
        folder: "components/app/routes/products/**",
        kind: ["read", "write"],
        live: false,
        path: "/products*",
        service: "products.*",
        status: "pending",
      },
      productWrite,
    ),
  ).toBe(true);

  expect(matchesActivity({ live: false }, liveStream)).toBe(false);
  expect(
    matchesActivity(
      (event) => (event.attempt ?? 1) > 1 && event.kind === "write",
      productWrite,
    ),
  ).toBe(true);
  expect(
    matchesActivity(undefined, productWrite, "components/app/routes/products"),
  ).toBe(true);
  expect(
    matchesActivity(undefined, productWrite, "components/app/routes/orders"),
  ).toBe(false);
  expect(matchesActivity(undefined, productWrite, "components/root")).toBe(
    true,
  );
});

test("registerActivityListener scopes events to its folder and optional filter", () => {
  const received: string[] = [];

  const stop = registerActivityListener(
    "components/app/routes/products",
    (event) => {
      received.push(event.id);
    },
    { kind: "write", live: false },
  );

  try {
    emitActivity({
      folder: "components/app/routes/products",
      id: "keep",
      kind: "write",
      status: "pending",
      text: "save",
    });
    emitActivity({
      folder: "components/app/routes/products",
      id: "wrong-kind",
      kind: "read",
      status: "pending",
      text: "read",
    });
    emitActivity({
      folder: "components/app/routes/orders",
      id: "wrong-folder",
      kind: "write",
      status: "pending",
      text: "order",
    });
    emitActivity({
      folder: "components/app/routes/products",
      id: "live-ignored",
      kind: "write",
      live: true,
      status: "pending",
      text: "live",
    });

    expect(received).toEqual(["keep"]);
  } finally {
    stop();
  }
});

test("Activity re-renders only on busy transitions when only='busy' and ignores non-matching activity", async () => {
  let renders = 0;

  const renderBadge = ({ busy, count }: ActivitySnapshot) => {
    renders += 1;

    return <output>{busy ? `busy:${count}` : "idle"}</output>;
  };

  const view = render(
    <Activity only="busy" where={{ live: false }}>
      {renderBadge}
    </Activity>,
  );

  expect(view.getByRole("status").textContent).toBe("idle");
  expect(renders).toBe(1);

  await act(async () => {
    emitActivity({
      id: "live-1",
      kind: "read",
      live: true,
      status: "pending",
      text: "trams",
    });
  });

  expect(view.getByRole("status").textContent).toBe("idle");
  expect(renders).toBe(1);

  await act(async () => {
    emitActivity({
      id: "req-1",
      kind: "request",
      status: "pending",
      text: "GET /products",
    });
  });

  expect(view.getByRole("status").textContent).toBe("busy:1");
  expect(renders).toBe(2);

  await act(async () => {
    emitActivity({
      id: "req-2",
      kind: "request",
      status: "pending",
      text: "GET /orders",
    });
  });

  expect(renders).toBe(2);

  await act(async () => {
    emitActivity({
      id: "req-1",
      kind: "request",
      status: "settled",
      text: "GET /products → 200",
    });
  });

  expect(view.getByRole("status").textContent).toBe("busy:1");
  expect(renders).toBe(2);

  await act(async () => {
    emitActivity({
      id: "req-2",
      kind: "request",
      status: "settled",
      text: "GET /orders → 200",
    });
  });

  expect(view.getByRole("status").textContent).toBe("idle");
  expect(renders).toBe(3);
});

test("Activity tracks exact count with custom predicate filters when only='count'", async () => {
  const predicate = (event: ActivityEvent) => event.kind === "write";

  const view = render(
    <Activity only="count" where={predicate}>
      {({ count }) => <output>{count}</output>}
    </Activity>,
  );

  expect(view.getByRole("status").textContent).toBe("0");

  await act(async () => {
    emitActivity({
      id: "w-1",
      kind: "write",
      status: "pending",
      text: "PATCH /products/1",
    });
    emitActivity({
      id: "w-2",
      kind: "write",
      status: "retrying",
      text: "PATCH /products/2",
    });
  });

  expect(view.getByRole("status").textContent).toBe("2");

  await act(async () => {
    emitActivity({
      id: "w-1",
      kind: "write",
      status: "settled",
      text: "PATCH /products/1 → 200",
    });
  });

  expect(view.getByRole("status").textContent).toBe("1");
});

test("Activity delay suppresses short flashes and clears immediately on settle", async () => {
  vi.useFakeTimers();

  try {
    let renders = 0;

    const renderBadge = ({ busy }: ActivitySnapshot) => {
      renders += 1;

      return <output>{busy ? "busy" : "idle"}</output>;
    };

    const view = render(
      <Activity delay={150} only="busy" where={{ live: false }}>
        {renderBadge}
      </Activity>,
    );

    expect(view.getByRole("status").textContent).toBe("idle");
    expect(renders).toBe(1);

    await act(async () => {
      emitActivity({
        id: "fast-1",
        kind: "request",
        status: "pending",
        text: "GET /fast",
      });
      vi.advanceTimersByTime(80);
      emitActivity({
        id: "fast-1",
        kind: "request",
        status: "settled",
        text: "GET /fast → 200",
      });
      vi.advanceTimersByTime(200);
    });

    expect(view.getByRole("status").textContent).toBe("idle");
    expect(renders).toBe(1);

    await act(async () => {
      emitActivity({
        id: "slow-1",
        kind: "request",
        status: "pending",
        text: "GET /slow",
      });
    });

    expect(view.getByRole("status").textContent).toBe("idle");

    await act(async () => {
      vi.advanceTimersByTime(150);
    });

    expect(view.getByRole("status").textContent).toBe("busy");
    expect(renders).toBe(2);

    await act(async () => {
      emitActivity({
        id: "slow-1",
        kind: "request",
        status: "settled",
        text: "GET /slow → 200",
      });
    });

    expect(view.getByRole("status").textContent).toBe("idle");
    expect(renders).toBe(3);
  } finally {
    vi.useRealTimers();
  }
});
