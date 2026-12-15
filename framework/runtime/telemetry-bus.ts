import { Predicate } from "effect";

import { matchesPattern, normalizeList, ROOT_FOLDER } from "./activity-bus";
import {
  attachTelemetrySensors,
  flushAbandonedForms,
  recordPageVisit,
  resetTelemetrySensors,
  scrollDepth,
} from "./telemetry-sensors";
import type {
  OneOrMany,
  TelemetryBoundaryKind,
  TelemetryBusState,
  TelemetryDescriptorReader,
  TelemetryDraft,
  TelemetryEvent,
  TelemetryFilter,
  TelemetryHandler,
  TelemetryMeta,
  TelemetryMetaValue,
  TelemetryPendingClick,
  TelemetryRegistration,
  TelemetryRelay,
  TelemetryRelayDetail,
  TelemetrySensorBridge,
  TelemetryTrailNode,
} from "./types";

export const TELEMETRY_EVENT = "telemetry";

export const MAX_HISTORY = 50;

export const rootTelemetryTarget = new EventTarget();

export const telemetryListeners = new Set<TelemetryRegistration>();

export const telemetryWatchers = new Set<() => void>();

export const telemetryElements = new Map<Element, EventTarget>();

export const telemetryRefs = new Map<
  EventTarget,
  (element: Element | null) => (() => void) | undefined
>();

export const telemetryDescriptors = new Map<
  EventTarget,
  TelemetryDescriptorReader
>();

export const telemetryState: TelemetryBusState = {
  history: Object.freeze([]),
  last: 0,
  queued: false,
  route: "",
  routeStarted: 0,
  sequence: 0,
  sessionId: "",
  started: 0,
  visitId: "",
};

export const telemetryId = () => crypto.randomUUID();

export const isSafeMetaEntry = (
  entry: readonly [string, TelemetryMetaValue],
): boolean => {
  const value = entry[1];

  return (
    value === null ||
    value === undefined ||
    Predicate.isString(value) ||
    Predicate.isBoolean(value) ||
    (Predicate.isNumber(value) && Number.isFinite(value))
  );
};

export const sanitizeMeta = (meta?: TelemetryMeta): TelemetryMeta | undefined =>
  meta &&
  Object.freeze(
    Object.fromEntries(Object.entries(meta).filter(isSafeMetaEntry)),
  );

export const isRelayDetail = (value: unknown): value is TelemetryRelayDetail =>
  Predicate.isObject(value) &&
  "kind" in value &&
  Predicate.isString(value.kind) &&
  "trail" in value &&
  Array.isArray(value.trail);

export const readRelayDetail = (
  event: Event,
): TelemetryRelayDetail | undefined => {
  if (!("detail" in event)) return undefined;

  return isRelayDetail(event.detail) ? event.detail : undefined;
};

export const nodeMatchesFolder = (
  expected: OneOrMany<string>,
  node: TelemetryTrailNode,
) => matchesPattern(expected, node.folder);

export const nodeMatchesName = (
  expected: OneOrMany<string>,
  node: TelemetryTrailNode,
) => matchesPattern(expected, node.name);

export const nodeMatchesBoundaryKind = (
  expected: readonly TelemetryBoundaryKind[],
  node: TelemetryTrailNode,
) => node.kind !== "action" && expected.includes(node.kind);

export const matchesTelemetry = (
  filter: TelemetryFilter | undefined,
  event: TelemetryEvent,
): boolean => {
  if (!filter) return true;

  if (Predicate.isFunction(filter)) return filter(event);

  if (
    filter.kind !== undefined &&
    !normalizeList(filter.kind).includes(event.kind)
  )
    return false;

  if (filter.route !== undefined && !matchesPattern(filter.route, event.route))
    return false;

  if (
    filter.folder !== undefined &&
    !event.trail.some(nodeMatchesFolder.bind(undefined, filter.folder)) &&
    !matchesPattern(filter.folder, event.intent?.folder)
  )
    return false;

  if (
    filter.name !== undefined &&
    !event.trail.some(nodeMatchesName.bind(undefined, filter.name))
  )
    return false;

  if (filter.boundaryKind !== undefined) {
    const allowed = normalizeList(filter.boundaryKind);

    if (!event.trail.some(nodeMatchesBoundaryKind.bind(undefined, allowed)))
      return false;
  }

  return true;
};

export const readNodeName = (node: TelemetryTrailNode) => node.name;

export const narrativeOf = (detail: TelemetryRelayDetail) => {
  const name = detail.target?.label ? `"${detail.target.label}"` : "element";
  const place = detail.trail.map(readNodeName).join(" · ");

  switch (detail.kind) {
    case "click":
      return `Clicked ${name}${place ? ` in ${place}` : ""}`;
    case "dead_click":
      return `Dead click on ${name}${place ? ` in ${place}` : ""}`;
    case "form_abandon":
      return `Abandoned form${place ? ` in ${place}` : ""}`;
    case "form_field":
      return `Focused ${name}${place ? ` in ${place}` : ""}`;
    case "form_submit":
      return `Submitted form${place ? ` in ${place}` : ""}`;
    case "hover_dwell":
      return `Hovered ${name}${place ? ` in ${place}` : ""}`;
    case "intent":
      return `Triggered ${detail.intent?.handler ?? "action"}${place ? ` in ${place}` : ""}`;
    case "pageview":
      return `Entered ${place || detail.route || "page"}`;
    case "rage_click":
      return `Rage clicked ${name}${place ? ` in ${place}` : ""}`;
    case "route_leave":
      return `Left ${place || detail.route || "page"}`;
    case "scroll":
      return `Scrolled ${place || detail.route || "page"} to ${detail.metrics?.scrollPct ?? 0}%`;
    case "session_pause":
      return `Paused session (${detail.metrics?.durationMs ?? 0}ms)`;
    case "session_start":
      return "Started session";
    case "toggle":
      return `${detail.metrics?.open ? "Opened" : "Closed"} ${name}${place ? ` in ${place}` : ""}`;
  }
};

export const freezeTrailNode = (node: TelemetryTrailNode): TelemetryTrailNode =>
  Object.freeze({
    ...node,
    meta: sanitizeMeta(node.meta),
  });

export const getTelemetrySession = (
  now = Date.now(),
): TelemetryEvent["session"] => {
  if (!telemetryState.sessionId) telemetryState.sessionId = telemetryId();

  if (!telemetryState.visitId) telemetryState.visitId = telemetryId();

  if (!telemetryState.started) telemetryState.started = now;

  return Object.freeze({
    deltaMs: telemetryState.last ? now - telemetryState.last : 0,
    elapsedMs: now - telemetryState.started,
    id: telemetryState.sessionId,
    seq: telemetryState.sequence + 1,
    visitId: telemetryState.visitId,
  });
};

export const snapshotTelemetry = (
  detail: TelemetryRelayDetail,
  stamp: boolean,
): TelemetryEvent => {
  const now = detail.at ?? Date.now();
  const session = getTelemetrySession(now);

  if (stamp) {
    telemetryState.sequence += 1;
    telemetryState.last = now;
  }

  const trail = Object.freeze(detail.trail.map(freezeTrailNode));

  return Object.freeze({
    at: now,
    id: stamp ? telemetryId() : "",
    intent: detail.intent && Object.freeze({ ...detail.intent }),
    kind: detail.kind,
    metrics: detail.metrics && Object.freeze({ ...detail.metrics }),
    narrative: narrativeOf(detail),
    route: detail.route ?? telemetryState.route,
    session,
    target: detail.target && Object.freeze({ ...detail.target }),
    trail,
  });
};

export const notifyTelemetry = (
  registration: TelemetryRegistration,
  event: TelemetryEvent,
) => {
  try {
    if (matchesTelemetry(registration.filter, event))
      registration.handler(event);
  } catch {
    /* Observers must not interrupt application work. */
  }
};

export const flushTelemetryWatchers = () => {
  telemetryState.queued = false;

  for (const watcher of telemetryWatchers) watcher();
};

export const receiveTelemetry = (event: Event) => {
  const detail = readRelayDetail(event);

  if (!detail) return;

  const snapshot = snapshotTelemetry(detail, true);

  telemetryState.history = Object.freeze([
    ...telemetryState.history.slice(-(MAX_HISTORY - 1)),
    snapshot,
  ]);

  for (const registration of telemetryListeners)
    if (!registration.folder || registration.folder === ROOT_FOLDER)
      notifyTelemetry(registration, snapshot);

  if (!telemetryState.queued && telemetryWatchers.size) {
    telemetryState.queued = true;
    queueMicrotask(flushTelemetryWatchers);
  }
};

rootTelemetryTarget.addEventListener(TELEMETRY_EVENT, receiveTelemetry);

export const setRelayDescriptor = (
  target: EventTarget,
  readDescriptor: TelemetryDescriptorReader,
) => {
  telemetryDescriptors.set(target, readDescriptor);
};

export const clearRelayDescriptor = (target: EventTarget) => {
  telemetryDescriptors.delete(target);
};

export const handleRelayEvent = (
  folder: string,
  target: EventTarget,
  parent: EventTarget,
  fallbackRead: TelemetryDescriptorReader | undefined,
  event: Event,
) => {
  const detail = readRelayDetail(event);

  if (!detail) return;

  try {
    const read = telemetryDescriptors.get(target) ?? fallbackRead;
    const descriptor = read?.();

    if (descriptor)
      detail.trail.unshift({
        folder,
        kind: descriptor.kind,
        meta: sanitizeMeta(descriptor.meta),
        name: descriptor.name,
      });
  } catch {
    /* Descriptors must not interrupt application work. */
  }

  for (const registration of telemetryListeners)
    if (registration.folder === folder && folder !== ROOT_FOLDER)
      notifyTelemetry(registration, snapshotTelemetry(detail, false));

  parent.dispatchEvent(new CustomEvent(TELEMETRY_EVENT, { detail }));
};

export const detachRelay = (
  target: EventTarget,
  listener: (event: Event) => void,
) => {
  target.removeEventListener(TELEMETRY_EVENT, listener);
  telemetryDescriptors.delete(target);
  telemetryRefs.delete(target);
};

export const subscribeRelay = (
  target: EventTarget,
  listener: (event: Event) => void,
  _notify: () => void,
) => {
  target.addEventListener(TELEMETRY_EVENT, listener);

  return detachRelay.bind(undefined, target, listener);
};

export const createTelemetryRelay = (
  folder: string,
  parent: EventTarget,
  readDescriptor?: TelemetryDescriptorReader,
  autoAttach = true,
): TelemetryRelay => {
  const target = new EventTarget();

  const listener = handleRelayEvent.bind(
    undefined,
    folder,
    target,
    parent,
    readDescriptor,
  );

  if (autoAttach) target.addEventListener(TELEMETRY_EVENT, listener);

  return {
    dispose: detachRelay.bind(undefined, target, listener),
    subscribe: subscribeRelay.bind(undefined, target, listener),
    target,
  };
};

export const registerTelemetryElement = (
  element: Element,
  target: EventTarget,
) => {
  telemetryElements.set(element, target);
};

export const unregisterTelemetryElement = (element: Element) => {
  telemetryElements.delete(element);
};

export const resolveTelemetryTarget = (
  element: Element | null,
): EventTarget => {
  for (let current = element; current; current = current.parentElement) {
    const target = telemetryElements.get(current);

    if (target) return target;
  }

  return rootTelemetryTarget;
};

export const dispatchTelemetry = (
  target: EventTarget | undefined,
  draft: TelemetryDraft,
) => {
  try {
    const detail: TelemetryRelayDetail = {
      ...draft,
      trail: draft.trail ? [...draft.trail] : [],
    };

    (target ?? rootTelemetryTarget).dispatchEvent(
      new CustomEvent(TELEMETRY_EVENT, { detail }),
    );
  } catch {
    /* Telemetry must not interrupt application work. */
  }
};

export const getCurrentRoute = () => telemetryState.route;

export const setPendingClick = (pending: TelemetryPendingClick) => {
  telemetryState.pending = pending;
};

export const clearPendingClick = (pending: TelemetryPendingClick) => {
  if (telemetryState.pending === pending) telemetryState.pending = undefined;
};

export const sensorBridge: TelemetrySensorBridge = {
  clearPending: clearPendingClick,
  dispatch: dispatchTelemetry,
  getRoute: getCurrentRoute,
  resolveTarget: resolveTelemetryTarget,
  setPending: setPendingClick,
};

export const ensureSensors = () => {
  if (
    !telemetryState.cleanup &&
    typeof document !== "undefined" &&
    (telemetryListeners.size > 0 || telemetryWatchers.size > 0)
  )
    telemetryState.cleanup = attachTelemetrySensors(sensorBridge);
};

export const releaseSensors = () => {
  if (telemetryListeners.size === 0 && telemetryWatchers.size === 0) {
    telemetryState.cleanup?.();
    telemetryState.cleanup = undefined;
  }
};

export const removeTelemetryListener = (
  registration: TelemetryRegistration,
) => {
  telemetryListeners.delete(registration);
  releaseSensors();
};

export const registerTelemetryListener = (
  folder: string,
  handler: TelemetryHandler,
  filter?: TelemetryFilter,
) => {
  const registration: TelemetryRegistration = { filter, folder, handler };
  telemetryListeners.add(registration);
  ensureSensors();

  return removeTelemetryListener.bind(undefined, registration);
};

export const removeTelemetryWatcher = (watcher: () => void) => {
  telemetryWatchers.delete(watcher);
  releaseSensors();
};

export const subscribeTelemetryHistory = (watcher: () => void) => {
  telemetryWatchers.add(watcher);
  ensureSensors();

  return removeTelemetryWatcher.bind(undefined, watcher);
};

export const getTelemetryHistory = () => telemetryState.history;

export const recordHandlerIntent = (
  target: EventTarget,
  folder: string | undefined,
  handler: string,
) => {
  if (telemetryListeners.size === 0 && telemetryWatchers.size === 0) return;

  const intent = { folder, handler };

  if (telemetryState.pending) telemetryState.pending.intent = intent;
  else dispatchTelemetry(target, { intent, kind: "intent" });
};

export const emitRoutePageview = (path: string) => {
  if (
    (telemetryListeners.size === 0 && telemetryWatchers.size === 0) ||
    telemetryState.route === path
  )
    return;

  const now = Date.now();

  if (telemetryState.route) {
    flushAbandonedForms(sensorBridge, telemetryState.route);
    dispatchTelemetry(undefined, {
      kind: "route_leave",
      metrics: {
        dwellMs: now - telemetryState.routeStarted,
        scrollPct: scrollDepth(),
      },
      route: telemetryState.route,
    });
  }

  telemetryState.route = path;
  telemetryState.routeStarted = now;
  telemetryState.visitId = telemetryId();
  resetTelemetrySensors();
  recordPageVisit();
  dispatchTelemetry(undefined, { kind: "pageview", route: path });
};

export const clearTelemetry = (preserveListeners = false) => {
  if (preserveListeners) {
    telemetryState.history = Object.freeze([]);

    for (const watcher of telemetryWatchers) watcher();

    return;
  }

  telemetryState.cleanup?.();
  telemetryState.cleanup = undefined;
  telemetryElements.clear();
  telemetryRefs.clear();
  telemetryDescriptors.clear();
  telemetryListeners.clear();
  telemetryWatchers.clear();
  Object.assign(telemetryState, {
    history: Object.freeze([]),
    last: 0,
    pending: undefined,
    queued: false,
    route: "",
    routeStarted: 0,
    sequence: 0,
    sessionId: "",
    started: 0,
    visitId: "",
  });
  resetTelemetrySensors(true);
};
