import { HotkeyManager, useHotkeys } from "@tanstack/react-hotkeys";
import {
  act,
  cleanup,
  fireEvent,
  render as mount,
  screen,
  waitFor,
} from "@testing-library/react";
import { Profiler, Suspense, use, useState } from "react";
import type { ProfilerOnRenderCallback } from "react";
import {
  Button,
  Dialog,
  Input,
  Modal,
  ModalOverlay,
} from "react-aria-components";
import { UNSAFE_PortalProvider as PortalProvider } from "react-aria/PortalProvider";

import { load } from "#framework/runtime/command-bindings.tsx";
import Commands, {
  load as loadBindings,
} from "#framework/runtime/commands.tsx";
import type {
  Command,
  CommandViewProps,
} from "#framework/runtime/commands.tsx";
import DialogScope from "#framework/runtime/dialog.tsx";
import Scope from "#framework/runtime/shortcut-scope.tsx";
import { OPTIONS, prepare } from "#framework/runtime/shortcuts";

export const FOCUS = { autoFocus: true };

export const run = vi.fn<() => void>();

export const find = () => document.querySelector<HTMLElement>("#command-root");

export const render = (
  select: CommandViewProps["onSelect"],
  command: Command,
) => (
  <Button
    key={command.id}
    isDisabled={!command.available}
    onPress={select.bind(undefined, command.id)}
  >
    {command.label}
  </Button>
);

export const View = ({
  commands,
  onClose,
  onSelect,
  title,
}: CommandViewProps) => (
  <Dialog aria-label={title}>
    <Input {...FOCUS} aria-label="Search commands" />
    <Button onPress={onClose}>Close commands</Button>
    {!!commands.length && (
      <div>{commands.map(render.bind(undefined, onSelect))}</div>
    )}
  </Dialog>
);

export const Route = ({
  close,
  ready,
}: {
  close: () => void;
  ready?: Promise<void>;
}) => {
  if (ready) use(ready);

  return (
    <>
      <Button>Route action</Button>
      <Button onPress={close}>Close route</Button>
    </>
  );
};

export const Fixture = ({ ready }: { ready?: Promise<void> }) => {
  const [opened, setOpened] = useState(false);
  useHotkeys(
    prepare(
      "probe",
      {
        "/": { focus: "input[type=search]", label: "Search catalogue" },
        "]": { label: "Next page", run },
      },
      { run },
    ),
    OPTIONS,
  );

  return (
    <div id="command-root">
      <section className="probe">
        <input aria-label="Catalogue" type="search" />
        <Button onPress={setOpened.bind(undefined, true)}>Open route</Button>
      </section>
      <Commands
        className="palette"
        getContainer={find}
        hotkey="Mod+K"
        label="Commands"
        view={View}
      />
      {opened && (
        <Scope>
          <PortalProvider getContainer={find}>
            <DialogScope>
              <ModalOverlay onOpenChange={setOpened} isOpen>
                <Modal>
                  <Dialog aria-label="Route">
                    <Suspense fallback={<p>Loading route</p>}>
                      <Route
                        close={setOpened.bind(undefined, false)}
                        ready={ready}
                      />
                    </Suspense>
                  </Dialog>
                </Modal>
              </ModalOverlay>
            </DialogScope>
          </PortalProvider>
        </Scope>
      )}
    </div>
  );
};

export function reset() {
  cleanup();
  HotkeyManager.resetInstance();
  vi.clearAllMocks();
  vi.useRealTimers();
}

afterEach(reset);

export const record = vi.fn<ProfilerOnRenderCallback>();

export const register = () => {
  HotkeyManager.getInstance().register("N", run, {
    meta: { name: "New command" },
  });
};

export async function checkClosed() {
  const subscriptions = vi.spyOn(
    HotkeyManager.getInstance().registrations,
    "subscribe",
  );

  const scopes = vi.spyOn(HotkeyManager.getInstance().scopes, "subscribe");

  mount(
    <Profiler id="commands" onRender={record}>
      <Commands
        className="palette"
        getContainer={find}
        hotkey="Mod+K"
        label="Commands"
        view={View}
      />
    </Profiler>,
  );
  await act(loadBindings);
  const renders = record.mock.calls.length;

  act(register);
  expect(record).toHaveBeenCalledTimes(renders);
  expect(subscriptions).not.toHaveBeenCalled();
  expect(scopes).not.toHaveBeenCalled();
  subscriptions.mockRestore();
  scopes.mockRestore();
}

test(
  "closed commands do not subscribe or render for new registrations",
  checkClosed,
);

export async function checkLoading() {
  mount(<Fixture />);
  await act(loadBindings);
  fireEvent.keyDown(document, { ctrlKey: true, key: "k" });
  fireEvent.keyUp(document, { ctrlKey: true, key: "k" });
  expect(screen.getByRole("status").textContent).toContain("Commands");
  expect(screen.queryByRole("dialog", { name: "Commands" })).toBeNull();
  await act(load);
  expect(await screen.findByRole("button", { name: "Next page" })).toBeTruthy();
  await waitFor(verifyPaletteFocus);
  expect(screen.queryByRole("status")).toBeNull();
}

test(
  "the first hotkey open gives feedback before the panel shows commands",
  checkLoading,
);

export const verifyRouteFocus = () =>
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Close route" }),
  );

export const verifyPageFocus = (opener: HTMLElement) =>
  expect(document.activeElement).toBe(opener);

export const focus = async (element: HTMLElement) => element.focus();

export const advance = async () => {
  vi.advanceTimersToNextFrame();
};

export const settle = async (resolve: () => void, pending: Promise<void>) => {
  resolve();
  await pending;
};

export async function checkLayers(suspended = false) {
  // Keep the dialog's deferred focus request pending until the palette unmounts.
  vi.useFakeTimers({
    toFake: ["requestAnimationFrame", "cancelAnimationFrame"],
  });
  const ready = Promise.withResolvers<void>();
  mount(<Fixture ready={suspended ? ready.promise : undefined} />);
  await act(loadBindings);
  const opener = screen.getByRole("button", { name: "Open route" });
  await act(focus.bind(undefined, opener));
  await act(fireEvent.click.bind(undefined, opener));
  expect(Boolean(screen.queryByText("Loading route"))).toBe(suspended);

  if (suspended)
    await act(settle.bind(undefined, ready.resolve, ready.promise));

  expect(screen.queryByText("Loading route")).toBeNull();

  const routeOpener = await screen.findByRole("button", {
    name: "Close route",
  });

  await act(focus.bind(undefined, routeOpener));
  verifyRouteFocus();
  fireEvent.keyDown(routeOpener, { ctrlKey: true, key: "k" });
  fireEvent.keyUp(routeOpener, { ctrlKey: true, key: "k" });
  const palette = await screen.findByRole("dialog", { name: "Commands" });
  await waitFor(verifyPaletteFocus);
  expect(screen.queryByRole("button", { name: "Next page" })).toBeNull();
  fireEvent.keyDown(palette, { code: "Escape", key: "Escape" });
  await act(advance);
  await waitFor(verifyRouteFocus);
  fireEvent.keyDown(routeOpener, {
    code: "Escape",
    key: "Escape",
    repeat: true,
  });
  expect(screen.getByRole("dialog", { name: "Route" })).toBeTruthy();
  fireEvent.keyDown(routeOpener, { key: "]" });
  fireEvent.keyUp(routeOpener, { key: "]" });
  expect(run).not.toHaveBeenCalled();
  fireEvent.keyUp(routeOpener, { code: "Escape", key: "Escape" });
  fireEvent.keyDown(routeOpener, { code: "Escape", key: "Escape" });
  await act(advance);
  await waitFor(verifyPageFocus.bind(undefined, opener));
  fireEvent.keyUp(document, { code: "Escape", key: "Escape" });
}

test.each([false, true])(
  "route and palette scopes preserve one-layer Escape, held Escape and both focus returns (suspended: %s)",
  checkLayers,
);

export const verifySearchFocus = () =>
  expect(document.activeElement).toBe(
    screen.getByRole("searchbox", { name: "Catalogue" }),
  );

export async function checkSelection() {
  mount(<Fixture />);
  await act(loadBindings);
  await act(
    fireEvent.click.bind(
      undefined,
      screen.getByRole("button", { name: "Commands" }),
    ),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Search catalogue" }),
  );
  await waitFor(verifySearchFocus);
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(
    fireEvent.click.bind(
      undefined,
      screen.getByRole("button", { name: "Commands" }),
    ),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Next page" }));
  expect(run).toHaveBeenCalledTimes(1);
}

test(
  "a selected live handler runs after the palette releases the page",
  checkSelection,
);

export const verifyPaletteFocus = () =>
  expect(document.activeElement).toBe(
    screen.getByRole("textbox", { name: "Search commands" }),
  );
