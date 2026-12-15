import {
  useFormatForDisplay,
  useHotkey,
  useHotkeyRegistrations,
  useHotkeyScopesState,
} from "@tanstack/react-hotkeys";
import { useState } from "react";
import { Modal, ModalOverlay } from "react-aria-components";
import { UNSAFE_PortalProvider as PortalProvider } from "react-aria/PortalProvider";

import { belongs, describe } from "./command-bindings";
import { OPTIONS } from "./shortcuts";
import { useTelemetryRef } from "./telemetry-scope";
import type {
  Command,
  CommandCache,
  CommandViewProps,
  Origin,
  CommandProps as Props,
} from "./types.ts";

export const createCommandCache = (): CommandCache => ({ commands: [] });

export const sameCommand = (left: Command, right: Command) =>
  left.id === right.id &&
  left.label === right.label &&
  left.keys === right.keys &&
  left.available === right.available;

export const reuseCommand = (previous: readonly Command[], next: Command) => {
  for (const existing of previous)
    if (sameCommand(existing, next)) return existing;

  return next;
};

export const stableCommands = (
  cache: CommandCache,
  next: readonly Command[],
): Command[] => {
  const previous = cache.commands;
  const stabilized = next.map(reuseCommand.bind(undefined, previous));

  if (
    previous.length === stabilized.length &&
    previous.every(sameItem.bind(undefined, stabilized))
  )
    return previous;

  cache.commands = stabilized;

  return stabilized;
};

export const sameItem = (
  list: readonly Command[],
  entry: Command,
  index: number,
) => list[index] === entry;

export const Show = ({
  className,
  getContainer,
  onClose,
  onOpenChange,
  onSelect,
  origin,
  searchable,
  title,
  view: View,
}: Pick<Props, "className" | "getContainer" | "view"> &
  Omit<CommandViewProps, "commands"> & {
    onOpenChange: (isOpen: boolean) => void;
    origin: Origin;
  }) => {
  useHotkey("Escape", onClose, {
    ...OPTIONS,
    capture: true,
    stopPropagation: true,
  });
  const telemetryRef = useTelemetryRef();
  const [cache] = useState(createCommandCache);
  const registrations = useHotkeyRegistrations();
  const scopes = useHotkeyScopesState();
  const format = useFormatForDisplay();

  const commands = stableCommands(
    cache,
    registrations
      .filter(belongs.bind(undefined, origin))
      .map(describe.bind(undefined, origin, scopes, format)),
  );

  return (
    <PortalProvider getContainer={getContainer}>
      <ModalOverlay
        className={`${className} react-aria-ModalOverlay`}
        onOpenChange={onOpenChange}
        ref={telemetryRef}
        isDismissable
        isOpen
      >
        <Modal>
          <View
            commands={commands}
            onClose={onClose}
            onSelect={onSelect}
            searchable={searchable}
            title={title}
          />
        </Modal>
      </ModalOverlay>
    </PortalProvider>
  );
};

export default Show;
