import { Effect } from "effect";
// Every mode the files name.
import { readdirSync } from "node:fs";

import { toError } from "#framework/runtime/errors";

/**
 * `.env.staging` names the mode `staging`. A `.local` file names none: it is on one machine only,
 * so `.env.qa.local` alone does not make `qa` a mode. `.env.local` names none either.
 */
export const pattern = /^\.env\.(?!local$)(?!.*\.local$)(.+)$/;

export const match = (file: string) => pattern.exec(file)?.[1] ?? [];

export const scan = (root: string) => readdirSync(root);

/** `development` and `production` always exist; the others come from the files' names. */
export const list = Effect.fn("modes.list")(discover);

export function* discover(root: string) {
  const files = yield* Effect.try({
    catch: toError,
    try: scan.bind(undefined, root),
  });

  return [
    ...new Set(["development", "production", ...files.flatMap(match)]),
  ].sort();
}
