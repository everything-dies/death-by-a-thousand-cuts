import { act, renderHook } from "@testing-library/react";
import { runInNewContext } from "node:vm";
import { createContext, createElement, use, useMemo, useState } from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { createContext as createServiceContext } from "react-router";
import { expectTypeOf } from "vitest";

import {
  enhanceOperations,
  enhanceService,
} from "#framework/plugin/services.ts";
import type { ServiceNode } from "#framework/runtime/types";

export const initial = { clients: { amount: 7 }, trades: { amount: 3 } };

export const ignore = () => undefined;

export const Injection = createContext<
  [typeof initial, Dispatch<SetStateAction<typeof initial>>]
>([initial, ignore]);

export const Provide = ({ children }: { children: ReactNode }) =>
  createElement(Injection, { value: useState(initial) }, children);

export const useClients = () => use(Injection)[0].clients;

export const useTrades = () => use(Injection)[0].trades;

export const service = {
  index: "/app/src/services/rates/index.ts",
  segments: ["rates"],
};

export const output = enhanceService({
  code: "export const weekly = ({ clients: { amount }, services: { trades } }) => () => amount * trades.amount;",
  file: service.index,
  runtime: "/framework/runtime/index.ts",
  service,
  services: [
    service,
    { index: "/app/src/services/trades/index.ts", segments: ["trades"] },
  ],
});

export const useService: () => { weekly: () => number } = runInNewContext(
  output.code.replaceAll(/^import .*$/gm, "").replaceAll("export ", "") +
    "\nuseRatesService;",
  {
    createFrameworkServiceContext: createServiceContext,
    FrameworkClients: {},
    useFrameworkContext: useClients,
    useFrameworkMemo: useMemo,
    useFrameworkTrades: useTrades,
  },
);

export const useProbe = () => ({
  replace: use(Injection)[1],
  service: useService(),
});

export function verifyIdentity() {
  expectTypeOf<
    ServiceNode<{
      format: (value: string) => string;
      load: (
        injection: typeof initial,
      ) => (identifier: string) => Promise<string>;
      TIMEOUT: 100;
    }>
  >().toEqualTypeOf<{
    format: never;
    load: (identifier: string) => Promise<string>;
    TIMEOUT: never;
  }>();
  expectTypeOf<
    keyof ServiceNode<{ default: () => number }>
  >().toEqualTypeOf<never>();
  expectTypeOf<ServiceNode<{ default: () => () => string }>>().toEqualTypeOf<
    () => string
  >();

  const { rerender, result } = renderHook(useProbe, { wrapper: Provide });
  const first = result.current.service;

  expect(first.weekly()).toBe(21);
  rerender();
  expect(result.current.service).toBe(first);
  expect(result.current.service.weekly).toBe(first.weekly);

  const clientsChanged = { ...initial, clients: { amount: 14 } };
  act(result.current.replace.bind(undefined, clientsChanged));
  const second = result.current.service;

  expect(second.weekly).not.toBe(first.weekly);
  expect(second.weekly()).toBe(42);
  rerender();
  expect(result.current.service.weekly).toBe(second.weekly);

  act(
    result.current.replace.bind(undefined, {
      ...clientsChanged,
      trades: { amount: 4 },
    }),
  );
  expect(result.current.service.weekly).not.toBe(second.weekly);
  expect(result.current.service.weekly()).toBe(56);
}

test(
  "named operations keep their identity until their clients or named services change",
  verifyIdentity,
);

export const operations = enhanceOperations(
  "export default async () => []; export const detail = ({ services: { trades } }) => function (first, second) { return this.factor * (trades.amount + first + second); };",
  "/app/src/components/panel/async.ts",
  [{ index: "/app/src/services/trades/index.ts", segments: ["trades"] }],
);

export const useOperation: () => (
  this: { factor: number },
  first: number,
  second: number,
) => number = runInNewContext(
  operations.code
    .replaceAll(/^import .*$/gm, "")
    .replaceAll(/export default [^;]*;/g, "")
    .replaceAll("export ", "") + "\nuseAsync_detail;",
  { useAsync_detail_trades: useTrades, useAsyncMemo: useMemo },
);

export const useAsyncProbe = () => ({
  operation: useOperation(),
  replace: use(Injection)[1],
});

export function verifyAsyncIdentity() {
  const { rerender, result } = renderHook(useAsyncProbe, { wrapper: Provide });
  const first = result.current.operation;

  expect(first.call({ factor: 2 }, 4, 5)).toBe(24);
  rerender();
  expect(result.current.operation).toBe(first);
  act(
    result.current.replace.bind(undefined, {
      ...initial,
      trades: { amount: 10 },
    }),
  );
  expect(result.current.operation).not.toBe(first);
  expect(result.current.operation.call({ factor: 3 }, 4, 5)).toBe(57);
}

test(
  "named async operations forward caller arguments and keep identity while services stay",
  verifyAsyncIdentity,
);
