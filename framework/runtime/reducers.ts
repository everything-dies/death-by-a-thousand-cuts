import type { ActionReducerMapBuilder, Reducer } from "@reduxjs/toolkit";
import { combineSlices, createReducer } from "@reduxjs/toolkit";

import type { Parent } from "./session-types.ts";
import type { FlatSession } from "./types.ts";

export type { Parent } from "./session-types.ts";

export const hasParent = (module: {
  frameworkParent?: Parent;
}): module is { frameworkParent: Parent } => Boolean(module.frameworkParent);

export const readParent = (module: { frameworkParent: Parent }) =>
  module.frameworkParent;

export const addParent = (
  builder: ActionReducerMapBuilder<FlatSession>,
  parent: Parent,
) => {
  builder.addMatcher(parent.match, parent.reduce);
};

export const build = (
  reducer: Reducer<FlatSession>,
  parents: readonly Parent[],
  builder: ActionReducerMapBuilder<FlatSession>,
) => {
  parents.forEach(addParent.bind(undefined, builder));
  builder.addDefaultCase(reducer);
};

export const combine = (
  reducer: Reducer<FlatSession>,
  modules: Record<string, { frameworkParent?: Parent }>,
) =>
  createReducer(
    reducer(undefined, { type: "@@framework/session/initial" }),
    build.bind(
      undefined,
      reducer,
      Object.values(modules).filter(hasParent).map(readParent),
    ),
  );

export const reducer = combineSlices();
