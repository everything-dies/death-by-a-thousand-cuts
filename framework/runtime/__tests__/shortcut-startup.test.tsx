import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Profiler } from "react";
import { Button, Dialog } from "react-aria-components";

import Commands, {
  load as loadCommands,
} from "#framework/runtime/commands.tsx";
import type { CommandViewProps } from "#framework/runtime/commands.tsx";
import Register, { load } from "#framework/runtime/shortcut-loader.tsx";
import Scope, {
  load as loadScope,
} from "#framework/runtime/shortcut-scope.tsx";

export const runTour = vi.fn<() => void>();
export const runPage = vi.fn<() => void>();
export const record = vi.fn<() => void>();

export const find = () => document.querySelector<HTMLElement>("#shortcut-root");

export const Show = ({ onClose, title }: CommandViewProps) => (
  <Dialog aria-label={title}>
    <Button onPress={onClose}>Close</Button>
  </Dialog>
);

export const Render = () => (
  <Scope>
    <div id="shortcut-root">
      <Profiler id="content" onRender={record}>
        <section className="probe">
          <input aria-label="Search" />
        </section>
      </Profiler>
      <Register
        handlers={{ runPage, runTour }}
        path="probe"
        shortcuts={{
          "/": { focus: "input", label: "Search" },
          "]": { label: "Next page", run: runPage },
          t: { label: "Start tour", run: runTour },
        }}
      />
      <Commands
        className="palette"
        getContainer={find}
        hotkey="Mod+K"
        label="Commands"
        view={Show}
      />
      <Commands
        className="keyboard"
        getContainer={find}
        hotkey="?"
        label="Keyboard"
        view={Show}
      />
    </div>
  </Scope>
);

export const press = (key: string, ctrlKey = false) => {
  fireEvent.keyDown(document, { ctrlKey, key });
  fireEvent.keyUp(document, { ctrlKey, key });
};

export const finish = async () => {
  await Promise.all([load(), loadCommands(), loadScope()]);
};

export const reset = async () => {
  cleanup();
  const { HotkeyManager } = await import("@tanstack/react-hotkeys");
  HotkeyManager.resetInstance();
  vi.clearAllMocks();
};

afterEach(reset);

export async function verifyShortcuts() {
  const shown = render(<Render />);
  const input = screen.getByRole("textbox");
  const renders = record.mock.calls.length;
  press("t");
  expect(runTour).not.toHaveBeenCalled();
  await act(finish);
  expect(screen.getByRole("textbox")).toBe(input);
  expect(record).toHaveBeenCalledTimes(renders);
  press("t");
  press("]");
  expect(runTour).toHaveBeenCalledTimes(1);
  expect(runPage).toHaveBeenCalledTimes(1);
  press("/");
  expect(document.activeElement).toBe(input);
  input.blur();
  press("k", true);
  expect(await screen.findByRole("dialog", { name: "Commands" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  press("?");
  expect(await screen.findByRole("dialog", { name: "Keyboard" })).toBeTruthy();
  shown.unmount();
  const { HotkeyManager } = await import("@tanstack/react-hotkeys");
  expect(HotkeyManager.getInstance().getRegistrationCount()).toBe(0);
}

test(
  "deferred tour, page, focus, palette and help shortcuts preserve visible content",
  verifyShortcuts,
);
