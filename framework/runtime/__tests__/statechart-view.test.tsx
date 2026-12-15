import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { ErrorBoundary } from "react-error-boundary";
import { expect, test, vi } from "vitest";

import { useStatechart } from "#framework/runtime/statechart";
import {
  Hold,
  useStatechart as useStoryStatechart,
} from "#framework/storybook/statechart.ts";

export const start = () => ({ hidden: 0, shown: "current" });

export const advance = ({
  context: { hidden },
}: {
  context: { hidden: number };
}) => ({ hidden: hidden + 1 });

export const select = ({ shown }: { shown: string }) => ({ shown });

export const describe = () => ({
  following: { on: { finish: "finished", hidden: { actions: advance } } },
  finished: {},
});

export const chart = {
  context: start,
  id: "selection",
  services: {},
  states: describe,
  version: "test",
  view: { select },
};

export const calls = vi.fn<() => void>();

export const useFlow = () => {
  const state = useStatechart<
    ReturnType<typeof start>,
    object,
    object,
    ReturnType<typeof select>
  >(chart, {});

  calls();

  return state;
};

export const Boundary = ({ children }: { children: ReactNode }) => (
  <ErrorBoundary fallback={<p>Failure</p>}>{children}</ErrorBoundary>
);

export function verify() {
  calls.mockClear();
  const { result, unmount } = renderHook(useFlow, { wrapper: Boundary });

  try {
    const count = calls.mock.calls.length;
    act(result.current.send.bind(undefined, { type: "hidden" }));
    expect(calls).toHaveBeenCalledTimes(count);
    expect(result.current.context).toEqual({ shown: "current" });
    act(result.current.send.bind(undefined, { type: "finish" }));
    expect(result.current).toMatchObject({ finished: true });
    expect(calls).toHaveBeenCalledTimes(count + 1);
  } finally {
    unmount();
  }
}

test(
  "XState selects the visible context and still publishes state tags",
  verify,
);

export const usePersistedFlow = () =>
  useStatechart<
    ReturnType<typeof start>,
    object,
    object,
    ReturnType<typeof select>
  >({ ...chart, id: "persisted-selection", persist: true }, {});

export function verifyPersistence() {
  sessionStorage.clear();
  const writing = vi.spyOn(Storage.prototype, "setItem");

  const { rerender, result, unmount } = renderHook(usePersistedFlow, {
    wrapper: Boundary,
  });

  try {
    expect(writing).toHaveBeenCalledTimes(1);
    act(result.current.send.bind(undefined, { type: "finish" }));
    expect(result.current).toMatchObject({ finished: true });
    expect(writing).toHaveBeenCalledTimes(2);
    rerender();
    expect(result.current).toMatchObject({ finished: true });
    expect(writing).toHaveBeenCalledTimes(2);
  } finally {
    unmount();
    writing.mockRestore();
    sessionStorage.clear();
  }
}

test(
  "a persisted flow keeps its actor and avoids duplicate writes across renders",
  verifyPersistence,
);

export const useHeldFlow = () =>
  useStoryStatechart<
    ReturnType<typeof start>,
    object,
    object,
    ReturnType<typeof select>
  >(chart, {});

export const HoldBoundary = ({ children }: { children: ReactNode }) => (
  <Boundary>
    <Hold context={{ shown: "Example" }} id="selection" state="finished">
      {children}
    </Hold>
  </Boundary>
);

export function verifyHeldFlow() {
  const { rerender, result, unmount } = renderHook(useHeldFlow, {
    wrapper: HoldBoundary,
  });

  try {
    expect(result.current).toMatchObject({
      context: { shown: "Example" },
      finished: true,
      following: false,
    });
    act(result.current.send.bind(undefined, { type: "hidden" }));
    rerender();
    expect(result.current).toMatchObject({
      context: { shown: "Example" },
      finished: true,
      following: false,
    });
  } finally {
    unmount();
  }
}

test(
  "a held story passes its example snapshot through the chart hook and stays in that state",
  verifyHeldFlow,
);
