declare const __DBATC_TIAT_BRIDGE__: boolean;
declare const __DBATC_TIAT_BUILD_ID__: string;
declare const __DBATC_TIAT_ROUTES__: Record<string, string>;
declare const __DBATC_TIAT_FOLDERS__: string[];
declare const __DBATC_TIAT_SOURCES__: string[];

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

  if (typeof __DBATC_TIAT_BRIDGE__ === "undefined" || !__DBATC_TIAT_BRIDGE__)
    return restore.bind(undefined, idle);

  let dispose: (() => void) | undefined;
  let active = true;
  void import("./tiat-bridge.ts").then(({ installTiatBridge }) => {
      if (active) dispose = installTiatBridge({ buildId: __DBATC_TIAT_BUILD_ID__, routePatterns: __DBATC_TIAT_ROUTES__, staticFolders: __DBATC_TIAT_FOLDERS__, staticSources: __DBATC_TIAT_SOURCES__, router });
    });
  return () => { active = false; dispose?.(); restore(idle); };
};

if (typeof window !== "undefined") {
  window.__framework ??= {};
  window.__framework.idle ??= wait;
}
