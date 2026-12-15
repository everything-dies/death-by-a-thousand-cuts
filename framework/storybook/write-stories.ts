// Writes the component folders' story files without starting Storybook, so `tsc` can check them:
//   node framework/storybook/write-stories.ts --config framework/storybook/config/stories.ts
// The config is an ES module whose default export holds `root` and, optionally, `out` and `skip`.

import { Schema } from "effect";
import { globSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import ts from "typescript";

import { isFrameworkPlugin } from "../typescript/plugins.cjs";

import {
  posix,
  resolveStoriesOptions,
  storiesOptionsSchema,
  writeStories,
} from "./stories.ts";

export const { values } = parseArgs({
  options: { config: { type: "string" } },
});

if (!values.config) {
  console.error("Usage: write-stories.ts --config <module>");
  process.exit(2);
}

export const module: unknown = await import(
  pathToFileURL(path.resolve(values.config)).href
);

export const { default: config } = Schema.decodeUnknownSync(
  Schema.Struct({ default: storiesOptionsSchema }),
)(module);

export const options = resolveStoriesOptions(config);
export const count = writeStories(options);

export const project = path.resolve(
  options.cwd,
  ".cache/framework/tsconfig.json",
);

const base = path.resolve(options.cwd, "tsconfig.json");
const configHost = {
  ...ts.sys,
  onUnRecoverableConfigFileDiagnostic: () => undefined,
};
const configured = (ts.getParsedCommandLineOfConfigFile(base, {}, configHost)
  ?.options.plugins ?? []) as (ts.PluginImport & { root?: string })[];

// The checker resolves the plugin root relative to the generated config.
const plugins = configured.some(isFrameworkPlugin)
  ? configured.map((plugin) =>
      isFrameworkPlugin(plugin)
        ? { ...plugin, root: path.resolve(options.cwd, plugin.root ?? ".") }
        : plugin,
    )
  : [...configured, { name: "framework-typescript-plugin", root: options.root }];

mkdirSync(path.dirname(project), { recursive: true });

writeFileSync(
  project,
  JSON.stringify({
    compilerOptions: {
      incremental: true,
      plugins,
      tsBuildInfoFile: path.resolve(
        options.cwd,
        "node_modules/.cache/tsc/app.tsbuildinfo",
      ),
    },
    extends: base,
    files: globSync(posix(path.join(options.out, "**/*.stories.tsx"))),
  }),
);

console.log(`${count} story files`);
