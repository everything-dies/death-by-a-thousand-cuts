import { act, cleanup, render, screen } from "@testing-library/react";
import type { ComponentType } from "react";
import { useSyncExternalStore } from "react";

import { whenIdle } from "#framework/runtime/activity";
import { isDeferredPending } from "#framework/runtime/deferred";
import { Deferred, deferred } from "framework/ui";

afterEach(cleanup);

export const ReadyPanel = () => <button type="button">Loaded panel</button>;

export const LabelledBox = ({ label }: { label: string }) => (
  <section>{label}</section>
);

export const mountedEffects = new Set<string>();

export const noop = () => undefined;

export const readTrue = () => true;

export const subscribeMount = () => {
  mountedEffects.add("mounted");

  return noop;
};

export const EffectPanel = () => {
  useSyncExternalStore(subscribeMount, readTrue, readTrue);

  return <button type="button">Mounted</button>;
};

test("Deferred renders its fallback while loading and mounts once resolved", async () => {
  const pending = Promise.withResolvers<{ default: ComponentType }>();
  const load = () => pending.promise;

  render(
    <Deferred
      fallback={
        <button type="button" disabled>
          Loading panel
        </button>
      }
      load={load}
    />,
  );

  expect(
    screen
      .getByRole("button", { name: "Loading panel" })
      .hasAttribute("disabled"),
  ).toBe(true);

  await act(async () => {
    pending.resolve({ default: ReadyPanel });
    await pending.promise;
  });

  expect(
    await screen.findByRole("button", { name: "Loaded panel" }),
  ).toBeDefined();
  expect(screen.queryByRole("button", { name: "Loading panel" })).toBeNull();
});

test("Deferred mounts synchronously on remount once the loader has cached", async () => {
  const load = () => Promise.resolve({ default: ReadyPanel });
  const { unmount } = render(<Deferred load={load} />);

  expect(
    await screen.findByRole("button", { name: "Loaded panel" }),
  ).toBeDefined();

  unmount();

  render(
    <Deferred
      fallback={
        <button type="button" disabled>
          Should not show
        </button>
      }
      load={load}
    />,
  );

  expect(screen.getByRole("button", { name: "Loaded panel" })).toBeDefined();
  expect(screen.queryByRole("button", { name: "Should not show" })).toBeNull();
});

test("Deferred keeps its fallback without throwing when unmounted before resolution", async () => {
  const pending = Promise.withResolvers<{ default: ComponentType }>();
  const load = () => pending.promise;

  const { unmount } = render(
    <Deferred fallback={<span>Pending</span>} load={load} />,
  );

  expect(screen.getByText("Pending")).toBeDefined();
  unmount();

  await act(async () => {
    pending.resolve({ default: ReadyPanel });
    await pending.promise;
  });

  expect(screen.queryByRole("button", { name: "Loaded panel" })).toBeNull();
});

test("deferred() preloads typed components and mounts them synchronously on first render", async () => {
  const Box = deferred(() => Promise.resolve({ default: LabelledBox }));

  await Box.preload();

  render(<Box label="Preloaded table" />);

  expect(screen.getByText("Preloaded table")).toBeDefined();
});

test("whenIdle waits until a Deferred component has committed and subscribed its store", async () => {
  mountedEffects.clear();
  const pending = Promise.withResolvers<{ default: ComponentType }>();
  const load = () => pending.promise;

  render(<Deferred fallback={<span>Wait</span>} load={load} />);
  expect(isDeferredPending()).toBe(true);

  const settled = whenIdle().then(() => mountedEffects.has("mounted"));

  await act(async () => {
    pending.resolve({ default: EffectPanel });
    await pending.promise;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 60);
    });
  });

  expect(await settled).toBe(true);
  expect(isDeferredPending()).toBe(false);
  expect(screen.getByRole("button", { name: "Mounted" })).toBeDefined();
});
