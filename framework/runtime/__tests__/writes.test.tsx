import { hashKey, QueryObserver } from "@tanstack/react-query";
import type { QueryCacheNotifyEvent, QueryState } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { firstValueFrom, Subject } from "rxjs";

import { toasts as failures } from "#framework/runtime/errors";
import { queries } from "#framework/runtime/queries";
import {
  prepare as prepareWrite,
  settle,
  useWrite,
} from "#framework/runtime/writes";
import type { Location } from "#framework/runtime/writes";

export type Stock = { id: number; stock: number };

export type Product = Stock;

export const search = () => undefined;

export const get = () => undefined;

export const replace = (answer: Stock, changes: Stock) => ({
  ...answer,
  stock: changes.stock,
});

export const descriptor = {
  reads: [
    { operation: search, update: replace },
    { operation: get, update: replace },
  ],
};

export const locations: Location[] = [
  [search, ["catalogue"]],
  [get, ["detail"]],
];

export const firstKey = ["framework", "read", "catalogue", { page: 1 }];
export const secondKey = ["framework", "read", "catalogue", { page: 2 }];
export const detailKey = ["framework", "read", "detail", { id: "1" }];

export const prepare = () => {
  const product = { id: 1, stock: 0 };
  queries.setQueryData(firstKey, product);
  queries.setQueryData(secondKey, product);
  queries.setQueryData(detailKey, product);

  return product;
};

export const clear = () => {
  cleanup();
  queries.clear();
  failures.clear();
};

afterEach(clear);

export const useProbe = (operation: (stock: Stock) => Promise<Product>) => {
  return useWrite(operation, descriptor, locations);
};

export const expectCount = (stock: number) => {
  expect(queries.getQueryData(firstKey)).toMatchObject({ stock });
  expect(queries.getQueryData(secondKey)).toMatchObject({ stock });
  expect(queries.getQueryData(detailKey)).toMatchObject({ stock });
};

export async function checkSuccess() {
  const product = prepare();
  const writing = new Subject<Product>();

  const operation = vi
    .fn<(stock: Stock) => Promise<Product>>()
    .mockReturnValue(firstValueFrom(writing));

  const { result } = renderHook(useProbe.bind(undefined, operation));
  const sent = result.current({ id: product.id, stock: 4 });
  await vi.waitFor(expectCount.bind(undefined, 4));
  writing.next({ ...product, stock: 4 });
  await act(sent.then.bind(sent));
  expectCount(4);
  expect(queries.getQueryState(firstKey)?.isInvalidated).toBe(true);
  expect(queries.getQueryState(secondKey)?.isInvalidated).toBe(true);
  expect(queries.getQueryState(detailKey)?.isInvalidated).toBe(true);
}

export async function checkRefusal() {
  const product = prepare();
  const previous = queries.getQueryData(firstKey);
  const writing = new Subject<Product>();

  const operation = vi
    .fn<(stock: Stock) => Promise<Product>>()
    .mockReturnValue(firstValueFrom(writing));

  const { result } = renderHook(useProbe.bind(undefined, operation));
  const sent = result.current({ id: product.id, stock: 4 });
  const refused = refuse(sent);
  await vi.waitFor(expectCount.bind(undefined, 4));
  writing.error(new Error("Refused"));
  await act(refused.then.bind(refused));
  expectCount(0);
  expect(queries.getQueryState(firstKey)?.isInvalidated).toBe(true);
  expect(queries.getQueryData(firstKey)).toEqual(previous);
  expect(queries.getQueryData(secondKey)).toEqual(previous);
  expect(queries.getQueryData(detailKey)).toEqual(previous);
  expect(failures.visibleToasts).toHaveLength(1);
  expect(failures.visibleToasts[0]?.content.message).toBe("Refused");
}

export const staleOnly = { reads: [{ operation: search }] };

export const useStaleProbe = (operation: (stock: Stock) => Promise<Product>) =>
  useWrite(operation, staleOnly, locations);

export async function checkStaleOnly() {
  const product = prepare();

  const operation = vi
    .fn<(stock: Stock) => Promise<Product>>()
    .mockResolvedValue({ ...product, stock: 4 });

  const { result } = renderHook(useStaleProbe.bind(undefined, operation));
  const sent = result.current({ id: product.id, stock: 4 });
  await act(sent.then.bind(sent));
  expect(operation).toHaveBeenCalledOnce();
  expect(queries.getQueryData(firstKey)).toEqual(product);
  expect(queries.getQueryState(firstKey)?.isInvalidated).toBe(true);
  expect(failures.visibleToasts).toHaveLength(0);
}

test(
  "a write changes every cached catalogue and detail answer, then invalidates reads",
  checkSuccess,
);

test(
  "a read named without update is made stale, and the write still runs",
  checkStaleOnly,
);

test(
  "a refused write puts the previous answers back, keeps them stale and reports one toast",
  checkRefusal,
);

export const refuse = async (sent: Promise<Product>) => {
  await expect(sent).rejects.toThrow("Refused");
};

/** A read of the person's grants, as the auth service names it. */
export const permissions = () => ({ role: "admin" });

/** A read that only goes stale. */
export const profile = () => ({ username: "emilys" });

export async function checkReset() {
  const grants = ["framework", "read", "auth.permissions"];
  const person = ["framework", "read", "auth.profile"];

  const identity: Location[] = [
    [permissions, ["auth.permissions"]],
    [profile, ["auth.profile"]],
  ];

  queries.setQueryData(grants, { role: "admin" });
  queries.setQueryData(person, { username: "emilys" });
  await settle(
    [
      { invalidate: false, operation: permissions, reset: true },
      { operation: profile },
    ],
    identity,
  );
  expect(queries.getQueryData(grants)).toBeUndefined();
  expect(queries.getQueryData(person)).toEqual({ username: "emilys" });
  expect(queries.getQueryState(person)?.isInvalidated).toBe(true);
}

test(
  "a read that resets drops its cached answers even when no folder shows them, and the others go stale",
  checkReset,
);

export const ignore = () => undefined;

export type Page = { items: Product[]; page: number };

export type Answer =
  | [Page, string[]]
  | Page
  | { categories: string[]; page: Page };

export const revisePage = (page: Page, stock: Stock): Page => ({
  ...page,
  items: page.items.map(replaceItem.bind(undefined, stock)),
});

export const replaceItem = (stock: Stock, product: Product) =>
  replace(product, stock);

export function replacePage(answer: Answer, stock: Stock): Answer {
  if (Array.isArray(answer)) return [revisePage(answer[0], stock), answer[1]];

  if ("items" in answer) return revisePage(answer, stock);

  return { ...answer, page: revisePage(answer.page, stock) };
}

export const mixedLocations: Location[] = [
  [search, ["catalogue", "page", "wrapped"]],
];

export const mixedKeys = [
  firstKey,
  ["framework", "read", "page"],
  ["framework", "read", "wrapped"],
];

export const useMixedProbe = (
  operation: (stock: Stock) => Promise<Product>,
  update: (answer: Answer, stock: Stock) => Answer,
) =>
  useWrite(
    operation,
    { reads: [{ operation: search, update }] },
    mixedLocations,
  );

export function seedAnswers(): Answer[] {
  const page: Page = { items: [{ id: 1, stock: 0 }], page: 1 };
  const categories = ["Products"];

  return [[page, categories], page, { categories, page }];
}

export const cacheAnswer = (answer: Answer, index: number) => {
  const queryKey = mixedKeys[index];

  if (!queryKey) throw new Error("Missing query key.");

  queries.setQueryData(queryKey, answer);

  const reading = new Subject<Answer>();

  return {
    answer,
    reading,
    stop: new QueryObserver(queries, {
      queryFn: vi
        .fn<() => Promise<Answer>>()
        .mockReturnValue(firstValueFrom(reading)),
      queryKey,
      staleTime: Infinity,
    }).subscribe(ignore),
  };
};

export const expectAnswer = (stock: Stock, answer: Answer, index: number) => {
  expect(queries.getQueryData(mixedKeys[index] ?? [])).toEqual(
    replacePage(answer, stock),
  );
};

export async function checkAnswers() {
  const answers = seedAnswers();
  const readers = answers.map(cacheAnswer);
  const writing = new Subject<Product>();

  const operation = vi
    .fn<(stock: Stock) => Promise<Product>>()
    .mockReturnValue(firstValueFrom(writing));

  const { result } = renderHook(
    useMixedProbe.bind(undefined, operation, replacePage),
  );

  const stock = { id: 1, stock: 9 };
  const sent = result.current(stock);
  const completed = refuse(sent);

  await vi.waitFor(expectAnswers.bind(undefined, stock, answers));

  writing.error(new Error("Refused"));

  await vi.waitFor(expectReading);
  expectAnswers({ id: 1, stock: 0 }, answers);
  readers.forEach(receive);
  await act(completed.then.bind(completed));
  expect(operation).toHaveBeenCalledOnce();
  expectAnswers({ id: 1, stock: 0 }, answers);
  readers.forEach(callStop);
}

export const expectReading = () => expect(queries.isFetching()).toBe(3);

export const receive = ({
  answer,
  reading,
}: {
  answer: Answer;
  reading: Subject<Answer>;
}) => reading.next(answer);

export const expectAnswers = (stock: Stock, answers: Answer[]) =>
  answers.forEach(expectAnswer.bind(undefined, stock));

export const callStop = ({ stop }: { stop: () => void }) => stop();

test(
  "page, tuple and wrapped readers accept an update and recover from the server after refusal",
  checkAnswers,
);

export function failAnswer(answer: Answer, stock: Stock) {
  if (!Array.isArray(answer) && !("items" in answer))
    throw new Error("Unsupported wrapper");

  return replacePage(answer, stock);
}

export const useFailureProbe = (
  operation: (stock: Stock) => Promise<Product>,
  acrossReads: boolean,
) =>
  useWrite(
    operation,
    {
      reads: acrossReads
        ? [
            { operation: search, update: replacePage },
            { operation: get, update: failAnswer },
          ]
        : [{ operation: search, update: failAnswer }],
    },
    acrossReads
      ? [
          [search, ["catalogue", "page"]],
          [get, ["wrapped"]],
        ]
      : mixedLocations,
  );

export async function checkPreparation(acrossReads: boolean) {
  const answers = seedAnswers();
  answers.forEach(seedAnswer);

  const operation = vi
    .fn<(stock: Stock) => Promise<Product>>()
    .mockResolvedValue({ id: 1, stock: 9 });

  const { result } = renderHook(
    useFailureProbe.bind(undefined, operation, acrossReads),
  );

  const message = acrossReads ? /get.*wrapped/ : /search.*wrapped/;

  await act(
    expectPreparationFailure.bind(
      undefined,
      message,
      result.current({ id: 1, stock: 9 }),
    ),
  );
  answers.forEach(expectUnchanged);
  expect(operation).not.toHaveBeenCalled();
  expect(failures.visibleToasts).toHaveLength(1);
  expect(failures.visibleToasts[0]?.content.message).toMatch(message);
  expect(failures.visibleToasts[0]?.content.cause).toEqual(
    new Error("Unsupported wrapper"),
  );
}

export const seedAnswer = (answer: Answer, index: number) =>
  queries.setQueryData(mixedKeys[index] ?? [], answer);

export const expectUnchanged = (answer: Answer, index: number) =>
  expect(queries.getQueryData(mixedKeys[index] ?? [])).toEqual(answer);

export const expectPreparationFailure = async (
  message: RegExp,
  sent: Promise<Product>,
) => {
  await expect(sent).rejects.toThrow(message);
};

test.each([false, true])(
  "a failing updater applies no prepared answer, across read operations: %s",
  checkPreparation,
);

export type Combined = { catalogue: number; detail: number };

export const combinedKey = ["framework", "read", "combined", { page: 1 }];

export const combinedLocations: Location[] = [
  [search, ["combined"]],
  [get, ["combined"]],
];

export const reviseCatalogue = (answer: Combined, stock: Stock): Combined => ({
  ...answer,
  catalogue: stock.stock,
});

export const reviseDetail = (answer: Combined, stock: Stock): Combined => ({
  ...answer,
  detail: stock.stock,
});

export async function checkCombined() {
  queries.setQueryData(combinedKey, { catalogue: 3, detail: 3 });

  await prepareWrite(
    [
      { operation: search, update: reviseCatalogue },
      { operation: get, update: reviseDetail },
    ],
    combinedLocations,
    [{ id: 1, stock: 9 }],
  );

  expect(queries.getQueryData(combinedKey)).toEqual({
    catalogue: 9,
    detail: 9,
  });
}

export const failCombined = (_answer: Combined, _stock: Stock): Combined => {
  throw new Error("Second updater failed");
};

export async function checkCombinedFailure() {
  const answer = { catalogue: 3, detail: 3 };
  const stock = { id: 1, stock: 9 };
  const update = vi.fn<typeof failCombined>(failCombined);
  queries.setQueryData(combinedKey, answer);

  await expect(
    prepareWrite(
      [
        { operation: search, update: reviseCatalogue },
        { operation: get, update },
      ],
      combinedLocations,
      [stock],
    ),
  ).rejects.toThrow(
    new Error(
      `The update for read get failed on folder answer ${JSON.stringify(combinedKey)}.`,
      { cause: new Error("Second updater failed") },
    ),
  );

  expect(queries.getQueryData(combinedKey)).toBe(answer);
  expect(update).toHaveBeenCalledExactlyOnceWith(
    { catalogue: 9, detail: 3 },
    stock,
  );
}

test(
  "two read updaters retain both changes in one cached answer",
  checkCombined,
);

test(
  "a second updater receives the first change but applies no answer when it throws",
  checkCombinedFailure,
);

export async function checkOverlap(active: boolean, newerFirst: boolean) {
  const product = prepare();
  const load = vi.fn<() => Promise<Product>>().mockResolvedValue(product);
  const options = { queryFn: load, queryKey: firstKey, staleTime: Infinity };

  const stop = active
    ? new QueryObserver(queries, options).subscribe(ignore)
    : ignore;

  const older = new Subject<Product>();
  const newer = new Subject<Product>();

  const operation = vi
    .fn<(stock: Stock) => Promise<Product>>()
    .mockReturnValueOnce(firstValueFrom(older))
    .mockReturnValueOnce(firstValueFrom(newer));

  const { result } = renderHook(useProbe.bind(undefined, operation));
  const first = refuse(result.current({ id: 1, stock: 4 }));

  await vi.waitFor(expectCount.bind(undefined, 4));
  const second = result.current({ id: 1, stock: 9 });
  await vi.waitFor(expectCount.bind(undefined, 9));

  if (!newerFirst) {
    older.error(new Error("Refused"));
    await act(first.then.bind(first));
  }

  expect(queries.getQueryData(firstKey)).toMatchObject({
    stock: !newerFirst && active ? 0 : 9,
  });

  load.mockResolvedValue({ ...product, stock: 9 });
  newer.next({ ...product, stock: 9 });
  await act(second.then.bind(second));

  if (newerFirst) {
    older.error(new Error("Refused"));
    await act(first.then.bind(first));
  }

  expect(queries.getQueryData(firstKey)).toMatchObject({ stock: 9 });
  expect(queries.getQueryData(secondKey)).toMatchObject({ stock: 9 });
  expect(queries.getQueryData(detailKey)).toMatchObject({ stock: 9 });
  expect(queries.getQueryState(firstKey)?.isInvalidated).toBe(!active);
  stop();
}

test.each([
  [false, false],
  [false, true],
  [true, false],
  [true, true],
])(
  "overlapping writes preserve newer data, active: %s, newer settles first: %s",
  checkOverlap,
);

export async function checkNewRead(active: boolean, optimistic: boolean) {
  const product = prepare();

  const load = vi
    .fn<() => Promise<Product>>()
    .mockResolvedValue({ ...product, stock: 9 });

  const options = { queryFn: load, queryKey: firstKey, staleTime: Infinity };

  const stop = active
    ? new QueryObserver(queries, options).subscribe(ignore)
    : ignore;

  const writing = new Subject<Product>();

  const operation = vi
    .fn<(stock: Stock) => Promise<Product>>()
    .mockReturnValue(firstValueFrom(writing));

  const { result } = renderHook(
    (optimistic ? useProbe : useStaleProbe).bind(undefined, operation),
  );

  const sent = refuse(result.current({ id: 1, stock: 4 }));

  await vi.waitFor(expectCount.bind(undefined, optimistic ? 4 : 0));
  await vi.waitFor(expectCalled.bind(undefined, operation));
  await queries.fetchQuery({ ...options, staleTime: 0 });
  const published = vi.fn<(answer: QueryState["data"]) => void>();

  const unsubscribe = queries
    .getQueryCache()
    .subscribe(record.bind(undefined, published));

  writing.error(new Error("Refused"));
  await act(sent.then.bind(sent));
  expect(queries.getQueryData(firstKey)).toMatchObject({ stock: 9 });
  expect(published).not.toHaveBeenCalledWith(product);
  expect(queries.getQueryState(firstKey)?.isInvalidated).toBe(!active);
  unsubscribe();
  stop();
}

export const record = (
  publish: (answer: QueryState["data"]) => void,
  { query }: QueryCacheNotifyEvent,
) => {
  if (query.queryHash === hashKey(firstKey)) publish(query.state.data);
};

export const expectCalled = (operation: ReturnType<typeof vi.fn>) =>
  expect(operation).toHaveBeenCalledOnce();

test.each([
  [false, false],
  [false, true],
  [true, false],
  [true, true],
])(
  "a refusal preserves a newer read, active: %s, optimistic: %s",
  checkNewRead,
);

export const tick = () => vi.setSystemTime(Date.now() + 10);

export async function checkSecondWins() {
  vi.useFakeTimers({ toFake: ["Date"] });
  prepare();
  const older = new Subject<Product>();
  const newer = new Subject<Product>();

  const operation = vi
    .fn<(stock: Stock) => Promise<Product>>()
    .mockReturnValueOnce(firstValueFrom(older))
    .mockReturnValueOnce(firstValueFrom(newer));

  const { result } = renderHook(useProbe.bind(undefined, operation));
  const first = refuse(result.current({ id: 1, stock: 4 }));
  await vi.waitFor(expectCount.bind(undefined, 4));
  tick();
  const second = result.current({ id: 1, stock: 9 });
  await vi.waitFor(expectCount.bind(undefined, 9));
  tick();
  older.error(new Error("Refused"));
  await act(first.then.bind(first));
  expectCount(9);
  newer.next({ id: 1, stock: 9 });
  await act(second.then.bind(second));
  expectCount(9);
  expect(operation).toHaveBeenCalledTimes(2);
  vi.useRealTimers();
}

test(
  "a refused write leaves the answer of a newer write on the same answer",
  checkSecondWins,
);
