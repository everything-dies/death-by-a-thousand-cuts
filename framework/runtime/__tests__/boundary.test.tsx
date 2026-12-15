import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { ErrorBoundary, useErrorBoundary } from "react-error-boundary";
import type { ErrorBoundaryProps, FallbackProps } from "react-error-boundary";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, test, vi } from "vitest";

import Catch, { Located } from "#framework/runtime/boundary.tsx";

export const fail = () => {
  throw new Error("Folder failed");
};

export const recover = () => <p>Folder recovered</p>;

export const consume = () => <p>Unchanged consumer</p>;

export const ignore = () => undefined;

export const rewind = (router: ReturnType<typeof createMemoryRouter>) =>
  router.navigate(-1);

export async function verifyNavigation(address: string) {
  const Folder = vi.fn<typeof recover>(fail);
  const Consumer = vi.fn<typeof consume>(consume);
  const reset = vi.fn<() => void>();

  const router = createMemoryRouter(
    [
      {
        element: (
          <main>
            <Catch fallback={<p>Folder unavailable</p>} onReset={reset}>
              <Folder />
            </Catch>
            <Catch fallback={<p>Consumer unavailable</p>}>
              <Consumer />
            </Catch>
          </main>
        ),
        path: "*",
      },
    ],
    { initialEntries: ["/first"] },
  );

  const shown = await act(
    render.bind(undefined, <RouterProvider router={router} />, {
      onCaughtError: ignore,
    }),
  );

  try {
    expect(shown.getByText("Folder unavailable")).toBeDefined();
    const consumer = shown.getByText("Unchanged consumer");
    const before = Consumer.mock.calls.length;
    expect(before).toBeGreaterThan(0);
    expect(reset).not.toHaveBeenCalled();
    Folder.mockImplementation(recover);
    await act(router.navigate.bind(router, address));
    expect(shown.getByText("Folder recovered")).toBeDefined();
    expect(shown.queryByText("Folder unavailable")).toBeNull();
    expect(shown.getByText("Unchanged consumer")).toBe(consumer);
    expect(Consumer).toHaveBeenCalledTimes(before);
    expect(reset).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ reason: "keys" }),
    );
  } finally {
    shown.unmount();
    router.dispose();
  }
}

afterEach(cleanup);

test.each(["/second", "/first?next=1", "/first#next", "/first"])(
  "navigation to %s resets a failed folder without rendering a healthy consumer",
  verifyNavigation,
);

export async function verifyHealthy() {
  const renders = vi.spyOn(ErrorBoundary.prototype, "render");
  const Consumer = vi.fn<typeof consume>(consume);

  const router = createMemoryRouter(
    [
      {
        element: (
          <Catch fallback={<p>Consumer unavailable</p>}>
            <Consumer />
          </Catch>
        ),
        path: "*",
      },
    ],
    { initialEntries: ["/first"] },
  );

  const shown = render(<RouterProvider router={router} />);

  try {
    const consumer = shown.getByText("Unchanged consumer");
    renders.mockClear();
    Consumer.mockClear();

    for (const navigate of [
      router.navigate.bind(router, "/first"),
      router.navigate.bind(router, "/second"),
      rewind.bind(undefined, router),
    ]) {
      await act(navigate);
      expect(shown.getByText("Unchanged consumer")).toBe(consumer);
      expect(renders).not.toHaveBeenCalled();
      expect(Consumer).not.toHaveBeenCalled();
    }
  } finally {
    shown.unmount();
    router.dispose();
    renders.mockRestore();
  }
}

test(
  "a healthy boundary never renders across three navigations",
  verifyHealthy,
);

export const Trigger = () => {
  const { showBoundary } = useErrorBoundary();

  return (
    <button
      type="button"
      onClick={showBoundary.bind(undefined, new Error("Folder failed"))}
    >
      Fail
    </button>
  );
};

export const renderRecovery = ({ resetErrorBoundary }: FallbackProps) => (
  <button onClick={resetErrorBoundary} type="button">
    Retry
  </button>
);

export async function verifyLaterFailure() {
  const caught = vi.fn<NonNullable<ErrorBoundaryProps["onError"]>>();
  const reset = vi.fn<NonNullable<ErrorBoundaryProps["onReset"]>>();

  const router = createMemoryRouter([
    {
      element: (
        <Catch fallbackRender={renderRecovery} onError={caught} onReset={reset}>
          <Trigger />
        </Catch>
      ),
      path: "*",
    },
  ]);

  const shown = render(<RouterProvider router={router} />, {
    onCaughtError: ignore,
  });

  try {
    await act(router.navigate.bind(router, "/second"));
    fireEvent.click(shown.getByText("Fail"));
    expect(shown.getByText("Retry")).toBeDefined();
    expect(caught).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: "Folder failed" }),
      expect.objectContaining({ componentStack: expect.any(String) }),
    );
    expect(reset).not.toHaveBeenCalled();

    await act(router.navigate.bind(router, "/third"));
    expect(shown.getByText("Fail")).toBeDefined();
    expect(reset).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ reason: "keys" }),
    );

    fireEvent.click(shown.getByText("Fail"));
    fireEvent.click(shown.getByText("Retry"));
    expect(shown.getByText("Fail")).toBeDefined();
    expect(reset).toHaveBeenLastCalledWith(
      expect.objectContaining({ reason: "imperative-api" }),
    );

    const renders = vi.spyOn(ErrorBoundary.prototype, "render");

    try {
      await act(router.navigate.bind(router, "/fourth"));
      expect(renders).not.toHaveBeenCalled();
    } finally {
      renders.mockRestore();
    }
  } finally {
    shown.unmount();
    router.dispose();
  }
}

test(
  "later failures reset through navigation and the imperative API",
  verifyLaterFailure,
);

export async function verifyRepeatedFailure() {
  const Folder = vi.fn<typeof recover>(fail);
  const reset = vi.fn<NonNullable<ErrorBoundaryProps["onReset"]>>();

  const router = createMemoryRouter([
    {
      element: (
        <Catch fallback={<p>Folder unavailable</p>} onReset={reset}>
          <Folder />
        </Catch>
      ),
      path: "*",
    },
  ]);

  const shown = render(<RouterProvider router={router} />, {
    onCaughtError: ignore,
  });

  try {
    await act(router.navigate.bind(router, "/second"));
    expect(shown.getByText("Folder unavailable")).toBeDefined();
    expect(reset).toHaveBeenCalledTimes(1);
    Folder.mockImplementation(recover);
    await act(rewind.bind(undefined, router));
    expect(shown.getByText("Folder recovered")).toBeDefined();
    expect(reset).toHaveBeenCalledTimes(2);
  } finally {
    shown.unmount();
    router.dispose();
  }
}

test("a failed retry waits for another navigation", verifyRepeatedFailure);

export function verifyIsolated() {
  const reset = vi.fn<NonNullable<ErrorBoundaryProps["onReset"]>>();

  const shown = render(
    <Catch fallbackRender={renderRecovery} onReset={reset}>
      <Trigger />
    </Catch>,
    { onCaughtError: ignore },
  );

  fireEvent.click(shown.getByText("Fail"));
  fireEvent.click(shown.getByText("Retry"));
  expect(shown.getByText("Fail")).toBeDefined();
  expect(reset).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ reason: "imperative-api" }),
  );
}

test("an isolated boundary keeps imperative recovery", verifyIsolated);

export async function verifySubscription() {
  const router = createMemoryRouter([{ path: "*" }]);
  const subscribe = vi.spyOn(router, "subscribe");
  const reset = vi.fn<NonNullable<ErrorBoundaryProps["onReset"]>>();

  const shown = render(
    <Located router={router} fallbackRender={renderRecovery}>
      <Trigger />
    </Located>,
    { onCaughtError: ignore },
  );

  try {
    expect(subscribe).not.toHaveBeenCalled();
    fireEvent.click(shown.getByText("Fail"));
    expect(subscribe).toHaveBeenCalledTimes(1);

    shown.rerender(
      <Located router={router} fallbackRender={renderRecovery} onReset={reset}>
        <Trigger />
      </Located>,
    );
    expect(subscribe).toHaveBeenCalledTimes(1);
    await act(router.navigate.bind(router, "/second"));
    expect(shown.getByText("Fail")).toBeDefined();
    expect(reset).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ reason: "keys" }),
    );

    await act(router.navigate.bind(router, "/third"));
    expect(subscribe).toHaveBeenCalledTimes(1);
  } finally {
    shown.unmount();
    subscribe.mockRestore();
    router.dispose();
  }
}

test(
  "only a failed boundary owns one stable router subscription",
  verifySubscription,
);
