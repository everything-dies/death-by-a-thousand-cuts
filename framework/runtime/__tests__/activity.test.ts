import { createMemoryRouter } from "react-router";
import { onTestFinished } from "vitest";

import {
  IDLE_DEADLINE,
  ignore,
  isBusy,
  subscribe,
  whenIdle,
} from "#framework/runtime/activity";
import { queries, read } from "#framework/runtime/queries";

export const prepare = () => vi.useFakeTimers();

export const restore = () => {
  queries.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
};

beforeEach(prepare);

afterEach(restore);

export const verifyWaiting = async (idle: Promise<void>) => {
  const settled = vi.fn<() => void>();
  void idle.then(settled);
  await vi.advanceTimersByTimeAsync(100);
  expect(settled).not.toHaveBeenCalled();
};

export const finish = async (idle: Promise<void>) => {
  await vi.advanceTimersByTimeAsync(100);
  await expect(idle).resolves.toBeUndefined();
};

export async function verifyQuiet() {
  expect(isBusy()).toBe(false);
  const idle = whenIdle();
  const settled = vi.fn<() => void>();
  void idle.then(settled);
  await vi.advanceTimersByTimeAsync(16);
  expect(settled).not.toHaveBeenCalled();
  await finish(idle);
}

test("idle requires two quiet frames and an idle period", verifyQuiet);

export async function verifyNavigation() {
  const pending = Promise.withResolvers<string>();

  const router = createMemoryRouter([
    { path: "/" },
    {
      loader: vi.fn<() => Promise<string>>().mockReturnValue(pending.promise),
      path: "/next",
    },
  ]);

  onTestFinished(router.dispose);

  expect(isBusy(router)).toBe(false);
  const navigation = router.navigate("/next");
  expect(isBusy(router)).toBe(true);
  const idle = whenIdle(router);
  await verifyWaiting(idle);
  pending.resolve("done");
  await navigation;
  expect(isBusy(router)).toBe(false);
  await finish(idle);
}

test(
  "navigation keeps idle waiting until its loader settles",
  verifyNavigation,
);

export async function verifyInitialization() {
  const pending = Promise.withResolvers<string>();

  const router = createMemoryRouter([
    {
      loader: vi.fn<() => Promise<string>>().mockReturnValue(pending.promise),
      path: "/",
    },
  ]);

  onTestFinished(router.dispose);

  expect(router.state.navigation.state).toBe("idle");
  expect(isBusy(router)).toBe(true);
  const idle = whenIdle(router);
  await verifyWaiting(idle);
  pending.resolve("done");
  await finish(idle);
  expect(isBusy(router)).toBe(false);
}

test(
  "router initialization counts while navigation is idle",
  verifyInitialization,
);

export async function verifyFetcher() {
  const pending = Promise.withResolvers<string>();

  const router = createMemoryRouter([
    { id: "root", path: "/" },
    {
      loader: vi.fn<() => Promise<string>>().mockReturnValue(pending.promise),
      path: "/read",
    },
  ]);

  onTestFinished(router.dispose);

  expect(isBusy(router)).toBe(false);
  const read = router.fetch("read", "root", "/read");
  expect(router.state.navigation.state).toBe("idle");
  expect(isBusy(router)).toBe(true);
  const idle = whenIdle(router);
  await verifyWaiting(idle);
  pending.resolve("done");
  await read;
  expect(isBusy(router)).toBe(false);
  await finish(idle);
}

test("a fetcher keeps idle waiting without a navigation", verifyFetcher);

export async function verifyRead() {
  const pending = Promise.withResolvers<string>();
  expect(isBusy()).toBe(false);

  const read = queries.fetchQuery({
    queryFn: vi.fn<() => Promise<string>>().mockReturnValue(pending.promise),
    queryKey: ["idle", "read"],
    retry: false,
  });

  expect(isBusy()).toBe(true);
  const idle = whenIdle();
  await verifyWaiting(idle);
  pending.resolve("done");
  await read;
  expect(isBusy()).toBe(false);
  await finish(idle);
}

test("a query read keeps idle waiting until it settles", verifyRead);

export async function* produce(answers: Promise<string>[]) {
  for (const answer of answers) yield await answer;
}

export const open = (answers: Promise<string>[]) =>
  Promise.resolve(produce(answers));

export async function verifyLive() {
  const first = Promise.withResolvers<string>();
  const second = Promise.withResolvers<string>();
  const third = Promise.withResolvers<string>();
  const last = Promise.withResolvers<string>();

  const options = read(
    ["idle", "stream"],
    open.bind(undefined, [
      first.promise,
      second.promise,
      third.promise,
      last.promise,
    ]),
    undefined,
    { meta: { source: "fixture" } },
    true,
  );

  expect(options.meta).toEqual({ frameworkLive: true, source: "fixture" });

  const stream = queries.fetchQuery(options);

  try {
    expect(isBusy()).toBe(true);
    const idle = whenIdle();
    await verifyWaiting(idle);
    first.resolve("first");
    await vi.advanceTimersByTimeAsync(16);
    expect(queries.getQueryData(options.queryKey)).toBe("first");
    expect(queries.isFetching()).toBe(1);
    expect(isBusy()).toBe(false);

    const settled = vi.fn<() => void>();
    void idle.then(settled);
    second.resolve("second");
    await vi.advanceTimersByTimeAsync(16);
    third.resolve("third");
    await vi.advanceTimersByTimeAsync(16);
    expect(queries.getQueryData(options.queryKey)).toBe("third");
    expect(settled).toHaveBeenCalledOnce();
    expect(queries.isFetching()).toBe(1);
  } finally {
    first.resolve("first");
    second.resolve("second");
    third.resolve("third");
    last.resolve("last");
    await expect(stream).resolves.toBe("last");
  }
}

test(
  "the first live answer releases idle while further values arrive",
  verifyLive,
);

export async function verifyRetry() {
  const load = vi
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce(Error("retry"))
    .mockResolvedValue("done");

  const query = queries.fetchQuery({
    queryFn: load,
    queryKey: ["idle", "retry"],
    retry: 1,
    retryDelay: 1000,
  });

  const idle = whenIdle();
  await verifyWaiting(idle);
  expect(load).toHaveBeenCalledOnce();
  expect(queries.getQueryState(["idle", "retry"])?.fetchFailureCount).toBe(1);
  expect(isBusy()).toBe(true);
  await vi.advanceTimersByTimeAsync(1000);
  await expect(query).resolves.toBe("done");
  expect(isBusy()).toBe(false);
  await finish(idle);
}

test("a finite read remains busy during retry back-off", verifyRetry);

export async function verifyWrite() {
  const pending = Promise.withResolvers<string>();
  expect(isBusy()).toBe(false);

  const mutation = queries.getMutationCache().build(queries, {
    mutationFn: vi.fn<() => Promise<string>>().mockReturnValue(pending.promise),
  });

  const write = mutation.execute(undefined);
  expect(isBusy()).toBe(true);
  const idle = whenIdle();
  await verifyWaiting(idle);
  pending.resolve("done");
  await write;
  expect(isBusy()).toBe(false);
  await finish(idle);
}

test("a query write keeps idle waiting until it settles", verifyWrite);

export async function verifyRejection() {
  const pending = Promise.withResolvers<string>();

  const read = queries.fetchQuery({
    queryFn: vi.fn<() => Promise<string>>().mockReturnValue(pending.promise),
    queryKey: ["idle", "rejection"],
    retry: false,
  });

  const rejected = read.catch(String);
  const idle = whenIdle();
  await verifyWaiting(idle);
  pending.reject(Error("failed"));
  await expect(rejected).resolves.toBe("Error: failed");
  expect(isBusy()).toBe(false);
  await finish(idle);
}

test("a rejected query releases the idle wait", verifyRejection);

export async function verifyRestart() {
  const idle = whenIdle();
  const settled = vi.fn<() => void>();
  void idle.then(settled);
  await vi.advanceTimersByTimeAsync(16);
  await queries.fetchQuery({
    queryFn: vi.fn<() => Promise<string>>().mockResolvedValue("done"),
    queryKey: ["idle", "between-frames"],
  });
  await vi.advanceTimersByTimeAsync(16);
  expect(settled).not.toHaveBeenCalled();
  await finish(idle);
}

test("library activity restarts the two quiet frames", verifyRestart);

export async function verifyIdlePeriod() {
  const period = vi
    .fn<(callback: () => void, options?: IdleRequestOptions) => number>()
    .mockReturnValue(0);

  vi.stubGlobal("requestIdleCallback", period);
  const idle = whenIdle();
  const settled = vi.fn<() => void>();
  void idle.then(settled);
  await vi.advanceTimersByTimeAsync(32);
  expect(settled).not.toHaveBeenCalled();
  expect(period).toHaveBeenCalledOnce();

  // A busy browser can withhold idle periods; the platform's deadline still runs the callback.
  expect(period.mock.calls[0]?.[1]).toEqual({ timeout: IDLE_DEADLINE });
  period.mock.calls[0]?.[0]();
  await idle;
}

test(
  "idle waits for the browser idle callback after both frames",
  verifyIdlePeriod,
);

export async function verifyBinding() {
  const pending = Promise.withResolvers<string>();

  const router = createMemoryRouter([
    { path: "/" },
    {
      loader: vi.fn<() => Promise<string>>().mockReturnValue(pending.promise),
      path: "/next",
    },
  ]);

  onTestFinished(router.dispose);
  const stop = subscribe(router, ignore);
  onTestFinished(stop);

  const navigation = router.navigate("/next");
  const idle = window.__framework?.idle?.();

  if (!idle) throw Error("Missing browser idle signal");
  await verifyWaiting(idle);
  pending.resolve("done");
  await navigation;
  await finish(idle);
  stop();
  expect(window.__framework?.idle).toBe(whenIdle);
}

test(
  "the browser idle signal uses the mounted router until unmount",
  verifyBinding,
);

export function verifyReplacement() {
  const first = createMemoryRouter([{ path: "/" }]);
  const second = createMemoryRouter([{ path: "/" }]);
  onTestFinished(first.dispose);
  onTestFinished(second.dispose);
  const stopFirst = subscribe(first, ignore);
  const stopSecond = subscribe(second, ignore);
  const idle = window.__framework?.idle;
  stopFirst();
  expect(window.__framework?.idle).toBe(idle);
  stopSecond();
  expect(window.__framework?.idle).toBe(whenIdle);
}

test(
  "an earlier unmount preserves the current router binding",
  verifyReplacement,
);

export async function verifySubscriptions() {
  const router = createMemoryRouter([{ path: "/" }]);
  onTestFinished(router.dispose);
  const navigations = vi.spyOn(router, "subscribe");
  const reads = vi.spyOn(queries.getQueryCache(), "subscribe");
  const writes = vi.spyOn(queries.getMutationCache(), "subscribe");
  const idle = whenIdle(router);
  expect(navigations).toHaveBeenCalledOnce();
  expect(reads).toHaveBeenCalledOnce();
  expect(writes).toHaveBeenCalledOnce();
  await finish(idle);
  expect(queries.getQueryCache().hasListeners()).toBe(false);
  expect(queries.getMutationCache().hasListeners()).toBe(false);
  navigations.mockRestore();
  reads.mockRestore();
  writes.mockRestore();
}

test(
  "each completed wait removes its query cache listeners",
  verifySubscriptions,
);
