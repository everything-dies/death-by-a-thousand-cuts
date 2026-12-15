import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import ts from "typescript";

await test("the source checker finds type keywords in JSDoc and suppression comments", (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-source-check-"));
  const checker = path.join(import.meta.dirname, "check-source.ts");

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  writeFileSync(
    path.join(cwd, "metadata.js"),
    "/** @param {any} value */\nexport const identity = (value) => value;\n",
  );
  writeFileSync(
    path.join(cwd, "directive.ts"),
    ["// @ts-ignore", "export const valid = 1;"].join("\n"),
  );

  const result = spawnSync(process.execPath, [checker], {
    cwd,
    encoding: "utf8",
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /metadata\.js.*Explicit 'any' is forbidden/);
  assert.match(
    result.stderr,
    /directive\.ts.*Check-suppression directives are forbidden/,
  );
});

await test("the source checker finds directive prologues, in a file and in a function", (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-source-check-"));
  const checker = path.join(import.meta.dirname, "check-source.ts");

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  writeFileSync(
    path.join(cwd, "client.ts"),
    [
      '"use client";',
      "export const run = () => {",
      '  "use strict";',
      "  return 1;",
      "};",
      'export const text = () => "use server";',
    ].join("\n"),
  );

  const result = spawnSync(process.execPath, [checker], {
    cwd,
    encoding: "utf8",
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /client\.ts:1:1: Directive prologues/);
  assert.match(result.stderr, /client\.ts:3:3: Directive prologues/);
  assert.doesNotMatch(result.stderr, /client\.ts:6/);
});

await test("every maintained Node source belongs to a project the type check runs", () => {
  const root = path.join(import.meta.dirname, "../..");

  const project = (name: string) => {
    const file = path.join(root, name);
    const { config } = ts.readConfigFile(file, ts.sys.readFile);

    return ts.parseJsonConfigFileContent(config, ts.sys, root).fileNames;
  };

  const checked = new Set([
    ...project("tsconfig.node.json"),
    ...project("tsconfig.javascript.json"),
  ]);

  const maintained = [
    ...ts.sys.readDirectory(path.join(root, "framework/shared"), [
      ".cjs",
      ".ts",
    ]),
    ...ts.sys.readDirectory(path.join(root, "framework/typescript"), [
      ".cjs",
      ".ts",
    ]),
    ...ts.sys.readDirectory(
      path.join(root, "tools"),
      [".ts", ".mjs"],
      ["oxlint/anti-slop/**"],
    ),
  ].filter((file) => !/\.test\.[cm]?[jt]s$/.test(file));

  assert.deepEqual(
    maintained.filter((file) => !checked.has(file)),
    [],
  );
});
