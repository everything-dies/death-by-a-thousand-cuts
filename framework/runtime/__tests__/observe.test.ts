import { QueryObserver } from "@tanstack/react-query";
import { waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { observe } from "#framework/runtime/observe";
import { queries } from "#framework/runtime/queries";

export const expectCount = (read: ReturnType<typeof vi.fn>, count: number) =>
  expect(read).toHaveBeenCalledTimes(count);

export async function verifyNotifications() {
  const queryKey = ["framework", "read", "flow"];
  const receive = vi.fn<(event: { data: unknown; type: string }) => void>();
  queries.setQueryData(queryKey, "current");
  const observer = new QueryObserver(queries, { enabled: false, queryKey });
  const subscription = observe(observer).subscribe(receive);

  try {
    queries.setQueryData(queryKey, "current");
    queries.setQueryData(queryKey, "changed");
    queries.setQueryData(queryKey, "changed");
    await waitFor(expectCount.bind(undefined, receive, 2));
    expect(receive.mock.calls).toEqual([
      [{ data: "current", type: "read" }],
      [{ data: "changed", type: "read" }],
    ]);
  } finally {
    subscription.unsubscribe();
    queries.removeQueries({ queryKey });
  }
}

test("a flow receives each distinct read value once", verifyNotifications);

export const select = (data: string) => data.toUpperCase();

export async function verifySelection() {
  const queryKey = ["framework", "read", "selection"];
  const first = [...queryKey, { search: { page: "1" } }];
  const second = [...queryKey, { search: { page: "7" } }];
  const receive = vi.fn<(event: { data: unknown; type: string }) => void>();
  queries.setQueryData(first, "first");
  queries.setQueryData(second, "second");

  const observer = new QueryObserver<string>(queries, {
    enabled: false,
    queryKey: second,
    select,
  });

  const subscription = observe(observer).subscribe(receive);

  try {
    observer.setOptions({ enabled: false, queryKey: first, select });
    await waitFor(expectCount.bind(undefined, receive, 2));
    queries.setQueryData(second, "former");
    queries.setQueryData(first, "current");
    await waitFor(expectCount.bind(undefined, receive, 3));
    expect(receive.mock.calls).toEqual([
      [{ data: "SECOND", type: "read" }],
      [{ data: "FIRST", type: "read" }],
      [{ data: "CURRENT", type: "read" }],
    ]);
    queries.setQueryData(first, "queued former");
    observer.setOptions({ enabled: false, queryKey: second, select });
    await waitFor(expectCount.bind(undefined, receive, 4));
    expect(receive.mock.calls.at(-1)).toEqual([
      { data: "FORMER", type: "read" },
    ]);
    expect(receive).not.toHaveBeenCalledWith({
      data: "QUEUED FORMER",
      type: "read",
    });
    subscription.unsubscribe();
    queries.setQueryData(first, "unmounted");
    queries.setQueryData(second, "unmounted");
    expect(receive).toHaveBeenCalledTimes(4);
    expect(observer.getCurrentQuery().getObserversCount()).toBe(0);
  } finally {
    subscription.unsubscribe();
    queries.removeQueries({ queryKey });
  }
}

test(
  "an observer selects its exact address and releases its subscription",
  verifySelection,
);
