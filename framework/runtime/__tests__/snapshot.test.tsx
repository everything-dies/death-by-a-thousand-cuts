import { act, render } from "@testing-library/react";
import { createMemoryRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import { expect, test, vi } from "vitest";

import { failures, toasts } from "#framework/runtime/errors";
import type { Failure } from "#framework/runtime/errors";
import { read } from "#framework/runtime/loader";
import { read as prepare, queries } from "#framework/runtime/queries";
import { useFailure } from "#framework/runtime/route";
import {
  ignore,
  navigate,
  recover,
  sanitize,
  subscribe,
} from "#framework/runtime/snapshot";

export const Missing = () => {
  useFailure("components/missing");

  return <p>Missing route</p>;
};

export const refuse = () => {
  throw new Response(JSON.stringify({ message: "Not here" }), {
    headers: { "Content-Type": "application/json" },
    status: 404,
    statusText: "Not Found",
  });
};

export async function verifyResponse() {
  const receive = vi.fn<(event: Failure) => void>();
  const loader = vi.fn<() => never>(refuse);
  failures.addEventListener("failure", receive);

  const router = createMemoryRouter([
    {
      element: <p>Ready</p>,
      errorElement: <Missing />,
      id: "components/missing",
      loader,
      path: "*",
    },
  ]);

  const unsubscribe = subscribe(router, ignore);
  const shown = render(<RouterProvider router={router} />);

  try {
    await shown.findByText("Missing route");
    expect(loader).toHaveBeenCalledTimes(1);
    expect(receive).toHaveBeenCalledTimes(1);
    const detail = receive.mock.calls[0]?.[0].detail;
    expect(detail).toMatchObject({
      data: { message: "Not here" },
      error: { message: "404 Not Found" },
      folder: "components/missing",
      handled: true,
      status: 404,
      statusText: "Not Found",
      surface: "route",
    });
    recover(router, router.state);
    shown.rerender(<RouterProvider router={router} />);
    expect(receive).toHaveBeenCalledTimes(1);
    await router.navigate("/again");
    expect(loader).toHaveBeenCalledTimes(2);
    expect(receive).toHaveBeenCalledTimes(2);
  } finally {
    shown.unmount();
    unsubscribe();
    router.dispose();
    failures.removeEventListener("failure", receive);
  }
}

test(
  "one committed 404 publishes one event with its status and data",
  verifyResponse,
);

export async function verifyCriticalRead() {
  const receive = vi.fn<(event: Failure) => void>();
  const error = new Error("Critical read refused");
  const load = vi.fn<() => Promise<string>>().mockRejectedValue(error);
  const options = prepare(["framework", "read", "components/reading"], load);

  const router = createMemoryRouter([
    { element: <p>Ready</p>, path: "/" },
    {
      children: [
        {
          element: <p>Reading</p>,
          loader: (read<null | string>).bind(undefined, options, undefined),
          path: "/reading",
        },
      ],
      errorElement: <Missing />,
      id: "components/ancestor",
    },
  ]);

  failures.addEventListener("failure", receive);
  const unsubscribe = subscribe(router, ignore);
  const shown = render(<RouterProvider router={router} />);

  try {
    await act(router.navigate.bind(router, "/reading"));
    await shown.findByText("Missing route");
    expect(load).toHaveBeenCalledTimes(1);
    expect(receive).toHaveBeenCalledTimes(1);
    expect(receive.mock.calls[0]?.[0].detail).toMatchObject({
      error,
      folder: "components/reading",
      handled: true,
      surface: "read",
    });
    recover(router, router.state);
    shown.rerender(<RouterProvider router={router} />);
    expect(receive).toHaveBeenCalledTimes(1);
  } finally {
    shown.unmount();
    unsubscribe();
    router.dispose();
    failures.removeEventListener("failure", receive);
    queries.clear();
    toasts.clear();
  }
}

test(
  "a loader's failing read reports its surface and folder once through an ancestor boundary",
  verifyCriticalRead,
);

export async function verifyInitialResponse() {
  const receive = vi.fn<(event: Failure) => void>();

  const router = createMemoryRouter([
    { element: <p>Ready</p>, path: "/" },
    {
      errorElement: <Missing />,
      id: "components/missing",
      loader: refuse,
      path: "/missing",
    },
  ]);

  await router.navigate("/missing");
  failures.addEventListener("failure", receive);

  const shown = render(<RouterProvider router={router} />);

  try {
    await shown.findByText("Missing route");
    shown.rerender(<RouterProvider router={router} />);
    expect(receive).not.toHaveBeenCalled();
    const unsubscribe = subscribe(router, ignore);
    expect(receive).toHaveBeenCalledTimes(1);
    unsubscribe();
    const resubscribe = subscribe(router, ignore);
    expect(receive).toHaveBeenCalledTimes(1);
    resubscribe();
  } finally {
    shown.unmount();
    router.dispose();
    failures.removeEventListener("failure", receive);
  }
}

test(
  "the subscription publishes an initial failure and render publishes nothing",
  verifyInitialResponse,
);

export type NavigationState = { next?: unknown };

export async function verifyNavigation() {
  const router = createMemoryRouter([{ path: "*" }]);
  const state: NavigationState = {};
  state.next = state;

  try {
    const clone = structuredClone(state);
    expect(clone.next).toBe(clone);
    await router.navigate("/selection?token=hidden&sort=name#selected", {
      state,
    });
    expect(navigate(router)).toEqual({
      router: {
        location: {
          hash: "#selected",
          key: router.state.location.key,
          pathname: "/selection",
          search: "?sort=name",
        },
        navigation: { location: null, state: "idle" },
      },
    });
    expect(JSON.stringify(navigate(router))).not.toContain("hidden");
  } finally {
    router.dispose();
  }
}

test(
  "a structured-cloneable cyclic route state cannot break the snapshot",
  verifyNavigation,
);

export type SnapshotState = { amount: bigint; next?: unknown; token: string };

export async function verifyBoundary() {
  const state: SnapshotState = {
    amount: 12n,
    token: "hidden",
  };

  state.next = state;

  const snapshot = await sanitize({
    first: state,
    second: state,
    values: [undefined, Symbol("hidden"), ignore, Number.NaN],
  });

  expect(snapshot).toEqual({
    first: { amount: "12n" },
    second: { amount: "12n" },
    values: [null, null, null, null],
  });
  expect(JSON.stringify(snapshot)).not.toContain("hidden");
}

test(
  "the snapshot boundary handles cycles, BigInt, and non-JSON values",
  verifyBoundary,
);
