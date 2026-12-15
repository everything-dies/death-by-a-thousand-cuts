import { statSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import folders from "../shared/folders.cjs";

const { layerOf, listComponentFolders } = folders;

export const hasTest = (base: string) =>
  [`${base}.test.ts`, `${base}.test.tsx`].some((file) =>
    statSync(file, { throwIfNoEntry: false })?.isFile(),
  );

export const missingStateTests = (root: string) =>
  listComponentFolders(root).flatMap((folder) => {
    const { callable, file } = layerOf(root, folder, "state");

    if (!callable || !file) return [];

    const layer = path.parse(file);

    const candidates = [
      path.join(folder, "state"),
      path.join(layer.dir, layer.name),
    ];

    return candidates.some(hasTest) ? [] : [file];
  });

if (import.meta.main) {
  const { values } = parseArgs({
    options: { root: { default: "src", type: "string" } },
  });
  const project = process.cwd();
  const missing = missingStateTests(path.resolve(project, values.root));

  for (const file of missing)
    process.stderr.write(
      `${path.relative(project, file)}: add a colocated state.test.ts(x) or state/index.test.ts(x) that exercises the actor.\n`,
    );

  if (missing.length) process.exitCode = 1;
}
