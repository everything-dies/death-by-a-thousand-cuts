import * as parser from "@typescript-eslint/parser";
import { ESLint } from "eslint";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";
import { build } from "vite";

import core from "#framework/plugin/core.ts";
import { compileRender, rootOf } from "#framework/plugin/fixture.ts";
import framework, {
  resolveOptions,
  writeTypes,
} from "#framework/plugin/index.ts";
import { scanRoutes } from "#framework/shared/routes.ts";
import noForbiddenHooks from "#framework/shared/no-forbidden-hooks.mjs";

export const repository = path.resolve(import.meta.dirname, "../..");
export const runtime = path.join(repository, "framework/runtime/index.ts");

export const guide = readFileSync(
  path.join(repository, "framework/guide.md"),
  "utf8",
);

export const linter = new ESLint({
  cwd: repository,
  overrideConfigFile: true,
  overrideConfig: [
    {
      files: ["**/*.{ts,tsx}"],
      languageOptions: { parser },
      plugins: {
        framework: { rules: { "no-forbidden-hooks": noForbiddenHooks } },
      },
      rules: { "framework/no-forbidden-hooks": "error" },
    },
  ],
});

export const sources: Record<string, string> = JSON.parse(
  readFileSync(new URL("./fixtures/guide.json", import.meta.url), "utf8"),
);

export const read = (match: RegExpMatchArray) => {
  const [, example, file, code] = match;
  assert.ok(example && file && code);

  return { code, example, file };
};

export const snippets = Array.from(
  guide.matchAll(
    /^#### `([^/]+)\/([^`]+)`\n\n```(?:ts|tsx|json)\n([\s\S]*?)^```/gm,
  ),
  read,
);

export const examples = [
  "read",
  "write",
  "router",
  "form",
  "access",
  "deferred",
  "consumer-hook",
  "repair",
];

export const belongs = (example: string, snippet: ReturnType<typeof read>) =>
  snippet.example === example;

export const pair = ({ code, file }: ReturnType<typeof read>) => [file, code];

export const isRender = ({ file }: ReturnType<typeof read>) =>
  file.endsWith("/render.tsx");

export const locate = (root: string, { file }: ReturnType<typeof read>) =>
  path.join(root, file);

export const lint = async ({ code, file }: ReturnType<typeof read>) => {
  if (file.endsWith(".json")) return;

  const results = await linter.lintText(code, {
    filePath: path.join(repository, "src", file),
  });

  for (const result of results)
    assert.deepEqual(
      result.messages,
      [],
      `${file}: ${JSON.stringify(result.messages)}`,
    );
};

export const compile = (root: string, snippet: ReturnType<typeof read>) => {
  if (!isRender(snippet)) return;

  assert.ok(
    compileRender(
      framework({ cwd: root, root, runtime }),
      path.dirname(locate(root, snippet)),
    ),
    snippet.file,
  );
};

export const check = async (example: string, context: TestContext) => {
  const files = snippets.filter(belongs.bind(undefined, example));
  assert.ok(files.length, `${example}: missing guide files`);

  const root = realpathSync(
    rootOf(context, {
      ...sources,
      ...Object.fromEntries(files.map(pair)),
    }),
  );

  symlinkSync(
    path.join(repository, "node_modules"),
    path.join(root, "node_modules"),
    "dir",
  );
  writeFileSync(
    path.join(root, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        paths: { "@/*": ["./*"], framework: [runtime] },
        plugins: [{ name: "framework-typescript-plugin", root: "." }],
        rootDirs: [".", ".framework-types"],
      },
      extends: path.join(repository, "tsconfig.json"),
      include: ["components", "services", "store", ".framework-types/**/*"],
    }),
  );
  scanRoutes(root);
  writeTypes(resolveOptions({ cwd: root, root, runtime }));
  const renders = files.filter(isRender);
  assert.ok(renders.length, `${example}: missing render`);

  if (example === "consumer-hook")
    await assert.rejects(
      bundle.bind(undefined, root, renders),
      /framework\/consumer-hook/,
    );
  else {
    files.forEach(compile.bind(undefined, root));
    await Promise.all(files.map(lint));
    await bundle(root, renders);
  }

  const checked = spawnSync(
    process.execPath,
    [path.join(repository, "framework/typescript/check.cjs"), "-p", root],
    { cwd: root, encoding: "utf8" },
  );

  if (example === "consumer-hook") {
    assert.equal(checked.status, 1, checked.stdout + checked.stderr);
    assert.match(checked.stderr, /framework\/consumer-hook/);
    assert.match(
      checked.stderr,
      /Read routes.navigation in the layer's parameter/,
    );
  } else assert.equal(checked.status, 0, checked.stdout + checked.stderr);
};

export const bundle = (root: string, renders: ReturnType<typeof read>[]) =>
  build({
    build: {
      reportCompressedSize: false,
      rolldownOptions: { input: renders.map(locate.bind(undefined, root)) },
      write: false,
    },
    cacheDir: path.join(root, ".vite"),
    configFile: false,
    logLevel: "silent",
    plugins: [core({ root, runtime }), framework({ cwd: root, root, runtime })],
    resolve: { alias: { framework: runtime } },
    root,
  });

export const register = (example: string) =>
  test(`guide: ${example}`, check.bind(undefined, example));

export const verifyCoverage = () => {
  assert.deepEqual([...new Set(snippets.map(identify))], examples);
  assert.equal(
    snippets.length,
    (guide.match(/^```(?:ts|tsx|json)$/gm) ?? []).length,
  );
};

export const identify = ({ example }: ReturnType<typeof read>) => example;

await test(
  "guide: every source block belongs to a checked example",
  verifyCoverage,
);

for (const example of examples) await register(example);

export const matchesRule = (
  expected: string,
  { ruleId }: { ruleId: null | string },
) => ruleId === expected;

export const readLine = ({ line }: { line: number }) => line;

export const verifyHooks = async () => {
  const [result] = await linter.lintText(
    `import { useEffect, useState } from "react";
import * as React from "react";
export const layout = () => React.useLayoutEffect;
export const state = () => React.useState;
const { useRef: reference, useMemo } = React;
const { createRef } = require("react");
export const insertion = () => require("react")["useInsertionEffect"];
export { useImperativeHandle } from "react";`,
    { filePath: "src/__hooks__.ts" },
  );

  assert.deepEqual(
    result?.messages
      .filter(matchesRule.bind(undefined, "framework/no-forbidden-hooks"))
      .map(readLine),
    [1, 3, 5, 6, 7, 8],
  );
};

await test(
  "rejects effect and ref hooks however they are reached from react, and nothing else",
  verifyHooks,
);
