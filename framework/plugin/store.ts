import path from "node:path";

import { CODE, posix, readOptions } from "#framework/shared/folders.cjs";
import { slicesOf } from "#framework/shared/session.cjs";
import type { storeOf } from "#framework/shared/session.cjs";
import {
  describeState,
  describeValue,
} from "#framework/typescript/session.cjs";

import { HEADER } from "./constants.ts";

export {
  describeChild,
  describeState,
  describeValue,
} from "#framework/typescript/session.cjs";

export const declareState = (tree: NonNullable<ReturnType<typeof storeOf>>) =>
  [
    HEADER,
    `export type State = ${describeState(tree)};`,
    `export type MarkerState = ${describeMarkers(tree)};`,
    `export type FlatState = { ${slicesOf(tree).filter(hasIndex).map(describeFlat.bind(undefined, tree.dir)).join("; ")} };`,
    "",
  ].join("\n");

export const hasIndex = (slice: NonNullable<ReturnType<typeof storeOf>>) =>
  Boolean(slice.index);

export const describeFlat = (
  directory: string,
  slice: NonNullable<ReturnType<typeof storeOf>>,
) =>
  `${JSON.stringify(path.relative(directory, slice.dir).split(path.sep).join("/"))}?: ${describeValue(slice)}`;

export const describeMarkers = (
  slice: NonNullable<ReturnType<typeof storeOf>>,
): string => {
  const value = slice.children.length
    ? `{ ${slice.children.map(describeMarkerChild).join("; ")} }`
    : describeValue(slice);

  if (!slice.index && !slice.reducers) return value;
  const options = readOptions(slice.dir);

  return `(${value} extends null | undefined ? unknown : ${value}) & { ${[
    ...(!slice.operations.some(isSet)
      ? [
          `set: (payload: ${describeState(slice)}) => import("@reduxjs/toolkit").PayloadAction<${describeState(slice)}>`,
        ]
      : []),
    ...(options
      ? [
          `options: typeof import(${JSON.stringify(posix(options.file.replace(CODE, "")))}).default`,
        ]
      : []),
    ...slice.operations.map(describeOperation),
  ].join("; ")} }`;
};

export const describeMarkerChild = (
  slice: NonNullable<ReturnType<typeof storeOf>>,
) => `${JSON.stringify(slice.name)}: ${describeMarkers(slice)}`;

export const describeOperation = ({
  file,
  name,
}: NonNullable<ReturnType<typeof storeOf>>["operations"][number]) => {
  const operation = `typeof import(${JSON.stringify(posix(file.replace(CODE, "")))})[${JSON.stringify(name)}]`;
  const payload = `Parameters<ReturnType<ReturnType<${operation}>>>[0]`;

  return `${JSON.stringify(name)}: (payload: ${payload}) => import("@reduxjs/toolkit").PayloadAction<${payload}>`;
};

export const isSet = ({
  name,
}: NonNullable<ReturnType<typeof storeOf>>["operations"][number]) =>
  name === "set";
