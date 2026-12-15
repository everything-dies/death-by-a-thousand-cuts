import { Predicate } from "effect";

import type {
  TelemetryClickRecord,
  TelemetryPendingClick,
  TelemetrySensorBridge,
  TelemetrySensorState,
  TelemetryTargetInfo,
} from "./types";

export const INTERACTIVE_SELECTOR =
  'a, button, summary, input, select, textarea, label, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [popovertarget]';

export const EDITABLE_SELECTOR =
  "input, textarea, select, [contenteditable], [contenteditable='true']";

export const FIELD_EVENTS = [
  "focusin",
  "focusout",
  "input",
  "change",
  "submit",
  "invalid",
] as const;

export const SCROLL_MILESTONES = [25, 50, 75, 100] as const;

export const RAGE_WINDOW_MS = 800;

export const RAGE_THRESHOLD = 3;

export const HOVER_DWELL_MS = 600;

export const sensorState: TelemetrySensorState = {
  abandoned: 0,
  clicks: [],
  dead: 0,
  depth: 0,
  fields: new Map(),
  forms: new Map(),
  frame: 0,
  hover: undefined,
  interactions: 0,
  milestones: new Set(),
  pages: 0,
  rage: 0,
  started: Date.now(),
  submitted: new Set(),
};

export const isElementTarget = (value: unknown): value is Element =>
  Predicate.isObject(value) &&
  "tagName" in value &&
  "closest" in value &&
  "matches" in value;

export const isNodeTarget = (value: EventTarget | null): value is Node =>
  Predicate.isObject(value) && "nodeType" in value;

export const resetTelemetrySensors = (full = false) => {
  sensorState.forms.clear();
  sensorState.fields.clear();
  sensorState.submitted.clear();
  sensorState.milestones.clear();
  sensorState.depth = 0;
  sensorState.clicks = [];
  sensorState.hover = undefined;

  if (full) {
    sensorState.abandoned = 0;
    sensorState.dead = 0;
    sensorState.interactions = 0;
    sensorState.pages = 0;
    sensorState.rage = 0;
    sensorState.started = Date.now();
  }
};

export const recordPageVisit = () => {
  sensorState.pages += 1;
};

export const scrollDepth = () => sensorState.depth;

export const containsEditable = (element: Element) =>
  element.matches(EDITABLE_SELECTOR) ||
  element.querySelector(EDITABLE_SELECTOR) !== null;

export const safeLabelOf = (element: Element): string | undefined => {
  const aria = element.getAttribute("aria-label")?.trim();

  if (aria) return aria.slice(0, 80);

  if (!containsEditable(element)) {
    const text = element.textContent?.trim();

    if (text) return text.slice(0, 80);
  }

  const alt = element.getAttribute("alt")?.trim();

  if (alt) return alt.slice(0, 80);

  const title = element.getAttribute("title")?.trim();

  return title ? title.slice(0, 80) : undefined;
};

export const elementInfo = (element: Element): TelemetryTargetInfo => ({
  label: safeLabelOf(element),
  role: element.getAttribute("role") || undefined,
  tag: element.tagName.toLowerCase(),
});

export const fieldLabelOf = (element: Element): string | undefined =>
  element.getAttribute("name") ||
  element.getAttribute("aria-label") ||
  element.id ||
  element.getAttribute("type") ||
  undefined;

export const flushAbandonedForms = (
  bridge: TelemetrySensorBridge,
  route: string,
) => {
  for (const [form, fields] of sensorState.forms)
    if (fields.size > 0 && !sensorState.submitted.has(form)) {
      sensorState.abandoned += 1;
      bridge.dispatch(bridge.resolveTarget(form), {
        kind: "form_abandon",
        metrics: { fieldsTouched: fields.size },
        route,
        target: elementInfo(form),
      });
      sensorState.submitted.add(form);
    }
};

export const isRecentClick = (
  now: number,
  element: Element,
  item: TelemetryClickRecord,
) => now - item.at <= RAGE_WINDOW_MS && item.element === element;

export const finishClick = (
  bridge: TelemetrySensorBridge,
  pending: TelemetryPendingClick,
  target: EventTarget,
  element: Element,
  active: Element | null,
  route: string,
  now: number,
  info: TelemetryTargetInfo,
) => {
  bridge.clearPending(pending);

  const dead =
    !element.matches(INTERACTIVE_SELECTOR) &&
    !pending.intent &&
    active === document.activeElement &&
    route === bridge.getRoute();

  const rage =
    sensorState.clicks.length >= RAGE_THRESHOLD &&
    sensorState.clicks.at(-1)?.at === now;

  sensorState.interactions += 1;

  if (dead) sensorState.dead += 1;

  if (rage) sensorState.rage += 1;

  bridge.dispatch(target, {
    intent: pending.intent,
    kind: rage ? "rage_click" : dead ? "dead_click" : "click",
    metrics: rage ? { clicks: sensorState.clicks.length } : undefined,
    target: info,
  });
};

export const clampPercent = (value: number) =>
  Math.max(0, Math.min(100, Math.round(value * 10) / 10));

export const handleDocumentClick = (
  bridge: TelemetrySensorBridge,
  event: MouseEvent,
) => {
  if (!isElementTarget(event.target)) return;

  const source = event.target;
  const element = source.closest(INTERACTIVE_SELECTOR) ?? source;
  const target = bridge.resolveTarget(source);
  const active = document.activeElement;
  const rect = element.getBoundingClientRect();

  const info: TelemetryTargetInfo = {
    ...elementInfo(element),
    xPct: rect.width
      ? clampPercent(((event.clientX - rect.left) / rect.width) * 100)
      : undefined,
    yPct: rect.height
      ? clampPercent(((event.clientY - rect.top) / rect.height) * 100)
      : undefined,
  };

  const now = Date.now();

  sensorState.clicks = [
    ...sensorState.clicks.filter(isRecentClick.bind(undefined, now, element)),
    { at: now, element },
  ];

  if (sensorState.hover?.element === element) sensorState.hover.clicked = true;

  const pending: TelemetryPendingClick = {};
  bridge.setPending(pending);
  const route = bridge.getRoute();

  queueMicrotask(
    finishClick.bind(
      undefined,
      bridge,
      pending,
      target,
      element,
      active,
      route,
      now,
      info,
    ),
  );
};

export const handleFormEvent = (
  bridge: TelemetrySensorBridge,
  event: Event,
) => {
  if (!isElementTarget(event.target)) return;

  const element = event.target;
  const form = element.closest("form");

  if (!form) return;

  if (event.type === "submit") {
    sensorState.submitted.add(form);
    bridge.dispatch(bridge.resolveTarget(form), {
      kind: "form_submit",
      metrics: { fieldsTouched: sensorState.forms.get(form)?.size ?? 0 },
      target: elementInfo(form),
    });

    return;
  }

  if (!element.matches(EDITABLE_SELECTOR)) return;

  const fields = sensorState.forms.get(form) ?? new Set<Element>();
  fields.add(element);
  sensorState.forms.set(form, fields);

  const current = sensorState.fields.get(element) ?? {
    edited: false,
    invalid: false,
    started: Date.now(),
  };

  if (event.type === "focusin") current.started = Date.now();

  if (event.type === "input" || event.type === "change") current.edited = true;

  if (event.type === "invalid") current.invalid = true;

  sensorState.fields.set(element, current);

  if (event.type === "focusout") {
    bridge.dispatch(bridge.resolveTarget(element), {
      kind: "form_field",
      metrics: {
        dwellMs: Date.now() - current.started,
        edited: current.edited,
        invalid: current.invalid,
      },
      target: {
        ...elementInfo(element),
        label: fieldLabelOf(element),
      },
    });
    sensorState.fields.delete(element);
  }
};

export const handleToggleEvent = (
  bridge: TelemetrySensorBridge,
  event: Event,
) => {
  if (
    isElementTarget(event.target) &&
    event.target.matches("dialog, [popover], details")
  )
    bridge.dispatch(bridge.resolveTarget(event.target), {
      kind: "toggle",
      metrics: { open: event.target.matches("[open], :popover-open") },
      target: elementInfo(event.target),
    });
};

export const measureScrollFrame = (bridge: TelemetrySensorBridge) => {
  sensorState.frame = 0;

  const max = document.documentElement.scrollHeight - window.innerHeight;

  const depth =
    max > 0 ? Math.min(100, Math.max(0, (window.scrollY / max) * 100)) : 0;

  sensorState.depth = Math.max(sensorState.depth, depth);

  for (const milestone of SCROLL_MILESTONES)
    if (depth >= milestone && !sensorState.milestones.has(milestone)) {
      sensorState.milestones.add(milestone);
      bridge.dispatch(undefined, {
        kind: "scroll",
        metrics: { scrollPct: milestone },
      });
    }
};

export const handleWindowScroll = (bridge: TelemetrySensorBridge) => {
  if (sensorState.frame) return;

  sensorState.frame = requestAnimationFrame(
    measureScrollFrame.bind(undefined, bridge),
  );
};

export const isContainedTarget = (
  element: Element,
  related: EventTarget | null,
) => isNodeTarget(related) && element.contains(related);

export const handlePointerOver = (event: PointerEvent) => {
  if (!isElementTarget(event.target)) return;

  const element = event.target.closest(INTERACTIVE_SELECTOR);

  if (element && !isContainedTarget(element, event.relatedTarget))
    sensorState.hover = { at: Date.now(), clicked: false, element };
};

export const handlePointerOut = (
  bridge: TelemetrySensorBridge,
  event: PointerEvent,
) => {
  const hover = sensorState.hover;

  if (!hover || isContainedTarget(hover.element, event.relatedTarget)) return;

  sensorState.hover = undefined;
  const dwellMs = Date.now() - hover.at;

  if (!hover.clicked && dwellMs >= HOVER_DWELL_MS)
    bridge.dispatch(bridge.resolveTarget(hover.element), {
      kind: "hover_dwell",
      metrics: { dwellMs },
      target: elementInfo(hover.element),
    });
};

export const handleSessionPause = (bridge: TelemetrySensorBridge) => {
  flushAbandonedForms(bridge, bridge.getRoute());
  bridge.dispatch(undefined, {
    kind: "session_pause",
    metrics: {
      abandonedForms: sensorState.abandoned,
      deadClicks: sensorState.dead,
      durationMs: Date.now() - sensorState.started,
      interactions: sensorState.interactions,
      pagesVisited: sensorState.pages,
      rageClicks: sensorState.rage,
    },
  });
};

export const handleVisibilityChange = (bridge: TelemetrySensorBridge) => {
  if (document.visibilityState === "hidden") handleSessionPause(bridge);
};

export const detachSensors = (abort: AbortController) => {
  abort.abort();

  if (sensorState.frame) {
    cancelAnimationFrame(sensorState.frame);
    sensorState.frame = 0;
  }
};

export const attachTelemetrySensors = (bridge: TelemetrySensorBridge) => {
  const abort = new AbortController();
  const settings = { capture: true, passive: true, signal: abort.signal };

  document.addEventListener(
    "click",
    handleDocumentClick.bind(undefined, bridge),
    settings,
  );

  const onForm = handleFormEvent.bind(undefined, bridge);

  for (const name of FIELD_EVENTS)
    document.addEventListener(name, onForm, settings);

  document.addEventListener(
    "toggle",
    handleToggleEvent.bind(undefined, bridge),
    settings,
  );
  document.addEventListener("pointerover", handlePointerOver, settings);
  document.addEventListener(
    "pointerout",
    handlePointerOut.bind(undefined, bridge),
    settings,
  );
  document.addEventListener(
    "visibilitychange",
    handleVisibilityChange.bind(undefined, bridge),
    settings,
  );
  window.addEventListener(
    "scroll",
    handleWindowScroll.bind(undefined, bridge),
    settings,
  );
  window.addEventListener(
    "pagehide",
    handleSessionPause.bind(undefined, bridge),
    settings,
  );

  return detachSensors.bind(undefined, abort);
};
