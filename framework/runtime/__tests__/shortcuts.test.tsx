import { HotkeyManager, HotkeysProvider } from "@tanstack/react-hotkeys";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { vi } from "vitest";

import {
  belongs,
  Hint,
  read,
  remains,
  select,
} from "#framework/runtime/command-bindings.tsx";
import Scope, {
  load as loadScope,
} from "#framework/runtime/shortcut-scope.tsx";
import { OPTIONS, prepare, Register } from "#framework/runtime/shortcuts";

export const runPage = vi.fn<() => void>();
export const runDialog = vi.fn<() => void>();
export const runNested = vi.fn<() => void>();

export function Bindings({
  children,
  run,
}: {
  children?: ReactNode;
  run: () => void;
}) {
  return (
    <>
      <Register
        handlers={{ run }}
        path="probe"
        shortcuts={{
          "[": { label: "Previous page", run, when: false },
          "]": { label: "Next page", run },
        }}
      />
      {children}
    </>
  );
}

export function reset() {
  cleanup();
  HotkeyManager.resetInstance();
  vi.clearAllMocks();
}

afterEach(reset);

export function checkEntries() {
  const entries = prepare(
    "components/products",
    {
      "[": { label: "Anterior", run: runPage, when: false },
      "]": { label: "Próxima página", run: runPage },
    },
    { runPage },
  );

  expect(entries[1]).toMatchObject({
    callback: runPage,
    hotkey: "]",
    options: {
      enabled: true,
      meta: { group: "components/products", name: "Próxima página" },
    },
  });
  expect(entries[0]?.options?.enabled).toBe(false);
  expect(
    prepare.bind(undefined, "probe", { X: { label: "Invalid", run: runPage } }),
  ).toThrow("handler of this folder");
  expect(OPTIONS).toMatchObject({
    capture: false,
    conflictBehavior: "error",
    ignoreDefaultPrevented: true,
  });
  expect(
    prepare.bind(undefined, "probe", {
      Escape: { label: "Close", run: runPage },
    }),
  ).toThrow("React Aria");
}

test(
  "bindings keep translated names, disabled entries and wrapped handlers",
  checkEntries,
);

export async function checkScopes() {
  const shown = render(<Bindings run={runPage} />);
  fireEvent.keyDown(document, { key: "]" });
  fireEvent.keyUp(document, { key: "]" });
  expect(runPage).toHaveBeenCalledTimes(1);
  shown.rerender(
    <Bindings run={runPage}>
      <Scope>
        <Bindings run={runDialog}>
          <Scope>
            <Bindings run={runNested} />
          </Scope>
        </Bindings>
      </Scope>
    </Bindings>,
  );
  await act(loadScope);
  fireEvent.keyDown(document, { key: "]" });
  fireEvent.keyUp(document, { key: "]" });
  expect(runNested).toHaveBeenCalledTimes(1);
  expect(runDialog).not.toHaveBeenCalled();
  expect(runPage).toHaveBeenCalledTimes(1);
  shown.rerender(
    <Bindings run={runPage}>
      <Scope>
        <Bindings run={runDialog} />
      </Scope>
    </Bindings>,
  );
  fireEvent.keyDown(document, { key: "]" });
  fireEvent.keyUp(document, { key: "]" });
  expect(runDialog).toHaveBeenCalledTimes(1);
  expect(runPage).toHaveBeenCalledTimes(1);
  shown.rerender(<Bindings run={runPage} />);
  fireEvent.keyDown(document, { key: "]" });
  expect(runPage).toHaveBeenCalledTimes(2);
  shown.unmount();
  expect(HotkeyManager.getInstance().getRegistrationCount()).toBe(0);
}

test(
  "exclusive nested providers choose the dialog and release page bindings",
  checkScopes,
);

export function checkDuplicate() {
  const manager = HotkeyManager.getInstance();
  manager.register("]", runPage, { ...OPTIONS, scope: "page" });
  expect(
    manager.register.bind(manager, "]", runDialog, {
      ...OPTIONS,
      scope: "page",
    }),
  ).toThrow("already registered");
  expect(
    manager.register.bind(manager, "]", runDialog, {
      ...OPTIONS,
      scope: "dialog",
    }),
  ).not.toThrow();
}

test(
  "two equivalent keys in one scope fail, and separate scopes may reuse a key",
  checkDuplicate,
);

export function prevent(event: KeyboardEvent) {
  event.preventDefault();
}

export function checkWidgets() {
  render(
    <Bindings run={runPage}>
      <button type="button">Widget</button>
      <input aria-label="Search" />
    </Bindings>,
  );
  const button = screen.getByRole("button");
  button.addEventListener("keydown", prevent);
  fireEvent.keyDown(button, { key: "]" });
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "]" });
  fireEvent.keyDown(document, { key: "[" });
  expect(runPage).not.toHaveBeenCalled();
}

test(
  "widgets, inputs, and unavailable keys suppress the page action",
  checkWidgets,
);

export function checkAvailability() {
  const manager = HotkeyManager.getInstance();
  manager.activateScope("page");

  const handle = manager.register("]", runPage, {
    meta: { name: "Next" },
    scope: "page",
  });

  const origin = read(manager.scopes.state);
  manager.activateScope("palette", { exclusive: true });
  const current = manager.registrations.state.get(handle.id);

  if (!current) throw new Error("Missing registration");
  expect(belongs(origin, current)).toBe(true);
  expect(remains(origin, manager.scopes.state, current)).toBe(true);
  handle.setOptions({ enabled: false });
  const close = vi.fn<() => void>();
  select(origin, "palette", close, handle.id);
  expect(close).not.toHaveBeenCalled();
  expect(runPage).not.toHaveBeenCalled();
  handle.unregister();
  select(origin, "palette", close, handle.id);
  expect(runPage).not.toHaveBeenCalled();
}

test(
  "the palette checks live registration availability before selection",
  checkAvailability,
);

export function checkOrigin() {
  const manager = HotkeyManager.getInstance();
  const page = manager.register("]", runPage, { meta: { name: "Page" } });
  const release = manager.activateScope("dialog", { exclusive: true });
  const origin = read(manager.scopes.state);
  const current = manager.registrations.state.get(page.id);

  if (!current) throw new Error("Missing registration");
  expect(belongs(origin, current)).toBe(false);

  const dialog = manager.register("D", runDialog, {
    meta: { name: "Dialog" },
    scope: "dialog",
  });

  manager.activateScope("palette", { exclusive: true });
  release();
  select(origin, "palette", vi.fn<() => void>(), dialog.id);
  expect(runDialog).not.toHaveBeenCalled();
}

test(
  "a palette over a dialog excludes the page and refuses a closed origin",
  checkOrigin,
);

export function checkFocus() {
  render(
    <>
      <section aria-hidden="true" className="probe">
        <input aria-label="Hidden" tabIndex={-1} type="search" />
      </section>
      <section className="probe">
        <input aria-label="Catalogue" defaultValue="lamp" type="search" />
      </section>
    </>,
  );

  const hidden = screen.getByLabelText("Hidden");
  hidden.focus();
  expect(document.activeElement).toBe(hidden);

  const [entry] = prepare("probe", {
    "/": { focus: "input[type=search]", label: "Search" },
  });

  if (!entry) throw new Error("Missing focus binding");
  entry.callback(new KeyboardEvent("keydown"), {
    hotkey: "/",
    kind: "chord",
    parsedChord: {
      alt: false,
      ctrl: false,
      key: "/",
      meta: false,
      modifiers: [],
      shift: false,
    },
  });
  expect(document.activeElement).toBe(screen.getByRole("searchbox"));
}

test("focus bindings select the field in their folder", checkFocus);

export const flush = async () => undefined;

export async function checkHint() {
  const getLayoutMap = vi.fn<() => Promise<Map<string, string>>>();
  const descriptor = Object.getOwnPropertyDescriptor(navigator, "keyboard");
  Object.defineProperty(navigator, "keyboard", {
    configurable: true,
    value: { getLayoutMap },
  });

  try {
    const shown = render(
      <HotkeysProvider defaultOptions={{ platform: "mac" }}>
        <Hint hotkey="Mod+K" />
      </HotkeysProvider>,
    );

    expect(shown.container.textContent).toBe("⌘ K");
    shown.rerender(
      <HotkeysProvider defaultOptions={{ platform: "windows" }}>
        <Hint hotkey="Mod+K" />
      </HotkeysProvider>,
    );
    expect(shown.container.textContent).toBe("Ctrl+K");
    await act(flush);
    expect(getLayoutMap).not.toHaveBeenCalled();
  } finally {
    if (descriptor) Object.defineProperty(navigator, "keyboard", descriptor);
    else Reflect.deleteProperty(navigator, "keyboard");
  }
}

test(
  "Hint formats synchronously from provider platform without querying keyboard layout",
  checkHint,
);
