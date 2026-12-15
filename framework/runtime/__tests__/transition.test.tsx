import { cleanup, render } from "@testing-library/react";

import {
  prefersReducedMotion,
  transition,
  ViewTransition,
} from "#framework/runtime/transition";

export type StartArg = (() => void) | { types?: string[]; update?: () => void };

export const noop = () => undefined;

export const originalMatchMedia = window.matchMedia;
export const originalStartViewTransition = document.startViewTransition;

export const mockMatchMedia = (matches: boolean) => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn<(query: string) => MediaQueryList>((query: string) => ({
      addEventListener: vi.fn<() => void>(),
      addListener: vi.fn<() => void>(),
      dispatchEvent: vi.fn<() => boolean>(() => false),
      matches,
      media: query,
      onchange: null,
      removeEventListener: vi.fn<() => void>(),
      removeListener: vi.fn<() => void>(),
    })),
    writable: true,
  });
};

afterEach(() => {
  cleanup();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: originalMatchMedia,
    writable: true,
  });
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: originalStartViewTransition,
    writable: true,
  });
  vi.restoreAllMocks();
});

test("ViewTransition renders its children directly", () => {
  const shown = render(
    <ViewTransition name="hero">
      <p>Specimen</p>
    </ViewTransition>,
  );

  expect(shown.getByText("Specimen").textContent).toBe("Specimen");
});

test("transition uses document.startViewTransition with types when supported", () => {
  mockMatchMedia(false);
  const received: StartArg[] = [];

  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: vi.fn<(arg: StartArg) => void>((arg: StartArg) => {
      received.push(arg);

      if (typeof arg === "function") arg();
      else arg.update?.();
    }),
    writable: true,
  });

  const calls: string[] = [];

  transition("gallery-next", () => {
    calls.push("single");
  });
  transition(["gallery-prev", "gallery"], () => {
    calls.push("list");
  });
  transition(undefined, () => {
    calls.push("none");
  });

  expect(prefersReducedMotion()).toBe(false);
  expect(calls).toEqual(["single", "list", "none"]);
  expect(received[0]).toMatchObject({ types: ["gallery-next"] });
  expect(received[1]).toMatchObject({ types: ["gallery-prev", "gallery"] });
  expect(received[2]).toBeTypeOf("function");
});

test("transition falls back to callback-only startViewTransition when types option throws", () => {
  mockMatchMedia(false);
  const calls: string[] = [];

  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: vi.fn<(arg: StartArg) => void>((arg: StartArg) => {
      if (typeof arg !== "function")
        throw new TypeError("parameter 1 is not of type Function");

      arg();
    }),
    writable: true,
  });

  transition("gallery-next", () => {
    calls.push("fallback");
  });

  expect(calls).toEqual(["fallback"]);
});

test("transition falls back to React startTransition when startViewTransition is unavailable", () => {
  mockMatchMedia(false);
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: undefined,
    writable: true,
  });

  const calls: string[] = [];

  transition("gallery-next", () => {
    calls.push("react");
  });

  expect(calls).toEqual(["react"]);
});

test("transition commits immediately without starting a transition when reduced motion is enabled", () => {
  mockMatchMedia(true);
  const start = vi.fn<(arg: StartArg) => void>(noop);

  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: start,
    writable: true,
  });

  const calls: string[] = [];

  transition("gallery-next", () => {
    calls.push("immediate");
  });

  expect(prefersReducedMotion()).toBe(true);
  expect(calls).toEqual(["immediate"]);
  expect(start).not.toHaveBeenCalled();
});
