import { useSyncExternalStore } from "react";

import { registerActivityListener } from "./activity-bus.ts";
import type { ActivityFilter, ActivityHandler } from "./types.ts";

export const ignore = () => undefined;

export const subscribe = (
  folder: string,
  handler: ActivityHandler,
  filter: ActivityFilter | undefined,
  _notify: () => void,
) => registerActivityListener(folder, handler, filter);

/** Attaches a folder's `activity.ts` listener for its mount lifetime without re-rendering on activity. */
export const useActivityListener = (
  folder: string,
  handler: ActivityHandler,
  filter?: ActivityFilter,
) => {
  useSyncExternalStore(
    subscribe.bind(undefined, folder, handler, filter),
    ignore,
    ignore,
  );
};
