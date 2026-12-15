import { cleanup, render } from "@testing-library/react";
import { memo } from "react";
import { createPortal } from "react-dom";
import { afterEach, expect, test, vi } from "vitest";

import {
  clearTelemetry,
  createTelemetryRelay,
  dispatchTelemetry,
  emitRoutePageview,
  getTelemetryHistory,
  recordHandlerIntent,
  registerTelemetryListener,
  rootTelemetryTarget,
  telemetryElements,
  telemetryRefs,
  telemetryState,
} from "#framework/runtime/telemetry-bus";
import {
  TelemetryAnchor,
  TelemetryScope,
  useTelemetryTarget,
} from "#framework/runtime/telemetry-scope.tsx";
import type {
  TelemetryDescriptor,
  TelemetryEvent,
  TelemetryTrailNode,
} from "#framework/runtime/types";

export const flushMicrotasks = () => Promise.resolve();

export const readNodeName = (node: TelemetryTrailNode) => node.name;

export const readPageDescriptor = (): TelemetryDescriptor => ({
  kind: "page",
  name: "Products Catalogue",
});

export const readWidgetDescriptor = (): TelemetryDescriptor => ({
  kind: "widget",
  meta: { id: 1 },
  name: "Product Card",
});

export const throwObserverError = () => {
  throw new Error("observer failure");
};

export const describeDynamicCard = ({
  id,
  label,
}: {
  id: number;
  label: string;
}): TelemetryDescriptor => ({
  kind: "widget",
  meta: { id, label },
  name: "Product Card",
});

export const describeStaticPage = (): TelemetryDescriptor => ({
  kind: "page",
  name: "Catalogue",
});

export const describeDialog = (): TelemetryDescriptor => ({
  kind: "dialog",
  name: "Product Details",
});

export const MemoProbe = memo(function MemoProbe({
  onRender,
}: {
  onRender: () => void;
}) {
  onRender();

  return <button type="button">Inspect</button>;
});

export const PortalTrigger = () => {
  const target = useTelemetryTarget();

  return (
    <button
      onClick={recordHandlerIntent.bind(
        undefined,
        target,
        "components/app/routes/products/components/dialog",
        "confirm",
      )}
      type="button"
    >
      Confirm
    </button>
  );
};

export const PortaledDialog = ({ portalHost }: { portalHost: HTMLElement }) =>
  createPortal(
    <TelemetryAnchor>
      <dialog open>
        <button type="button">Action</button>
      </dialog>
    </TelemetryAnchor>,
    portalHost,
  );

export const reset = () => {
  cleanup();
  clearTelemetry();
};

afterEach(reset);

test("relays outermost first via EventTarget and isolates listener errors", () => {
  const received = vi.fn<(event: TelemetryEvent) => void>();

  const stopBroken = registerTelemetryListener(
    "components/root",
    throwObserverError,
  );

  const stopCeiling = registerTelemetryListener("components/root", received);

  const page = createTelemetryRelay(
    "components/app/routes/products",
    rootTelemetryTarget,
    readPageDescriptor,
  );

  const widget = createTelemetryRelay(
    "components/app/routes/products/components/card",
    page.target,
    readWidgetDescriptor,
  );

  dispatchTelemetry(widget.target, {
    kind: "click",
    target: { label: "Add one to stock", tag: "button" },
  });

  expect(received).toHaveBeenCalledTimes(1);

  const event = received.mock.calls[0]?.[0];

  expect(event?.trail.map(readNodeName)).toEqual([
    "Products Catalogue",
    "Product Card",
  ]);
  expect(event?.narrative).toBe(
    'Clicked "Add one to stock" in Products Catalogue · Product Card',
  );
  expect(event?.session.seq).toBe(1);

  widget.dispose();
  page.dispose();
  stopBroken();
  stopCeiling();
});

test("attaches and detaches DOM sensors lazily", () => {
  expect(telemetryState.cleanup).toBeUndefined();

  const stop = registerTelemetryListener("components/root", vi.fn());

  expect(telemetryState.cleanup).toBeTypeOf("function");
  stop();
  expect(telemetryState.cleanup).toBeUndefined();
});

test("preserves logical parent across portals without re-rendering memoized children", async () => {
  const onRender = vi.fn<() => void>();
  const received = vi.fn<(event: TelemetryEvent) => void>();
  const stop = registerTelemetryListener("components/root", received);

  const { container, rerender } = render(
    <TelemetryScope
      describe={describeStaticPage}
      folder="components/app/routes/products"
      input={undefined}
    >
      <TelemetryScope
        describe={describeDynamicCard}
        folder="components/app/routes/products/components/card"
        input={{ id: 1, label: "Lamp A" }}
      >
        <section>
          <MemoProbe onRender={onRender} />
          {createPortal(
            <TelemetryScope
              describe={describeDialog}
              folder="components/app/routes/products/components/dialog"
              input={undefined}
            >
              <dialog open>
                <PortalTrigger />
              </dialog>
            </TelemetryScope>,
            document.body,
          )}
        </section>
      </TelemetryScope>
    </TelemetryScope>,
  );

  expect(container).toBeDefined();
  expect(onRender).toHaveBeenCalledTimes(1);

  rerender(
    <TelemetryScope
      describe={describeStaticPage}
      folder="components/app/routes/products"
      input={undefined}
    >
      <TelemetryScope
        describe={describeDynamicCard}
        folder="components/app/routes/products/components/card"
        input={{ id: 2, label: "Desk B" }}
      >
        <section>
          <MemoProbe onRender={onRender} />
          {createPortal(
            <TelemetryScope
              describe={describeDialog}
              folder="components/app/routes/products/components/dialog"
              input={undefined}
            >
              <dialog open>
                <PortalTrigger />
              </dialog>
            </TelemetryScope>,
            document.body,
          )}
        </section>
      </TelemetryScope>
    </TelemetryScope>,
  );

  expect(onRender).toHaveBeenCalledTimes(1);

  const confirm = document.body.querySelector("dialog button");
  expect(confirm).not.toBeNull();
  confirm?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await flushMicrotasks();

  expect(received).toHaveBeenCalledTimes(1);

  const clickEvent = received.mock.calls[0]?.[0];

  expect(clickEvent?.kind).toBe("click");
  expect(clickEvent?.intent).toEqual({
    folder: "components/app/routes/products/components/dialog",
    handler: "confirm",
  });
  expect(clickEvent?.trail.map(readNodeName)).toEqual([
    "Catalogue",
    "Product Card",
    "Product Details",
  ]);
  expect(clickEvent?.trail[1]?.meta).toEqual({ id: 2, label: "Desk B" });

  stop();
});

test("anchors portal clicks to the full scope trail and releases the anchor on unmount", async () => {
  const received = vi.fn<(event: TelemetryEvent) => void>();
  const stop = registerTelemetryListener("components/root", received);

  const { getByRole, unmount } = render(
    <TelemetryScope
      describe={readPageDescriptor}
      folder="components/app/routes/products"
      input={undefined}
    >
      <section>
        <TelemetryScope
          describe={describeDialog}
          folder="components/app/routes/products/components/dialog"
          input={undefined}
        >
          <PortaledDialog portalHost={document.body} />
        </TelemetryScope>
      </section>
    </TelemetryScope>,
  );

  const dialog = getByRole("dialog");
  expect(dialog.parentElement).toBe(document.body);
  expect(telemetryElements.has(dialog)).toBe(true);
  expect(telemetryRefs.size).toBe(1);

  getByRole("button", { name: "Action" }).click();
  await flushMicrotasks();

  expect(received).toHaveBeenCalledTimes(1);

  const event = received.mock.calls[0]?.[0];
  expect(event?.kind).toBe("click");
  expect(event?.trail.map(readNodeName)).toEqual([
    "Products Catalogue",
    "Product Details",
  ]);

  unmount();
  expect(telemetryElements.size).toBe(0);
  expect(telemetryRefs.size).toBe(0);
  stop();
});

test("correlates handler intent on clicks and detects dead and rage clicks", async () => {
  const received = vi.fn<(event: TelemetryEvent) => void>();
  const stop = registerTelemetryListener("components/root", received);

  const { getByText } = render(
    <div>
      <button
        onClick={recordHandlerIntent.bind(
          undefined,
          rootTelemetryTarget,
          "components/app/routes/products/components/card",
          "save",
        )}
        type="button"
      >
        Save item
      </button>
      <span>In stock</span>
    </div>,
  );

  const action = getByText("Save item");
  const badge = getByText("In stock");

  action.click();
  await flushMicrotasks();

  expect(received).toHaveBeenCalledTimes(1);
  expect(received.mock.calls[0]?.[0]).toMatchObject({
    intent: {
      folder: "components/app/routes/products/components/card",
      handler: "save",
    },
    kind: "click",
    target: { label: "Save item", tag: "button" },
  });

  badge.click();
  await flushMicrotasks();

  expect(received.mock.calls[1]?.[0]).toMatchObject({
    kind: "dead_click",
    target: { label: "In stock", tag: "span" },
  });

  badge.click();
  await flushMicrotasks();
  badge.click();
  await flushMicrotasks();

  expect(received.mock.calls[3]?.[0]).toMatchObject({
    kind: "rage_click",
    metrics: { clicks: 3 },
  });

  stop();
});

test("tracks form dwell and abandonment without capturing input values", () => {
  const received = vi.fn<(event: TelemetryEvent) => void>();
  const stop = registerTelemetryListener("components/root", received);

  emitRoutePageview("/products");

  const { getByLabelText } = render(
    <form aria-label="Filter catalogue">
      <input
        aria-label="Search"
        defaultValue="super-secret-email@example.com"
        name="search"
      />
    </form>,
  );

  const input = getByLabelText("Search");

  input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));

  const fieldCall = received.mock.calls.find(
    ([entry]) => entry.kind === "form_field",
  );

  expect(fieldCall?.[0]).toBeDefined();
  expect(fieldCall?.[0].metrics?.edited).toBe(true);
  expect(fieldCall?.[0].target?.label).toBe("search");
  expect(JSON.stringify(fieldCall?.[0])).not.toContain("super-secret-email");

  emitRoutePageview("/orders");

  const abandonCall = received.mock.calls.find(
    ([entry]) => entry.kind === "form_abandon",
  );

  expect(abandonCall?.[0]).toMatchObject({
    kind: "form_abandon",
    metrics: { fieldsTouched: 1 },
    route: "/products",
    target: { label: "Filter catalogue", tag: "form" },
  });

  stop();
});

test("detects hover dwell, applies match filters, and caps history ring buffer", () => {
  vi.useFakeTimers();

  const received = vi.fn<(event: TelemetryEvent) => void>();
  const filtered = vi.fn<(event: TelemetryEvent) => void>();
  const stopAll = registerTelemetryListener("components/root", received);

  const stopFiltered = registerTelemetryListener("components/root", filtered, {
    kind: "hover_dwell",
  });

  const { getByText } = render(<button type="button">Export CSV</button>);
  const button = getByText("Export CSV");

  button.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
  vi.advanceTimersByTime(650);
  button.dispatchEvent(new MouseEvent("pointerout", { bubbles: true }));

  expect(filtered).toHaveBeenCalledTimes(1);
  expect(filtered.mock.calls[0]?.[0]).toMatchObject({
    kind: "hover_dwell",
    target: { label: "Export CSV", tag: "button" },
  });

  for (let index = 0; index < 60; index += 1)
    dispatchTelemetry(undefined, { kind: "click" });

  expect(getTelemetryHistory()).toHaveLength(50);

  stopAll();
  stopFiltered();
  vi.useRealTimers();
});
