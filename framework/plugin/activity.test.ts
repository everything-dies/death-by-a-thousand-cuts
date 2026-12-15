import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";

import { runSync } from "#framework/shared/effect.ts";
import folders from "#framework/shared/folders.cjs";

import { enhance as enhanceActivity } from "./activity.ts";
import { rootOf } from "./fixture.ts";
import { componentModuleEffect, resolveOptions } from "./index.ts";
import { planRegistry } from "./registry.ts";

export const verifyActivityEnhancement = (context: TestContext) => {
  const root = rootOf(context, {
    "clients/beacon/index.ts": "export default () => ({ send: () => {} });",
    "components/root/activity.ts":
      "export const match = { live: false };\nexport default ({ services: { telemetry } }) => (event) => { telemetry.observe(event); };",
    "components/root/render.tsx": "export default () => null;",
    "services/telemetry/index.ts":
      "export const observe = ({ clients: { beacon } }) => (event) => beacon.send(event);",
  });

  const file = path.join(root, "components/root/activity.ts");

  const withMatch = enhanceActivity(
    "export const match = { live: false };\nexport default ({ services: { telemetry } }) => (event) => { telemetry.observe(event); };",
    file,
    "components/root",
    "/framework/runtime/index.ts",
    folders.listServices(root),
  );

  assert.match(withMatch.code, /const sourceActivity = /);
  assert.match(withMatch.code, /export default sourceActivity;/);
  assert.match(
    withMatch.code,
    /import \{ useTelemetryService as useFrameworkTelemetry \} from ".*\/services\/telemetry\/index\.ts";/,
  );
  assert.match(
    withMatch.code,
    /useFrameworkActivityListener\("components\/root", frameworkActivityHandler, match\);/,
  );
  assert.match(
    withMatch.code,
    /export \{ MemoActivityListener as "framework:activity" \};/,
  );

  const withoutMatch = enhanceActivity(
    "export default () => () => {};",
    file,
    "components/root",
    "/framework/runtime/index.ts",
    folders.listServices(root),
  );

  assert.match(
    withoutMatch.code,
    /useFrameworkActivityListener\("components\/root", frameworkActivityHandler\);/,
  );

  assert.throws(
    () =>
      enhanceActivity(
        "export default 42;",
        file,
        "components/root",
        "/framework/runtime/index.ts",
        folders.listServices(root),
      ),
    /framework\/callable-export/,
  );
};

await test(
  "enhanceActivity wires service hooks, passes optional match, memoizes the listener, and requires a callable default export",
  verifyActivityEnhancement,
);

export const verifyActivityRegistryDiscovery = (context: TestContext) => {
  const root = rootOf(context, {
    "clients/beacon/index.ts": "export default () => ({ send: () => {} });",
    "clients/unused/index.ts": "export default () => ({ send: () => {} });",
    "components/root/activity.ts":
      "export default ({ services: { telemetry } }) => (event) => { telemetry.observe(event); };",
    "components/root/render.tsx": "export default () => null;",
    "services/telemetry/index.ts":
      "export const observe = ({ clients: { beacon } }) => (event) => beacon.send(event);",
  });

  const plan = planRegistry(root);

  assert.equal(
    plan.clients.find(({ folder }) => folder === "beacon")?.used,
    true,
  );
  assert.equal(
    plan.clients.find(({ folder }) => folder === "unused")?.used,
    false,
  );
  assert.equal(
    plan.services.find(({ segments }) => segments.join(".") === "telemetry")
      ?.used,
    true,
  );
};

await test(
  "planRegistry discovers services and clients read only by activity.ts layers",
  verifyActivityRegistryDiscovery,
);

export const verifyScopedActivityMounting = (context: TestContext) => {
  const root = rootOf(context, {
    "components/orders/activity.ts": "export default () => () => {};",
    "components/orders/error.tsx": "export default () => null;",
    "components/orders/render.tsx": "export default () => null;",
    "components/root/activity.ts": "export default () => () => {};",
    "components/root/render.tsx": "export default () => null;",
  });

  const options = resolveOptions({
    root,
    runtime: "/framework/runtime/index.ts",
  });

  const orders = runSync(
    componentModuleEffect(
      options,
      path.join(root, "components/orders"),
      "render",
      undefined,
      true,
    ),
  );

  assert.match(
    orders.code,
    /import \{ "framework:activity" as FrameworkActivityListener \} from ".*\/components\/orders\/activity\.ts";/,
  );
  assert.match(
    orders.code,
    /createElement\(Fragment, null, createElement\(FrameworkActivityListener\), createElement\(ErrorBoundary,/,
  );

  const rootModule = runSync(
    componentModuleEffect(
      options,
      path.join(root, "components/root"),
      "render",
      undefined,
      true,
    ),
  );

  assert.doesNotMatch(rootModule.code, /FrameworkActivityListener/);
  assert.ok(
    rootModule.dependencies.includes(
      path.join(root, "components/root/activity.ts"),
    ),
  );
};

await test(
  "scoped activity.ts mounts outside folder error boundaries and does not duplicate on root",
  verifyScopedActivityMounting,
);
