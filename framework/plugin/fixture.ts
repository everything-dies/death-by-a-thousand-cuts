// A source root for the core's tests: the owner's two session leaves, and whatever else a test
// adds, removed when the test ends.

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import type { Rolldown } from "vite";

import folders from "#framework/shared/folders.cjs";

import type framework from "./index.ts";
import type { TransformContext } from "./types.ts";

export const leaves = {
  "store/slices/settings/i18n/locale/index.ts":
    'export default () => "en-US";\n',
  "store/slices/settings/style/skin/index.ts":
    'export default () => "default";\n',
};

export const put = (root: string, [file, code]: [string, string]) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), code);
};

export const rootOf = (
  context: TestContext,
  files: Record<string, string> = {},
) => {
  const root = mkdtempSync(path.join(tmpdir(), "framework-core-"));

  Object.entries({ ...leaves, ...files }).forEach(put.bind(undefined, root));
  context.after(rmSync.bind(undefined, root, { force: true, recursive: true }));

  return root;
};

export const ignore = () => undefined;

export const fail = (): never => {
  throw new Error("Fixture transform failed");
};

/** Compile the real entry of a component folder through its transform hook. */
export const compileRender = (
  plugin: ReturnType<typeof framework>,
  directory: string,
  hooks: Pick<Rolldown.TransformPluginContext, "error"> & TransformContext = {
    addWatchFile: ignore,
    environment: { config: { mode: "development" } },
    error: fail,
  },
) => {
  const file = folders.findLayer(directory, "render");

  if (!file) throw new Error(`${directory}: missing render`);

  return plugin.transform.call(hooks, readFileSync(file, "utf8"), file)?.code;
};
