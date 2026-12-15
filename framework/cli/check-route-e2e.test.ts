import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { findSkippedSpecs, findUncoveredRoutes } from "./check-route-e2e.ts";

await test("reports routes without a matching E2E spec and passes when covered", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "check-route-e2e-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));

  const app = path.join(dir, "src/components/app");
  const billing = path.join(app, "routes/billing");
  const detail = path.join(billing, "routes/:id");
  const e2e = path.join(dir, "e2e");

  mkdirSync(detail, { recursive: true });
  mkdirSync(e2e, { recursive: true });
  writeFileSync(path.join(app, "render.tsx"), "export default () => null;");
  writeFileSync(path.join(billing, "render.tsx"), "export default () => null;");
  writeFileSync(path.join(detail, "render.tsx"), "export default () => null;");
  writeFileSync(
    path.join(e2e, "billing.spec.ts"),
    'await page.goto("/billing");\n',
  );

  assert.deepEqual(findUncoveredRoutes(path.join(dir, "src"), e2e), [
    "/billing/:id",
  ]);

  writeFileSync(
    path.join(e2e, "billing.spec.ts"),
    'await page.goto("/billing");\nawait page.goto("/billing/42");\n',
  );

  assert.deepEqual(findUncoveredRoutes(path.join(dir, "src"), e2e), []);
});

await test("flags unconditional test.skip/fixme while allowing conditional browser skips", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "check-route-skip-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));

  const e2e = path.join(dir, "e2e");
  mkdirSync(e2e, { recursive: true });

  const allowed = path.join(e2e, "allowed.spec.ts");
  const badSkip = path.join(e2e, "bad-skip.spec.ts");
  const badFixme = path.join(e2e, "bad-fixme.spec.ts");

  writeFileSync(
    allowed,
    'test("ok", ({ browserName }) => { test.skip(browserName === "webkit"); });\n',
  );
  writeFileSync(badSkip, 'test.skip("disabled", async () => {});\n');
  writeFileSync(badFixme, 'test.fixme("broken", async () => {});\n');

  assert.deepEqual(findSkippedSpecs(e2e), [badFixme, badSkip]);
});
