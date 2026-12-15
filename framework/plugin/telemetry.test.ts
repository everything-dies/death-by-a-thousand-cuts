import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";

import { compileRender, rootOf } from "./fixture.ts";
import framework from "./index.ts";
import { planRegistry } from "./registry.ts";
import { enhance } from "./telemetry.ts";

export const transform = (code: string) =>
  enhance(
    code,
    "/tmp/telemetry.ts",
    "components/root",
    "/framework/runtime/index.ts",
    [],
  ).code;

export const verifyTelemetry = () => {
  assert.match(
    transform('export const describe = () => ({ kind: "app", name: "App" });'),
    /framework:telemetry-describe/,
  );
  assert.match(
    transform("export const listen = () => () => {};"),
    /framework:telemetry-listener/,
  );
  assert.match(
    transform(
      "export const describe = () => null; export const match = {}; export const listen = () => () => {};",
    ),
    /frameworkTelemetryHandler, match/,
  );
  assert.throws(
    transform.bind(undefined, "export default () => {};"),
    /not a default export/,
  );
  assert.throws(transform.bind(undefined, ""), /requires a callable/);
};

await test(
  "telemetry transforms named roles and rejects invalid layers",
  verifyTelemetry,
);

export const verifyTelemetryRegistry = (context: TestContext) => {
  const root = rootOf(context, {
    "clients/beacon/index.ts": "export default () => ({ send: () => {} });",
    "components/root/render.tsx": "export default () => null;",
    "components/root/telemetry.ts":
      "export const listen = ({ services: { monitor } }) => (event) => monitor.observe(event);",
    "services/monitor/index.ts":
      "export const observe = ({ clients: { beacon } }) => (event) => beacon.send(event);",
  });

  const plan = planRegistry(root);
  assert.equal(plan.clients.find(hasBeacon)?.used, true);
};

export const hasBeacon = ({ folder }: { folder: string }) =>
  folder === "beacon";

await test(
  "telemetry listeners keep their services and clients",
  verifyTelemetryRegistry,
);

export const verifyTelemetryScope = (context: TestContext) => {
  const root = rootOf(context, {
    "components/root/render.tsx":
      "export default ({ title }) => <main>{title}</main>;",
    "components/root/telemetry.ts":
      "export const describe = ({ title }) => ({ kind: 'app', name: title });",
  });

  const plugin = framework({
    cwd: root,
    root,
    runtime: path.resolve(import.meta.dirname, "../runtime/index.ts"),
  });

  const output = compileRender(plugin, path.join(root, "components/root"));
  assert.ok(output);
  assert.match(output, /framework:telemetry-describe/);
  assert.match(output, /input: telemetryInput_/);
};

await test("described renders receive a telemetry scope", verifyTelemetryScope);
