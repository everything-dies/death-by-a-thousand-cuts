import type { ReactElement, ReactNode } from "react";

import {
  isBootstrapped as checkBootstrapped,
  readSlice as readSessionSlice,
  restoreSession as restoreSessionStore,
  Session as SessionProvider,
  store as sessionStore,
  writeSlice as writeSessionSlice,
} from "./session.ts";
import type { FlatSession, SliceActions, SlicePath } from "./types.ts";

export type { SliceActions, SlicePath } from "./types.ts";

export type SessionAction<
  Path extends SlicePath,
  Action extends keyof SliceActions<Path> & string,
> = {
  payload: SliceActions<Path>[Action];
  type: string;
};

export type SessionStore = {
  dispatch: (action: { payload?: unknown; type: string }) => unknown;
  getState: () => FlatSession;
  subscribe: (listener: () => void) => () => void;
};

export const store: SessionStore = sessionStore;

export const isBootstrapped: () => boolean = checkBootstrapped;

export const restoreSession: () => Promise<void> = restoreSessionStore;

export const readSlice = <Path extends SlicePath>(
  path: Path,
): FlatSession[Path] => readSessionSlice(path);

export const writeSlice = <
  Path extends SlicePath,
  Action extends keyof SliceActions<Path> & string,
>(
  path: Path,
  action: Action,
  payload: SliceActions<Path>[Action],
): SessionAction<Path, Action> => writeSessionSlice(path, action, payload);

export const session: {
  read: typeof readSlice;
  write: typeof writeSlice;
} = {
  read: readSlice,
  write: writeSlice,
};

export const Session: (props: { children: ReactNode }) => ReactElement =
  SessionProvider;
