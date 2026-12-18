import { createContext, use } from "react";

export const Interim = createContext(false);

export const attributes = {
  "aria-busy": true,
  "aria-hidden": true,
  inert: true,
} as const;

export const useInterim = () => use(Interim);

export const useAttributes = () => (useInterim() ? attributes : {});

/** Selector matching interim subtrees; consumers style it in their own CSS. */
export const SCOPE =
  ":is([aria-busy][inert], [aria-busy='true'] [aria-hidden='true'][inert])";
