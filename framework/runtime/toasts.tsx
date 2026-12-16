import type { ErrorInfo } from "react";
import { lazy, Suspense, useSyncExternalStore } from "react";

import { markResource, report, toasts } from "./errors";
import { Isolate } from "./isolate";
import type { ToastOutletProps } from "./toast-region";

export const subscribe = (listener: () => void) => toasts.subscribe(listener);

export const hasVisible = () => toasts.visibleToasts.length > 0;

export const loadRegion = () =>
  import("./toast-region").catch(
    markResource.bind(undefined, "framework/toasts", "toast-region"),
  );

export const Region = lazy(loadRegion);

export const reportRegionError = (
  cause: unknown,
  { componentStack }: ErrorInfo,
) => {
  report(cause, {
    componentStack,
    folder: "framework/toasts",
    handled: true,
    inline: true,
    source: "toast-region",
    surface: "resource",
  });
};

export const ToastOutlet = (props: ToastOutletProps) => {
  const visible = useSyncExternalStore(subscribe, hasVisible, hasVisible);

  return visible ? (
    <Isolate
      fallback={null}
      folder="framework/toasts"
      onError={reportRegionError}
      source="toast-region"
    >
      <Suspense fallback={null}>
        <Region {...props} />
      </Suspense>
    </Isolate>
  ) : null;
};

export default ToastOutlet;
