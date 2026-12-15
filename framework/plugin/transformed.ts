// The code the framework's transforms produce, checked.
//
// Every source file below the root goes through the framework's own plugins, the core's (core.ts)
// and the folders' (index.ts), as Vite would run them before React and React Compiler.
// Then React's own hook rules lint what came out: a transform that
// calls a hook where React forbids it, or memoizes without a dependency, fails the check. The rules
// see only functions named as components or hooks, which is why the tooling names what it makes.
// The rule the source is held to, no effect or ref hook (`no-forbidden-hooks.mjs`),
// lints it too, so a transform cannot bring one in.

import { ESLint } from "eslint";
import reactHooks from "eslint-plugin-react-hooks";
import { readFileSync } from "node:fs";
import path from "node:path";
import tseslint from "typescript-eslint";
import type { Plugin, ResolvedConfig } from "vite";
import { createServer, DevEnvironment } from "vite";

import { toError } from "#framework/runtime/errors";
import folders from "#framework/shared/folders.cjs";
import noForbiddenHooks from "#framework/shared/no-forbidden-hooks.mjs";

import core from "./core.ts";
import { createFrameworkPlugin } from "./index.ts";
import type {
  TransformedFinding as Finding,
  Hooks,
  TransformedOptions as Options,
  Output,
} from "./types.ts";

export type {
  TransformedFinding as Finding,
  Hooks,
  TransformedOptions as Options,
  Output,
} from "./types.ts";

/** React's hook rules and the rule against effect and ref hooks, all as errors. */
export const RULES = {
  "framework/no-forbidden-hooks": "error",
  "react-hooks/exhaustive-deps": "error",
  "react-hooks/rules-of-hooks": "error",
} as const;

export const linter = (cwd: string) =>
  new ESLint({
    cwd,
    overrideConfig: [
      {
        files: ["**/*.{js,jsx,ts,tsx}"],
        languageOptions: {
          parser: tseslint.parser,
          parserOptions: { ecmaFeatures: { jsx: true } },
          sourceType: "module",
        },
        plugins: {
          framework: { rules: { "no-forbidden-hooks": noForbiddenHooks } },
          "react-hooks": { rules: reactHooks.rules },
        },
        rules: RULES,
      },
      {
        files: ["**/components/root/render.{js,jsx,ts,tsx}"],
        rules: {
          "framework/no-forbidden-hooks": ["error", ["useRef:useFrameworkRef"]],
        },
      },
    ],
    overrideConfigFile: true,
  });

export const toFinding = (
  name: string,
  {
    line,
    message,
    ruleId,
  }: { line: number; message: string; ruleId: null | string },
): Finding => ({ line, message, name, rule: ruleId });

export const lintOne = async (eslint: ESLint, cwd: string, output: Output) => {
  const [result] = await eslint.lintText(output.code, {
    filePath: path.join(cwd, output.name),
  });

  return (result?.messages ?? []).map(toFinding.bind(undefined, output.name));
};

/** Lints every output with those rules. */
export const lint = async (cwd: string, outputs: ReadonlyArray<Output>) => {
  const eslint = linter(cwd);

  const results = await Promise.all(
    outputs.map(lintOne.bind(undefined, eslint, cwd)),
  );

  return results.flat();
};

/** A source file as the framework's plugins leave it: markers replaced, then the folders' transform. */
export const transform = async (
  hooks: Hooks,
  options: Options,
  id: string,
): Promise<Output> => {
  const source = readFileSync(id, "utf8");
  const transformed = await hooks.transform(source, id);

  return { code: transformed.code, name: path.relative(options.cwd, id) };
};

export const isSource = (file: string) =>
  !/\.(test|stories)\.|\.d\.ts$/.test(file);

/** Every source file. */
export const sourcesOf = (root: string) =>
  folders.codeFilesBelow(root).filter(isSource);

export const isFramework = (plugin: Plugin) =>
  plugin.name === "framework" || plugin.name.startsWith("framework:");

/** Keep the framework's output before Vite's browser import rewrites. */
export const createEnvironment = (
  name: string,
  configuration: ResolvedConfig,
) => {
  const environment = new DevEnvironment(name, configuration, { hot: false });
  environment.config.plugins = environment.plugins.filter(isFramework);

  return environment;
};

/** A Vite server with the framework's plugins only, for their hooks: nothing else transforms. */
export const serve = (options: Options) =>
  createServer({
    appType: "custom",
    configFile: false,
    dev: { createEnvironment },
    logLevel: "error",
    optimizeDeps: { include: [], noDiscovery: true },
    plugins: [
      core(options),
      createFrameworkPlugin(options, { skipChecks: true, staticScan: true }),
    ],
    resolve: {
      alias: [
        {
          find: "framework",
          replacement: path.resolve(options.cwd, options.runtime),
        },
      ],
    },
    root: options.cwd,
    server: { hmr: false, middlewareMode: true, ws: false },
  });

/** A failed task's error, naming what it was for. */
export const failureOf = (
  ids: readonly string[],
  result: PromiseSettledResult<Output>,
  index: number,
) =>
  result.status === "rejected"
    ? [
        new Error(
          `${(ids[index] ?? "").replaceAll("\0", "")}: ${toError(result.reason).message}`,
          { cause: result.reason },
        ),
      ]
    : [];

export const valueOf = (result: PromiseSettledResult<Output>) =>
  result.status === "fulfilled" ? [result.value] : [];

export const messageOf = (error: Error) => error.message;

/**
 * Runs every task to its end, then reports each failure with the file or module it was for: no
 * failure stops the others, and the server closes only once all have settled.
 */
export const settleAll = async (
  ids: readonly string[],
  run: (id: string) => Promise<Output>,
) => {
  const settled = await Promise.allSettled(ids.map(run));
  const failures = settled.flatMap(failureOf.bind(undefined, ids));

  if (failures.length)
    throw new AggregateError(
      failures,
      `${failures.length} of ${ids.length} failed:\n${failures.map(messageOf).join("\n")}`,
    );

  return settled.flatMap(valueOf);
};

/** What the framework produces from every source file. */
export const produce = async (options: Options) => {
  const server = await serve(options);
  const hooks = server.environments.client.pluginContainer;

  const root = path.resolve(options.cwd, options.root);

  try {
    const sources = await settleAll(
      sourcesOf(root),
      transform.bind(undefined, hooks, options),
    );

    return sources;
  } finally {
    await server.close();
  }
};
