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

const {
  buildDiagnosticFixture,
  createDiagnosticEditor,
  createDiagnosticFixture,
} = require("./check.test.helpers.mjs");

const verifyRoutes = (context) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-route-types-"));
  const report = path.join(cwd, "src/components/app/routes/report");
  const trades = path.join(report, "components/trades");

  context.after(rmSync.bind(undefined, cwd, { force: true, recursive: true }));
  mkdirSync(trades, { recursive: true });
  mkdirSync(path.join(report, "routes/detail"), { recursive: true });
  writeFileSync(
    path.join(report, "routes/detail/render.tsx"),
    "export default () => null;",
  );
  writeFileSync(
    path.join(cwd, "src/components/app/render.tsx"),
    "export default ({ routes: { outlet } }) => outlet;",
  );
  writeFileSync(
    path.join(cwd, "runtime.d.ts"),
    `export * from ${JSON.stringify(path.join(__dirname, "../runtime/types.ts"))};\n`,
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
    path.join(report, "async.ts"),
    'export default async () => ({ places: ["Berlin"], rates: [1], trades: ["recent"] });',
  );
  writeFileSync(
    path.join(report, "render.tsx"),
    "export default ({ label, routes: { data: { rates }, outlet } }) => outlet ?? label + rates[0].toFixed();",
  );
  writeFileSync(
    path.join(report, "props.ts"),
    "export default ({ routes: { data: { places, rates }, outlet } }) => ({ label: places[0].toUpperCase() + rates[0].toFixed(), content: outlet });",
  );
  writeFileSync(
    path.join(trades, "render.tsx"),
    "export default ({ feed }) => feed;",
  );
  writeFileSync(
    path.join(trades, "props.ts"),
    "export default ({ routes: { data: { trades } } }) => ({ feed: trades[0].toUpperCase() });",
  );

  const panel = path.join(trades, "components/panel");
  mkdirSync(panel, { recursive: true });
  writeFileSync(
    path.join(panel, "async.ts"),
    'export default async () => "feed";',
  );
  writeFileSync(
    path.join(panel, "render.tsx"),
    "export default ({ routes: { data } }) => data.toUpperCase();",
  );

  for (const layer of ["error", "placeholder"]) {
    writeFileSync(
      path.join(report, `${layer}.tsx`),
      "export default ({ routes: { outlet } }) => outlet;",
    );
    writeFileSync(
      path.join(panel, `${layer}.tsx`),
      "export default ({ className }) => className;",
    );
  }

  const valid = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", cwd],
    { encoding: "utf8" },
  );

  assert.equal(valid.status, 0, valid.stdout + valid.stderr);

  writeFileSync(
    path.join(report, "props.ts"),
    "export default ({ async, routes: { data: { missing } } }) => ({ label: missing });",
  );
  writeFileSync(
    path.join(trades, "props.ts"),
    "export default ({ routes: { data: { missing }, outlet } }) => ({ feed: missing, content: outlet });",
  );
  writeFileSync(
    path.join(report, "render.tsx"),
    "export default ({ async }) => async;",
  );

  for (const directory of [report, panel])
    for (const layer of ["error", "placeholder"])
      writeFileSync(
        path.join(directory, `${layer}.tsx`),
        "export default ({ routes: { data } }) => data;",
      );

  const invalid = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", cwd],
    { encoding: "utf8" },
  );

  const diagnostics = invalid.stdout + invalid.stderr;

  assert.notEqual(invalid.status, 0);
  assert.match(diagnostics, /report\/props\.ts/);
  assert.match(diagnostics, /trades\/props\.ts/);
  assert.match(diagnostics, /Property 'missing' does not exist/);
  assert.match(diagnostics, /Property 'outlet' does not exist/);
  assert.match(diagnostics, /Property 'async' does not exist/);

  for (const folder of ["report", "panel"])
    for (const layer of ["error", "placeholder"])
      assert.match(
        diagnostics,
        new RegExp(
          `${folder}/${layer}\\.tsx.*Property '(data|routes)' does not exist`,
        ),
      );
};

test(
  "Report and trades infer awaited route data, reject wrong fields, and receive no async",
  verifyRoutes,
);

module.exports.verifyRoutes = verifyRoutes;

const writeAddress = (root, [file, code]) => {
  const target = path.join(root, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, code);
};

const verifyAddressTypes = (context) => {
  const root = mkdtempSync(path.join(tmpdir(), "framework-address-types-"));
  context.after(rmSync.bind(undefined, root, { force: true, recursive: true }));
  const route = "src/components/app/routes/:tenant/routes/:name";
  const child = `${route}/components/child`;

  const source =
    "export default ({ params: { tenant, name }, search: { days } }) => Promise.resolve([tenant satisfies string, name satisfies string, days satisfies string | undefined]);\n";

  const layerSource =
    "export default ({ params: { tenant, name }, search: { days } }) => ({ address: [tenant satisfies string, name satisfies string, days satisfies string | undefined].join(':') });\n";

  const files = {
    [`${child}/async/index.ts`]: source,
    [`${child}/error.tsx`]: layerSource,
    [`${child}/handlers.ts`]:
      "export const choose = ({ params: { tenant, name }, search: { days } }) => String.bind(undefined, tenant + name + (days ?? ''));\n",
    [`${child}/placeholder.tsx`]: layerSource,
    [`${child}/props.ts`]: layerSource,
    [`${child}/render.tsx`]: layerSource,
    [`${child}/state.ts`]:
      "export default ({ params: { tenant, name }, search: { days } }) => ({ [tenant + name + (days ?? '')]: {} });\n",
    [`${route}/async.ts`]: source,
    [`${route}/render.tsx`]: "export default () => null;\n",
    [`${route}/routes/:later/render.tsx`]: "export default () => null;\n",
    "runtime.d.ts": `export * from ${JSON.stringify(path.join(__dirname, "../runtime/types.ts"))};\n`,
    "src/components/app/render.tsx": "export default () => null;\n",
    "src/components/app/routes/:tenant/render.tsx":
      "export default () => null;\n",
    "tsconfig.json": JSON.stringify({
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
  };

  Object.entries(files).forEach(writeAddress.bind(undefined, root));

  const valid = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", root],
    { encoding: "utf8" },
  );

  assert.equal(valid.status, 0, valid.stderr);

  const refused =
    "export default ({ params: { name, missing, later }, search: { days } }) => Promise.resolve([name satisfies number, missing, later, days satisfies string, days.toFixed()]);\n";

  writeAddress(root, [`${route}/async.ts`, refused]);
  writeAddress(root, [`${child}/async/index.ts`, refused]);

  for (const layer of [
    "render.tsx",
    "props.ts",
    "placeholder.tsx",
    "error.tsx",
    "state.ts",
  ])
    writeAddress(root, [`${child}/${layer}`, refused]);

  writeAddress(root, [
    `${child}/handlers.ts`,
    refused.replace("export default", "export const choose ="),
  ]);

  const invalid = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", root],
    { encoding: "utf8" },
  );

  assert.equal(invalid.status, 1, invalid.stderr);
  assert.match(invalid.stderr, /Property 'missing' does not exist/);
  assert.match(invalid.stderr, /Property 'later' does not exist/);
  assert.match(invalid.stderr, /string.*number/);
  assert.match(invalid.stderr, /string \| undefined/);
  assert.match(invalid.stderr, /toFixed/);
  assert.match(invalid.stderr, /child\/async\/index.ts/);
};

module.exports.verifyAddressTypes = verifyAddressTypes;

module.exports.writeAddress = writeAddress;

test(
  "read and layer types accept ancestor parameters and optional search values, and refuse other names and types",
  verifyAddressTypes,
);

const verifyRouteHookTypes = (context) => {
  const root = mkdtempSync(path.join(tmpdir(), "framework-route-hook-types-"));
  context.after(rmSync.bind(undefined, root, { force: true, recursive: true }));
  symlinkSync(
    path.join(__dirname, "../../node_modules"),
    path.join(root, "node_modules"),
    "junction",
  );
  const component = "src/components/dialog";

  const sources = {
    [`${component}/handlers.ts`]:
      'import { close as dismiss } from "./helpers"; export const close = ({ routes: { navigate } }) => dismiss.bind(undefined, navigate); export const filter = ({ routes: { searchParams: [parameters, setParameters] } }) => setParameters.bind(undefined, { category: parameters.get("category") ?? "books" }, { replace: true });',
    [`${component}/helpers.ts`]:
      'export const close = (navigate: ReturnType<typeof import("react-router").useNavigate>) => { navigate("/catalogue", { replace: true }); navigate(-1); };',
    [`${component}/render.tsx`]: "export default () => null;",
    [`${component}/state.ts`]:
      'export const close = (navigate: ReturnType<typeof import("react-router").useNavigate>) => { navigate("/catalogue", { replace: true }); }; export default ({ routes: { navigate, location } }) => ({ open: { exit: close.bind(undefined, navigate) }, [location.pathname]: {} });',
    "runtime.d.ts": `export * from ${JSON.stringify(path.join(__dirname, "../runtime/types.ts"))};`,
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        allowImportingTsExtensions: true,
        jsx: "preserve",
        lib: ["ES2023", "DOM"],
        module: "esnext",
        moduleResolution: "bundler",
        noEmit: true,
        paths: {
          framework: ["./runtime.d.ts"],
        },
        plugins: [{ name: "framework-typescript-plugin", root: "src" }],
        strict: true,
        target: "ES2023",
        types: [],
      },
      include: ["src"],
    }),
  };

  Object.entries(sources).forEach(writeAddress.bind(undefined, root));

  const valid = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", root],
    { encoding: "utf8" },
  );

  assert.equal(valid.status, 0, valid.stdout + valid.stderr);

  writeAddress(root, [
    `${component}/handlers.ts`,
    "export const close = ({ routes: { navigate } }) => navigate(true); export const filter = ({ routes: { searchParams: [parameters, setParameters] } }) => setParameters(42); export const refuse = ({ routes: { missing, link, useNavigate, match, href } }) => missing;",
  ]);
  writeAddress(root, [
    `${component}/state.ts`,
    "export default ({ routes: { navigate, missing } }) => ({ [String(navigate({ replace: true }))]: {} });",
  ]);

  const invalid = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", root],
    { encoding: "utf8" },
  );

  assert.equal(invalid.status, 1, invalid.stdout + invalid.stderr);
  assert.match(invalid.stderr, /handlers.ts.*No overload matches/);
  assert.match(invalid.stderr, /handlers.ts.*42.*not assignable/);
  assert.match(invalid.stderr, /state.ts.*No overload matches/);

  for (const key of ["missing", "link", "useNavigate", "match", "href"])
    assert.match(
      invalid.stderr,
      new RegExp(`Property '${key}' does not exist`),
    );
};

module.exports.verifyRouteHookTypes = verifyRouteHookTypes;

test(
  "route hook types preserve navigation and search APIs and refuse invalid calls and names",
  verifyRouteHookTypes,
);

const verifyAccessTypes = (context) => {
  const root = mkdtempSync(path.join(tmpdir(), "framework-access-types-"));
  context.after(rmSync.bind(undefined, root, { force: true, recursive: true }));
  symlinkSync(
    path.join(__dirname, "../../node_modules"),
    path.join(root, "node_modules"),
    "junction",
  );
  const component = "src/components/orders";

  const sources = {
    [`${component}/acl.ts`]:
      'export default ({ acl: { role, grants: { orders }, limits: { priceChange } } }) => role === "admin" && orders.includes("read") && priceChange > 0;',
    [`${component}/async.ts`]:
      "export default async ({ acl: { allowed } }) => allowed; export const inspect = ({ acl: { allowed } }) => async () => allowed;",
    [`${component}/error.tsx`]:
      "export default ({ acl: { allowed } }) => String(allowed);",
    [`${component}/handlers.ts`]:
      "export const inspect = ({ acl: { allowed } }) => Boolean.bind(undefined, allowed);",
    [`${component}/placeholder.tsx`]:
      "export default ({ acl: { allowed } }) => String(allowed);",
    [`${component}/props.ts`]:
      "export default ({ acl: { allowed } }) => ({ label: String(allowed) });",
    [`${component}/render.tsx`]:
      "export default ({ acl: { allowed }, label }) => allowed ? label : null;",
    [`${component}/state.ts`]:
      'export default ({ acl: { allowed } }) => ({ [allowed ? "allowed" : "refused"]: {} });',
    "runtime.d.ts": `export * from ${JSON.stringify(path.join(__dirname, "../runtime/types.ts"))};`,
    "src/services/auth/index.ts":
      'export const permissions = () => async () => ({ role: "admin" as const, grants: { orders: ["read"] as const }, limits: { priceChange: 20 } });',
    "tsconfig.json": JSON.stringify({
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
  };

  Object.entries(sources).forEach(writeAddress.bind(undefined, root));

  const valid = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", root],
    { encoding: "utf8" },
  );

  assert.equal(valid.status, 0, valid.stdout + valid.stderr);
  writeAddress(root, [
    `${component}/acl.ts`,
    'export default ({ acl: { allowed, grants: { orders } } }) => allowed || orders.includes("write");',
  ]);
  writeAddress(root, [
    `${component}/render.tsx`,
    "export default ({ acl: { role, allowed } }) => role || allowed.toUpperCase();",
  ]);

  const invalid = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", root],
    { encoding: "utf8" },
  );

  assert.equal(invalid.status, 1, invalid.stdout + invalid.stderr);
  assert.match(invalid.stderr, /Property 'allowed' does not exist/);
  assert.match(invalid.stderr, /Property 'role' does not exist/);
  assert.match(
    invalid.stderr,
    /Property 'toUpperCase' does not exist on type 'boolean'/,
  );
  assert.match(invalid.stderr, /'"write"'.*not assignable/);
  writeAddress(root, [
    `${component}/acl.ts`,
    "export default ({ acl: { role } }) => role;",
  ]);

  const nonboolean = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", root],
    { encoding: "utf8" },
  );

  assert.equal(nonboolean.status, 1, nonboolean.stdout + nonboolean.stderr);
  assert.match(
    nonboolean.stderr,
    /Type 'string' is not assignable to type 'boolean'/,
  );
};

module.exports.verifyAccessTypes = verifyAccessTypes;

test(
  "ACL rules receive the snapshot and every layer receives a boolean decision",
  verifyAccessTypes,
);

const verifyValidRouteKey = async (context) => {
  const fixture = createDiagnosticFixture(
    context,
    "export default ({ routes: { navigate } }) => navigate;",
  );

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

module.exports.verifyValidRouteKey = verifyValidRouteKey;

test("navigate passes the build, check and editor", verifyValidRouteKey);
