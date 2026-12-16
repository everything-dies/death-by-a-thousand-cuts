import type {
  HotkeyRegistrationView,
  HotkeyScopesState,
  useFormatForDisplay,
} from "@tanstack/react-hotkeys";
import {
  detectPlatform,
  formatForDisplay,
  HotkeyManager,
  HotkeysProvider,
  useHotkey,
  useHotkeys,
  useHotkeysContext,
} from "@tanstack/react-hotkeys";
import type { CSSProperties, Dispatch, ErrorInfo, SetStateAction } from "react";
import { lazy, Suspense } from "react";
import { createPortal, flushSync } from "react-dom";

import { markResource, report } from "./errors";
import { Isolate } from "./isolate";
import { Context, EXCLUSIVE, LAUNCHERS } from "./shortcut-scope";
import { OPTIONS } from "./shortcuts";
import { useTelemetryRef } from "./telemetry-scope";
import type {
  Command,
  CommandViewProps,
  Origin,
  CommandProps as Props,
} from "./types.ts";

export const read = ({
  active,
  exclusive,
  suspended,
}: HotkeyScopesState): Origin => ({
  exclusive,
  scopes: ["global", ...active].filter(
    includes.bind(undefined, suspended, false),
  ),
});

export const includes = (
  scopes: readonly string[],
  expected: boolean,
  scope: string,
) => scopes.includes(scope) === expected;

export const hidePopover = (element: HTMLElement) => {
  if (!("hidePopover" in element) || typeof element.hidePopover !== "function")
    return;

  try {
    element.hidePopover();
  } catch {
    // A popover can close between selection and dismissal.
  }
};

export const open = (setOrigin: Dispatch<SetStateAction<null | Origin>>) => {
  if (typeof document !== "undefined")
    document
      .querySelectorAll<HTMLElement>(":popover-open")
      .forEach(hidePopover);

  setOrigin(read(HotkeyManager.getInstance().scopes.state));
};

export const close = (setOrigin: Dispatch<SetStateAction<null | Origin>>) =>
  setOrigin(null);

export const dismiss = (
  setOrigin: Dispatch<SetStateAction<null | Origin>>,
  isOpen: boolean,
) => {
  if (!isOpen) close(setOrigin);
};

export const belongs = (
  origin: Origin,
  registration: Pick<HotkeyRegistrationView, "options" | "target">,
) =>
  Boolean(registration.options.meta?.name) &&
  origin.scopes.includes(registration.options.scope ?? "global");

export const remains = (
  origin: Origin,
  scopes: HotkeyScopesState,
  registration: Pick<HotkeyRegistrationView, "options" | "target">,
) =>
  belongs(origin, registration) &&
  registration.options.enabled !== false &&
  (registration.options.scope === undefined ||
    registration.options.scope === "global" ||
    scopes.active.includes(registration.options.scope)) &&
  (origin.exclusive === null || scopes.active.includes(origin.exclusive)) &&
  (!("isConnected" in registration.target) || registration.target.isConnected);

export const describe = (
  origin: Origin,
  scopes: HotkeyScopesState,
  format: ReturnType<typeof useFormatForDisplay>,
  registration: HotkeyRegistrationView,
): Command => ({
  available: remains(origin, scopes, registration),
  id: registration.id,
  keys: format(registration.hotkey),
  label: registration.options.meta?.name ?? "",
});

export const select = (
  origin: null | Origin,
  scope: string,
  setOrigin: Dispatch<SetStateAction<null | Origin>>,
  id: number | string,
) => {
  const manager = HotkeyManager.getInstance();
  const registration = manager.registrations.state.get(String(id));

  if (
    !origin ||
    !registration ||
    manager.scopes.state.exclusive !== scope ||
    !remains(origin, manager.scopes.state, registration)
  )
    return;

  // React Aria must release inert content and restore focus before a focus command runs.
  flushSync(close.bind(undefined, setOrigin));
  const current = manager.registrations.state.get(String(id));

  if (
    !current ||
    current.options.enabled === false ||
    !manager.isScopeActive(current.options.scope)
  )
    return;

  current.callback(new KeyboardEvent("keydown"), current);
};

export const load = () =>
  import("./command-panel").catch(
    markResource.bind(undefined, "framework/commands", "panel"),
  );

export const Panel = lazy(load);

export const Hint = ({ hotkey }: Required<Pick<Props, "hotkey">>) => {
  const context = useHotkeysContext();

  return formatForDisplay(hotkey, {
    platform: context?.defaultOptions.platform ?? detectPlatform(),
  });
};

export const WAIT_HEADER_STYLE: CSSProperties = Object.freeze({
  alignItems: "center",
  borderBlockEnd: "1px solid var(--line, var(--border-strong, currentColor))",
  display: "flex",
  gap: "12px",
  justifyContent: "space-between",
  padding: "14px 16px",
});

export const WAIT_STATUS_STYLE: CSSProperties = Object.freeze({
  blockSize: "1px",
  clipPath: "inset(50%)",
  inlineSize: "1px",
  overflow: "hidden",
  position: "absolute",
});

export const Wait = ({
  className,
  getContainer,
  label,
  onClose,
}: Pick<CommandViewProps, "onClose"> &
  Pick<Props, "className" | "getContainer" | "label">) => {
  // Cancel loading before an underlying React Aria overlay handles Escape.
  useHotkey("Escape", onClose, {
    ...OPTIONS,
    capture: true,
    stopPropagation: true,
  });

  const telemetryRef = useTelemetryRef();

  const overlay = (
    <div
      className={`${className} react-aria-ModalOverlay`}
      data-loading=""
      ref={telemetryRef}
    >
      <div aria-busy="true" className="react-aria-Modal">
        <header style={WAIT_HEADER_STYLE}>
          <strong>{label}</strong>
          <output style={WAIT_STATUS_STYLE}>{label}…</output>
          <button aria-label="Close" onClick={onClose} type="button">
            ×
          </button>
        </header>
        <ul aria-hidden="true">
          <li />
          <li />
          <li />
        </ul>
      </div>
    </div>
  );

  const container =
    typeof document === "undefined" ? null : (getContainer?.() ?? document.body);

  return container ? createPortal(overlay, container) : overlay;
};

export const reportPanelError = (
  cause: unknown,
  { componentStack }: ErrorInfo,
) => {
  report(cause, {
    componentStack,
    folder: "framework/commands",
    handled: true,
    source: "panel",
    surface: "handler",
  });
};

export const Show = ({
  className,
  getContainer,
  hotkey,
  label,
  origin,
  scope,
  searchable = false,
  setOrigin,
  view,
}: Props & {
  origin: null | Origin;
  scope: string;
  setOrigin: Dispatch<SetStateAction<null | Origin>>;
}) => {
  const onOpen = open.bind(undefined, setOrigin);
  const onClose = close.bind(undefined, setOrigin);
  const onOpenChange = dismiss.bind(undefined, setOrigin);
  const onSelect = select.bind(undefined, origin, scope, setOrigin);

  useHotkeys(
    hotkey
      ? [
          {
            callback: onOpen,
            hotkey,
            options: { enabled: origin === null, meta: { name: label } },
          },
        ]
      : [],
    OPTIONS,
  );

  return (
    <>
      {origin && (
        <Isolate
          fallback={null}
          folder="framework/commands"
          onError={reportPanelError}
          source="panel"
        >
          <HotkeysProvider scope={scope} exclusive={EXCLUSIVE}>
            <Context value={scope}>
              <Suspense
                fallback={
                  <Wait
                    className={className}
                    getContainer={getContainer}
                    label={label}
                    onClose={onClose}
                  />
                }
              >
                <Panel
                  className={className}
                  getContainer={getContainer}
                  onClose={onClose}
                  onOpenChange={onOpenChange}
                  onSelect={onSelect}
                  origin={origin}
                  searchable={searchable}
                  view={view}
                  title={label}
                />
              </Suspense>
            </Context>
          </HotkeysProvider>
        </Isolate>
      )}
    </>
  );
};

export const Scope = ({
  parent,
  scope,
}: {
  parent: string | undefined;
  scope: string;
}) => (
  <HotkeysProvider defaultOptions={{ hotkey: { scope: parent } }}>
    <HotkeysProvider scope={scope} exclusive={EXCLUSIVE}>
      {null}
    </HotkeysProvider>
  </HotkeysProvider>
);

export const Provide = (props: Parameters<typeof Show>[0]) => (
  <HotkeysProvider scope={LAUNCHERS}>
    <Show {...props} />
  </HotkeysProvider>
);

export default Provide;
