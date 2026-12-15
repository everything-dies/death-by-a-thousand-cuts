import { act, renderHook } from "@testing-library/react";
import type { TransitionStartFunction } from "react";
import { firstValueFrom, Subject } from "rxjs";

import {
  failures as events,
  toasts as failures,
  mark,
} from "#framework/runtime/errors";
import type { Failure } from "#framework/runtime/errors";
import {
  start,
  useHandler,
  usePendingHandler,
} from "#framework/runtime/handlers";
import { queries } from "#framework/runtime/queries";
import { useWrite } from "#framework/runtime/writes";

export const useProbe = (operation: () => Promise<void>, charted = false) => {
  const [addOne, adding] = useHandler(operation, charted);
  const [removeOne, removing] = useHandler(operation, charted);

  return {
    handlers: { addOne, removeOne },
    pending: { addOne: adding, removeOne: removing },
  };
};

export async function checkPending() {
  const writing = new Subject<void>();

  const operation = vi
    .fn<() => Promise<void>>()
    .mockReturnValue(firstValueFrom(writing));

  const { result } = renderHook(useProbe.bind(undefined, operation, false));
  expect(result.current.pending).toEqual({ addOne: false, removeOne: false });
  void act(result.current.handlers.addOne);
  expect(result.current.pending).toEqual({ addOne: true, removeOne: false });
  await act(complete.bind(undefined, writing));
  expect(result.current.pending).toEqual({ addOne: false, removeOne: false });
  expect(operation).toHaveBeenCalledOnce();
}

export async function checkFailure() {
  const writing = new Subject<void>();

  const operation = vi
    .fn<() => Promise<void>>()
    .mockReturnValue(firstValueFrom(writing));

  const { result } = renderHook(useProbe.bind(undefined, operation, false));
  void act(result.current.handlers.removeOne);
  expect(result.current.pending.removeOne).toBe(true);
  await act(refuse.bind(undefined, writing));
  expect(result.current.pending.removeOne).toBe(false);
  expect(failures.visibleToasts).toHaveLength(1);
  failures.clear();
}

export async function checkFlow() {
  failures.clear();
  const operation = vi.fn<() => string>().mockReturnValue("sent");

  const { result } = renderHook(() =>
    useHandler(operation, true, false, "components/flow"),
  );

  expect(result.current[1]).toBe(false);
  expect(result.current[0]()).toBe("sent");
  expect(operation).toHaveBeenCalledOnce();

  const listener = vi.fn<(event: Failure) => void>();
  events.addEventListener("failure", listener);

  try {
    const syncProblem = new Error("Charted sync throw");

    const syncFail = vi.fn<() => void>(() => {
      throw syncProblem;
    });

    const asyncProblem = new Error("Charted async reject");

    const asyncFail = vi
      .fn<() => Promise<void>>()
      .mockRejectedValue(asyncProblem);

    const first = renderHook(() =>
      useHandler(syncFail, true, false, "components/flow", "syncFail"),
    );

    await first.result.current[0]();

    const second = renderHook(() =>
      useHandler(asyncFail, true, true, "components/flow", "asyncFail"),
    );

    await second.result.current[0]();

    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener.mock.calls[0]?.[0].detail).toMatchObject({
      error: syncProblem,
      folder: "components/flow",
      handled: true,
      inline: false,
      source: "handlers.syncFail",
      surface: "handler",
    });
    expect(listener.mock.calls[1]?.[0].detail).toMatchObject({
      error: asyncProblem,
      folder: "components/flow",
      handled: true,
      inline: true,
      source: "handlers.asyncFail",
      surface: "handler",
    });
    expect(failures.visibleToasts).toHaveLength(1);
    first.unmount();
    second.unmount();
  } finally {
    events.removeEventListener("failure", listener);
    failures.clear();
  }
}

test(
  "a transition exposes pending by handler name until its promise settles",
  checkPending,
);

test("a failed handler completes its transition in place", checkFailure);

test("a flow retains its own operation and state flags", checkFlow);

export const complete = (writing: Subject<void>) => {
  writing.next();

  return Promise.resolve();
};

export const refuse = (writing: Subject<void>) => {
  writing.error(new Error("Refused"));

  return Promise.resolve();
};

export function checkSynchronous() {
  const transition = vi.fn<TransitionStartFunction>();
  const handler = vi.fn<(value: number) => number>().mockReturnValue(7);
  expect(start(transition, handler, 3)).toBe(7);
  expect(handler).toHaveBeenCalledExactlyOnceWith(3);
  expect(transition).not.toHaveBeenCalled();
}

export function checkOrder() {
  const transition = vi.fn<TransitionStartFunction>();
  const handler = vi.fn<() => Promise<void>>().mockResolvedValue();
  void start(transition, handler);
  expect(handler).toHaveBeenCalledOnce();
  expect(transition).toHaveBeenCalledOnce();
  expect(handler.mock.invocationCallOrder[0]).toBeLessThan(
    transition.mock.invocationCallOrder[0] ?? 0,
  );
}

test(
  "a synchronous handler runs directly and preserves its result",
  checkSynchronous,
);

test(
  "a promise handler starts before its returned promise enters a transition",
  checkOrder,
);

export const useInline = (operation: () => Promise<void>, inline: boolean) => {
  const write = useWrite(
    operation,
    { reads: [] },
    [],
    inline,
    "components/inline-write",
    "services/products.setStock",
  );

  return useHandler(write, false, inline, "components/inline-write", "save");
};

export async function checkInline(inline: boolean) {
  failures.clear();
  const problem = new Error("Refused once");
  const operation = vi.fn<() => Promise<void>>().mockRejectedValue(problem);
  const listener = vi.fn<(event: Failure) => void>();
  events.addEventListener("failure", listener);
  const { result, unmount } = renderHook(() => useInline(operation, inline));
  await act(result.current[0]);
  expect(result.current[1]).toBe(false);
  expect(result.current[2]).toBe(problem);
  expect(listener).toHaveBeenCalledTimes(1);
  expect(listener.mock.calls[0]?.[0].detail).toMatchObject({
    folder: "components/inline-write",
    source: "services/products.setStock",
    surface: "write",
  });
  expect(failures.visibleToasts).toHaveLength(inline ? 0 : 1);
  operation.mockResolvedValue();
  await act(result.current[0]);
  expect(result.current[2]).toBeNull();
  unmount();
  events.removeEventListener("failure", listener);
  failures.clear();
  queries.clear();
}

test.each([true, false])(
  "a write reports once and inline=%s controls the toast",
  checkInline,
);

export async function checkLocalFailure(synchronous: boolean) {
  failures.clear();
  const problem = new Error("Local refusal");
  const listener = vi.fn<(event: Failure) => void>();
  events.addEventListener("failure", listener);

  if (!synchronous) mark("read", problem);

  const operation = vi.fn<() => Promise<void>>();

  if (synchronous)
    operation.mockImplementation(() => {
      throw problem;
    });
  else operation.mockRejectedValue(problem);

  const { result, unmount } = renderHook(() =>
    useHandler(operation, false, true),
  );

  await act(result.current[0]);
  expect(result.current[2]).toBe(problem);
  expect(result.current[1]).toBe(false);
  expect(failures.visibleToasts).toHaveLength(0);
  expect(listener).toHaveBeenCalledTimes(1);
  expect(listener.mock.calls[0]?.[0].detail.surface).toBe(
    synchronous ? "handler" : "read",
  );
  unmount();
  events.removeEventListener("failure", listener);
  queries.clear();
}

test.each([true, false])(
  "an inline handler captures synchronous=%s failure without a toast",
  checkLocalFailure,
);

export const usePrimitive = (
  operation: () => Promise<void>,
  write: boolean,
  inline: boolean,
) => {
  const mutation = useWrite(operation, { reads: [] }, [], inline);

  return useHandler(write ? mutation : operation, false, inline);
};

export async function checkPrimitive(write: boolean, inline: boolean) {
  failures.clear();

  const operation = vi
    .fn<() => Promise<void>>()
    .mockRejectedValue("Plain refusal");

  const listener = vi.fn<() => void>();
  events.addEventListener("failure", listener);

  const { result, unmount } = renderHook(() =>
    usePrimitive(operation, write, inline),
  );

  await act(result.current[0]);
  expect(result.current[2]).toBeInstanceOf(Error);
  expect(result.current[2]?.message).toBe("Plain refusal");
  expect(result.current[2]?.cause).toBe("Plain refusal");
  expect(listener).toHaveBeenCalledTimes(1);
  expect(failures.visibleToasts).toHaveLength(inline ? 0 : 1);
  unmount();
  events.removeEventListener("failure", listener);
  failures.clear();
  queries.clear();
}

test.each([
  [true, true],
  [true, false],
  [false, true],
  [false, false],
])(
  "a non-Error failure uses one pipeline with write=%s and inline=%s",
  checkPrimitive,
);

export async function checkFrozen(inline: boolean) {
  failures.clear();
  const problem = Object.freeze(new Error("Frozen refusal"));
  const operation = vi.fn<() => Promise<void>>().mockRejectedValue(problem);
  const listener = vi.fn<(event: Failure) => void>();
  events.addEventListener("failure", listener);

  const { result, unmount } = renderHook(() =>
    useHandler(operation, false, inline),
  );

  await act(result.current[0]);
  expect(result.current[2]).toBe(problem);
  expect(listener).toHaveBeenCalledTimes(1);
  expect(failures.visibleToasts).toHaveLength(inline ? 0 : 1);
  unmount();
  events.removeEventListener("failure", listener);
  failures.clear();
  queries.clear();
}

test.each([true, false])(
  "a frozen handler failure reports once with inline=%s",
  checkFrozen,
);

export async function checkResponse() {
  const problem = {
    data: "Conflict data",
    internal: false,
    status: 409,
    statusText: "Conflict",
  };

  const operation = vi.fn<() => Promise<void>>().mockRejectedValue(problem);
  const listener = vi.fn<(event: Failure) => void>();
  events.addEventListener("failure", listener);

  const { result, unmount } = renderHook(() =>
    useHandler(operation, false, true),
  );

  await act(result.current[0]);
  expect(result.current[2]?.cause).toBe(problem);
  expect(listener).toHaveBeenCalledTimes(1);
  expect(listener.mock.calls[0]?.[0].detail).toMatchObject({
    data: "Conflict data",
    inline: true,
    status: 409,
    statusText: "Conflict",
  });
  expect(failures.visibleToasts).toHaveLength(0);
  unmount();
  events.removeEventListener("failure", listener);
  queries.clear();
}

test(
  "normalization retains route response details in the existing pipeline",
  checkResponse,
);

export async function checkPendingOnlyHandler() {
  failures.clear();
  const writing = new Subject<void>();

  const operation = vi
    .fn<() => Promise<void>>()
    .mockReturnValue(firstValueFrom(writing));

  const listener = vi.fn<(event: Failure) => void>();
  events.addEventListener("failure", listener);

  try {
    const { result, unmount } = renderHook(() =>
      usePendingHandler(operation, "components/export", "download"),
    );

    expect(result.current[1]).toBe(false);
    void act(result.current[0]);
    expect(result.current[1]).toBe(true);
    await act(refuse.bind(undefined, writing));
    expect(result.current[1]).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0]?.[0].detail).toMatchObject({
      folder: "components/export",
      handled: true,
      inline: false,
      source: "handlers.download",
      surface: "handler",
    });
    expect(failures.visibleToasts).toHaveLength(1);
    unmount();
  } finally {
    events.removeEventListener("failure", listener);
    failures.clear();
  }
}

test(
  "a pending-only handler tracks transitions and reports failures without a mutation hook",
  checkPendingOnlyHandler,
);
