const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} = require("node:fs");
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

test("a placeholder and an error fallback read the props their component declares, and the locale", (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-fallback-types-"));
  const component = path.join(cwd, "src/components/card");
  const types = path.join(__dirname, "../runtime/types.ts");

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(component, { recursive: true });
  writeFileSync(
    path.join(cwd, "runtime.d.ts"),
    `export * from ${JSON.stringify(types)};\n`,
  );
  writeFileSync(
    path.join(cwd, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        allowImportingTsExtensions: true,
        jsx: "preserve",
        lib: ["ES2023", "DOM"],
        module: "esnext",
        moduleResolution: "bundler",
        noEmit: true,
        paths: { framework: ["./runtime.d.ts"] },
        plugins: [{ name: "framework-typescript-plugin", root: "src" }],
        strict: true,
        target: "ES2023",
        types: [],
      },
      include: ["src"],
    }),
  );
  writeFileSync(
    path.join(component, "types.ts"),
    "export type Props = { label: string };\n",
  );
  writeFileSync(
    path.join(component, "render.tsx"),
    "export default ({ label }) => label;\n",
  );
  writeFileSync(
    path.join(component, "placeholder.tsx"),
    'export default ({ className, label, locale }) => [className, label, locale].join(" ");\n',
  );
  writeFileSync(
    path.join(component, "error.tsx"),
    "export default ({ error: { message }, label, intl: { formatNumber }, resetErrorBoundary }) => [label, message, formatNumber(1), typeof resetErrorBoundary].join(': ');\n",
  );

  const checked = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", cwd],
    { encoding: "utf8" },
  );

  assert.equal(checked.status, 0, checked.stderr);
});

// The Elm review: an event a folder's flow sends is one its chart
// names in a transition, so a misspelt name fails the check.
test("a flow is sent only the events its chart's transitions name", (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-event-types-"));
  const component = path.join(cwd, "src/components/drawer");
  const types = path.join(__dirname, "../runtime/types.ts");

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(component, { recursive: true });
  writeFileSync(
    path.join(cwd, "runtime.d.ts"),
    `export * from ${JSON.stringify(types)};\n`,
  );
  writeFileSync(
    path.join(cwd, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        allowImportingTsExtensions: true,
        jsx: "preserve",
        lib: ["ES2023", "DOM"],
        module: "esnext",
        moduleResolution: "bundler",
        noEmit: true,
        paths: { framework: ["./runtime.d.ts"] },
        plugins: [{ name: "framework-typescript-plugin", root: "src" }],
        strict: true,
        target: "ES2023",
        types: [],
      },
      include: ["src"],
    }),
  );
  writeFileSync(
    path.join(component, "state.ts"),
    'export default () => ({ closed: { on: { open: { target: "opened" } } }, opened: { on: { close: { target: "closed" } }, states: { idle: { on: { pick: { target: "idle" } } } } } });\n',
  );
  writeFileSync(
    path.join(component, "render.tsx"),
    "export default ({ handlers, state }) => <button onClick={handlers.open}>{String(state.opened)}</button>;\n",
  );

  const check = () =>
    spawnSync(
      process.execPath,
      [path.join(__dirname, "check.cjs"), "-p", cwd],
      {
        encoding: "utf8",
      },
    );

  writeFileSync(
    path.join(component, "handlers.ts"),
    'export const open = ({ state }) => () => state.send({ type: "opne" });\n',
  );

  const misspelt = check();

  assert.notEqual(misspelt.status, 0);
  assert.match(misspelt.stdout + misspelt.stderr, /"opne"/);

  writeFileSync(
    path.join(component, "handlers.ts"),
    'export const open = ({ state }) => () => state.send({ type: "open" });\nexport const pick = ({ state }) => () => state.send({ type: "pick" });\n',
  );

  const named = check();

  assert.equal(named.status, 0, named.stdout + named.stderr);
});

// What an event carries: types.ts's `Events` type says it, for what the
// render sends and for the checks and changes of the transitions that name the event.
test("an event carries what the flow's Events type declares, and a check receives the event of its transition", (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-event-payloads-"));
  const component = path.join(cwd, "src/components/drawer");
  const types = path.join(__dirname, "../runtime/types.ts");

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(component, { recursive: true });
  writeFileSync(
    path.join(cwd, "runtime.d.ts"),
    `export * from ${JSON.stringify(types)};\n`,
  );
  writeFileSync(
    path.join(cwd, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        allowImportingTsExtensions: true,
        jsx: "preserve",
        lib: ["ES2023", "DOM"],
        module: "esnext",
        moduleResolution: "bundler",
        noEmit: true,
        paths: { framework: ["./runtime.d.ts"] },
        plugins: [{ name: "framework-typescript-plugin", root: "src" }],
        strict: true,
        target: "ES2023",
        types: [],
      },
      include: ["src"],
    }),
  );
  writeFileSync(
    path.join(component, "render.tsx"),
    "export default ({ handlers, state }) => <button onClick={handlers.open}>{String(state.opened)}</button>;\n",
  );

  writeFileSync(
    path.join(component, "types.ts"),
    "export type Events = { pick: { id: string } };\n",
  );

  const flow = (checks) =>
    writeFileSync(
      path.join(component, "state.ts"),
      `${checks}\nexport default () => ({ closed: { on: { open: { guard: isOpening, target: "opened" } } }, opened: { invoke: { onDone: { actions: keep }, src: undefined as never }, on: { pick: { actions: choose, target: "opened" } } } });\n`,
    );

  const handlers = (sent) =>
    writeFileSync(
      path.join(component, "handlers.ts"),
      `export const open = ({ state }) => () => state.send({ type: "open" });\nexport const pick = ({ state }) => () => state.send(${sent});\n`,
    );

  const check = () =>
    spawnSync(
      process.execPath,
      [path.join(__dirname, "check.cjs"), "-p", cwd],
      {
        encoding: "utf8",
      },
    );

  const typed =
    "export const isOpening = ({ event: { type } }) => type === 'open';\nexport const choose = ({ event: { id } }) => ({ chosen: id.toUpperCase() });\nexport const keep = ({ event: { output } }) => ({ kept: output });";

  flow(typed);
  handlers('{ id: "first", type: "pick" }');

  const declared = check();

  assert.equal(declared.status, 0, declared.stdout + declared.stderr);

  handlers('{ type: "pick" }');

  const missing = check();

  assert.notEqual(missing.status, 0);
  assert.match(missing.stdout + missing.stderr, /'id'/);

  writeFileSync(
    path.join(component, "handlers.ts"),
    'export const open = ({ state }) => () => state.send({ id: "first", type: "open" });\n',
  );

  const carriesNothing = check();

  assert.notEqual(carriesNothing.status, 0);
  assert.match(carriesNothing.stdout + carriesNothing.stderr, /'id'/);

  handlers('{ id: "first", type: "pick" }');
  flow(
    typed.replace(
      "({ event: { type } }) => type === 'open'",
      "({ event: { id } }) => id !== ''",
    ),
  );

  const wrongEvent = check();

  assert.notEqual(wrongEvent.status, 0);
  assert.match(wrongEvent.stdout + wrongEvent.stderr, /state\.ts/);
});

const verifyChains = (context) => {
  const project = mkdtempSync(
    path.join(tmpdir(), "framework-optional-chains-"),
  );

  const component = path.join(project, "src/components/example");

  const sources = [
    ["export default ({ i18n }) => i18n?.title;", true],
    [
      "export default ({ i18n }: { i18n: { title: string } }) => i18n?.title;",
      true,
    ],
    [
      "export default ({ i18n }: { i18n: undefined | { title: string } }) => i18n?.title;",
      false,
    ],
    [
      "export default ({ i18n }: { i18n: null | { title: string } }) => i18n?.title;",
      false,
    ],
    [
      "export default ({ i18n }: { i18n: { title: string } }) => i18n?.['title'];",
      true,
    ],
    [
      "export default ({ i18n }: { i18n: { format(): string } }) => i18n.format?.();",
      true,
    ],
    [
      "export default ({ i18n }: { i18n: { format?: () => string } }) => i18n.format?.();",
      false,
    ],
  ];

  context.after(
    rmSync.bind(undefined, project, { force: true, recursive: true }),
  );
  mkdirSync(component, { recursive: true });
  writeFileSync(
    path.join(project, "runtime.d.ts"),
    `export * from ${JSON.stringify(path.join(__dirname, "../runtime/types.ts"))};\n`,
  );
  writeFileSync(
    path.join(project, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        allowImportingTsExtensions: true,
        jsx: "preserve",
        lib: ["ES2023", "DOM"],
        module: "esnext",
        moduleResolution: "bundler",
        noEmit: true,
        paths: { framework: ["./runtime.d.ts"] },
        plugins: [{ name: "framework-typescript-plugin", root: "src" }],
        strict: true,
        target: "ES2023",
        types: [],
      },
      include: ["src"],
    }),
  );

  for (const [position, [source]] of sources.entries()) {
    const directory = path.join(component, String(position));
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(directory, "render.tsx"), source);
    writeFileSync(
      path.join(directory, "i18n.ts"),
      'export default { title: "Ready" };',
    );
  }

  const checked = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", project],
    { encoding: "utf8" },
  );

  assert.equal(checked.status, 1, checked.stderr);
  const diagnostics = checked.stderr.trim().split("\n");
  assert.equal(diagnostics.length, 4, checked.stderr);

  for (const [position, [source, unnecessary]] of sources.entries()) {
    const diagnostic = diagnostics.find(
      hasLocation.bind(undefined, `example/${position}/render.tsx:`),
    );

    assert.equal(Boolean(diagnostic), unnecessary, source);

    if (unnecessary)
      assert.match(
        diagnostic,
        new RegExp(
          `render\\.tsx:1:${source.indexOf("?.") + 1}: Unnecessary optional chain on a non-nullish value\\. \\(framework/no-unnecessary-optional-chain\\)`,
        ),
      );
  }
};

const hasLocation = (location, diagnostic) => diagnostic.includes(location);

test(
  "optional chains use injected types and preserve annotated and nullable diagnostics at source positions",
  verifyChains,
);

module.exports.hasLocation = hasLocation;

module.exports.verifyChains = verifyChains;

const verifyForms = (context) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-form-types-"));
  const component = path.join(cwd, "src/components/session");
  context.after(rmSync.bind(undefined, cwd, { force: true, recursive: true }));
  mkdirSync(path.join(component, "forms/sign-in"), { recursive: true });
  symlinkSync(
    path.resolve("node_modules"),
    path.join(cwd, "node_modules"),
    "dir",
  );
  writeFileSync(
    path.join(cwd, "runtime.d.ts"),
    `export * from ${JSON.stringify(path.resolve("framework/runtime/index.ts"))};`,
  );
  writeFileSync(
    path.join(cwd, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        allowImportingTsExtensions: true,
        jsx: "react-jsx",
        lib: ["ES2023", "DOM"],
        module: "esnext",
        moduleResolution: "bundler",
        noEmit: true,
        noUncheckedIndexedAccess: true,
        paths: { framework: ["./runtime.d.ts"] },
        plugins: [{ name: "framework-typescript-plugin", root: "src" }],
        strict: true,
        target: "ES2023",
        types: [],
      },
      include: ["src"],
    }),
  );
  writeFileSync(
    path.join(component, "forms/sign-in/index.ts"),
    'export default { age: "", username: "" };',
  );
  writeFileSync(
    path.join(component, "forms/sign-in/schema.ts"),
    'import { Schema } from "effect"; export default Schema.Struct({ age: Schema.NumberFromString, alias: Schema.optionalKey(Schema.String), username: Schema.NonEmptyString });',
  );
  writeFileSync(
    path.join(component, "render.tsx"),
    'import { FieldError } from "framework"; export default ({ failed: { submit: problem }, forms: { signIn: { fields: { username } } } }) => <><input field={username} /><FieldError field={username}>{{ default: "Required", missing: "Enter your username." }}</FieldError><output>{problem?.message}</output></>;',
  );
  writeFileSync(
    path.join(component, "forms/sign-in/options.ts"),
    'export default { mode: "onTouched" };',
  );
  mkdirSync(path.join(component, "helpers"), { recursive: true });
  writeFileSync(
    path.join(component, "helpers/accept.ts"),
    "export const accept = ({ age }: { age: number; username: string }) => age;",
  );
  writeFileSync(
    path.join(component, "handlers.ts"),
    'import { accept } from "./helpers/accept"; export const submit = ({ forms: { signIn: { submit } } }) => submit(accept);',
  );

  const valid = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", cwd],
    { encoding: "utf8" },
  );

  assert.equal(valid.status, 0, valid.stderr);
  writeFileSync(
    path.join(component, "render.tsx"),
    'import { FieldError } from "framework"; export default ({ forms: { signIn: { fields: { username } } } }) => <FieldError field={username}>{{ missing: "Required" }}</FieldError>;',
  );

  const missingDefault = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", cwd],
    { encoding: "utf8" },
  );

  assert.equal(missingDefault.status, 1, missingDefault.stderr);
  assert.match(missingDefault.stderr, /default/);
  writeFileSync(
    path.join(component, "render.tsx"),
    "export default ({ forms: { signIn: { fields: { username } } } }) => <input field={username} />;",
  );
  writeFileSync(
    path.join(component, "forms/sign-in/options.ts"),
    'export default { mode: "invalid", defaultValues: {} };',
  );

  const invalidOptions = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", cwd],
    { encoding: "utf8" },
  );

  assert.equal(invalidOptions.status, 1, invalidOptions.stderr);
  assert.match(invalidOptions.stderr, /invalid/);
  writeFileSync(
    path.join(component, "forms/sign-in/options.ts"),
    "export default { defaultValues: {} };",
  );

  const ownedOptions = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", cwd],
    { encoding: "utf8" },
  );

  assert.equal(ownedOptions.status, 1, ownedOptions.stderr);
  assert.match(ownedOptions.stderr, /defaultValues/);
  writeFileSync(
    path.join(component, "forms/sign-in/options.ts"),
    'export default { mode: "onTouched" };',
  );
  writeFileSync(
    path.join(component, "render.tsx"),
    "export default ({ forms: { signIn: { fields } } }) => <output>{fields.alias.name}</output>;",
  );

  const absent = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", cwd],
    { encoding: "utf8" },
  );

  assert.equal(absent.status, 1, absent.stderr);
  assert.match(absent.stderr, /Property 'alias' does not exist/);
  writeFileSync(
    path.join(component, "render.tsx"),
    "export default ({ forms: { signIn: { fields: { missing } } } }) => <input field={missing} />;",
  );
  writeFileSync(
    path.join(component, "helpers/accept.ts"),
    "export const accept = ({ age }: { age: string; username: string }) => age;",
  );

  const invalid = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", cwd],
    { encoding: "utf8" },
  );

  assert.equal(invalid.status, 1, invalid.stderr);
  assert.match(invalid.stderr, /Property 'missing' does not exist/);
  assert.match(invalid.stderr, /number.*string/s);
};

module.exports.verifyForms = verifyForms;

test(
  "form fields and submit callbacks follow the schema input and output types",
  verifyForms,
);

const flagDefinitions = [
  "clients/flags/definitions.ts",
  "export const definitions = { deletions: { variants: { on: true, off: false } }, largeChangeAt: { variants: { soon: 10, usual: 50 } } }; export const fallbacks = { deletions: true, largeChangeAt: 50 };",
];

const verifyFlagTypes = (context) => {
  const fixture = createDiagnosticFixture(
    context,
    "export default ({ flags: { deletions, largeChangeAt } }) => deletions && largeChangeAt > 10;",
  );

  writeDiagnosticFile(fixture.root, flagDefinitions);
  writeDiagnosticFile(fixture.root, [
    "clients/flags/index.ts",
    "export default () => ({});",
  ]);
  const editor = createDiagnosticEditor(context, fixture);
  assert.deepEqual(editor.getSemanticDiagnostics(fixture.file), []);
  fixture.code =
    "export default ({ flags: { deletions, largeChangeAt } }) => deletions.toFixed() + largeChangeAt.toUpperCase();";

  const errors = createDiagnosticEditor(
    context,
    fixture,
  ).getSemanticDiagnostics(fixture.file);

  assert.equal(errors.length, 2);
  assert.ok(
    errors.some((error) => String(error.messageText).includes("boolean")),
  );
  assert.ok(
    errors.some((error) => String(error.messageText).includes("number")),
  );
};

const verifyFlagDiagnostic = async (context) => {
  const code = "export default ({ flags: { missing: chosen } }) => chosen;";
  const fixture = createDiagnosticFixture(context, code);
  writeDiagnosticFile(fixture.root, flagDefinitions);
  writeDiagnosticFile(fixture.root, [
    "clients/flags/index.ts",
    "export default () => ({});",
  ]);

  const [issue] = diagnostics.collect(
    typescript.createSourceFile(
      fixture.file,
      code,
      typescript.ScriptTarget.Latest,
      true,
    ),
    fixture.root,
  );

  const shown = createDiagnosticEditor(context, fixture)
    .getSemanticDiagnostics(fixture.file)
    .filter(isFrameworkDiagnostic);

  assert.equal(issue.rule, "framework/flags-key");
  assert.equal(issue.start, code.indexOf("missing"));
  assert.equal(issue.length, "missing".length);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].start, issue.start);
  assert.equal(shown[0].length, issue.length);
  assert.equal(shown[0].messageText, diagnostics.describe(issue));

  const checked = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", fixture.directory],
    { encoding: "utf8" },
  );

  assert.equal(checked.status, 1, checked.stderr);
  assert.ok(
    checked.stderr.includes(diagnostics.describe(issue)),
    checked.stderr,
  );
  assert.ok(
    require("node:util")
      .stripVTControlCharacters(checked.stderr)
      .includes(`render.tsx:1:${issue.column}`),
    checked.stderr,
  );
  await assert.rejects(
    buildDiagnosticFixture(fixture),
    matchesDiagnostic.bind(undefined, issue),
  );
};

module.exports.flagDefinitions = flagDefinitions;

module.exports.verifyFlagDiagnostic = verifyFlagDiagnostic;

module.exports.verifyFlagTypes = verifyFlagTypes;

test("flag value types follow the provider definitions", verifyFlagTypes);

test(
  "unknown flag keys have the same diagnostic in build, check and editor",
  verifyFlagDiagnostic,
);

const verifyStateInference = (context) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-state-inference-"));
  const component = path.join(cwd, "src/components/editor");
  const types = path.join(__dirname, "../runtime/types.ts");

  context.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(path.join(cwd, "src/clients/flags"), { recursive: true });
  mkdirSync(component, { recursive: true });
  writeFileSync(
    path.join(cwd, "runtime.d.ts"),
    `export * from ${JSON.stringify(types)};\n`,
  );
  writeFileSync(
    path.join(cwd, "src/clients/flags/definitions.ts"),
    flagDefinitions[1],
  );
  writeFileSync(
    path.join(cwd, "src/clients/flags/index.ts"),
    "export default () => ({});\n",
  );
  writeFileSync(
    path.join(cwd, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        allowImportingTsExtensions: true,
        jsx: "preserve",
        lib: ["ES2023", "DOM"],
        module: "esnext",
        moduleResolution: "bundler",
        noEmit: true,
        paths: { framework: ["./runtime.d.ts"] },
        plugins: [{ name: "framework-typescript-plugin", root: "src" }],
        strict: true,
        target: "ES2023",
        types: [],
      },
      include: ["src"],
    }),
  );
  writeFileSync(
    path.join(component, "types.ts"),
    "export type Props = { limit: number };\nexport type Events = { apply: { count: number }; retry: { count: number } };\n",
  );
  writeFileSync(
    path.join(component, "render.tsx"),
    "export default ({ state }) => String(state.saving);\n",
  );
  writeFileSync(
    path.join(component, "state.ts"),
    [
      "export const canApply = ({ acl: { allowed }, flags: { deletions, largeChangeAt }, props: { limit } }) => allowed && deletions && limit < largeChangeAt;",
      "export const isLarge = ({ event: { count }, props: { limit } }) => count > limit;",
      "export const readInput = ({ event: { count } }) => count.toFixed(0);",
      'export default () => ({ idle: { on: { apply: { guard: canApply, target: "checking" }, retry: "saving" } }, checking: { always: [{ guard: isLarge, target: "saving" }, { target: "idle" }] }, saving: { invoke: { input: readInput, onDone: "idle", src: () => Promise.resolve() } } });',
    ].join("\n") + "\n",
  );

  const checked = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", cwd],
    { encoding: "utf8" },
  );

  assert.equal(checked.status, 0, checked.stdout + checked.stderr);

  writeFileSync(
    path.join(component, "state.ts"),
    [
      "export const readInput = ({ event: { missing } }) => missing;",
      'export default () => ({ idle: { on: { apply: "saving" } }, saving: { invoke: { input: readInput, onDone: "idle", src: () => Promise.resolve() } } });',
    ].join("\n") + "\n",
  );

  const rejected = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", cwd],
    { encoding: "utf8" },
  );

  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stdout + rejected.stderr, /missing/);
};

module.exports.verifyStateInference = verifyStateInference;

test(
  "state.ts guards, always checks, and invoke inputs receive acl, flags, and narrowed incoming events",
  verifyStateInference,
);

const verifyWriteTypes = (context) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-write-types-"));
  const service = path.join(cwd, "src/services/items");
  const types = path.join(__dirname, "../runtime/types.ts");

  context.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(service, { recursive: true });
  writeFileSync(
    path.join(cwd, "runtime.d.ts"),
    `export * from ${JSON.stringify(types)};\n`,
  );
  writeFileSync(
    path.join(cwd, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        allowImportingTsExtensions: true,
        jsx: "preserve",
        lib: ["ES2023", "DOM"],
        module: "esnext",
        moduleResolution: "bundler",
        noEmit: true,
        paths: { framework: ["./runtime.d.ts"] },
        plugins: [{ name: "framework-typescript-plugin", root: "src" }],
        strict: true,
        target: "ES2023",
        types: [],
      },
      include: ["src"],
    }),
  );
  writeFileSync(
    path.join(service, "index.ts"),
    [
      "export const list = () => async () => [{ id: 1, title: 'Lamp' }];",
      "export const rename = () => async (id: number, title: string) => ({ id, title });",
    ].join("\n") + "\n",
  );
  writeFileSync(
    path.join(service, "writes.ts"),
    [
      'import { list, rename } from "./index";',
      "export const writes = () => [{ operation: rename, reads: [{ operation: list, update: (items, id, title) => items.map((item) => (item.id === id ? { ...item, title } : item)) }] }];",
    ].join("\n") + "\n",
  );

  const check = () =>
    spawnSync(
      process.execPath,
      [path.join(__dirname, "check.cjs"), "-p", cwd],
      { encoding: "utf8" },
    );

  const valid = check();

  assert.equal(valid.status, 0, valid.stdout + valid.stderr);

  writeFileSync(
    path.join(service, "writes.ts"),
    [
      'import { list, rename } from "./index";',
      "const wrong = (items: { id: number; title: string }[], id: string) => items.filter((item) => String(item.id) !== id);",
      "export const writes = () => [{ operation: rename, reads: [{ operation: list, update: wrong }] }];",
    ].join("\n") + "\n",
  );

  const mismatchedParam = check();

  assert.notEqual(mismatchedParam.status, 0);
  assert.match(mismatchedParam.stdout + mismatchedParam.stderr, /number/);

  writeFileSync(
    path.join(service, "writes.ts"),
    [
      'import { list, rename } from "./index";',
      "const wrongReturn = (_items: { id: number; title: string }[], id: number) => id;",
      "export const writes = () => [{ operation: rename, reads: [{ operation: list, update: wrongReturn }] }];",
    ].join("\n") + "\n",
  );

  const mismatchedReturn = check();

  assert.notEqual(mismatchedReturn.status, 0);
  assert.match(mismatchedReturn.stdout + mismatchedReturn.stderr, /number/);
};

const verifyFieldErrorIssues = (context) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-field-issues-"));
  const component = path.join(cwd, "src/components/price");
  const runtime = path.join(__dirname, "../runtime/index.ts");

  context.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(path.join(component, "forms/edit"), { recursive: true });
  symlinkSync(
    path.resolve("node_modules"),
    path.join(cwd, "node_modules"),
    "dir",
  );
  writeFileSync(
    path.join(cwd, "runtime.d.ts"),
    `export * from ${JSON.stringify(runtime)};\n`,
  );
  writeFileSync(
    path.join(cwd, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        allowImportingTsExtensions: true,
        jsx: "react-jsx",
        lib: ["ES2023", "DOM"],
        module: "esnext",
        moduleResolution: "bundler",
        noEmit: true,
        paths: { framework: ["./runtime.d.ts"] },
        plugins: [{ name: "framework-typescript-plugin", root: "src" }],
        strict: true,
        target: "ES2023",
        types: [],
      },
      include: ["src"],
    }),
  );
  writeFileSync(
    path.join(component, "forms/edit/index.ts"),
    'export default { price: "" };\n',
  );
  writeFileSync(
    path.join(component, "forms/edit/schema.ts"),
    'import { Schema } from "effect"; export default Schema.Struct({ price: Schema.String.check(Schema.isNonEmpty({ message: "missing" })).pipe(Schema.decodeTo(Schema.NumberFromString.check(Schema.isFinite({ message: "number" })))) });\n',
  );
  writeFileSync(
    path.join(component, "i18n.ts"),
    'export default { problems: { default: "Bad price", missing: "Enter a price", number: "Use digits" } };\n',
  );
  writeFileSync(
    path.join(component, "render.tsx"),
    'import { FieldError } from "framework"; export default ({ forms: { edit: { fields: { price } } }, i18n: { problems } }) => <FieldError field={price}>{problems}</FieldError>;\n',
  );

  const check = () =>
    spawnSync(
      process.execPath,
      [path.join(__dirname, "check.cjs"), "-p", cwd],
      { encoding: "utf8" },
    );

  const valid = check();

  assert.equal(valid.status, 0, valid.stdout + valid.stderr);

  writeFileSync(
    path.join(component, "i18n.ts"),
    'export default { problems: { default: "Bad price", misisng: "Enter a price" } };\n',
  );

  const typoInI18n = check();

  assert.notEqual(typoInI18n.status, 0);
  assert.match(typoInI18n.stdout + typoInI18n.stderr, /misisng/);
};

module.exports.verifyFieldErrorIssues = verifyFieldErrorIssues;

module.exports.verifyWriteTypes = verifyWriteTypes;

test(
  "writes.ts checks optimistic updaters against read results and write parameters",
  verifyWriteTypes,
);

test(
  "FieldError rejects unknown issue keys against form schema message annotations",
  verifyFieldErrorIssues,
);

const verifyOwnDataAndBoundEvents = (context) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-data-events-"));
  const component = path.join(cwd, "src/components/panel");
  const child = path.join(component, "components/chart");
  const types = path.join(__dirname, "../runtime/types.ts");

  context.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(child, { recursive: true });
  writeFileSync(
    path.join(cwd, "runtime.d.ts"),
    `export * from ${JSON.stringify(types)};\n`,
  );
  writeFileSync(
    path.join(cwd, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        allowImportingTsExtensions: true,
        jsx: "preserve",
        lib: ["ES2023", "DOM"],
        module: "esnext",
        moduleResolution: "bundler",
        noEmit: true,
        paths: { framework: ["./runtime.d.ts"] },
        plugins: [{ name: "framework-typescript-plugin", root: "src" }],
        strict: true,
        target: "ES2023",
        types: [],
      },
      include: ["src"],
    }),
  );
  writeFileSync(
    path.join(component, "async.ts"),
    "export default async () => ({ count: 42 });\n",
  );
  writeFileSync(
    path.join(component, "props.ts"),
    "export default ({ data: { count } }) => ({ doubled: count * 2 });\n",
  );
  writeFileSync(
    path.join(component, "types.ts"),
    "export type Events = { close: object; rename: { label: string } };\n",
  );
  writeFileSync(
    path.join(component, "state.ts"),
    'export default () => ({ open: { on: { close: "closed", rename: "open" } }, closed: {} });\n',
  );
  writeFileSync(
    path.join(component, "render.tsx"),
    "export default ({ doubled, state: { events: { close } } }) => { close(); return String(doubled); };\n",
  );
  writeFileSync(
    path.join(child, "types.ts"),
    "export type Props = { data: string };\n",
  );
  writeFileSync(
    path.join(child, "render.tsx"),
    "export default ({ data }) => data.toUpperCase();\n",
  );

  const check = () =>
    spawnSync(
      process.execPath,
      [path.join(__dirname, "check.cjs"), "-p", cwd],
      { encoding: "utf8" },
    );

  const valid = check();

  assert.equal(valid.status, 0, valid.stdout + valid.stderr);

  writeFileSync(
    path.join(component, "render.tsx"),
    "export default ({ state: { events: { rename } } }) => { rename(); return ''; };\n",
  );

  const rejectsPayloadEvent = check();

  assert.notEqual(rejectsPayloadEvent.status, 0);
  assert.match(
    rejectsPayloadEvent.stdout + rejectsPayloadEvent.stderr,
    /rename/,
  );
};

module.exports.verifyOwnDataAndBoundEvents = verifyOwnDataAndBoundEvents;

test(
  "own async reads expose top-level data without shadowing children, and state.events exposes only zero-payload events",
  verifyOwnDataAndBoundEvents,
);

const verifyFailureLayerTypes = (context) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-failure-types-"));
  const component = path.join(cwd, "src/components/root");
  const service = path.join(cwd, "src/services/monitoring");
  const types = path.join(__dirname, "../runtime/types.ts");

  context.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(component, { recursive: true });
  mkdirSync(service, { recursive: true });
  writeFileSync(
    path.join(cwd, "runtime.d.ts"),
    `export * from ${JSON.stringify(types)};\n`,
  );
  writeFileSync(
    path.join(cwd, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        allowImportingTsExtensions: true,
        jsx: "preserve",
        lib: ["ES2023", "DOM"],
        module: "esnext",
        moduleResolution: "bundler",
        noEmit: true,
        paths: { framework: ["./runtime.d.ts"] },
        plugins: [{ name: "framework-typescript-plugin", root: "src" }],
        strict: true,
        target: "ES2023",
        types: [],
      },
      include: ["src"],
    }),
  );
  writeFileSync(
    path.join(service, "index.ts"),
    'import type { FailureDetail } from "framework";\nexport const report = () => (failure: FailureDetail) => failure.surface;\n',
  );
  writeFileSync(
    path.join(component, "render.tsx"),
    "export default () => null;\n",
  );
  writeFileSync(
    path.join(component, "failure.ts"),
    "export default ({ services: { monitoring } }) => (failure) => { failure.preventToast(); monitoring.report(failure); };\n",
  );

  const check = () =>
    spawnSync(
      process.execPath,
      [path.join(__dirname, "check.cjs"), "-p", cwd],
      { encoding: "utf8" },
    );

  const valid = check();

  assert.equal(valid.status, 0, valid.stdout + valid.stderr);

  writeFileSync(
    path.join(component, "failure.ts"),
    "export default ({ services: { monitoring } }) => (failure) => { monitoring.report(failure); return failure.nonExistent; };\n",
  );

  const invalid = check();

  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stdout + invalid.stderr, /nonExistent/);
};

module.exports.verifyFailureLayerTypes = verifyFailureLayerTypes;

test(
  "failure.ts injects typed services and contextually types the failure detail without annotations",
  verifyFailureLayerTypes,
);

const verifyActivityLayerTypes = (context) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-activity-types-"));
  const component = path.join(cwd, "src/components/root");
  const service = path.join(cwd, "src/services/telemetry");
  const types = path.join(__dirname, "../runtime/types.ts");

  context.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(component, { recursive: true });
  mkdirSync(service, { recursive: true });
  writeFileSync(
    path.join(cwd, "runtime.d.ts"),
    `export * from ${JSON.stringify(types)};\n`,
  );
  writeFileSync(
    path.join(cwd, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        allowImportingTsExtensions: true,
        jsx: "preserve",
        lib: ["ES2023", "DOM"],
        module: "esnext",
        moduleResolution: "bundler",
        noEmit: true,
        paths: { framework: ["./runtime.d.ts"] },
        plugins: [{ name: "framework-typescript-plugin", root: "src" }],
        strict: true,
        target: "ES2023",
        types: [],
      },
      include: ["src"],
    }),
  );
  writeFileSync(
    path.join(service, "index.ts"),
    'import type { ActivityEvent } from "framework";\nexport const observe = () => (event: ActivityEvent) => event.kind;\n',
  );
  writeFileSync(
    path.join(component, "render.tsx"),
    "export default () => null;\n",
  );
  writeFileSync(
    path.join(component, "activity.ts"),
    'export const match = { kind: ["request", "write"], live: false };\nexport default ({ services: { telemetry } }) => (event) => { telemetry.observe(event); };\n',
  );

  const check = () =>
    spawnSync(
      process.execPath,
      [path.join(__dirname, "check.cjs"), "-p", cwd],
      { encoding: "utf8" },
    );

  const validMatcher = check();

  assert.equal(
    validMatcher.status,
    0,
    validMatcher.stdout + validMatcher.stderr,
  );

  writeFileSync(
    path.join(component, "activity.ts"),
    'export const match = (event) => event.kind === "request" && !event.live;\nexport default ({ services: { telemetry } }) => (event) => { telemetry.observe(event); };\n',
  );

  const validPredicate = check();

  assert.equal(
    validPredicate.status,
    0,
    validPredicate.stdout + validPredicate.stderr,
  );

  writeFileSync(
    path.join(component, "activity.ts"),
    "export const match = { bogus: true };\nexport default ({ services: { telemetry } }) => (event) => { telemetry.observe(event); };\n",
  );

  const invalidMatch = check();

  assert.notEqual(invalidMatch.status, 0);
  assert.match(invalidMatch.stdout + invalidMatch.stderr, /bogus/);

  writeFileSync(
    path.join(component, "activity.ts"),
    "export default ({ services: { telemetry } }) => (event) => { telemetry.observe(event); return event.nonExistent; };\n",
  );

  const invalidEvent = check();

  assert.notEqual(invalidEvent.status, 0);
  assert.match(invalidEvent.stdout + invalidEvent.stderr, /nonExistent/);
};

module.exports.verifyActivityLayerTypes = verifyActivityLayerTypes;

test(
  "activity.ts injects typed services, contextually types event and predicate match, and rejects unknown matcher keys",
  verifyActivityLayerTypes,
);

const verifyTelemetryLayerTypes = (context) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-telemetry-types-"));
  const component = path.join(cwd, "src/components/root");
  const service = path.join(cwd, "src/services/telemetry");
  const types = path.join(__dirname, "../runtime/types.ts");

  context.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(component, { recursive: true });
  mkdirSync(service, { recursive: true });
  writeFileSync(
    path.join(cwd, "runtime.d.ts"),
    `export * from ${JSON.stringify(types)};\n`,
  );
  writeFileSync(
    path.join(cwd, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        allowImportingTsExtensions: true,
        jsx: "preserve",
        lib: ["ES2023", "DOM"],
        module: "esnext",
        moduleResolution: "bundler",
        noEmit: true,
        paths: { framework: ["./runtime.d.ts"] },
        plugins: [{ name: "framework-typescript-plugin", root: "src" }],
        strict: true,
        target: "ES2023",
        types: [],
      },
      include: ["src"],
    }),
  );
  writeFileSync(
    path.join(service, "index.ts"),
    'import type { TelemetryEvent } from "framework";\nexport const observe = () => (event: TelemetryEvent) => event.kind;\n',
  );
  writeFileSync(
    path.join(component, "render.tsx"),
    "export default () => null;\n",
  );
  writeFileSync(
    path.join(component, "telemetry.ts"),
    'export const describe = () => ({ kind: "app", name: "App" });\nexport const match = { kind: "click" };\nexport const listen = ({ services: { telemetry } }) => (event) => { telemetry.observe(event); };\n',
  );

  const check = () =>
    spawnSync(
      process.execPath,
      [path.join(__dirname, "check.cjs"), "-p", cwd],
      { encoding: "utf8" },
    );

  const validMatcher = check();

  assert.equal(
    validMatcher.status,
    0,
    validMatcher.stdout + validMatcher.stderr,
  );

  writeFileSync(
    path.join(component, "telemetry.ts"),
    'export const match = (event) => event.kind === "click";\nexport const listen = ({ services: { telemetry } }) => (event) => { telemetry.observe(event); };\n',
  );

  const validPredicate = check();

  assert.equal(
    validPredicate.status,
    0,
    validPredicate.stdout + validPredicate.stderr,
  );

  writeFileSync(
    path.join(component, "telemetry.ts"),
    "export const match = { bogus: true };\nexport const listen = ({ services: { telemetry } }) => (event) => { telemetry.observe(event); };\n",
  );

  const invalidMatch = check();

  assert.notEqual(invalidMatch.status, 0);
  assert.match(invalidMatch.stdout + invalidMatch.stderr, /bogus/);

  writeFileSync(
    path.join(component, "telemetry.ts"),
    "export const listen = ({ services: { telemetry } }) => (event) => { telemetry.observe(event); return event.nonExistent; };\n",
  );

  const invalidEvent = check();

  assert.notEqual(invalidEvent.status, 0);
  assert.match(invalidEvent.stdout + invalidEvent.stderr, /nonExistent/);
};

module.exports.verifyTelemetryLayerTypes = verifyTelemetryLayerTypes;

test("telemetry roles receive contextual types", verifyTelemetryLayerTypes);

const verifyRenderSkinTypes = (context) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-render-skin-types-"));
  const component = path.join(cwd, "src/components/card");
  const skinFolder = path.join(component, "render/skins");
  const types = path.join(__dirname, "../runtime/types.ts");

  context.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(path.join(skinFolder, "fancy"), { recursive: true });
  writeFileSync(
    path.join(cwd, "runtime.d.ts"),
    `export * from ${JSON.stringify(types)};\n`,
  );
  writeFileSync(
    path.join(cwd, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        allowImportingTsExtensions: true,
        jsx: "preserve",
        lib: ["ES2023", "DOM"],
        module: "esnext",
        moduleResolution: "bundler",
        noEmit: true,
        paths: { framework: ["./runtime.d.ts"] },
        plugins: [{ name: "framework-typescript-plugin", root: "src" }],
        strict: true,
        target: "ES2023",
        types: [],
      },
      include: ["src"],
    }),
  );
  writeFileSync(
    path.join(component, "props.ts"),
    "export type Props = { count: number };\nexport default ({ count }) => ({ doubled: count * 2 });\n",
  );
  writeFileSync(
    path.join(component, "i18n.ts"),
    'export default { heading: "Card heading" };\n',
  );
  writeFileSync(
    path.join(component, "handlers.ts"),
    "export const save = () => () => {};\n",
  );
  writeFileSync(
    path.join(component, "render.tsx"),
    "export default ({ doubled }) => <div data-doubled={doubled} />;\n",
  );
  writeFileSync(
    path.join(skinFolder, "alt.tsx"),
    "export default ({ className, doubled, handlers, i18n }) => <section className={className} data-doubled={doubled}><button onClick={handlers.save}>{i18n.heading}</button></section>;\n",
  );
  writeFileSync(
    path.join(skinFolder, "fancy/index.tsx"),
    "export default ({ doubled }) => <span data-count={doubled} />;\n",
  );

  const check = () =>
    spawnSync(
      process.execPath,
      [path.join(__dirname, "check.cjs"), "-p", cwd],
      { encoding: "utf8" },
    );

  const valid = check();

  assert.equal(valid.status, 0, valid.stdout + valid.stderr);

  writeFileSync(
    path.join(skinFolder, "alt.tsx"),
    "export default ({ missingField }) => <span>{missingField}</span>;\n",
  );
  const invalidProps = check();

  assert.notEqual(invalidProps.status, 0);
  assert.match(invalidProps.stdout + invalidProps.stderr, /missingField/);

  writeFileSync(
    path.join(skinFolder, "alt.tsx"),
    "export default ({ i18n }) => <span>{i18n.missingMessage}</span>;\n",
  );
  const invalidMessage = check();

  assert.notEqual(invalidMessage.status, 0);
  assert.match(invalidMessage.stdout + invalidMessage.stderr, /missingMessage/);

  writeFileSync(
    path.join(skinFolder, "alt.tsx"),
    "export default ({ handlers }) => <button onClick={handlers.missingHandler} />;\n",
  );
  const invalidHandler = check();

  assert.notEqual(invalidHandler.status, 0);
  assert.match(invalidHandler.stdout + invalidHandler.stderr, /missingHandler/);
};

module.exports.verifyRenderSkinTypes = verifyRenderSkinTypes;

test(
  "render/skins/* receives inferred props, handlers, i18n, and className types",
  verifyRenderSkinTypes,
);
