import { existsSync, globSync } from "node:fs";
import path from "node:path";
import type { Plugin, UserConfig } from "vite";
import { loadEnv } from "vite";

import flags from "#framework/shared/flags.cjs";

import { DEFAULT_RUNTIME } from "./constants.ts";

export const resolve = (directory: string, file: string) =>
  path.join(directory, file);

export const discover = (root: null | string) => {
  const directory = path.join(root ?? ".", "observers");

  return root && existsSync(directory)
    ? globSync("*/index.ts", { cwd: directory })
        .sort()
        .map(resolve.bind(undefined, directory))
    : [];
};

export const include = (file: string, index: number) =>
  `import observeFramework${index} from ${JSON.stringify(file)};`;

export const invoke = (_file: string, index: number) =>
  `observeFramework${index}({ failures: frameworkFailures });`;

export const start = (root: null | string, runtime: string) =>
  root
    ? [
        `import { connect as connectFrameworkFailures } from ${JSON.stringify(path.join(runtime, "platform.ts"))};`,
        "const disconnectFrameworkFailures = connectFrameworkFailures();",
        "if (import.meta.hot) import.meta.hot.dispose(disconnectFrameworkFailures);",
      ]
    : [];

export const provide = (root: null | string, runtime: string) => {
  const files = discover(root);

  return files.length
    ? [
        `import { failures as frameworkFailures } from ${JSON.stringify(path.join(runtime, "errors.ts"))};`,
        ...files.map(include),
        ...files.map(invoke),
      ]
    : [];
};

export const evaluate = ({
  fallback,
  name,
  type,
}: ReturnType<typeof flags.read>[number]) =>
  `${JSON.stringify(name)}: OpenFeature.getClient().get${type}Value(${JSON.stringify(name)}, ${fallback})`;

export const transform = (
  root: string,
  runtime: string,
  code: string,
  file: string,
) =>
  file === path.join(path.dirname(path.resolve(runtime)), "snapshot-flags.ts")
    ? code.replace(
        "export const evaluate = () => ({});",
        `export const evaluate = () => ({ ${flags.read(path.resolve(root)).map(evaluate).join(", ")} });`,
      )
    : null;

export const configure = (
  { root }: UserConfig,
  { mode }: { mode: string },
) => ({
  define: {
    "import.meta.env.VITE_FAILURES_URL":
      JSON.stringify(
        loadEnv(mode, root ?? process.cwd(), "VITE_FAILURES_URL")
          .VITE_FAILURES_URL,
      ) ?? "undefined",
  },
});

export default ({
  root,
  runtime = DEFAULT_RUNTIME,
}: {
  root: string;
  runtime?: string;
}): Plugin => ({
  config: configure,
  name: "framework:observers",
  transform: transform.bind(undefined, root, runtime),
});
