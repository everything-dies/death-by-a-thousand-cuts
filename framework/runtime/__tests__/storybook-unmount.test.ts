import { composeStory } from "@storybook/react";
import { act } from "@testing-library/react";
import { createElement, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";

import { observe, verify } from "#framework/storybook/errors.ts";

export const publish = (root: Root) =>
  root.render(createElement("p", null, "Live update"));

export const schedule = (root: Root) =>
  queueMicrotask(publish.bind(undefined, root));

// Deliver a live notification between teardown and React's final act flush.
export const unsubscribe = (root: Root) =>
  queueMicrotask(schedule.bind(undefined, root));

export const subscribe = (root: Root) => unsubscribe.bind(undefined, root);

export const read = () => 0;

export const Show = ({ root }: { root: Root }) => {
  useSyncExternalStore(subscribe.bind(undefined, root), read);

  return createElement("p", null, "Story");
};

export const complete = async (run: () => void) => run();

export async function verifyUnmount() {
  const container = document.createElement("div");
  const root = createRoot(container);

  const story = composeStory(
    {},
    { component: Show.bind(undefined, { root }), title: "Teardown" },
  );

  await story.run();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
  observe();

  try {
    await story.load();
    expect(container.textContent).toBe("Live update");
    verify();
  } finally {
    await act(complete.bind(undefined, root.unmount.bind(root)));
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
}

test(
  "Storybook keeps the act environment through asynchronous unmount work",
  verifyUnmount,
);
