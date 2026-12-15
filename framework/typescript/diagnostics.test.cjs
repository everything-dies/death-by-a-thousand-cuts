const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const typescript = require("typescript");

const diagnostics = require("#framework/shared/diagnostics.cjs");

const {
  buildDiagnosticFixture,
  createDiagnosticEditor,
  createDiagnosticFixture,
  isFrameworkDiagnostic,
  matchesDiagnostic,
  writeDiagnosticFile,
} = require("./check.test.helpers.mjs");

test("the typed layer check reports unsafe values at their original source positions", (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-typed-lint-"));
  const component = path.join(cwd, "src/components/example");

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(component, { recursive: true });
  writeFileSync(
    path.join(component, "render.tsx"),
    "export default () => null;",
  );
  writeFileSync(
    path.join(cwd, "runtime.d.ts"),
    "export type AsyncInjection<C, S> = { services: { read(): string } };\n" +
      "export type ReadInjection<C, S, P> = AsyncInjection<C, S>;\n" +
      "export type Clients<T> = T;\nexport type ServiceTree<T> = T;",
  );
  writeFileSync(
    path.join(cwd, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        jsx: "preserve",
        paths: { framework: ["./runtime.d.ts"] },
        plugins: [{ name: "framework-typescript-plugin", root: "src" }],
        strict: true,
        types: [],
      },
      include: ["src"],
    }),
  );

  const source =
    "export default ({ services }) => JSON.parse(services.read()).missing();";

  writeFileSync(path.join(component, "async.ts"), source);

  const checked = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", cwd],
    { encoding: "utf8" },
  );

  assert.equal(checked.status, 1, checked.stderr);
  assert.match(
    checked.stderr,
    new RegExp(
      `async\\.ts:1:${source.indexOf("missing") + 1}:.*no-unsafe-member-access`,
    ),
  );
});

test("a quick fix asked for where the editor shows the error comes back, at the source as written", (t) => {
  const ts = require("typescript");

  const init = require("./index.cjs");
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-code-fix-"));
  const component = path.join(cwd, "src/components/card");
  const file = path.join(component, "render.tsx");
  const source = "export default ({ className }) => className.toUppercase();\n";

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(component, { recursive: true });
  writeFileSync(file, source);

  const options = {
    allowImportingTsExtensions: true,
    lib: ["lib.es2023.d.ts", "lib.dom.d.ts"],
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    paths: { framework: [path.join(__dirname, "../runtime/types.ts")] },
    strict: true,
    target: ts.ScriptTarget.ES2022,
    types: [],
  };

  const host = {
    directoryExists: (name) => ts.sys.directoryExists(name),
    fileExists: (name) => ts.sys.fileExists(name),
    getCompilationSettings: () => options,
    getCurrentDirectory: () => cwd,
    getDefaultLibFileName: ts.getDefaultLibFilePath,
    getScriptFileNames: () => [file],
    getScriptSnapshot: (name) => {
      const text = ts.sys.readFile(name);

      return text === undefined
        ? undefined
        : ts.ScriptSnapshot.fromString(text);
    },
    getScriptVersion: () => "1",
    readDirectory: (...parameters) => ts.sys.readDirectory(...parameters),
    readFile: (name) => ts.sys.readFile(name),
  };

  const service = ts.createLanguageService(host);

  t.after(() => service.dispose());

  const proxy = init({ typescript: ts }).create({
    config: { root: "src" },
    languageService: service,
    languageServiceHost: host,
    project: {
      getProjectName: () => path.join(cwd, "tsconfig.json"),
      projectService: { logger: { info() {} } },
    },
  });

  const misspelled = proxy
    .getSemanticDiagnostics(file)
    .find((diagnostic) => diagnostic.code === 2551);

  assert.ok(misspelled);
  assert.equal(misspelled.start, source.indexOf("toUppercase"));

  const fixes = proxy.getCodeFixesAtPosition(
    file,
    misspelled.start,
    misspelled.start + misspelled.length,
    [2551],
    {},
    {},
  );

  const [change] = fixes.flatMap((fix) =>
    fix.changes.flatMap((changed) => changed.textChanges),
  );

  assert.ok(change);

  const fixed =
    source.slice(0, change.span.start) +
    change.newText +
    source.slice(change.span.start + change.span.length);

  assert.equal(
    fixed,
    "export default ({ className }) => className.toUpperCase();\n",
  );
});

const verifyDiagnosticParity = async (context) => {
  for (const entry of [
    [
      "framework/marker-shape",
      "export default ({\n  search\n}) => search;",
      "search",
      "components/probe/async.ts",
    ],
    [
      "framework/marker-shape",
      "export default ({ search: { ...rest } }) => rest;",
      "...rest",
      "components/probe/async/index.ts",
    ],
    [
      "framework/marker-shape",
      'export default ({ search: { ["days"]: days } }) => days;',
      '["days"]',
      "components/probe/render.tsx",
    ],
    [
      "framework/callable-export",
      "export default {};",
      "{}",
      "components/probe/render.tsx",
    ],
    [
      "framework/callable-export",
      "export default 1;",
      "1;",
      "components/probe/async.ts",
    ],
    [
      "framework/callable-export",
      "export default {};",
      "{}",
      "components/probe/state/index.ts",
    ],
    [
      "framework/callable-export",
      "export default true;",
      "true",
      "components/probe/acl.ts",
    ],
    [
      "framework/route-parameter",
      "export default ({ params: {\n  missing: value\n} }) => value;",
      "missing",
      "components/probe/render.tsx",
    ],
    [
      "framework/route-parameter",
      "export default ({ params: { missing } }) => missing;",
      "missing",
      "components/probe/async/index.ts",
    ],
    [
      "framework/callable-export",
      "export default {};",
      "{}",
      "components/probe/helpers/render.tsx",
    ],
    [
      "framework/routes-key",
      "export default ({ session: { settings: { i18n: { locale } } }, routes: {\n  href: address\n} }) => [address, locale];",
      "href",
    ],
    [
      "framework/field-conflict",
      'export default ({ session: { settings: { i18n: { locale } } } }) => (\n  <input field={username} name="manual" />\n);',
      'name="',
    ],
    [
      "framework/field-binding",
      'export default ({ session: { settings: { i18n: { locale } } } }) => (\n  <input field="username" />\n);',
      "field",
    ],
    [
      "framework/field-conflict",
      'export default () => (\n  <input field={username} {...{ name: "manual", onChange: handle }} />\n);',
      "name:",
    ],
    [
      "framework/field-conflict",
      'export default () => (\n  <select {...{ "onChange": handle }} field={username} />\n);',
      '"onChange"',
    ],
    [
      "framework/field-conflict",
      'export default () => (\n  <textarea field={username} {...{ ["onBlur"]: handle }} />\n);',
      '"onBlur"',
    ],
    [
      "framework/field-conflict",
      "export default () => (\n  <input field={username} {...{ ref }} />\n);",
      "ref }",
    ],
    [
      "framework/field-binding",
      "export default () => (\n  <input field={username}\n    field={password} />\n);",
      "field={password}",
    ],
    [
      "framework/service-conflict",
      "export const invoices = () => () => 1;",
      "invoices",
      "services/billing/index.ts",
    ],
    [
      "framework/service-conflict",
      "export const invoices = (): (() => Promise<number>) => Promise.resolve.bind(Promise, 1);",
      "invoices",
      "services/billing/index.ts",
      "components/owner/services/billing/invoices/index.ts",
    ],
  ]) {
    await context.test(
      `${entry[0]} ${entry[3] ?? "render.tsx"}`,
      verifyDiagnosticCase.bind(undefined, entry),
    );
  }
};

const verifyDiagnosticCase = async (
  [rule, code, token, relative, child],
  context,
) => {
  const fixture = createDiagnosticFixture(context, code, relative);

  if (rule === "framework/service-conflict")
    writeDiagnosticFile(fixture.root, [
      child ?? "services/billing/invoices/index.ts",
      "export const list = () => () => 1;",
    ]);

  if (child) {
    writeDiagnosticFile(fixture.root, [
      "components/owner/render.tsx",
      "export default () => null;",
    ]);
    writeDiagnosticFile(fixture.root, [
      "components/owner/async.ts",
      "export default async ({ services: { billing: { invoices } } }) => invoices();",
    ]);
  }

  const editor = createDiagnosticEditor(context, fixture);

  const shown = editor
    .getSemanticDiagnostics(fixture.file)
    .filter(isFrameworkDiagnostic);

  assert.equal(shown.length, 1);
  assert.equal(shown[0].source, rule);

  const source = typescript.createSourceFile(
    fixture.file,
    code,
    typescript.ScriptTarget.Latest,
    true,
  );

  const [issue] = diagnostics.collect(source, fixture.root);
  assert.equal(issue.rule, rule);

  if (rule === "framework/service-conflict") {
    assert.ok(
      issue.explanation.includes(
        path.join(fixture.root, "services/billing/index.ts"),
      ),
    );
    assert.ok(
      issue.explanation.includes(
        path.join(fixture.root, child ?? "services/billing/invoices/index.ts"),
      ),
    );
  }

  assert.equal(issue.start, code.indexOf(token));

  assert.equal(shown[0].start, issue.start);
  assert.equal(shown[0].length, issue.length);
  assert.equal(shown[0].messageText, diagnostics.describe(issue));

  const checked = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", fixture.directory],
    { encoding: "utf8" },
  );

  assert.equal(checked.status, 1, checked.stderr);
  const plain = require("node:util").stripVTControlCharacters(checked.stderr);
  assert.ok(plain.includes(diagnostics.describe(issue)), plain);
  assert.match(
    plain,
    new RegExp(`${path.basename(fixture.file)}:${issue.line}:${issue.column}`),
  );

  await assert.rejects(
    buildDiagnosticFixture(fixture),
    matchesDiagnostic.bind(undefined, issue),
  );
};

module.exports.verifyDiagnosticCase = verifyDiagnosticCase;

const verifyLayerSources = (context) => {
  const filesystem = require("node:fs");

  const exportsOf = require("#framework/shared/exports.cjs");
  const root = path.resolve("/workspace/routes/:outside/src");

  const readers = [
    context.mock.method(filesystem, "readFileSync", failSourceRead),
    context.mock.method(filesystem, "readdirSync", failSourceRead),
  ];

  for (const [relative, code, rule, token] of [
    [
      "components/probe/async.ts",
      "export default ({ acl }) => acl;",
      "framework/marker-shape",
      "acl",
    ],
    [
      "components/probe/state.ts",
      "export default ({ forms: { ...rest } }) => rest;",
      "framework/marker-shape",
      "...rest",
    ],
    [
      "components/probe/handlers/index.ts",
      "export const choose = ({ params }) => params;",
      "framework/marker-shape",
      "params",
    ],
    [
      "components/probe/props.ts",
      "export default ({ search: days = {} }) => days;",
      "framework/marker-shape",
      "search",
    ],
    [
      "components/probe/placeholder.tsx",
      "export default ({ search: { days } = {} }) => days;",
      "framework/marker-shape",
      "search",
    ],
    ["components/probe/acl/index.ts", "", "framework/callable-export", ""],
    [
      "components/probe/state.ts",
      'import type { Chart } from "./helpers"; export default function chart() {}',
      "framework/callable-export",
      "export default",
    ],
    [
      "components/probe/render.tsx",
      "const render = () => null; export default render;",
      "framework/callable-export",
      "render;",
    ],
    [
      "components/probe/error.tsx",
      "export default ({ params: { outside } }) => outside;",
      "framework/route-parameter",
      "outside",
    ],
    [
      "components/app/routes/:tenant/routes/:name/components/child/async/index.ts",
      "export default ({ params: { tenant, 'name': person = 'guest' }, search: { days: period = '7' } } = {}) => [tenant, person, period];",
    ],
    [
      "components/app/routes/:tenant/render/index.tsx",
      "export default ({ params: { tenant, later } }) => [tenant, later];",
      "framework/route-parameter",
      "later",
    ],
    [
      "components/app/components/:ordinary/render.tsx",
      "export default ({ params: { ordinary } }) => ordinary;",
      "framework/route-parameter",
      "ordinary",
    ],
    [
      "components/probe/render.tsx",
      "export default ({ params: {}, search: { 'days': period = '7' } }) => period;",
    ],
    [
      "components/probe/state.ts",
      "globalThis.observed = true; export type Metadata = string;",
    ],
    ["components/probe/async.ts", "export const save = () => () => null;"],
    [
      "components/probe/async.ts",
      "export default {}; export const save = () => () => null;",
      "framework/callable-export",
      "{}",
    ],
    [
      "components/probe/render.tsx",
      "export const value = 1;",
      "framework/callable-export",
      "export const",
    ],
    [
      "components/app/routes/helpers/render.tsx",
      "export default {};",
      "framework/callable-export",
      "{}",
    ],
    [
      "components/probe/helpers/render.tsx",
      "export default {};",
      "framework/callable-export",
      "{}",
    ],
    ["services/probe/render.tsx", "export default {};"],
    ["components/probe/render.test.tsx", "export default {};"],
    ["../components/probe/render.tsx", "export default {};"],
  ]) {
    const source = diagnostics.parse(code, path.join(root, relative));
    const issues = [];
    diagnostics.checkLayers(
      source,
      root,
      exportsOf.locate(root, source.fileName),
      issues,
    );
    assert.equal(issues.length, rule ? 1 : 0, relative + code);

    if (rule) {
      assert.equal(issues[0].rule, rule);
      assert.equal(issues[0].start, code.indexOf(token));
    }
  }

  for (const reader of readers) {
    assert.equal(reader.mock.callCount(), 0);
    reader.mock.restore();
  }
};

const failSourceRead = () => {
  throw new Error("A layer source rule must read only its file and path");
};

module.exports.failSourceRead = failSourceRead;

module.exports.verifyLayerSources = verifyLayerSources;

test("layer source rules inspect only the file and path", verifyLayerSources);

const verifyOptionalLayers = async (context) => {
  const fixture = createDiagnosticFixture(
    context,
    "export default () => null;",
  );

  for (const [file, code] of [
    ["components/probe/async.ts", "export const save = () => () => null;"],
    ["components/probe/state.ts", "export const inspect = () => true;"],
  ]) {
    writeDiagnosticFile(fixture.root, [file, code]);
    assert.deepEqual(
      diagnostics.read(path.join(fixture.root, file), code, fixture.root),
      [],
    );
  }

  const editor = createDiagnosticEditor(context, fixture);
  assert.deepEqual(editor.getSemanticDiagnostics(fixture.file), []);

  const checked = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", fixture.directory],
    { encoding: "utf8" },
  );

  assert.equal(checked.status, 0, checked.stderr);
  await buildDiagnosticFixture(fixture);
};

module.exports.verifyOptionalLayers = verifyOptionalLayers;

test(
  "optional read and statechart exports preserve named operations and module effects",
  verifyOptionalLayers,
);

const verifyConsumerHookParity = async (context) => {
  for (const [relative, code, tokens, repair] of [
    [
      "components/probe/render.tsx",
      'import { useNavigation } from "react-router";\nexport default () => useNavigation().state;',
      ["useNavigation().state"],
      "Read routes.navigation in the layer's parameter.",
    ],
    [
      "components/probe/helpers/navigation.ts",
      "export const useNavigating = () => false;\nexport const read = () => useNavigating();",
      ["useNavigating =", "useNavigating()"],
      "A layer or a marker of the framework must give this value. Read it in the layer's parameter, or ask for the missing layer.",
    ],
    [
      "components/probe/render.tsx",
      'import * as React from "react";\nexport default () => React.useState(false)[0];',
      ["useState(false)"],
      "A layer or a marker of the framework must give this value. Read it in the layer's parameter, or ask for the missing layer.",
    ],
  ]) {
    const fixture = createDiagnosticFixture(context, code, relative);

    const issues = diagnostics.collect(
      typescript.createSourceFile(
        fixture.file,
        code,
        typescript.ScriptTarget.Latest,
        true,
      ),
      fixture.root,
    );

    assert.equal(issues.length, tokens.length);

    const shown = createDiagnosticEditor(context, fixture)
      .getSemanticDiagnostics(fixture.file)
      .filter(isFrameworkDiagnostic);

    assert.equal(shown.length, issues.length);

    for (const [index, issue] of issues.entries()) {
      assert.equal(issue.rule, "framework/consumer-hook");
      assert.equal(issue.repair, repair);
      assert.equal(issue.start, code.indexOf(tokens[index]));
      assert.equal(shown[index].start, issue.start);
      assert.equal(shown[index].length, issue.length);
      assert.equal(shown[index].source, issue.rule);
      assert.equal(shown[index].messageText, diagnostics.describe(issue));
    }

    const checked = spawnSync(
      process.execPath,
      [path.join(__dirname, "check.cjs"), "-p", fixture.directory],
      { encoding: "utf8" },
    );

    assert.equal(checked.status, 1, checked.stderr);
    const plain = require("node:util").stripVTControlCharacters(checked.stderr);

    for (const issue of issues) {
      assert.ok(plain.includes(diagnostics.describe(issue)), plain);
      assert.ok(
        plain.includes(
          `${path.basename(fixture.file)}:${issue.line}:${issue.column}`,
        ),
        plain,
      );
    }

    await assert.rejects(
      buildDiagnosticFixture(fixture),
      matchesDiagnostic.bind(undefined, issues[0]),
    );
  }
};

module.exports.verifyConsumerHookParity = verifyConsumerHookParity;

const verifyConsumerHookScope = () => {
  const root = path.resolve("src");

  for (const [code, count, route] of [
    ['import { useNavigation as read } from "react-router"; read();', 1, true],
    [
      'import * as Router from "react-router"; Router["useNavigation"]();',
      1,
      true,
    ],
    ['import { useNavigation } from "other"; useNavigation();', 1, false],
    ['import { useHref } from "react-router"; useHref("/");', 1, false],
    ['import { useState as state } from "react"; state(false);', 1, false],
    ['import { read as useValue } from "other"; useValue();', 0, false],
    ["export function use() { return 1; } use();", 0, false],
    ["export const useX = () => 1; useX();", 2, false],
    ["export const read = function useValue() { return 1; };", 1, false],
    ["export const useValue = (() => 1); (useValue)();", 2, false],
    [
      "export const hooks = { useValue() { return 1; } }; hooks.useValue();",
      2,
      false,
    ],
    ["export const hooks = { useValue: () => 1 }; hooks.useValue();", 2, false],
    ["export class Hooks { useValue = () => 1; }", 1, false],
    ["export const useValue = 1; usevalue(); useful(); use1();", 0, false],
  ]) {
    const found = diagnostics.read(
      path.join(root, "components/probe/helpers/hooks.ts"),
      code,
      root,
    );

    assert.equal(found.length, count, code);

    for (const issue of found) {
      assert.equal(issue.source, "framework/consumer-hook");
      assert.equal(issue.messageText.includes("routes.navigation"), route);
    }
  }

  for (const relative of [
    "components/probe/render.test.tsx",
    "components/probe/render.spec.tsx",
    "components/probe/render.stories.tsx",
    "components/probe/__tests__/render.tsx",
    "components/probe/__stories__/render.tsx",
    "../framework/runtime/render.tsx",
  ])
    assert.deepEqual(
      diagnostics.read(
        path.join(root, relative),
        "export const useValue = () => useState(false);",
        root,
      ),
      [],
      relative,
    );

  const nested = path.join(root, "../tests/fixture/src");

  assert.equal(
    diagnostics.read(
      path.join(nested, "read.ts"),
      "export const useValue = () => 1;",
      nested,
    ).length,
    1,
    "an ancestor directory does not exempt production source",
  );

  const [route] = diagnostics.read(
    path.join(root, "components/probe/render.tsx"),
    "export default ({ routes: { href } }) => href;",
    root,
  );

  assert.match(route.messageText, /Ask for a framework layer or marker/);

  for (const file of typescript.sys.readDirectory(root, [
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".mts",
    ".cts",
    ".mjs",
    ".cjs",
  ]))
    assert.deepEqual(
      diagnostics.read(file, typescript.sys.readFile(file), root),
      [],
      file,
    );
};

module.exports.verifyConsumerHookScope = verifyConsumerHookScope;

test(
  "consumer hooks have the same rule, repair and positions in build, check and editor",
  verifyConsumerHookParity,
);

test(
  "consumer hooks include aliases and definitions, exclude tests and stories, and leave the current src clean",
  verifyConsumerHookScope,
);

const verifyConsumerHookBindings = async (context) => {
  for (const [label, code, tokens, files = []] of [
    [
      "local assignment",
      'import { useState as state } from "react"; const run = state; export const read = () => run(false);',
      ["run(false)"],
    ],
    [
      "bound hook alias",
      'import { useState } from "react"; const read = useState; export const run = () => read.bind(null)(0);',
      ["read.bind(null)"],
    ],
    [
      "conditional hook alias",
      'import { useState } from "react"; const read = useState; export const run = (ready: boolean) => (ready ? read : read)(0);',
      ["ready ? read : read"],
    ],
    [
      "ordinary bound and conditional functions",
      "const read = (value: number) => value; export const run = (ready: boolean) => [read.bind(null)(0), (ready ? read : read)(0)];",
      [],
    ],
    [
      "React use assignment",
      'import { use as read } from "react"; const value = read; export const run = () => value(Promise.resolve("ready"));',
      ["value(Promise"],
    ],
    [
      "require destructuring",
      'const { useState: state } = require("react"); export const read = () => state(false);',
      ["state(false)"],
    ],
    [
      "local require re-export",
      'const { read } = require("./helpers"); export const run = () => read(0);',
      ["read(0)"],
      [
        [
          "components/probe/helpers.ts",
          'export { useState as read } from "react";',
        ],
      ],
    ],
    [
      "dynamic destructuring",
      'export const read = async () => { const { useState: state } = await import("react"); return state(false); };',
      ["state(false)"],
    ],
    [
      "namespace assignment",
      'import * as React from "react"; const library = React; const state = library["useState"]; export const read = () => state(false);',
      ["state(false)"],
    ],
    [
      "require namespace",
      'const library = require("react"); const { useState: state } = library; export const read = () => state(false);',
      ["state(false)"],
    ],
    [
      "dynamic namespace",
      'export const read = async () => { const library = await import("react"); return library.useState(false); };',
      ["useState(false)"],
    ],
    [
      "callback",
      'import { useState } from "react"; export const forward = (step: typeof useState<boolean>) => step(false); export const read = () => forward(useState);',
      ["useState);"],
    ],
    [
      "callback alias",
      'import { useState as state } from "react"; const run = state; export const read = () => [false].map(run);',
      ["run);"],
    ],
    [
      "shadowed parameter",
      'import { useState as state } from "react"; export const read = (state: () => string) => state();',
      [],
    ],
    [
      "shadowed namespace",
      'import * as React from "react"; export const read = (React: { useState(): string }) => React.useState();',
      [],
    ],
    [
      "shadowed block",
      'import { useState as state } from "react"; { const state = () => false; state(); }',
      [],
    ],
    [
      "ordinary use method",
      "export const read = (input: { use(): string }) => input.use();",
      [],
    ],
    [
      "React default namespace",
      'import React from "react"; const value = React.use; export const read = () => value(Promise.resolve("ready"));',
      ["value(Promise"],
    ],
    [
      "React default re-export",
      'import React from "./helpers"; export const read = () => React.useState(false);',
      ["useState(false)"],
      [["components/probe/helpers.ts", 'export { default } from "react";']],
    ],
    [
      "ordinary default object",
      'import input from "./helpers"; export const read = () => input.use();',
      [],
      [
        [
          "components/probe/helpers.ts",
          'export { use } from "react"; const read = () => "ready"; export default { use: read };',
        ],
      ],
    ],
    [
      "ordinary imported use",
      'import { use as read } from "other"; export const run = () => read();',
      [],
    ],
    [
      "ordinary hook spelling",
      'import { read as useValue } from "other"; export const run = () => useValue();',
      [],
    ],
    [
      "shadowed require",
      'export const read = (require: (name: string) => { use(): string }) => require("react").use();',
      [],
    ],
    [
      "unresolved call",
      "export const read = (input: { useValue(): string }) => input.useValue();",
      [],
    ],
    [
      "package hook",
      'import { useQuery as query } from "@tanstack/react-query"; const run = query; export const read = () => run({});',
      ["run({})"],
    ],
    [
      "renamed re-export",
      'import { state } from "./helpers"; export const read = () => state(false);',
      ["state(false)"],
      [
        [
          "components/probe/helpers.ts",
          'export { useState as state } from "react";',
        ],
      ],
    ],
    [
      "re-export outside src",
      'import { state } from "../../../shared"; export const read = () => state(false);',
      ["state(false)"],
      [["../shared.ts", 'export { useState as state } from "react";']],
    ],
    [
      "namespace re-export",
      'import { hooks } from "./helpers"; const run = hooks.useState; export const read = () => run(false);',
      ["run(false)"],
      [["components/probe/helpers.ts", 'export * as hooks from "react";']],
    ],
    [
      "path alias re-export",
      'import { state } from "@/components/probe/helpers"; export const read = () => state(false);',
      ["state(false)"],
      [
        [
          "components/probe/helpers.ts",
          'export { useState as state } from "react";',
        ],
      ],
    ],
    [
      "star re-export",
      'import { useState as state } from "./helpers"; export const read = () => state(false);',
      ["state(false)"],
      [["components/probe/helpers.ts", 'export * from "react";']],
    ],
    [
      "assignment re-export",
      'import run from "./helpers"; export const read = () => run(false);',
      ["run(false)"],
      [
        [
          "components/probe/helpers.ts",
          'import { useState as state } from "react"; const run = state; export default run;',
        ],
      ],
    ],
    [
      "consumer hook alias",
      'import { run } from "./helpers"; export const read = () => run();',
      ["run()"],
      [
        [
          "components/probe/helpers.ts",
          "export const useValue = () => false; export { useValue as run };",
        ],
      ],
    ],
    [
      "ordinary re-export",
      'import { useValue } from "./helpers"; export const read = () => useValue();',
      [],
      [
        [
          "components/probe/helpers.ts",
          'export { read as useValue } from "other";',
        ],
      ],
    ],
    [
      "circular assignments",
      "const first = second; const second = first; export const read = () => first();",
      [],
    ],
    [
      "circular re-exports",
      'import { read } from "./helpers"; export const run = () => read();',
      [],
      [
        ["components/probe/helpers.ts", 'export { read } from "./cycle";'],
        ["components/probe/cycle.ts", 'export { read } from "./helpers";'],
      ],
    ],
  ]) {
    await context.test(
      label,
      verifyConsumerHookBinding.bind(undefined, code, tokens, files),
    );
  }
};

const verifyConsumerHookBinding = (code, tokens, files, context) => {
  const fixture = createDiagnosticFixture(
    context,
    code,
    "components/probe/read.ts",
  );

  for (const entry of files) writeDiagnosticFile(fixture.root, entry);
  const found = diagnostics.read(fixture.file, code, fixture.root);
  assert.deepEqual(
    found.map(readDiagnosticStart),
    tokens.map(findDiagnosticStart.bind(undefined, code)),
  );

  for (const issue of found)
    assert.equal(issue.source, "framework/consumer-hook");
};

const readDiagnosticStart = (issue) => issue.start;

const findDiagnosticStart = (code, token) => code.indexOf(token);

const verifyConsumerHookBoundaries = (context) => {
  for (const relative of [
    "helper.test.ts",
    "helper.spec.ts",
    "helper.story.ts",
    "helper.stories.ts",
    "tests/helper.ts",
    "stories/helper.ts",
    "__tests__/helper.ts",
    "__stories__/helper.ts",
  ]) {
    for (const code of [
      `import { read } from "./${relative}"; export const run = () => read();`,
      `export { read } from "./${relative}";`,
      `import type { read } from "./${relative}";`,
      `export const run = () => import("./${relative}");`,
      `export const run = () => require("./${relative}");`,
    ]) {
      const fixture = createDiagnosticFixture(
        context,
        code,
        "components/probe/read.ts",
      );

      writeDiagnosticFile(fixture.root, [
        `components/probe/${relative}`,
        'import { useState } from "react"; export const read = () => useState(false);',
      ]);
      const found = diagnostics.read(fixture.file, code, fixture.root);
      assert.equal(found.length, 1, code);
      assert.equal(found[0].source, "framework/consumer-hook");
      assert.equal(found[0].start, code.indexOf(`"./${relative}"`));
      assert.match(found[0].messageText, /test or story module/);
      assert.deepEqual(
        diagnostics.read(
          path.join(fixture.root, `components/probe/${relative}`),
          'import { useState } from "react"; export const read = () => useState(false);',
          fixture.root,
        ),
        [],
      );
    }
  }
};

const verifyConsumerHookBindingParity = async (context) => {
  for (const [code, files, blocked] of [
    [
      'import { useNavigation as navigation } from "react-router"; const read = navigation; export default () => read().state;',
      [],
      true,
    ],
    [
      'import { state } from "./helpers"; export default () => state(false)[0];',
      [
        [
          "components/probe/helpers.ts",
          'export { useState as state } from "react";',
        ],
      ],
      true,
    ],
    [
      'import { read } from "./helper.stories"; export default () => read();',
      [
        [
          "components/probe/helper.stories.ts",
          'import { useState } from "react"; export const read = () => useState(false)[0];',
        ],
      ],
      true,
    ],
    [
      'import { useState as state } from "react"; export const read = (state: () => string) => state(); export default () => null;',
      [],
      false,
    ],
    [
      "export const read = (input: { use(): string }) => input.use(); export default () => null;",
      [],
      false,
    ],
  ]) {
    const fixture = createDiagnosticFixture(context, code);

    for (const entry of files) writeDiagnosticFile(fixture.root, entry);
    const found = diagnostics.read(fixture.file, code, fixture.root);

    const shown = createDiagnosticEditor(context, fixture)
      .getSemanticDiagnostics(fixture.file)
      .filter(isFrameworkDiagnostic);

    assert.equal(found.length, Number(blocked), code);
    assert.deepEqual(
      shown.map(readDiagnosticStart),
      found.map(readDiagnosticStart),
    );

    const checked = spawnSync(
      process.execPath,
      [path.join(__dirname, "check.cjs"), "-p", fixture.directory],
      { encoding: "utf8" },
    );

    assert.equal(checked.status, Number(blocked), checked.stderr);
    assert.equal(
      checked.stderr.includes("[framework/consumer-hook]"),
      blocked,
      checked.stderr,
    );

    if (blocked) {
      assert.ok(checked.stderr.includes(found[0].messageText), checked.stderr);
      await assert.rejects(
        buildDiagnosticFixture(fixture),
        /framework\/consumer-hook/,
      );
    } else await buildDiagnosticFixture(fixture);
  }
};

module.exports.findDiagnosticStart = findDiagnosticStart;

module.exports.readDiagnosticStart = readDiagnosticStart;

module.exports.verifyConsumerHookBinding = verifyConsumerHookBinding;

module.exports.verifyConsumerHookBindings = verifyConsumerHookBindings;

module.exports.verifyConsumerHookBoundaries = verifyConsumerHookBoundaries;

module.exports.verifyConsumerHookBindingParity =
  verifyConsumerHookBindingParity;

test(
  "consumer hooks follow value bindings and preserve lexical shadowing",
  verifyConsumerHookBindings,
);

test(
  "consumer hooks reject production imports of isolated tests and stories",
  verifyConsumerHookBoundaries,
);

test(
  "consumer hooks preserve binding and boundary parity in build, check and editor",
  verifyConsumerHookBindingParity,
);

module.exports.verifyDiagnosticParity = verifyDiagnosticParity;

test(
  "framework rules have the same names and source locations in build, check and editor",
  verifyDiagnosticParity,
);

const verifyLocalDiagnostics = () => {
  const filesystem = require("node:fs");
  const { mock } = require("node:test");

  const root = path.resolve("src");
  const file = path.join(root, "components/probe/render.tsx");
  const properties = Array.from(
    { length: 256 },
    (_, index) => `prop${index}: ${index}`,
  );
  const text = `export default () => ({ ${properties.join(", ")} });`;
  const tracker = mock.method(filesystem, "readdirSync", failDiagnosticScan);
  const started = performance.now();

  const found = diagnostics.read(file, text, root);

  const elapsed = performance.now() - started;
  tracker.mock.restore();
  assert.deepEqual(found, []);
  assert.equal(tracker.mock.callCount(), 0);
  process.stdout.write(
    `Framework diagnostics: ${file}, ${Buffer.byteLength(text)} bytes, one call ${elapsed.toFixed(3)} ms\n`,
  );
};

const failDiagnosticScan = () => {
  throw new Error("A file diagnostic must not scan directories");
};

module.exports.failDiagnosticScan = failDiagnosticScan;

module.exports.verifyLocalDiagnostics = verifyLocalDiagnostics;

test(
  "framework editor diagnostics visit only the requested file, including a large render",
  verifyLocalDiagnostics,
);

const verifyUnsavedDiagnostic = (context) => {
  const fixture = createDiagnosticFixture(
    context,
    "export default ({ routes: { navigate } }) => navigate;",
  );

  const editor = createDiagnosticEditor(context, fixture);

  assert.deepEqual(editor.getSemanticDiagnostics(fixture.file), []);
  fixture.code = "export default ({ routes: { href: address } }) => address;";

  const [shown] = editor
    .getSemanticDiagnostics(fixture.file)
    .filter(isFrameworkDiagnostic);

  assert.equal(shown.source, "framework/routes-key");
  assert.equal(shown.start, fixture.code.indexOf("href"));
};

module.exports.verifyUnsavedDiagnostic = verifyUnsavedDiagnostic;

test(
  "the editor reports an unsaved route key from its current source snapshot",
  verifyUnsavedDiagnostic,
);

const verifyDiagnosticScope = () => {
  const root = path.resolve("src");

  for (const relative of [
    "services/components/probe/render.tsx",
    "components/probe/helpers/services/group/named/index.ts",
  ]) {
    const source = typescript.createSourceFile(
      path.join(root, relative),
      "export default ({ routes: { href } }) => href;",
      typescript.ScriptTarget.Latest,
      true,
    );

    assert.deepEqual(diagnostics.collect(source, root), []);
  }

  const file = path.join(root, "components/probe/render.tsx");
  const invalid = String.raw`export default ({ "rout\u0065s": { href } }) => href;`;

  const [issue] = diagnostics.collect(
    typescript.createSourceFile(
      file,
      invalid,
      typescript.ScriptTarget.Latest,
      true,
    ),
    root,
  );

  assert.equal(issue.rule, "framework/routes-key");
  assert.equal(issue.start, invalid.indexOf("href"));
  assert.deepEqual(
    diagnostics.read(
      file,
      String.raw`export default ({ routes: { "navig\u0061te": go } }) => go;`,
      root,
    ),
    [],
  );
};

module.exports.verifyDiagnosticScope = verifyDiagnosticScope;

test(
  "component and service names inside other trees do not create framework diagnostics",
  verifyDiagnosticScope,
);

const verifyDiagnosticPrograms = (context) => {
  const fixture = createDiagnosticFixture(
    context,
    'import { read } from "./helpers"; export const run = () => read.bind(null)(0);',
    "components/probe/read.ts",
  );

  const files = [
    [
      "components/probe/helpers.ts",
      'export { useState as read } from "react";',
    ],
    [
      "components/probe/async.ts",
      'import { read } from "./helpers"; export default ({ services }) => (read(0), services.hidden.run());',
    ],
    ["components/other/render.tsx", "export default () => null;"],
    [
      "components/other/services/hidden/index.ts",
      "export const run = () => () => 1;",
    ],
    [
      "services/first/index.ts",
      'export { read } from "../../components/probe/helpers";',
    ],
    ["services/second/index.ts", "export const run = () => () => 2;"],
  ];

  for (const entry of files) writeDiagnosticFile(fixture.root, entry);

  const sources = [
    diagnostics.parse(fixture.code, fixture.file),
    ...files.map(parseDiagnosticFile.bind(undefined, fixture.root)),
  ];

  const individual = sources.flatMap(
    collectDiagnosticSource.bind(undefined, fixture.root),
  );

  typescript.performance.enable();
  typescript.performance.clearMarks();

  try {
    assert.deepEqual(diagnostics.collect([], fixture.root), []);
    assert.equal(typescript.performance.getCount("beforeProgram"), 0);
    const found = diagnostics.collect(sources, fixture.root);

    assert.equal(typescript.performance.getCount("beforeProgram"), 1);
    assert.deepEqual(found, individual);
    assert.ok(found.some(isConsumerHookDiagnostic));
    assert.ok(found.some(isServiceScopeDiagnostic));
    assert.deepEqual(
      found.filter(isConsumerHookDiagnostic).map(readDiagnosticStart),
      [fixture.code.indexOf("read.bind"), files[1][1].indexOf("read(0)")],
    );
  } finally {
    typescript.performance.disable();
    typescript.performance.clearMarks();
  }
};

const parseDiagnosticFile = (root, [relative, code]) =>
  diagnostics.parse(code, path.join(root, relative));

const collectDiagnosticSource = (root, source) =>
  diagnostics.collect(source, root);

const isConsumerHookDiagnostic = (issue) =>
  issue.rule === "framework/consumer-hook";

const isServiceScopeDiagnostic = (issue) =>
  issue.rule === "framework/service-scope";

module.exports.verifyDiagnosticPrograms = verifyDiagnosticPrograms;

module.exports.parseDiagnosticFile = parseDiagnosticFile;

module.exports.collectDiagnosticSource = collectDiagnosticSource;

module.exports.isConsumerHookDiagnostic = isConsumerHookDiagnostic;

module.exports.isServiceScopeDiagnostic = isServiceScopeDiagnostic;

test(
  "one diagnostic pass shares one TypeScript program across hooks, imports and service scopes",
  verifyDiagnosticPrograms,
);

const verifyExistingProgram = (context) => {
  const { createMapping } = require("./transform.cjs");

  const code =
    'import { useState as state } from "react"; const read = state; export default ({ events }) => { events.map(read); return ((state: () => boolean) => state())(() => false); };';

  const fixture = createDiagnosticFixture(context, code);
  const prefix = "type Injected = { events: number[] };\n";
  const position = code.indexOf(" =>");
  const annotation = ": Injected";

  const text =
    prefix + code.slice(0, position) + annotation + code.slice(position);

  const source = diagnostics.parse(code, fixture.file);
  const bound = diagnostics.parse(text, fixture.file);
  const options = { noLib: true, noResolve: true, types: [] };

  const program = typescript.createProgram([fixture.file], options, {
    ...typescript.createCompilerHost(options),
    getSourceFile: readBoundSource.bind(undefined, bound),
  });

  const mapping = createMapping([
    { at: 0, length: prefix.length },
    { at: position, length: annotation.length },
  ]);

  const binding = diagnostics.bind(
    program,
    fixture.root,
    mapBoundPosition.bind(undefined, mapping),
  );

  context.mock.method(
    binding.checker,
    "getSymbolAtLocation",
    readModuleSymbol.bind(
      undefined,
      binding.checker.getSymbolAtLocation.bind(binding.checker),
    ),
  );
  context.mock.method(binding.checker, "getTypeAtLocation", failSourceRead);
  typescript.performance.enable();
  typescript.performance.clearMarks();

  try {
    const found = diagnostics.collect(source, fixture.root, binding);
    assert.equal(typescript.performance.getCount("beforeProgram"), 0);
    assert.deepEqual(found.map(readDiagnosticStart), [code.indexOf("read);")]);
    assert.equal(found[0].rule, "framework/consumer-hook");
  } finally {
    typescript.performance.disable();
    typescript.performance.clearMarks();
  }
};

const readBoundSource = (source, file) =>
  source.fileName === file ? source : undefined;

const mapBoundPosition = (mapping, file, position) => mapping.toSeen(position);

const readModuleSymbol = (read, node) => {
  assert.ok(typescript.isSourceFile(node));

  return read(node);
};

module.exports.verifyExistingProgram = verifyExistingProgram;

module.exports.readBoundSource = readBoundSource;

module.exports.mapBoundPosition = mapBoundPosition;

module.exports.readModuleSymbol = readModuleSymbol;

test(
  "consumer hooks reuse an existing transformed program without checking parameter properties",
  verifyExistingProgram,
);

const verifyUnboundSources = (context) => {
  const code =
    'import { read } from "./helpers"; export const run = () => read(0);';

  const fixture = createDiagnosticFixture(
    context,
    code,
    "components/probe/read.ts",
  );

  writeDiagnosticFile(fixture.root, [
    "components/probe/helpers.ts",
    "export const read = (value: number) => value;",
  ]);
  typescript.performance.enable();
  typescript.performance.clearMarks();

  try {
    assert.deepEqual(diagnostics.read(fixture.file, code, fixture.root), []);
    assert.equal(typescript.performance.getCount("beforeProgram"), 0);
    writeDiagnosticFile(fixture.root, [
      "components/probe/helper.story.ts",
      "export const read = () => 0;",
    ]);
    const isolated = 'export { read } from "./helper.story";';
    const [boundary] = diagnostics.read(fixture.file, isolated, fixture.root);
    assert.match(boundary.messageText, /test or story module/);
    assert.equal(typescript.performance.getCount("beforeProgram"), 0);
    writeDiagnosticFile(fixture.root, [
      "components/probe/helpers.ts",
      String.raw`export { \u0075seState as read } from "react";`,
    ]);
    const [hook] = diagnostics.read(fixture.file, code, fixture.root);
    assert.equal(hook.source, "framework/consumer-hook");
    assert.equal(hook.start, code.indexOf("read(0)"));
    assert.ok(typescript.performance.getCount("beforeProgram") > 0);
  } finally {
    typescript.performance.disable();
    typescript.performance.clearMarks();
  }
};

module.exports.verifyUnboundSources = verifyUnboundSources;

test(
  "hook-free imports need no binding and edits still detect escaped hooks",
  verifyUnboundSources,
);

const verifyAmbientRequire = (context) => {
  for (const [code, count] of [
    [
      'const { useState: read } = require("react"); export const run = () => read(0);',
      1,
    ],
    [
      'export const run = (require: (module: string) => { useState(value: number): number }) => require("react").useState(0);',
      0,
    ],
  ]) {
    const fixture = createDiagnosticFixture(
      context,
      code,
      "components/probe/read.ts",
    );

    const ambient = path.join(fixture.directory, "ambient.d.ts");
    writeFileSync(
      ambient,
      "declare function require(module: string): { useState(value: number): number };",
    );
    const options = { noLib: true, noResolve: true, types: [] };

    const program = typescript.createProgram(
      [fixture.file, ambient],
      options,
      typescript.createCompilerHost(options, true),
    );

    const found = diagnostics.read(
      fixture.file,
      code,
      fixture.root,
      diagnostics.bind(program, fixture.root),
    );

    assert.equal(found.length, count);

    if (count) assert.equal(found[0].source, "framework/consumer-hook");
  }
};

module.exports.verifyAmbientRequire = verifyAmbientRequire;

test(
  "existing programs distinguish ambient require declarations from local require bindings",
  verifyAmbientRequire,
);
