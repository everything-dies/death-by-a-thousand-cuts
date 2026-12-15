import { focusManager, QueryClientProvider } from "@tanstack/react-query";
import type { QueryFunctionContext } from "@tanstack/react-query";
import {
  act,
  cleanup,
  render,
  renderHook,
  waitFor,
} from "@testing-library/react";

import { toasts as failures } from "#framework/runtime/errors";
import { invoke, isSignal } from "#framework/runtime/operations";
import { Hold } from "#framework/runtime/prefetch";
import { queries, read } from "#framework/runtime/queries";
import { prepare, rollback, settle, useWrite } from "#framework/runtime/writes";
import type { Location } from "#framework/runtime/writes";

export type Product = { stock: number };

export const prefix = [
  "framework",
  "read",
  "operation",
  "services/products/index.ts",
  "search",
];

export const operationKey = [...prefix, [1]];
export const firstKey = ["framework", "read", "first"];
export const secondKey = ["framework", "read", "second"];

export const load = (
  operation: (...parameters: unknown[]) => Promise<Product>,
  context: QueryFunctionContext,
) => invoke(prefix, operation, context, 1, context.signal);

export const show = (
  operation: (...parameters: unknown[]) => Promise<Product>,
  first = true,
  second = true,
) => (
  <QueryClientProvider client={queries}>
    {first && (
      <Hold options={read(firstKey, load.bind(undefined, operation))} />
    )}
    {second && (
      <Hold options={read(secondKey, load.bind(undefined, operation))} />
    )}
  </QueryClientProvider>
);

export const clear = () => {
  cleanup();
  queries.clear();
  failures.clear();
  focusManager.setFocused(undefined);
};

afterEach(clear);

export const expectCalls = (
  operation: ReturnType<typeof vi.fn>,
  count: number,
) => expect(operation).toHaveBeenCalledTimes(count);

export const expectStock = (stock: number) => {
  expect(queries.getQueryData(firstKey)).toEqual({ stock });
  expect(queries.getQueryData(secondKey)).toEqual({ stock });
  expect(queries.getQueryData(operationKey)).toEqual({ stock });
};

export const replace = (_value: Product, stock: number) => ({ stock });

export async function verifySharedWrite() {
  const pending = Promise.withResolvers<Product>();

  const operation = vi
    .fn<(...parameters: unknown[]) => Promise<Product>>()
    .mockReturnValue(pending.promise);

  const shown = render(show(operation));
  await waitFor(expectCalls.bind(undefined, operation, 1));
  pending.resolve({ stock: 0 });
  await waitFor(expectStock.bind(undefined, 0));
  const locations: Location[] = [[operation, ["first", "second"], prefix]];
  const reads = [{ operation, update: replace }];
  const kept = await prepare(reads, locations, [4]);
  expectStock(4);
  rollback(new Error("Refused"), [4], kept);
  expectStock(0);
  await prepare(reads, locations, [9]);
  expectStock(9);
  shown.unmount();
  await settle([{ operation }], locations);
  expect(queries.getQueryState(firstKey)?.isInvalidated).toBe(true);
  expect(queries.getQueryState(secondKey)?.isInvalidated).toBe(true);
  expect(queries.getQueryState(operationKey)?.isInvalidated).toBe(true);
  await settle([{ operation, reset: true }], locations);
  expect(queries.getQueryData(firstKey)).toBeUndefined();
  expect(queries.getQueryData(secondKey)).toBeUndefined();
  expect(queries.getQueryData(operationKey)).toBeUndefined();
}

test(
  "two folders share one request and receive operation updates, rollback, invalidation and reset",
  verifySharedWrite,
);

export async function verifyDeparture() {
  const pending = Promise.withResolvers<Product>();

  const operation = vi
    .fn<(...parameters: unknown[]) => Promise<Product>>()
    .mockReturnValue(pending.promise);

  const shown = render(show(operation));
  await waitFor(expectCalls.bind(undefined, operation, 1));
  const signal = operation.mock.calls[0]?.[1];

  if (!isSignal(signal)) throw new Error("Missing operation signal.");
  expect(signal.aborted).toBe(false);
  shown.rerender(show(operation, false, true));
  expect(signal.aborted).toBe(false);
  shown.unmount();
  expect(signal.aborted).toBe(true);
  pending.resolve({ stock: 0 });
  await pending.promise;
  expect(queries.getQueryData(operationKey)).toBeUndefined();
}

test(
  "a shared operation aborts only after both folder Holds depart",
  verifyDeparture,
);

export async function verifyFocus() {
  const operation = vi
    .fn<(...parameters: unknown[]) => Promise<Product>>()
    .mockResolvedValue({ stock: 0 });

  render(show(operation));
  await waitFor(expectStock.bind(undefined, 0));
  expect(operation).toHaveBeenCalledOnce();
  operation.mockResolvedValue({ stock: 9 });
  await act(focus);
  await waitFor(expectCalls.bind(undefined, operation, 2));
  await waitFor(expectStock.bind(undefined, 9));
}

export const focus = async () => {
  focusManager.setFocused(false);
  focusManager.setFocused(true);
};

test("folder Holds read the shared operation again on focus", verifyFocus);

export async function verifyLaterFolder() {
  const operation = vi
    .fn<(...parameters: unknown[]) => Promise<Product>>()
    .mockResolvedValue({ stock: 0 });

  const shown = render(show(operation, true, false));
  await waitFor(expectCalls.bind(undefined, operation, 1));
  await waitFor(expectFirstStock);
  shown.rerender(show(operation));
  await waitFor(expectStock.bind(undefined, 0));
  expectCalls(operation, 1);
  operation.mockResolvedValue({ stock: 9 });
  const locations: Location[] = [[operation, ["first", "second"], prefix]];
  await act(settle.bind(undefined, [{ operation, reset: true }], locations));
  await waitFor(expectStock.bind(undefined, 9));
  expect(operation).toHaveBeenCalledTimes(2);
}

export const expectFirstStock = () =>
  expect(queries.getQueryData(firstKey)).toEqual({ stock: 0 });

test(
  "a later folder reuses the operation answer and a write reset refreshes both active folders",
  verifyLaterFolder,
);

export async function verifyInputs() {
  const operation = vi
    .fn<(...parameters: unknown[]) => Promise<Product>>()
    .mockResolvedValue({ stock: 0 });

  const first = new AbortController();
  const second = new AbortController();
  await Promise.all([
    invoke(
      prefix,
      operation,
      {
        client: queries,
        meta: undefined,
        queryKey: firstKey,
        signal: first.signal,
      },
      1,
      first.signal,
    ),
    invoke(
      prefix,
      operation,
      {
        client: queries,
        meta: undefined,
        queryKey: secondKey,
        signal: second.signal,
      },
      2,
      second.signal,
    ),
  ]);
  expectCalls(operation, 2);
  expect(queries.getQueryData([...prefix, [1]])).toEqual({ stock: 0 });
  expect(queries.getQueryData([...prefix, [2]])).toEqual({ stock: 0 });
  first.abort();
  second.abort();
}

test(
  "different operation inputs have separate entries and exclude folder signals",
  verifyInputs,
);

export const recover = () => ({ stock: 7 });

export const recoverRead = (
  operation: (...parameters: unknown[]) => Promise<Product>,
  context: QueryFunctionContext,
) => load(operation, context).catch(recover);

export async function verifyRecovery() {
  const operation = vi
    .fn<(...parameters: unknown[]) => Promise<Product>>()
    .mockResolvedValue({ stock: 0 });

  const options = read(firstKey, recoverRead.bind(undefined, operation));
  await queries.fetchQuery(options);
  operation.mockRejectedValue(new Error("Offline"));
  await queries.fetchQuery(options);
  expect(queries.getQueryData(firstKey)).toEqual({ stock: 7 });
  expect(failures.visibleToasts).toHaveLength(0);
}

test(
  "a folder can recover an operation failure without an extra operation toast",
  verifyRecovery,
);

export const useLocalWrite = (
  reader: Parameters<typeof show>[0],
  write: (stock: number) => Promise<Product>,
  invalidate: boolean | undefined,
) => {
  const read = { operation: reader, update: replace };

  return useWrite(
    write,
    {
      reads: [invalidate === undefined ? read : { ...read, invalidate }],
    },
    [[reader, ["first", "second"], prefix]],
  );
};

export async function verifyInvalidation(invalidate: boolean | undefined) {
  const reader = vi
    .fn<Parameters<typeof show>[0]>()
    .mockResolvedValue({ stock: 4 });

  render(show(reader));
  await waitFor(expectStock.bind(undefined, 4));
  expectCalls(reader, 1);

  const write = vi
    .fn<(stock: number) => Promise<Product>>()
    .mockResolvedValue({ stock: 0 });

  const { result } = renderHook(
    useLocalWrite.bind(undefined, reader, write, invalidate),
  );

  reader.mockClear();

  const sent = result.current(0);
  await act(sent.then.bind(sent));
  expectStock(invalidate === false ? 0 : 4);
  expect(queries.getQueryState(operationKey)?.isInvalidated).toBe(false);
  expect(queries.getQueryState(firstKey)?.isInvalidated).toBe(false);
  expect(queries.getQueryState(secondKey)?.isInvalidated).toBe(false);
  expectCalls(reader, invalidate === false ? 0 : 1);
  expect(write).toHaveBeenCalledExactlyOnceWith(0);
}

test.each([undefined, false, true])(
  "write invalidation=%s retains its update only when disabled across the shared operation and both folders",
  verifyInvalidation,
);
