// Writes the component folders' declarations without starting Vite, so `tsc` can run alone:
//   node framework/plugin/write-types.ts --root src --runtime framework/runtime/index.ts

import { parseArgs } from "node:util";

import { runPromise } from "#framework/shared/effect.ts";
import { write } from "#framework/shared/environment/environment.ts";

import { resolveOptions, writeTypes } from "./index.ts";

export const { values } = parseArgs({
  options: {
    root: { type: "string" },
    runtime: { type: "string" },
    types: { type: "string" },
  },
});

if (!values.root || !values.runtime) {
  console.error(
    "Usage: write-types.ts --root <folder> --runtime <file> [--types <folder>]",
  );
  process.exit(2);
}

writeTypes(
  resolveOptions({
    root: values.root,
    runtime: values.runtime,
    types: values.types,
  }),
);

// The environment's declaration, from the .env files of every mode, written at the project's root.
await runPromise(write(process.cwd()));
