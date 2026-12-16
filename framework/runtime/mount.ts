import type { ComponentType } from "react";
import { createElement, startTransition } from "react";
import { createRoot } from "react-dom/client";

import { callbacks, report } from "./errors";
import { prepareRoute } from "./route";

export type MountOptions = {
  element?: Element | string;
  onBeforeMount?: () => void | Promise<void>;
};

export async function mount(
  Root: ComponentType,
  options?: MountOptions,
): Promise<void> {
  await options?.onBeforeMount?.();
  await prepareRoute();

  const { element = "root" } = options ?? {};
  const container =
    typeof element === "string" ? document.getElementById(element) : element;
  if (!container) throw new Error("The app requires a root element.");

  const application = createRoot(container, callbacks);
  startTransition(() => application.render(createElement(Root)));
}

export function bootstrap(
  Root: ComponentType,
  options?: MountOptions,
): Promise<void> {
  return mount(Root, options).catch((cause) =>
    report(cause, {
      folder: "app",
      handled: false,
      source: "startup",
      surface: "route",
    }),
  );
}
