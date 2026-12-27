import type {
  MutationCacheNotifyEvent,
  QueryCacheNotifyEvent,
  QueryKey,
} from "@tanstack/query-core";

import { isFunction } from "./errors.ts";
import { folderOf, queries, sourceOfMeta } from "./queries.ts";
import type {
  ActivityBusState,
  ActivityEvent,
  ActivityFilter,
  ActivityHandler,
  ActivityInput,
  ActivityKind,
  ActivityRegistration,
  ActivitySnapshot,
  ActivityStatus,
  OneOrMany,
} from "./types.ts";

export const DEFAULT_UI_FILTER: ActivityFilter = { live: false };

export const ROOT_FOLDER = "components/root";

export const bus: ActivityBusState = {
  queued: false,
  sequence: 0,
};

export const nextId = () => `act-${++bus.sequence}`;

export const isInFlight = (status: ActivityStatus) =>
  status === "pending" || status === "retrying";

export const isReadonlyList = <Value extends string>(
  value: OneOrMany<Value>,
): value is readonly Value[] => Array.isArray(value);

export const normalizeList = <Value extends string>(
  value: OneOrMany<Value>,
): readonly Value[] => (isReadonlyList(value) ? value : [value]);

export const matchesPattern = (
  expected: OneOrMany<string>,
  actual: string | undefined,
): boolean => {
  if (!actual) return false;

  for (const pattern of normalizeList(expected)) {
    if (pattern.endsWith("/**")) {
      const prefix = pattern.slice(0, -3);

      if (actual === prefix || actual.startsWith(`${prefix}/`)) return true;
    } else if (pattern.endsWith(".*")) {
      const prefix = pattern.slice(0, -2);

      if (actual === prefix || actual.startsWith(`${prefix}.`)) return true;
    } else if (pattern.endsWith("*")) {
      if (actual.startsWith(pattern.slice(0, -1))) return true;
    } else if (actual === pattern) {
      return true;
    }
  }

  return false;
};

export const matchesScope = (
  scopeFolder: string | undefined,
  eventFolder: string | undefined,
) => {
  if (!scopeFolder || scopeFolder === ROOT_FOLDER) return true;

  if (!eventFolder) return false;

  return (
    eventFolder === scopeFolder || eventFolder.startsWith(`${scopeFolder}/`)
  );
};

/** Evaluates a hybrid activity filter (declarative matcher object or predicate function) and optional folder scope. */
export const matchesActivity = (
  filter: ActivityFilter | undefined,
  event: ActivityEvent,
  scopeFolder?: string,
): boolean => {
  if (!matchesScope(scopeFolder, event.folder)) return false;

  if (!filter) return true;

  if (isFunction(filter)) return filter(event);

  if (filter.live !== undefined && event.live !== filter.live) return false;

  if (
    filter.kind !== undefined &&
    !normalizeList(filter.kind).includes(event.kind)
  )
    return false;

  if (
    filter.status !== undefined &&
    !normalizeList(filter.status).includes(event.status)
  )
    return false;

  if (
    filter.folder !== undefined &&
    !matchesPattern(filter.folder, event.folder)
  )
    return false;

  if (
    filter.service !== undefined &&
    !matchesPattern(filter.service, event.service)
  )
    return false;

  if (filter.path !== undefined && !matchesPattern(filter.path, event.path))
    return false;

  return true;
};

export const active = new Map<string, ActivityEvent>();
export const listeners = new Set<ActivityRegistration>();
export const watchers = new Set<() => void>();

export const readQueryKey = ({ queryKey }: { queryKey: QueryKey }): QueryKey =>
  queryKey;

export const describeReadKey = (queryKey: QueryKey) => {
  if (queryKey[2] === "operation") {
    const service = queryKey.slice(3, 5).map(String).join("#");

    return { folder: undefined, service, text: service };
  }

  const folder = String(queryKey[2]);

  return { folder, service: undefined, text: folder };
};

export const queryStatusOf = (
  actionType: string,
): undefined | { kind: ActivityKind; status: ActivityStatus } => {
  switch (actionType) {
    case "error":
      return { kind: "read", status: "failed" };
    case "fetch":
      return { kind: "read", status: "pending" };
    case "invalidate":
      return { kind: "stale", status: "stale" };
    case "success":
      return { kind: "read", status: "settled" };
    default:
      return undefined;
  }
};

export const statusCodeOf = (value: unknown) => {
  try {
    if (typeof value !== "object" || value === null || !("statusCode" in value))
      return undefined;

    const { statusCode } = value;

    return typeof statusCode === "number" && Number.isInteger(statusCode) &&
      statusCode >= 100 && statusCode <= 599
      ? statusCode
      : undefined;
  } catch {
    return undefined;
  }
};

export const handleQueryEvent = (event: QueryCacheNotifyEvent) => {
  if (event.type !== "updated") return;

  const queryKey = readQueryKey(event.query);

  if (queryKey[1] !== "read") return;

  const mapped = queryStatusOf(event.action.type);

  if (!mapped) return;

  const { folder, service, text } = describeReadKey(queryKey);

  emitActivity({
    folder,
    id: `query:${event.query.queryHash}`,
    kind: mapped.kind,
    live: event.query.meta?.frameworkLive === true,
    service,
    status: mapped.status,
    statusCode: statusCodeOf(
      event.action.type === "success" ? event.action.data :
        event.action.type === "error" ? event.action.error : undefined,
    ),
    text,
  });
};

export const handleMutationEvent = (event: MutationCacheNotifyEvent) => {
  if (event.type !== "updated") return;

  const folder = folderOf(event.mutation.meta);
  const source = sourceOfMeta(event.mutation.meta);
  const key = event.mutation.options.mutationKey ?? [source ?? "write"];
  const text = JSON.stringify(key);

  const service =
    Array.isArray(key) && key.length > 0
      ? key.map(String).join(".")
      : undefined;

  if (event.action.type === "pending")
    emitActivity({
      id: `mutation:${event.mutation.mutationId}`,
      folder,
      kind: "write",
      live: false,
      service,
      status: "pending",
      text,
    });
  else if (event.action.type === "success")
    emitActivity({
      id: `mutation:${event.mutation.mutationId}`,
      folder,
      kind: "write",
      live: false,
      service,
      status: "settled",
      statusCode: statusCodeOf(event.action.data),
      text,
    });
  else if (event.action.type === "error")
    emitActivity({
      error: event.action.error,
      id: `mutation:${event.mutation.mutationId}`,
      folder,
      kind: "write",
      live: false,
      service,
      status: "failed",
      statusCode: statusCodeOf(event.action.error),
      text,
    });
};

export const ensureBridge = () => {
  if (bus.detachCache) return;

  const stopQueries = queries.getQueryCache().subscribe(handleQueryEvent);

  const stopMutations = queries
    .getMutationCache()
    .subscribe(handleMutationEvent);

  bus.detachCache = () => {
    stopQueries();
    stopMutations();
    bus.detachCache = undefined;
  };
};

export const releaseBridge = () => {
  if (listeners.size === 0 && watchers.size === 0) {
    bus.detachCache?.();
    active.clear();
  }
};

export const notifyWatcher = (watcher: () => void) => {
  watcher();
};

export const flushWatchers = () => {
  bus.queued = false;
  watchers.forEach(notifyWatcher);
};

export const scheduleWatchers = () => {
  if (bus.queued || watchers.size === 0) return;

  bus.queued = true;
  queueMicrotask(flushWatchers);
};

/** Emits a structured activity event through the framework pipeline and updates live in-flight state. */
export const emitActivity = (input: ActivityInput): ActivityEvent => {
  const event: ActivityEvent = {
    at: input.at ?? Date.now(),
    attempt: input.attempt,
    durationMs: input.durationMs,
    error: input.error,
    folder: input.folder,
    id: input.id ?? nextId(),
    kind: input.kind,
    live: input.live ?? false,
    method: input.method,
    path: input.path,
    service: input.service,
    status: input.status,
    statusCode: input.statusCode,
    text: input.text,
  };

  if (isInFlight(event.status)) active.set(event.id, event);
  else active.delete(event.id);

  for (const registration of listeners)
    if (matchesActivity(registration.filter, event, registration.folder))
      registration.handler(event);

  scheduleWatchers();

  return event;
};

export const removeListener = (registration: ActivityRegistration) => {
  listeners.delete(registration);
  releaseBridge();
};

/** Registers a side-effect listener for matching framework activity events; returns an unsubscribe callback. */
export const registerActivityListener = (
  folder: string,
  handler: ActivityHandler,
  filter?: ActivityFilter,
) => {
  const registration: ActivityRegistration = { filter, folder, handler };
  listeners.add(registration);
  ensureBridge();

  return removeListener.bind(undefined, registration);
};

export const countActive = (filter?: ActivityFilter): number => {
  const effective = filter ?? DEFAULT_UI_FILTER;
  let total = 0;

  for (const entry of active.values())
    if (matchesActivity(effective, entry)) total += 1;

  return total;
};

export const IDLE_SNAPSHOT: ActivitySnapshot = Object.freeze({
  busy: false,
  count: 0,
});

export const BUSY_SNAPSHOT: ActivitySnapshot = Object.freeze({
  busy: true,
  count: 1,
});

export const snapshotOf = (
  count: number,
  only: "busy" | "count",
): ActivitySnapshot => {
  if (count === 0) return IDLE_SNAPSHOT;

  if (only === "busy") return BUSY_SNAPSHOT;

  return { busy: true, count };
};

export const removeWatcher = (watcher: () => void) => {
  watchers.delete(watcher);
  releaseBridge();
};

export const subscribeActivityWatcher = (watcher: () => void) => {
  watchers.add(watcher);
  ensureBridge();

  return removeWatcher.bind(undefined, watcher);
};

/** Resets in-flight tracking state (intended for test cleanup). */
export const clearActivity = () => {
  active.clear();
};
