import path from "node:path";
import type { Plugin } from "vite";

import folders from "#framework/shared/folders.cjs";

const ID = "framework/testing/auto";
const RESOLVED_ID = `\0${ID}`;

export default ({ root, runtime }: { root: string; runtime: string }) => {
  const source = path.resolve(root);
  const setup = path.join(
    path.dirname(runtime),
    `testing-setup${path.extname(runtime)}`,
  );
  let viteRoot = process.cwd();

  return {
    name: "framework:testing-auto",
    configResolved(config) {
      viteRoot = config.root;
    },
    resolveId(this: void, id) {
      // Vitest turns setupFiles entries into absolute paths before Vite resolves them.
      if (
        id === ID ||
        id === RESOLVED_ID ||
        id === folders.posix(path.join(viteRoot, ID))
      )
        return RESOLVED_ID;
    },
    load(this: void, id) {
      if (id !== RESOLVED_ID) return;

      const relative = path.relative(viteRoot, source);
      const directory = `/${folders.posix(path.join(relative, "store/slices"))}`;
      const globs = [
        `${directory}/**/index.ts`,
        `!${directory}/**/{helpers,reducers,selectors}/**`,
      ];

      return `import { setupSession } from ${JSON.stringify(folders.posix(setup))};
const slices = import.meta.glob(${JSON.stringify(globs)}, {
  eager: true,
  import: "frameworkSlice",
});
setupSession(
  Object.fromEntries(
    Object.entries(slices).map(([file, slice]) => [file, () => Promise.resolve(slice)]),
  ),
);`;
    },
  } satisfies Plugin;
};
