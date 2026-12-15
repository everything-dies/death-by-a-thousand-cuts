import { waitFor } from "@testing-library/react";

import { load as loadAccess } from "#framework/runtime/acl";
import { read } from "#framework/runtime/loader";
import { queries } from "#framework/runtime/queries";

export const clear = () => queries.clear();

afterEach(clear);

export async function verifyMissing() {
  const pending = Promise.withResolvers<number>();
  const load = vi.fn<() => Promise<number>>().mockReturnValue(pending.promise);

  const options = {
    queryFn: load,
    queryKey: ["loader", "missing"],
    retry: false,
  };

  const receive = vi.fn<(value: number) => void>();
  const result = read(options).then(receive);
  expect(load).toHaveBeenCalledTimes(1);
  expect(receive).not.toHaveBeenCalled();
  pending.resolve(7);
  await result;
  expect(receive).toHaveBeenCalledWith(7);
  expect(queries.getQueryData(options.queryKey)).toBe(7);
  await waitFor(expectReleased.bind(undefined, options.queryKey));
}

test("a missing answer blocks until its shared query succeeds", verifyMissing);

export async function verifyCached() {
  const pending = Promise.withResolvers<number>();

  const load = vi.fn<({ signal }: { signal: AbortSignal }) => Promise<number>>(
    ({ signal }) => {
      expect(signal.aborted).toBe(false);

      return pending.promise;
    },
  );

  const options = {
    queryFn: load,
    queryKey: ["loader", "cached"],
    retry: false,
  };

  queries.setQueryData(options.queryKey, 3);
  expect(await read(options)).toBe(3);
  expect(load).toHaveBeenCalledTimes(1);
  expect(load.mock.calls[0]?.[0].signal.aborted).toBe(false);
  pending.resolve(7);
  await waitFor(expectCached.bind(undefined, options.queryKey, 7));
  await waitFor(expectReleased.bind(undefined, options.queryKey));
}

export const expectCached = (queryKey: string[], answer: number) =>
  expect(queries.getQueryData(queryKey)).toBe(answer);

test("a stale cached answer returns immediately and revalidates", verifyCached);

export async function verifyFresh() {
  const load = vi.fn<() => Promise<number>>().mockResolvedValue(7);

  const options = {
    queryFn: load,
    queryKey: ["loader", "fresh"],
    staleTime: Infinity,
  };

  queries.setQueryData(options.queryKey, 3);
  expect(await read(options)).toBe(3);
  expect(load).not.toHaveBeenCalled();
}

test("a fresh cached answer needs no request", verifyFresh);

export async function verifyDeparture() {
  const pending = Promise.withResolvers<number>();
  const controller = new AbortController();

  const load = vi.fn<({ signal }: { signal: AbortSignal }) => Promise<number>>(
    ({ signal }) => {
      expect(signal.aborted).toBe(false);

      return pending.promise;
    },
  );

  const options = {
    queryFn: load,
    queryKey: ["loader", "departure"],
    retry: false,
  };

  const result = read(options, controller.signal);
  const rejected = result.catch(receiveError);
  controller.abort();
  expect(await rejected).toMatchObject({ name: "AbortError" });
  expect(load.mock.calls[0]?.[0].signal.aborted).toBe(true);
  expect(queries.getQueryCache().find(options)?.getObserversCount()).toBe(0);
}

test(
  "departure releases the last observer and aborts its consumed signal",
  verifyDeparture,
);

export async function verifyShared() {
  const pending = Promise.withResolvers<number>();
  const first = new AbortController();
  const second = new AbortController();

  const load = vi.fn<({ signal }: { signal: AbortSignal }) => Promise<number>>(
    ({ signal }) => {
      expect(signal.aborted).toBe(false);

      return pending.promise;
    },
  );

  const options = {
    queryFn: load,
    queryKey: ["loader", "shared"],
    retry: false,
  };

  const abandoned = read(options, first.signal);
  const retained = read(options, second.signal);
  const rejected = abandoned.catch(receiveError);
  first.abort();
  expect(await rejected).toMatchObject({ name: "AbortError" });
  expect(load.mock.calls[0]?.[0].signal.aborted).toBe(false);
  expect(queries.getQueryCache().find(options)?.getObserversCount()).toBe(1);
  pending.resolve(7);
  expect(await retained).toBe(7);
  await waitFor(expectReleased.bind(undefined, options.queryKey));
  expect(load).toHaveBeenCalledTimes(1);
}

export const expectReleased = (queryKey: string[]) =>
  expect(queries.getQueryCache().find({ queryKey })?.getObserversCount()).toBe(
    0,
  );

test(
  "departure preserves another loader's ownership of the same read",
  verifyShared,
);

export async function verifyAborted() {
  const controller = new AbortController();
  controller.abort();
  const load = vi.fn<() => Promise<number>>().mockResolvedValue(7);
  expect(
    read.bind(
      undefined,
      { queryFn: load, queryKey: ["loader", "aborted"] },
      controller.signal,
    ),
  ).toThrow(/aborted/i);
  expect(load).not.toHaveBeenCalled();
}

test("an aborted navigation starts no read", verifyAborted);

export async function verifyFailure() {
  const error = Error("unavailable");
  const load = vi.fn<() => Promise<number>>().mockRejectedValue(error);

  const options = {
    queryFn: load,
    queryKey: ["loader", "failure"],
    retry: false,
  };

  await expect(read(options)).rejects.toBe(error);
  await waitFor(expectReleased.bind(undefined, options.queryKey));
  load.mockResolvedValue(7);
  expect(await read(options)).toBe(7);
  expect(load).toHaveBeenCalledTimes(2);
}

test(
  "a failed loader exposes its error and the next attempt reads again",
  verifyFailure,
);

export const receiveError = (error: Error) => error;

export async function verifyAccessDeparture() {
  const pending = Promise.withResolvers<number>();
  const controller = new AbortController();

  const profile = vi
    .fn<() => Promise<number>>()
    .mockReturnValue(pending.promise);

  const options = {
    queryFn: loadAccess.bind(undefined, profile),
    queryKey: ["loader", "access"],
    retry: false,
  };

  const result = read(options, controller.signal).catch(receiveError);

  controller.abort();
  expect(await result).toMatchObject({ name: "AbortError" });
  expect(queries.getQueryState(options.queryKey)?.fetchStatus).toBe("idle");
  pending.resolve(7);
  await pending.promise;

  expect(queries.getQueryData(options.queryKey)).toBeUndefined();
}

test(
  "departure cancels permission query ownership and ignores its late answer",
  verifyAccessDeparture,
);
