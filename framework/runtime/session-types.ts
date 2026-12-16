import type {
  ConfigureStoreOptions,
  Reducer,
  UnknownAction,
} from "@reduxjs/toolkit";

import type { persist } from "./session.ts";
import type { FlatSession } from "./types.ts";

export type Parent = {
  match: (action: unknown) => action is UnknownAction;
  reduce: (state: FlatSession, action: UnknownAction) => void;
};

export type Defaults = Parameters<
  NonNullable<
    ConfigureStoreOptions<ReturnType<ReturnType<typeof persist>>>["middleware"]
  >
>[0];

export type Slice = { reducer: Reducer<unknown>; reducerPath: string };
