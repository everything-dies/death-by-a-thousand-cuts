import {
  startTransition,
  useCallback,
  useState,
  useSyncExternalStore,
} from "react";
import type { Dispatch, SetStateAction } from "react";

import {
  countActive,
  IDLE_SNAPSHOT,
  snapshotOf,
  subscribeActivityWatcher,
} from "./activity-bus.ts";
import type {
  ActivityFilter,
  ActivityHolder,
  ActivitySnapshot,
  ActivityViewProps,
} from "./types.ts";

export const ignore = () => undefined;

export const createHolder = (): ActivityHolder => ({ current: IDLE_SNAPSHOT });

export const clearTimer = (holder: ActivityHolder) => {
  if (holder.timer !== undefined) {
    clearTimeout(holder.timer);
    holder.timer = undefined;
  }
};

export const reconcileSnapshot = (
  where: ActivityFilter | undefined,
  only: "busy" | "count",
  previous: ActivitySnapshot,
): ActivitySnapshot => {
  const count = countActive(where);
  const busy = count > 0;

  if (previous.busy === busy && (only === "busy" || previous.count === count))
    return previous;

  return snapshotOf(count, only);
};

export const commitSnapshot = (
  setSnapshot: Dispatch<SetStateAction<ActivitySnapshot>>,
  next: ActivitySnapshot,
) => {
  setSnapshot(next);
};

export const applySnapshot = (
  holder: ActivityHolder,
  where: ActivityFilter | undefined,
  only: "busy" | "count",
  setSnapshot: Dispatch<SetStateAction<ActivitySnapshot>>,
) => {
  holder.timer = undefined;
  const next = reconcileSnapshot(where, only, holder.current);

  if (next === holder.current) return;

  holder.current = next;
  startTransition(commitSnapshot.bind(undefined, setSnapshot, next));
};

export const syncSnapshot = (
  holder: ActivityHolder,
  where: ActivityFilter | undefined,
  only: "busy" | "count",
  delay: number,
  setSnapshot: Dispatch<SetStateAction<ActivitySnapshot>>,
) => {
  const next = reconcileSnapshot(where, only, holder.current);

  if (next === holder.current) {
    if (!next.busy) clearTimer(holder);

    return;
  }

  if (delay > 0 && !holder.current.busy && next.busy) {
    if (holder.timer === undefined)
      holder.timer = setTimeout(
        applySnapshot.bind(undefined, holder, where, only, setSnapshot),
        delay,
      );

    return;
  }

  clearTimer(holder);
  holder.current = next;
  startTransition(commitSnapshot.bind(undefined, setSnapshot, next));
};

export const detachActivity = (holder: ActivityHolder, stop: () => void) => {
  clearTimer(holder);
  stop();
};

export const attachActivity = (
  holder: ActivityHolder,
  where: ActivityFilter | undefined,
  only: "busy" | "count",
  delay: number,
  setSnapshot: Dispatch<SetStateAction<ActivitySnapshot>>,
) => {
  const sync = syncSnapshot.bind(
    undefined,
    holder,
    where,
    only,
    delay,
    setSnapshot,
  );

  const stop = subscribeActivityWatcher(sync);
  sync();

  return detachActivity.bind(undefined, holder, stop);
};

/**
 * Reactive UI boundary over the framework activity bus. Subscribes after commit with a
 * constant snapshot and updates inside a transition only when the filtered busy/count state
 * actually transitions. Optional `delay` suppresses spinner flash on fast requests while
 * clearing immediately once idle.
 */
export const Activity = ({
  children,
  delay = 0,
  only = "busy",
  where,
}: ActivityViewProps) => {
  const [holder] = useState(createHolder);
  const [snapshot, setSnapshot] = useState<ActivitySnapshot>(IDLE_SNAPSHOT);

  const subscribe = useCallback(
    () => attachActivity(holder, where, only, delay, setSnapshot),
    [holder, where, only, delay],
  );

  useSyncExternalStore(subscribe, ignore, ignore);

  return children(snapshot);
};
