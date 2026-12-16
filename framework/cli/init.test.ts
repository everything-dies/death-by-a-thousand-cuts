import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";

import example from "../../examples/minimal/package.json" with { type: "json" };
import canonical from "../../packages/death-by-a-thousand-cuts/package.json" with { type: "json" };
import { run } from "./init.ts";

const temporaryDirectory = (t: TestContext) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "dbatc-init-"));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  return cwd;
};

const read = (directory: string, file: string) =>
  readFileSync(path.join(directory, file), "utf8");

test("init scaffolds the minimal example with a sanitized name and current version", (t) => {
  const cwd = temporaryDirectory(t);
  const target = "nested/.__ My Counter! ";
  const directory = path.join(cwd, target);
  const { code, output } = run([target], cwd);
  assert.equal(code, 0, output);
  assert.match(output, /Created my-counter in /);
  assert.deepEqual(JSON.parse(read(directory, "package.json")), {
    ...example,
    name: "my-counter",
    dependencies: {
      ...example.dependencies,
      "@everything-dies/dbatc": canonical.version,
    },
  });

  const files = readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path.relative(directory, path.join(entry.parentPath, entry.name)),
    )
    .sort();
  assert.deepEqual(files, [
    "index.html",
    "package.json",
    "src/components/app/handlers.ts",
    "src/components/app/props.ts",
    "src/components/app/render.tsx",
    "src/components/app/state.test.ts",
    "src/components/app/state.ts",
    "src/components/app/style.ts",
    "src/components/root/render.tsx",
    "src/main.tsx",
    "tsconfig.json",
    "vite.config.ts",
  ]);
  for (const file of files.filter((file) => file !== "package.json"))
    assert.equal(
      read(directory, file),
      readFileSync(
        new URL(`../../examples/minimal/${file}`, import.meta.url),
        "utf8",
      ),
      file,
    );
});

test("init accepts scoped and unscoped spellings of every package option", (t) => {
  const cwd = temporaryDirectory(t);
  for (const short of ["death-by-a-thousand-cuts", "dbatc", "dba1000c"]) {
    const full = `@everything-dies/${short}`;
    for (const option of [short, full]) {
      const target = option.replace("/", "-");
      const directory = path.join(cwd, target);
      const { code, output } = run([target, "--package", option], cwd);
      assert.equal(code, 0, output);
      assert.deepEqual(
        JSON.parse(read(directory, "package.json")).dependencies,
        {
          [full]: canonical.version,
          react: example.dependencies.react,
          "react-dom": example.dependencies["react-dom"],
        },
      );
      assert.equal(
        JSON.parse(read(directory, "tsconfig.json")).extends,
        `${full}/tsconfig.json`,
      );
      assert.ok(read(directory, "vite.config.ts").includes(`"${full}/plugin"`));
    }
  }
});

test("init honors --name in an existing empty directory", (t) => {
  const cwd = temporaryDirectory(t);
  const { code, output } = run([".", "--name", "@sample/custom-counter"], cwd);
  assert.equal(code, 0, output);
  assert.equal(
    JSON.parse(read(cwd, "package.json")).name,
    "@sample/custom-counter",
  );
});

test("init rejects a non-empty directory and --force replaces scaffold files only", (t) => {
  const cwd = temporaryDirectory(t);
  writeFileSync(path.join(cwd, ".keep"), "keep");
  assert.match(run(["."], cwd).output, /not empty.*--force/);
  assert.deepEqual(readdirSync(cwd), [".keep"]);

  writeFileSync(path.join(cwd, "package.json"), "old");
  const refused = run(["."], cwd);
  assert.equal(refused.code, 1);
  assert.equal(read(cwd, "package.json"), "old");

  const { code, output } = run([".", "--force", "--name", "replacement"], cwd);
  assert.equal(code, 0, output);
  assert.equal(JSON.parse(read(cwd, "package.json")).name, "replacement");
  assert.equal(read(cwd, ".keep"), "keep");
});

test("init --force refuses a symlink in a scaffold path before writing files", (t) => {
  const cwd = temporaryDirectory(t);
  const target = path.join(cwd, "target");
  const outside = path.join(cwd, "outside");
  mkdirSync(target);
  mkdirSync(outside);
  symlinkSync(outside, path.join(target, "src"), "dir");
  const result = run(["target", "--force"], cwd);
  assert.equal(result.code, 1);
  assert.match(result.output, /Cannot write scaffold files inside/);
  assert.deepEqual(readdirSync(target), ["src"]);
  assert.deepEqual(readdirSync(outside), []);
});

test("init --help and -h print usage without creating files", (t) => {
  const cwd = temporaryDirectory(t);
  for (const args of [["--help"], ["example", "-h"]]) {
    const { code, output } = run(args, cwd);
    assert.equal(code, 0);
    assert.match(output, /Usage: dbatc init <dir>/);
    assert.match(output, /--force/);
    assert.match(output, /--name/);
    assert.match(output, /--package/);
  }
  assert.deepEqual(readdirSync(cwd), []);
});

test("init rejects invalid arguments without creating a directory", (t) => {
  const cwd = temporaryDirectory(t);
  for (const [args, message] of [
    [[], /Usage/],
    [["example", "extra"], /Usage/],
    [["example", "--package", "@other/dbatc"], /Unknown package/],
    [["example", "--name", "Invalid Name"], /Invalid npm package name/],
  ] as const) {
    const result = run([...args], cwd);
    assert.equal(result.code, 1);
    assert.match(result.output, message);
    assert.equal(existsSync(path.join(cwd, "example")), false);
  }
});
