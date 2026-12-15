import { createElement, Suspense as ReactSuspense } from "react";
import type { SuspenseProps } from "react";

// Only Storybook marks every fallback, including an empty fallback, for the ready assertion.
export const Suspense = ({ children, fallback }: SuspenseProps) =>
  createElement(
    ReactSuspense,
    { fallback: createElement("span", { "aria-busy": true }, fallback) },
    children,
  );
