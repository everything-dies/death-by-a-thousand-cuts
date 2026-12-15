import { QueryClientProvider, useSuspenseQuery } from "@tanstack/react-query";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { Suspense } from "react";
import { ErrorBoundary } from "react-error-boundary";
import { afterEach, expect, test, vi } from "vitest";

import {
  callbacks,
  failures,
  toasts as failuresQueue,
  report,
  toError,
} from "#framework/runtime/errors";
import type { Failure } from "#framework/runtime/errors";
import { queries } from "#framework/runtime/queries";

export const clear = () => {
  cleanup();
  failuresQueue.clear();
  queries.clear();
  load.mockReset();
};

export const fail = () => Promise.reject(new Error("Offline"));

export const expectFailure = (message: string) =>
  expect(failuresQueue.visibleToasts.some(has.bind(undefined, message))).toBe(
    true,
  );

export const has = (message: string, { content }: { content: Error }) =>
  content.message === message;

export const throwError = () => {
  throw new Error("Render failed");
};

export const Failing = throwError;

export async function verifyCallbacks() {
  render(
    <ErrorBoundary fallback={<p>Recovered</p>}>
      <Failing />
    </ErrorBoundary>,
    { onCaughtError: callbacks.onCaughtError },
  );
  expect(failuresQueue.visibleToasts).toHaveLength(0);
  callbacks.onUncaughtError("Uncaught");
  expectFailure("Uncaught");
  expect(toError("plain").message).toBe("plain");
  const thrown = { reason: "Route refused" };
  expect(toError(thrown).message).toBe("An object was thrown");
  expect(toError(thrown).cause).toBe(thrown);
  const error = new Error("same");
  expect(toError(error)).toBe(error);
}

export const load = vi.fn<() => Promise<string>>();

export function Read() {
  const { data } = useSuspenseQuery({
    queryFn: load,
    queryKey: ["error-routing"],
    retry: false,
  });

  return <p>{data}</p>;
}

export const show = async () =>
  render(
    <QueryClientProvider client={queries}>
      <ErrorBoundary fallback={<p>Read unavailable</p>}>
        <Suspense fallback={<p>Reading</p>}>
          <Read />
        </Suspense>
      </ErrorBoundary>
    </QueryClientProvider>,
    { onCaughtError: callbacks.onCaughtError },
  );

export const expectOnce = () =>
  expect(failuresQueue.visibleToasts).toHaveLength(1);

export async function verifyFirstRead() {
  const failure = new Error("Reviews unavailable.");
  const receive = vi.fn<(event: Failure) => void>();
  failures.addEventListener("failure", receive);

  try {
    load.mockRejectedValue(failure);
    const shown = await act(show);

    await shown.findByText("Read unavailable");
    expect(failuresQueue.visibleToasts).toHaveLength(0);
    expect(receive.mock.calls[0]?.[0].detail).toMatchObject({
      error: failure,
      inline: true,
    });
    expect(receive.mock.calls[0]?.[0].detail.error).toBe(failure);
  } finally {
    failures.removeEventListener("failure", receive);
  }
}

export async function verifyBackgroundRead() {
  const failure = new Error("Reviews unavailable.");
  load.mockResolvedValueOnce("Existing reviews").mockRejectedValue(failure);
  const shown = await act(show);

  await shown.findByText("Existing reviews");
  expect(failuresQueue.visibleToasts).toHaveLength(0);
  await act(
    queries.refetchQueries.bind(queries, {
      exact: true,
      queryKey: ["error-routing"],
    }),
  );
  await waitFor(expectOnce);
  expect(shown.queryByText("Read unavailable")).toBeNull();
  expect(shown.getByText("Existing reviews")).toBeDefined();
  expect(failuresQueue.visibleToasts[0]?.content).toBe(failure);
}

export async function verifyMutation() {
  const mutation = queries
    .getMutationCache()
    .build(queries, { mutationFn: fail });

  await expect(mutation.execute(undefined)).rejects.toThrow("Offline");
  expectOnce();
  expectFailure("Offline");
}

afterEach(clear);

test(
  "React callbacks keep caught errors inline and queue uncaught errors",
  verifyCallbacks,
);

test(
  "a failed first read reports once through its error layer",
  verifyFirstRead,
);

test(
  "a failed background read reports once and preserves its data",
  verifyBackgroundRead,
);

test("a failed mutation reports once without an error layer", verifyMutation);

export function verifyEmitter() {
  const receive = vi.fn<(event: Failure) => void>();
  const failure = new Error("One failure");
  failures.addEventListener("failure", receive);

  try {
    report(failure);
    callbacks.onCaughtError(failure, { componentStack: "Component" });
    expect(receive).toHaveBeenCalledTimes(1);
    const [event] = receive.mock.calls[0] ?? [];
    expect(event).toBeInstanceOf(CustomEvent);
    expect(event?.detail).toMatchObject({
      error: failure,
      handled: true,
      surface: "render",
    });
    expect(event?.detail.snapshot()).toEqual({});
    expect(Object.keys(failure)).toEqual([]);
    expect(toastsFor(failure)).toBe(true);
  } finally {
    failures.removeEventListener("failure", receive);
  }
}

export const toastsFor = (error: Error) =>
  failuresQueue.visibleToasts.some(hasError.bind(undefined, error));

export const hasError = (error: Error, { content }: { content: Error }) =>
  content === error;

test(
  "the platform emitter preserves identity and delivers each error once",
  verifyEmitter,
);

export function verifyEqualToasts() {
  const receive = vi.fn<(event: Failure) => void>();
  failures.addEventListener("failure", receive);

  try {
    report(new Error("The stock count was not saved."), { surface: "write" });
    report(new Error("The stock count was not saved."), { surface: "write" });
    expectOnce();
    expect(receive).toHaveBeenCalledTimes(2);
    report(new Error("The product was not deleted."), { surface: "write" });
    expect(failuresQueue.visibleToasts).toHaveLength(2);
    failuresQueue.clear();
    report(new Error("The stock count was not saved."), { surface: "write" });
    expectOnce();
    expect(receive).toHaveBeenCalledTimes(4);
  } finally {
    failures.removeEventListener("failure", receive);
  }
}

test(
  "P-005: equal visible toasts collapse while observers receive each failure",
  verifyEqualToasts,
);

export function verifyQueuedToasts() {
  report(new Error("Queued duplicate"));
  report(new Error("First"));
  report(new Error("Second"));
  report(new Error("Third"));
  report(new Error("Queued duplicate"));

  const second = failuresQueue.visibleToasts.find(
    has.bind(undefined, "Second"),
  );

  const third = failuresQueue.visibleToasts.find(has.bind(undefined, "Third"));

  if (!second || !third) throw new Error("Missing visible notifications.");

  failuresQueue.close(second.key);
  failuresQueue.close(third.key);
  expect(failuresQueue.visibleToasts).toHaveLength(2);
  expect(
    failuresQueue.visibleToasts.filter(has.bind(undefined, "Queued duplicate")),
  ).toHaveLength(1);
}

test(
  "P-005: equal queued notices collapse when they become visible",
  verifyQueuedToasts,
);
