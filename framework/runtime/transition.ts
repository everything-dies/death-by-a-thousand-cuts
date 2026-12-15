import { addTransitionType, startTransition, ViewTransition } from "react";

import { isText } from "./errors.ts";

export { ViewTransition };

export const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export const normalizeTypes = (
  types: readonly string[] | string | undefined,
): string[] => {
  if (!types) return [];

  if (isText(types)) return [types];

  return types.filter(Boolean);
};

export const runWithTypes = (types: readonly string[], action: () => void) => {
  for (const type of types) addTransitionType(type);

  action();
};

export const settleCommit = (resolve: () => void) => {
  setTimeout(resolve, 0);
};

export const commitView = (action: () => void) => {
  action();

  return new Promise<void>(settleCommit);
};

export const startView = (types: readonly string[], action: () => void) => {
  const start =
    typeof document !== "undefined" &&
    typeof document.startViewTransition === "function"
      ? document.startViewTransition.bind(document)
      : undefined;

  if (!start) {
    startTransition(runWithTypes.bind(undefined, types, action));

    return;
  }

  const update = commitView.bind(undefined, action);

  if (!types.length) {
    start(update);

    return;
  }

  try {
    start({ types: [...types], update });
  } catch {
    start(update);
  }
};

/**
 * Runs a state, session, or route update inside a browser View Transition (with optional View
 * Transition types), falling back to a React Transition when the document API is unavailable.
 * Respects `prefers-reduced-motion: reduce` by committing immediately without animation.
 */
export const transition = (
  types: readonly string[] | string | undefined,
  action: () => void,
) => {
  if (prefersReducedMotion()) {
    action();

    return;
  }

  startView(normalizeTypes(types), action);
};
