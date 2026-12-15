import type { Dispatch, ReactNode, SetStateAction } from "react";
import { Suspense, useState, useSyncExternalStore } from "react";

import { isFunction, isObject } from "./errors";
import { useInterim } from "./interim.ts";
import type { PopoverCloseToken, PopoverLifecycleState } from "./types.ts";

export const ignore = () => undefined;

export const readFalse = () => false;

export const readValue = (opened: boolean) => opened;

export const createLifecycle = (): PopoverLifecycleState => ({});

export const isElement = (target: EventTarget | null): target is Element =>
  isObject(target) && "closest" in target && isFunction(target.closest);

export const isPopoverOpen = (popover: HTMLElement | null) => {
  if (!popover) return false;

  try {
    return popover.matches(":popover-open");
  } catch {
    return false;
  }
};

export const cancelPendingClose = (lifecycle: PopoverLifecycleState) => {
  lifecycle.cancel?.();
  lifecycle.cancel = undefined;
};

export const cancelToken = (token: PopoverCloseToken) => {
  token.cancelled = true;
};

export const readFinished = (animation: Animation) => animation.finished;

export const finishClose = (
  token: PopoverCloseToken,
  lifecycle: PopoverLifecycleState,
  popover: HTMLElement | null,
  setOpened: Dispatch<SetStateAction<boolean>>,
) => {
  if (token.cancelled) return;

  lifecycle.cancel = undefined;

  if (!isPopoverOpen(popover)) setOpened(false);
};

export const readAnimations = (popover: HTMLElement | null): Animation[] => {
  if (!popover) return [];

  try {
    return popover.getAnimations();
  } catch {
    return [];
  }
};

export const scheduleUnmount = (
  lifecycle: PopoverLifecycleState,
  popover: HTMLElement | null,
  setOpened: Dispatch<SetStateAction<boolean>>,
) => {
  cancelPendingClose(lifecycle);

  const animations = readAnimations(popover);

  if (animations.length === 0) {
    setOpened(false);

    return;
  }

  const token: PopoverCloseToken = { cancelled: false };
  lifecycle.cancel = cancelToken.bind(undefined, token);

  void Promise.allSettled(animations.map(readFinished)).then(
    finishClose.bind(undefined, token, lifecycle, popover, setOpened),
  );
};

export const handleClick = (
  popoverId: string,
  lifecycle: PopoverLifecycleState,
  setOpened: Dispatch<SetStateAction<boolean>>,
  event: Event,
) => {
  if (!isElement(event.target)) return;

  const trigger = event.target.closest("[popovertarget]");

  if (
    trigger?.getAttribute("popovertarget") !== popoverId ||
    trigger.getAttribute("popovertargetaction") === "hide"
  )
    return;

  const popover = document.getElementById(popoverId);

  if (isPopoverOpen(popover)) return;

  cancelPendingClose(lifecycle);
  setOpened(true);
};

export const handleBeforeToggle = (
  lifecycle: PopoverLifecycleState,
  setOpened: Dispatch<SetStateAction<boolean>>,
  event: Event,
) => {
  if ("newState" in event && event.newState === "open") {
    cancelPendingClose(lifecycle);
    setOpened(true);
  }
};

export const handleToggle = (
  lifecycle: PopoverLifecycleState,
  popover: HTMLElement | null,
  setOpened: Dispatch<SetStateAction<boolean>>,
  event: Event,
) => {
  if (!("newState" in event)) return;

  if (event.newState === "open") {
    cancelPendingClose(lifecycle);
    setOpened(true);
  } else if (event.newState === "closed") {
    scheduleUnmount(lifecycle, popover, setOpened);
  }
};

export const detach = (
  lifecycle: PopoverLifecycleState,
  onClick: EventListener,
  popover: HTMLElement | null,
  onBeforeToggle: EventListener,
  onToggle: EventListener,
) => {
  cancelPendingClose(lifecycle);
  document.removeEventListener("click", onClick, true);
  popover?.removeEventListener("beforetoggle", onBeforeToggle);
  popover?.removeEventListener("toggle", onToggle);
};

export const listen = (
  popoverId: string,
  lifecycle: PopoverLifecycleState,
  setOpened: Dispatch<SetStateAction<boolean>>,
) => {
  if (typeof document === "undefined") return ignore;

  const popover = document.getElementById(popoverId);

  if (isPopoverOpen(popover)) {
    cancelPendingClose(lifecycle);
    setOpened(true);
  }

  const onClick = handleClick.bind(undefined, popoverId, lifecycle, setOpened);

  const onBeforeToggle = handleBeforeToggle.bind(
    undefined,
    lifecycle,
    setOpened,
  );

  const onToggle = handleToggle.bind(undefined, lifecycle, popover, setOpened);

  document.addEventListener("click", onClick, true);
  popover?.addEventListener("beforetoggle", onBeforeToggle);
  popover?.addEventListener("toggle", onToggle);

  return detach.bind(
    undefined,
    lifecycle,
    onClick,
    popover,
    onBeforeToggle,
    onToggle,
  );
};

export const noopSubscribe = () => ignore;

/**
 * Owns the mount and unmount lifecycle of a native HTML popover's body: mounts lazily on
 * open and unmounts after close (waiting for any active CSS exit transition to finish) so
 * form state and errors reset cleanly on every visit.
 */
export const PopoverBody = ({
  children,
  fallback = null,
  popoverId,
}: {
  children: ReactNode;
  fallback?: ReactNode;
  popoverId?: string;
}): ReactNode => {
  const interim = useInterim();
  const [opened, setOpened] = useState(false);
  const [lifecycle] = useState(createLifecycle);
  const inline = !popoverId || interim;
  const active = opened || inline;

  useSyncExternalStore(
    inline
      ? noopSubscribe
      : listen.bind(undefined, popoverId, lifecycle, setOpened),
    readValue.bind(undefined, active),
    readFalse,
  );

  return active ? <Suspense fallback={fallback}>{children}</Suspense> : null;
};

export default PopoverBody;
