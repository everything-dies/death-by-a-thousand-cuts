import path from "node:path";
import { parseArgs } from "node:util";

import { scan } from "#framework/plugin/dead.ts";

export const run = (arguments_: string[], project = process.cwd()) => {
  const { values } = parseArgs({
    args: arguments_,
    options: { root: { default: "src", type: "string" } },
  });

  return scan(path.resolve(project, values.root), project);
};

if (import.meta.main) {
  process.stdout.write(
    `${JSON.stringify(run(process.argv.slice(2)), null, 2)}\n`,
  );
}
