/**
 * Optional UI shells and scope components provided by the framework (`framework/ui`),
 * kept separate from core runtime primitives (`framework`).
 */

import { lazy } from "react";

export { Activity } from "./activity-view";

export { default as Commands } from "./commands";

export type { Command, CommandViewProps } from "./commands";

export { default as Deferred, deferred } from "./deferred";

export { default as PopoverBody } from "./popover";

export { ROOT_CLASS, portalContainer } from "./portal";

export const load = () => import("./dialog");

export const DialogScope = lazy(load);

export { default as ShortcutScope } from "./shortcut-scope";

export { TelemetryAnchor } from "./telemetry-scope";

export { default as ToastOutlet } from "./toasts";

export { ViewTransition } from "./transition";

export type { DeferredComponent, DeferredLoader, DeferredProps } from "./types";
