import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { missingStateTests } from "./check-state-tests.ts";

await test("each callable state layer needs a colocated test", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "check-state-tests-"));
  const components = path.join(root, "components");
  const flat = path.join(components, "flat");
  const nested = path.join(components, "nested");
  const inert = path.join(components, "inert");
  const helper = path.join(components, "helper");
  const chart = "export default () => ({ idle: {} });\n";

  t.after(() => rmSync(root, { force: true, recursive: true }));
  mkdirSync(path.join(nested, "state"), { recursive: true });

  for (const folder of [flat, nested, inert, helper])
    mkdirSync(folder, { recursive: true });

  for (const folder of [flat, nested, inert])
    writeFileSync(
      path.join(folder, "render.tsx"),
      "export default () => null;",
    );

  const flatState = path.join(flat, "state.ts");
  const nestedState = path.join(nested, "state/index.ts");
  writeFileSync(flatState, chart);
  writeFileSync(nestedState, chart);
  writeFileSync(path.join(helper, "state.ts"), chart);
  writeFileSync(path.join(inert, "state.ts"), "export const available = true;");
  mkdirSync(path.join(flat, "state.test.ts"));

  assert.deepEqual(missingStateTests(root), [flatState, nestedState]);

  writeFileSync(path.join(flat, "state.test.tsx"), "");
  writeFileSync(path.join(nested, "state/index.test.ts"), "");

  assert.deepEqual(missingStateTests(root), []);

  rmSync(path.join(nested, "state/index.test.ts"));
  writeFileSync(path.join(nested, "state.test.ts"), "");

  assert.deepEqual(missingStateTests(root), []);
});
