import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";

import { runSync } from "#framework/shared/effect.ts";
import folders from "#framework/shared/folders.cjs";

import { enhance as enhanceFailure } from "./failure.ts";
import { rootOf } from "./fixture.ts";
import { componentModuleEffect, resolveOptions } from "./index.ts";
import { planRegistry } from "./registry.ts";

export const verifyFailureEnhancement = (context: TestContext) => {
  const root = rootOf(context, {
    "clients/beacon/index.ts": "export default () => ({ send: () => {} });",
    "components/root/failure.ts":
      "export default ({ services: { monitoring } }) => (failure) => { monitoring.report(failure); };",
    "components/root/render.tsx": "export default () => null;",
    "services/monitoring/index.ts":
      "export const report = ({ clients: { beacon } }) => (failure) => beacon.send(failure);",
  });

  const file = path.join(root, "components/root/failure.ts");

  const code =
    "export default ({ services: { monitoring } }) => (failure) => { monitoring.report(failure); };";

  const transformed = enhanceFailure(
    code,
    file,
    "components/root",
    "/framework/runtime/index.ts",
    folders.listServices(root),
  );

  assert.match(transformed.code, /const sourceFailure = /);
  assert.match(transformed.code, /export default sourceFailure;/);
  assert.match(
    transformed.code,
    /import \{ useMonitoringService as useFrameworkMonitoring \} from ".*\/services\/monitoring\/index\.ts";/,
  );
  assert.match(
    transformed.code,
    /useFrameworkFailureListener\("components\/root", frameworkFailureHandler\);/,
  );
  assert.match(
    transformed.code,
    /export \{ MemoFailureListener as "framework:failure" \};/,
  );

  assert.throws(
    () =>
      enhanceFailure(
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
  "enhanceFailure wires service hooks, memoizes the listener, and requires a callable default export",
  verifyFailureEnhancement,
);

export const verifyFailureRegistryDiscovery = (context: TestContext) => {
  const root = rootOf(context, {
    "clients/beacon/index.ts": "export default () => ({ send: () => {} });",
    "clients/unused/index.ts": "export default () => ({ send: () => {} });",
    "components/root/failure.ts":
      "export default ({ services: { monitoring } }) => (failure) => { monitoring.report(failure); };",
    "components/root/render.tsx": "export default () => null;",
    "services/monitoring/index.ts":
      "export const report = ({ clients: { beacon } }) => (failure) => beacon.send(failure);",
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
    plan.services.find(({ segments }) => segments.join(".") === "monitoring")
      ?.used,
    true,
  );
};

await test(
  "planRegistry discovers services and clients read only by failure.ts layers",
  verifyFailureRegistryDiscovery,
);

export const verifyScopedFailureMounting = (context: TestContext) => {
  const root = rootOf(context, {
    "components/orders/error.tsx": "export default () => null;",
    "components/orders/failure.ts": "export default () => () => {};",
    "components/orders/i18n.ts": 'export default { title: "Orders" };',
    "components/orders/render.tsx": "export default () => null;",
    "components/protected/acl.ts": "export default () => true;",
    "components/protected/error.tsx": "export default () => null;",
    "components/protected/failure.ts": "export default () => () => {};",
    "components/protected/render.tsx": "export default () => null;",
    "components/root/failure.ts": "export default () => () => {};",
    "components/root/render.tsx": "export default () => null;",
    "components/simple/failure.ts": "export default () => () => {};",
    "components/simple/i18n.ts": 'export default { title: "Simple" };',
    "components/simple/render.tsx": "export default () => null;",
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
    /import \{ "framework:failure" as FrameworkFailureListener \} from ".*\/components\/orders\/failure\.ts";/,
  );
  assert.match(
    orders.code,
    /createElement\(Fragment, null, createElement\(FrameworkFailureListener\), createElement\(ErrorBoundary,/,
  );

  const guarded = runSync(
    componentModuleEffect(
      options,
      path.join(root, "components/protected"),
      "render",
      undefined,
      true,
    ),
  );

  assert.match(
    guarded.code,
    /export function ProvideFolder\(props\) \{[\s\S]*createElement\(Fragment, null, createElement\(FrameworkFailureListener\), createElement\(ErrorBoundary,/,
  );

  const simple = runSync(
    componentModuleEffect(
      options,
      path.join(root, "components/simple"),
      "render",
      undefined,
      true,
    ),
  );

  assert.doesNotMatch(simple.code, /MessageFolder/);
  assert.match(simple.code, /createElement\(FrameworkFailureListener\)/);

  const rootModule = runSync(
    componentModuleEffect(
      options,
      path.join(root, "components/root"),
      "render",
      undefined,
      true,
    ),
  );

  assert.doesNotMatch(rootModule.code, /FrameworkFailureListener/);
  assert.ok(
    rootModule.dependencies.includes(
      path.join(root, "components/root/failure.ts"),
    ),
  );
};

await test(
  "scoped failure.ts mounts outside folder error boundaries and does not duplicate on root",
  verifyScopedFailureMounting,
);
