import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { parseAst, resolveConfig } from "vite";

import { rootOf } from "./fixture.ts";
import testingAuto from "./testing-auto.ts";

await test("testing/auto resolves and loads a valid setup module for a custom root", async (context) => {
  const root = realpathSync(rootOf(context));
  const runtime = path.join(root, "dist/runtime/index.js");
  const plugin = testingAuto({ root: path.join(root, "app/client"), runtime });
  await resolveConfig({ configFile: false, plugins: [plugin], root }, "serve");

  const id = plugin.resolveId("framework/testing/auto");
  assert.equal(id, "\0framework/testing/auto");
  assert.equal(plugin.resolveId(id), id);
  assert.equal(plugin.resolveId(path.join(root, "framework/testing/auto")), id);
  assert.equal(plugin.resolveId("framework/testing/setup"), undefined);
  assert.equal(plugin.load("framework/testing/setup"), undefined);

  const code = plugin.load(id);
  assert.ok(code);
  assert.doesNotThrow(() => parseAst(code));
  assert.ok(
    code.includes(JSON.stringify(path.join(root, "dist/runtime/testing-setup.js"))),
  );
  assert.ok(code.includes('"/app/client/store/slices/**/index.ts"'));
  assert.match(code, /eager: true,\s+import: "frameworkSlice"/);
  assert.match(code, /setupSession\(\s*Object.fromEntries\(/);
});
