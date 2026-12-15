import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import folders from "#framework/shared/folders.cjs";

import { scan } from "./dead.ts";
import { rootOf } from "./fixture.ts";
import { declareMock, select } from "./interim.ts";

export const used = {
  "clients/catalog/index.ts": "export default () => ({});",
  "clients/flags/definitions.ts": "export const fallbacks = { active: true };",
  "clients/flags/index.ts": "export default () => ({});",
  "components/root/async.ts":
    "export default ({ services: { catalog: { load } } }) => load();",
  "components/root/components/panel/async.ts":
    "export default ({ services: { catalog: { load } } }) => load();",
  "components/root/components/panel/mocks.ts":
    'export const reads = { load: "empty" };',
  "components/root/components/panel/render.tsx":
    "export default () => <div />;",
  "components/root/i18n.ts":
    'export default { title: "Title", nested: { label: "Label" } };',
  "components/root/render.tsx": `
    import Panel from "./components/panel";
    export default ({ i18n: { title, nested: { label } }, flags: { active } }) =>
      <main>{title}{label}{active && <Panel />}</main>;`,
  "components/root/routes/index/render.tsx": "export default () => <div />;",
  "components/root/style.ts": "export default () => '';",
  "components/root/style/skins/dark/index.ts": "export default () => '';",
  "services/catalog/index.ts":
    "export const load = ({ clients: { catalog } }) => () => catalog;",
  "services/catalog/mocks.ts":
    "const typical = []; const empty = []; export default { load: { typical, empty } };",
};

export const unused = {
  "clients/flags/definitions.ts":
    "export const fallbacks = { active: true, retired: false };",
  "clients/unused/index.ts": "export default () => ({});",
  "components/orphan/render.tsx": "export default () => <div />;",
  "components/orphan/style/skins/dark/index.ts": "export default () => '';",
  "components/root/i18n.ts":
    'export default { title: "Title", nested: { label: "Label", retired: "Retired" } };',
  "services/catalog/index.ts": `
    export const load = ({ clients: { catalog } }) => () => catalog;
    export const retire = () => () => undefined;`,
  "services/catalog/mocks.ts":
    "export default { load: { typical: [], empty: [], retired: [] } };",
};

await test("reports each of the seven framework findings", (context) => {
  const root = rootOf(context, { ...used, ...unused });
  const findings = scan(root);
  assert.deepEqual(findings.map((finding) => finding.kind).sort(), [
    "client",
    "component",
    "flag",
    "message",
    "mock-variation",
    "service-operation",
    "skin",
  ]);
  assert.ok(findings.every((finding) => finding.confidence === "certain"));
  assert.ok(findings.every((finding) => !path.isAbsolute(finding.path)));
  assert.ok(findings.every((finding) => finding.source === "framework"));
  assert.ok(
    findings.some((finding) => finding.evidence.includes("nested.retired")),
  );
});

await test("keeps used clients, operations, mounted folders, messages, variations, skins and flags", (context) => {
  assert.deepEqual(scan(rootOf(context, used)), []);
});

await test("follows dependencies between services and scoped services", (context) => {
  const root = rootOf(context, {
    ...used,
    "components/root/components/panel/handlers.ts":
      "export const save = ({ services: { local: { write } } }) => () => write();",
    "components/root/components/panel/services/local/index.ts":
      "export const write = () => () => undefined;",
    "services/catalog/index.ts":
      "export const load = ({ services: { transport: { read } } }) => () => read();",
    "services/transport/index.ts":
      "export const read = ({ clients: { catalog } }) => () => catalog;",
  });

  assert.deepEqual(scan(root), []);
});

await test("keeps aliases, passed subtrees, and opaque injected values", (context) => {
  const root = rootOf(context, {
    ...used,
    "components/root/render.tsx": `
      import Panel from "./components/panel";
      export default ({ i18n: messages, flags: options }) => <Panel messages={messages} options={options} />;`,
  });

  assert.deepEqual(scan(root), []);
});

await test("marks imported components without a static mount for review", (context) => {
  const root = rootOf(context, {
    ...used,
    "components/root/render.tsx": `
      import Panel from "./components/panel";
      export default ({ i18n, flags }) => choose(Panel, i18n, flags);`,
  });

  assert.deepEqual(
    scan(root).map((finding) => [finding.kind, finding.confidence]),
    [["component", "review"]],
  );
});

await test("uses framework async demand analysis for named operations and dynamic client reads", (context) => {
  const root = rootOf(context, {
    ...used,
    "components/root/async.ts":
      "export const query = ({ services: { catalog: { load } } }) => load();",
    "components/root/state.ts":
      "export default ({ async: { query } }) => ({ invoke: { src: query } });",
    "services/catalog/index.ts":
      "export const load = ({ clients }) => () => clients[choose()];",
  });

  assert.deepEqual(
    scan(root).filter((finding) => finding.kind !== "mock-variation"),
    [],
  );
});

await test("keeps components mounted by React helpers and reviews literal dynamic imports", (context) => {
  const root = rootOf(context, {
    ...used,
    "components/root/components/dialog/render.tsx":
      "export default () => <div />;",
    "components/root/helpers/dialog.ts":
      'export default () => import("../components/dialog");',
    "components/root/helpers/elements.ts": `
      import { createElement as create } from "react";
      import Panel from "../components/panel";
      export const render = () => create(Panel);`,
    "components/root/render.tsx":
      "export default ({ i18n, flags }) => render(i18n, flags);",
  });

  assert.deepEqual(
    scan(root).map((finding) => [finding.kind, finding.confidence]),
    [["component", "review"]],
  );
});

await test("marks unknown dynamic component paths for review", (context) => {
  const root = rootOf(context, {
    ...used,
    "components/root/helpers/dynamic.ts":
      "export const load = (name) => import(name);",
    "components/unknown/render.tsx": "export default () => <div />;",
  });

  assert.deepEqual(
    scan(root).map((finding) => [finding.kind, finding.confidence]),
    [["component", "review"]],
  );
});

await test("interim lowering keeps shorthand variation values and reads only named overrides", (context) => {
  const root = rootOf(context, {
    ...used,
    "components/root/components/panel/mocks.ts":
      'export const reads = { load: "empty" }; export default { typical: { label: "Panel" } };',
    "services/catalog/mocks.ts":
      'const typical = ["full"]; const empty = []; export default { load: { typical, empty } };',
  });

  const file = path.join(root, "components/root/components/panel/async.ts");

  const selected = select(
    readFileSync(file, "utf8"),
    file,
    folders.listServices(root),
  );

  assert.equal(selected[0]?.variation, "empty");
  assert.ok(selected[0]);
  assert.match(declareMock(selected[0]), /empty = \[\]/);
  assert.deepEqual(scan(root), []);
});

await test("keeps skins on mounted folders even without a base style layer", (context) => {
  const root = rootOf(context, {
    ...used,
    "components/root/components/panel/style/skins/default/index.ts":
      "export default () => '.panel { color: inherit; }';",
  });

  assert.deepEqual(scan(root), []);
});
