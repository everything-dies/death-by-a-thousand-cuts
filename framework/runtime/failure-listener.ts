import { useSyncExternalStore } from "react";

import { registerFailureListener } from "./errors.ts";
import type { FailureHandler } from "./types.ts";

export const ignore = () => undefined;

export const subscribe = (
  folder: string,
  handler: FailureHandler,
  _notify: () => void,
) => registerFailureListener(folder, handler);

/** Attaches a folder's `failure.ts` listener for its mount lifetime without re-rendering on failures. */
export const useFailureListener = (folder: string, handler: FailureHandler) => {
  useSyncExternalStore(
    subscribe.bind(undefined, folder, handler),
    ignore,
    ignore,
  );
};
