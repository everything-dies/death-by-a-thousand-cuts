import { QueryClientProvider } from "@tanstack/react-query";
import {
  focusManager,
  QueryClient,
  QueryObserver,
  useSuspenseQueries,
} from "@tanstack/react-query";
import type {
  QueryFunctionContext,
  QueryKey,
  QueryObserverOptions,
} from "@tanstack/react-query";
import { act, render, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { Suspense } from "react";
import { firstValueFrom, fromEvent, Subject, takeUntil } from "rxjs";
import { expect, expectTypeOf, test, vi } from "vitest";

import type { identify } from "#framework/runtime/queries";
import { read } from "#framework/runtime/queries";

export const ignore = () => undefined;

export const expectCount = (read: ReturnType<typeof vi.fn>, count: number) =>
  expect(read).toHaveBeenCalledTimes(count);

export const expectValue = (
  observer: Pick<QueryObserver, "getCurrentResult">,
  value: string,
) => expect(observer.getCurrentResult().data).toEqual(value);

export async function verifyFinite() {
  const client = new QueryClient();
  const load = vi.fn<() => Promise<string>>().mockResolvedValue("answer");
  const options = read(["finite"], load);
  const first = new QueryObserver(client, options);
  client.mount();
  const stop = first.subscribe(ignore);

  try {
    await waitFor(expectCount.bind(undefined, load, 1));
    await waitFor(expectValue.bind(undefined, first, "answer"));
    expect(first.getCurrentResult().isStale).toBe(true);
    expect(first.getCurrentQuery().options.gcTime).toBeUndefined();
    stop();
    const second = new QueryObserver(client, options);
    const finish = second.subscribe(ignore);

    try {
      await waitFor(expectCount.bind(undefined, load, 2));
      await waitFor(expectValue.bind(undefined, second, "answer"));
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await waitFor(expectCount.bind(undefined, load, 3));
    } finally {
      finish();
    }
  } finally {
    stop();
    client.unmount();
    client.clear();
    focusManager.setFocused(undefined);
  }
}

export async function* open(
  source: Subject<string>,
  close: () => void,
  { signal }: QueryFunctionContext,
): AsyncGenerator<string> {
  try {
    yield "initial";
    yield await firstValueFrom(
      source.pipe(takeUntil(fromEvent(signal, "abort"))),
    );
    await firstValueFrom(fromEvent(signal, "abort"));
  } finally {
    close();
  }
}

export const load = (
  source: Subject<string>,
  close: () => void,
  context: QueryFunctionContext,
) => Promise.resolve(open(source, close, context));

export async function verifyLive() {
  const client = new QueryClient();
  const close = vi.fn<() => void>();
  const source = new Subject<string>();

  const readSource = vi.fn<
    (context: QueryFunctionContext) => ReturnType<typeof load>
  >(load.bind(undefined, source, close));

  const observer = new QueryObserver(client, read(["live"], readSource));
  client.mount();
  const stop = observer.subscribe(ignore);

  try {
    await waitFor(expectValue.bind(undefined, observer, "initial"));
    source.next("latest");
    await waitFor(expectValue.bind(undefined, observer, "latest"));
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await Promise.resolve();
    expect(readSource).toHaveBeenCalledTimes(1);
    expect(observer.getCurrentResult().data).toBe("latest");
    expect(close).not.toHaveBeenCalled();
    const second = new QueryObserver(client, read(["live"], readSource));
    const finish = second.subscribe(ignore);
    stop();
    expect(close).not.toHaveBeenCalled();
    finish();
    await waitFor(expectCount.bind(undefined, close, 1));
  } finally {
    stop();
    client.unmount();
    client.clear();
    focusManager.setFocused(undefined);
  }
}

test(
  "finite reads become stale and refetch after a mount and a focus",
  verifyFinite,
);

test(
  "a stream keeps its subscription and latest value until its last observer leaves",
  verifyLive,
);

export const Read = ({
  load,
}: {
  load: (context: QueryFunctionContext) => Promise<AsyncIterable<string>>;
}) => {
  const [result] = useSuspenseQueries({
    queries: [read(["rendered-stream"], load)],
  });

  return <p>{String(result?.data)}</p>;
};

export async function verifySuspense() {
  const client = new QueryClient();
  const source = new Subject<string>();
  const close = vi.fn<() => void>();

  const readSource = load.bind(undefined, source, close);

  const shown = await act(
    show.bind(
      undefined,
      <QueryClientProvider client={client}>
        <Suspense fallback={<p>Waiting</p>}>
          <Read load={readSource} />
        </Suspense>
      </QueryClientProvider>,
    ),
  );

  try {
    await shown.findByText("initial");
    await act(deliver.bind(undefined, source, "later"));
    await shown.findByText("later");
    expect(close).not.toHaveBeenCalled();
    shown.unmount();
    await waitFor(expectCount.bind(undefined, close, 1));
  } finally {
    shown.unmount();
    client.clear();
  }
}

test(
  "Suspense resumes at the first value of an open stream and follows later values",
  verifySuspense,
);

export const show = async (element: ReactElement) => render(element);

export const deliver = async (source: Subject<string>, value: string) =>
  source.next(value);

export function verifyIdentityTypes() {
  expectTypeOf<
    ReturnType<typeof identify<() => Promise<string>>>
  >().toEqualTypeOf<{ queryKey: QueryKey }>();
  expectTypeOf<ReturnType<typeof identify<Promise<string>>>>().toEqualTypeOf<
    QueryObserverOptions<string>
  >();
}

test(
  "identify exposes only a service key and preserves folder query options",
  verifyIdentityTypes,
);
