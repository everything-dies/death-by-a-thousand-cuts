import assert from "node:assert/strict";
import { existsSync, realpathSync, symlinkSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { build } from "vite";

import core from "./core.ts";
import { rootOf } from "./fixture.ts";
import framework, {
  createFrameworkAliases,
  FRAMEWORK_OPTIMIZE_EXCLUDE,
  FRAMEWORK_SSR_NO_EXTERNAL,
  resolveRuntimeSubpath,
} from "./index.ts";

const runtimeDir = path.resolve(import.meta.dirname, "../runtime");

const expectedAliasPatterns = [
  /^framework$/,
  /^framework\/ui$/,
  /^framework\/session$/,
  /^framework\/flags$/,
  /^framework\/testing$/,
  /^framework\/testing\/setup$/,
];

const expectedSubpaths = [
  ["/^framework$/", "index.ts"],
  ["/^framework\\/ui$/", "ui.ts"],
  ["/^framework\\/session$/", "session.ts"],
  ["/^framework\\/flags$/", "snapshot-flags.ts"],
  ["/^framework\\/testing$/", "testing.ts"],
  ["/^framework\\/testing\\/setup$/", "testing-setup.ts"],
] as const;

await test("createFrameworkAliases emits exact regex aliases with matching extension", () => {
  const sourceAliases = createFrameworkAliases();
  assert.deepEqual(
    sourceAliases.map((entry) => [String(entry.find), entry.replacement]),
    expectedSubpaths.map(([pattern, file]) => [
      pattern,
      path.join(runtimeDir, file),
    ]),
  );

  for (const entry of sourceAliases) {
    assert.ok(entry.find instanceof RegExp);
    assert.ok(existsSync(entry.replacement), entry.replacement);
  }

  const distAliases = createFrameworkAliases("/tmp/pkg/dist/runtime/index.js");
  assert.deepEqual(
    distAliases.map((entry) => [String(entry.find), entry.replacement]),
    expectedSubpaths.map(([pattern, file]) => [
      pattern,
      path.join("/tmp/pkg/dist/runtime", file.replace(/\.ts$/, ".js")),
    ]),
  );
});

await test("resolveRuntimeSubpath handles bare framework and testing/setup", () => {
  const runtime = path.join(runtimeDir, "index.ts");
  assert.equal(resolveRuntimeSubpath(runtime, "framework"), runtime);
  assert.equal(
    resolveRuntimeSubpath(runtime, "framework/testing/setup"),
    path.join(runtimeDir, "testing-setup.ts"),
  );
  assert.equal(
    resolveRuntimeSubpath(
      "/tmp/pkg/runtime/index.js",
      "framework/testing/setup",
    ),
    "/tmp/pkg/runtime/testing-setup.js",
  );
});

await test("framework({ root }).config emits aliases, optimizeDeps.exclude, and ssr.noExternal", () => {
  const plugin = framework({ root: "src" });

  const serveConfig = plugin.config({});
  assert.ok(serveConfig);
  assert.ok(Array.isArray(serveConfig.resolve?.alias));
  assert.deepEqual(
    serveConfig.resolve.alias.map((entry) => String(entry.find)),
    expectedAliasPatterns.map(String),
  );
  assert.deepEqual(
    serveConfig.optimizeDeps?.exclude,
    FRAMEWORK_OPTIMIZE_EXCLUDE,
  );
  assert.ok(
    Array.isArray(serveConfig.optimizeDeps?.include) &&
      serveConfig.optimizeDeps.include.length > 0,
  );
  assert.deepEqual(serveConfig.ssr?.noExternal, FRAMEWORK_SSR_NO_EXTERNAL);

  const noDiscoveryConfig = plugin.config({
    optimizeDeps: { noDiscovery: true },
  });
  assert.deepEqual(
    noDiscoveryConfig.optimizeDeps?.exclude,
    FRAMEWORK_OPTIMIZE_EXCLUDE,
  );
  assert.equal(noDiscoveryConfig.optimizeDeps?.include, undefined);
  assert.deepEqual(
    noDiscoveryConfig.ssr?.noExternal,
    FRAMEWORK_SSR_NO_EXTERNAL,
  );

  const buildConfig = plugin.config(
    {},
    { command: "build", mode: "production" },
  );
  assert.ok(buildConfig.build);
  assert.deepEqual(
    buildConfig.optimizeDeps?.exclude,
    FRAMEWORK_OPTIMIZE_EXCLUDE,
  );

  const matchesNoExternal = (specifier: string) =>
    FRAMEWORK_SSR_NO_EXTERNAL.some((rule) =>
      typeof rule === "string" ? rule === specifier : rule.test(specifier),
    );
  assert.equal(matchesNoExternal("framework"), true);
  assert.equal(matchesNoExternal("framework/testing/setup"), true);
  assert.equal(
    matchesNoExternal("@everything-dies/death-by-a-thousand-cuts/testing/setup"),
    true,
  );
  assert.equal(
    matchesNoExternal("@everything-dies/death-by-a-thousand-cuts/plugin"),
    false,
  );
  assert.equal(matchesNoExternal("@everything-dies/dbatc/plugin"), false);
  assert.equal(matchesNoExternal("@everything-dies/dba1000c/folders"), false);
});

await test("framework aliases the ICU parser only for builds that can resolve no-parser", (context) => {
  const parser = "@formatjs/icu-messageformat-parser";
  const matches = (entry: { find: string | RegExp }) =>
    entry.find instanceof RegExp && entry.find.test(parser);
  const build = { command: "build", mode: "production" } as const;
  const plugin = framework({ root: "src" });
  const serveAliases = plugin.config({}).resolve?.alias;
  assert.ok(Array.isArray(serveAliases));
  assert.equal(serveAliases.find(matches), undefined);

  const buildAliases = plugin.config({}, build).resolve?.alias;
  assert.ok(Array.isArray(buildAliases));
  assert.equal(
    buildAliases.find(matches)?.replacement,
    `${parser}/no-parser.js`,
  );

  const absent = framework({ cwd: rootOf(context), root: "src" });
  const absentAliases = absent.config({}, build).resolve?.alias;
  assert.ok(Array.isArray(absentAliases));
  assert.equal(absentAliases.find(matches), undefined);
});

await test("core({ root }) and framework({ root }) build without runtime or manual resolve.alias", async (context) => {
  const root = realpathSync(
    rootOf(context, {
      "index.html":
        '<html><head></head><body><script type="module" src="/src/main.tsx"></script></body></html>',
      "src/main.tsx": [
        'import { css, queries } from "framework";',
        'import { Deferred } from "framework/ui";',
        'import { session } from "framework/session";',
        'import { evaluate as evaluateFlags } from "framework/flags";',
        'import Root from "./components/root/render.tsx";',
        'import { createRoot } from "react-dom/client";',
        "void [css, queries, Deferred, session, evaluateFlags];",
        "createRoot(document.body).render(<Root />);",
      ].join("\n"),
      "src/components/root/render.tsx":
        "export default () => <div>auto-aliased</div>;",
    }),
  );
  symlinkSync(path.resolve("node_modules"), path.join(root, "node_modules"));

  const corePlugins = core({ root: path.join(root, "src") });
  assert.ok(Array.isArray(corePlugins) && corePlugins.length > 0);

  const result = await build({
    build: { minify: false, reportCompressedSize: false, write: false },
    configFile: false,
    logLevel: "silent",
    plugins: [corePlugins, framework({ cwd: root, root: "src" })],
    root,
  });

  assert.ok(!Array.isArray(result) && "output" in result);
  assert.ok(result.output.some((chunk) => chunk.type === "chunk"));
});
