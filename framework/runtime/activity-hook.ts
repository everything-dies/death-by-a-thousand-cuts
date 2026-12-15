import type { SnapshotRouter as Router } from "./types.ts";

export const load = () => import("./activity");

export const wait = async (router?: Router): Promise<void> => {
  const { whenIdle } = await load();

  return whenIdle(router);
};

export const ignore = () => undefined;

export const restore = (idle: () => Promise<void>) => {
  if (window.__framework?.idle === idle) window.__framework.idle = wait;
};

/** Defers the RxJS idle observer until a caller invokes `window.__framework.idle()`. */
export const subscribe = (router: Router, _receive: () => void) => {
  const idle = wait.bind(undefined, router);
  window.__framework ??= {};
  window.__framework.idle = idle;

  return restore.bind(undefined, idle);
};

if (typeof window !== "undefined") {
  window.__framework ??= {};
  window.__framework.idle ??= wait;
}
