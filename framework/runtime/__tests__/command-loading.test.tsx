import { HotkeyManager, useHotkeys } from "@tanstack/react-hotkeys";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { lazy } from "react";
import { Button, Dialog, Modal, ModalOverlay } from "react-aria-components";

import Commands, {
  load as loadBindings,
} from "#framework/runtime/commands.tsx";
import type {
  Command,
  CommandViewProps,
} from "#framework/runtime/commands.tsx";
import { OPTIONS } from "#framework/runtime/shortcuts";

import { ROOT_CLASS, portalContainer } from "../portal";

export const run = vi.fn<() => void>();
export const dismiss = vi.fn<(isOpen: boolean) => void>();

export const renderCommand = (
  onSelect: CommandViewProps["onSelect"],
  command: Command,
) => (
  <Button
    key={command.id}
    isDisabled={!command.available}
    onPress={onSelect.bind(undefined, command.id)}
  >
    {command.label}
  </Button>
);

export const Show = ({
  commands,
  onClose,
  onSelect,
  title,
}: CommandViewProps) => (
  <Dialog aria-label={title}>
    <Button onPress={onClose}>Close</Button>
    {!!commands.length && (
      <div>{commands.map(renderCommand.bind(undefined, onSelect))}</div>
    )}
  </Dialog>
);

export const hold =
  vi.fn<(resolve: (module: { default: typeof Show }) => void) => void>();

export const loadView = () => new Promise<{ default: typeof Show }>(hold);

export const View = lazy(loadView);

export function Render() {
  useHotkeys(
    [{ callback: run, hotkey: "]", options: { meta: { name: "Next page" } } }],
    OPTIONS,
  );

  return (
    <div className={ROOT_CLASS}>
      <Commands
        className="palette"
        hotkey="Mod+K"
        label="Commands"
        view={View}
      />
    </div>
  );
}

export const Nest = () => (
  <ModalOverlay onOpenChange={dismiss} isOpen>
    <Modal>
      <Dialog aria-label="Route">
        <Render />
      </Dialog>
    </Modal>
  </ModalOverlay>
);

export function reset() {
  cleanup();
  HotkeyManager.resetInstance();
  vi.clearAllMocks();
}

afterEach(reset);

export async function open() {
  fireEvent.click(screen.getByRole("button", { name: "Commands" }));
  await loadBindings();
}

export function escape() {
  fireEvent.keyDown(document.body, { code: "Escape", key: "Escape" });
}

export function next() {
  fireEvent.keyDown(document.body, { code: "BracketRight", key: "]" });
}

export const verifyLoaded = () =>
  expect(screen.queryByText("Commands…")).toBeNull();

export async function finish() {
  const resolve = hold.mock.calls[0]?.[0];

  if (!resolve) throw new Error("Missing view loader");
  resolve({ default: Show });
  await import("#framework/runtime/command-panel.tsx");
}

export async function verifyPendingPanel() {
  await import("#framework/runtime/command-panel.tsx");
  render(<Nest />);
  await act(loadBindings);
  await act(open);
  expect(screen.getByText("Commands…")).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("dialog", { name: "Route" }), {
    code: "Escape",
    key: "Escape",
  });
  expect(dismiss).not.toHaveBeenCalled();
  expect(screen.queryByText("Commands…")).toBeNull();
  fireEvent.keyUp(document.body, { code: "Escape", key: "Escape" });
  cleanup();

  render(<Render />);
  await act(loadBindings);
  await act(open);
  const container = portalContainer();
  expect(container).not.toBeNull();
  expect(container?.contains(screen.getByText("Commands…"))).toBe(true);
  act(next);
  const commandsDuringLoad = run.mock.calls.length;
  act(escape);
  await act(finish);
  await waitFor(verifyLoaded);
  const openedAfterEscape = screen.queryByRole("dialog", { name: "Commands" });
  expect({
    commandsDuringLoad,
    openedAfterEscape: Boolean(openedAfterEscape),
  }).toEqual({
    commandsDuringLoad: 0,
    openedAfterEscape: false,
  });
}

test(
  "loading commands isolate keys and Escape cancels the pending open",
  verifyPendingPanel,
);
