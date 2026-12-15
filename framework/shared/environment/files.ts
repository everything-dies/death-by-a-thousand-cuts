import { parse } from "dotenv";
import { Effect } from "effect";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { toError } from "#framework/runtime/errors";

import type { Found } from "./types.ts";

export type { Entry, Found } from "./types.ts";

// Vite's mode files, read with dotenv. Nothing here reads the process's variables.

export const place = (root: string, file: string) => path.join(root, file);

/** A mode's files in Vite's order, a later one winning; `.local` files are on one machine only. */
export const locate = (root: string, mode: string) => ({
  ordered: [".env", ".env.local", `.env.${mode}`, `.env.${mode}.local`].map(
    place.bind(undefined, root),
  ),
  shared: [".env", `.env.${mode}`].map(place.bind(undefined, root)),
});

export const pair = (file: string, [name, text]: [string, string]) =>
  [name, { file, text }] as const;

export const open = (file: string) =>
  existsSync(file) ? readFileSync(file) : "";

export const load = Effect.fn("files.load")(retrieve);

export const read = Effect.fn("files.read")(gather);

export function* retrieve(file: string) {
  const source = yield* Effect.try({
    catch: toError,
    try: open.bind(undefined, file),
  });

  return Object.entries(parse(source)).map(pair.bind(undefined, file));
}

export function* gather(root: string, mode: string) {
  const { ordered, shared } = locate(root, mode);
  const everything = yield* Effect.forEach(ordered, load);
  const committed = yield* Effect.forEach(shared, load);

  const found: Found = {
    entries: new Map(everything.flat()),
    shared: new Map(committed.flat()),
  };

  return found;
}
