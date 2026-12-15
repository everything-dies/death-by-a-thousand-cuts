import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { ChangeEvent, Dispatch, ReactNode, SetStateAction } from "react";
import { lazy, useState } from "react";

import { Interim } from "#framework/runtime/interim";
import { PopoverBody } from "framework/ui";

afterEach(cleanup);

export const updateValue = (
  setValue: Dispatch<SetStateAction<string>>,
  event: ChangeEvent<HTMLInputElement>,
) => setValue(event.target.value);

export const StatefulForm = () => {
  const [value, setValue] = useState("");

  return (
    <input
      aria-label="Draft"
      onChange={updateValue.bind(undefined, setValue)}
      value={value}
    />
  );
};

export const dispatchToggle = (
  element: HTMLElement,
  type: "beforetoggle" | "toggle",
  newState: "closed" | "open",
) => {
  const event = new Event(type);
  Object.defineProperty(event, "newState", { value: newState });
  element.dispatchEvent(event);
};

export const stubAnimations = (
  element: HTMLElement | null,
  finished: Promise<void>,
) => {
  if (!element) return;

  Object.defineProperty(element, "getAnimations", {
    configurable: true,
    value: () => [{ finished }],
  });
};

test("PopoverBody defers mounting until its popover trigger is clicked", () => {
  render(
    <section>
      <button popoverTarget="demo-popover" type="button">
        Open
      </button>
      <div id="demo-popover" popover="auto">
        <PopoverBody popoverId="demo-popover">
          <span>Loaded content</span>
        </PopoverBody>
      </div>
    </section>,
  );

  expect(screen.queryByText("Loaded content")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  expect(screen.getByText("Loaded content")).toBeDefined();
});

test("PopoverBody shows its fallback while a lazy body is loading", async () => {
  const deferred = Promise.withResolvers<{ default: () => ReactNode }>();
  const LazyContent = lazy(() => deferred.promise);

  render(
    <section>
      <button popoverTarget="lazy-popover" type="button">
        Open lazy
      </button>
      <div id="lazy-popover" popover="auto">
        <PopoverBody
          fallback={<output>Loading panel…</output>}
          popoverId="lazy-popover"
        >
          <LazyContent />
        </PopoverBody>
      </div>
    </section>,
  );

  expect(screen.queryByText("Loading panel…")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open lazy" }));
  expect(screen.getByText("Loading panel…")).toBeDefined();

  await act(async () => {
    deferred.resolve({ default: () => <span>Ready panel</span> });
    await deferred.promise;
  });

  expect(await screen.findByText("Ready panel")).toBeDefined();
  expect(screen.queryByText("Loading panel…")).toBeNull();
});

test("PopoverBody unmounts on close and resets state when reopened", () => {
  render(
    <section>
      <button popoverTarget="account-popover" type="button">
        Sign in
      </button>
      <div id="account-popover" popover="auto">
        <PopoverBody popoverId="account-popover">
          <StatefulForm />
        </PopoverBody>
      </div>
    </section>,
  );

  const popover = document.getElementById("account-popover");
  expect(popover).not.toBeNull();
  expect(screen.queryByLabelText("Draft")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

  const input = screen.getByLabelText<HTMLInputElement>("Draft");
  fireEvent.change(input, { target: { value: "emilys" } });
  expect(input.value).toBe("emilys");

  act(() => {
    if (popover) dispatchToggle(popover, "toggle", "closed");
  });

  expect(screen.queryByLabelText("Draft")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect(screen.getByLabelText<HTMLInputElement>("Draft").value).toBe("");
});

test("PopoverBody waits for running exit animations before unmounting and cancels if reopened", async () => {
  render(
    <section>
      <button popoverTarget="animated-popover" type="button">
        Open
      </button>
      <div id="animated-popover" popover="auto">
        <PopoverBody popoverId="animated-popover">
          <span>Animated content</span>
        </PopoverBody>
      </div>
    </section>,
  );

  const popover = document.getElementById("animated-popover");
  expect(popover).not.toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  expect(screen.getByText("Animated content")).toBeDefined();

  const first = Promise.withResolvers<void>();
  stubAnimations(popover, first.promise);

  act(() => {
    if (popover) dispatchToggle(popover, "toggle", "closed");
  });

  // Still mounted while exit transition runs.
  expect(screen.getByText("Animated content")).toBeDefined();

  // Reopen mid-exit cancels pending unmount.
  act(() => {
    if (popover) dispatchToggle(popover, "beforetoggle", "open");
  });

  await act(async () => {
    first.resolve();
    await Promise.resolve();
  });

  expect(screen.getByText("Animated content")).toBeDefined();

  // Closing again with an animation that finishes cleanly unmounts.
  const second = Promise.withResolvers<void>();
  stubAnimations(popover, second.promise);

  act(() => {
    if (popover) dispatchToggle(popover, "toggle", "closed");
  });

  expect(screen.getByText("Animated content")).toBeDefined();

  await act(async () => {
    second.resolve();
    await Promise.resolve();
  });

  expect(screen.queryByText("Animated content")).toBeNull();
});

test("PopoverBody mounts immediately when inline or interim", () => {
  const { rerender } = render(
    <PopoverBody>
      <span>Inline content</span>
    </PopoverBody>,
  );

  expect(screen.getByText("Inline content")).toBeDefined();

  rerender(
    <Interim value>
      <PopoverBody popoverId="interim-popover">
        <span>Interim content</span>
      </PopoverBody>
    </Interim>,
  );

  expect(screen.getByText("Interim content")).toBeDefined();
});
