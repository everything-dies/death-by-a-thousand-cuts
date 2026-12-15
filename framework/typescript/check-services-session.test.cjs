const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { writeFileSync } = require("node:fs");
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

const verifyNestedServiceTypes = (context) => {
  for (const parent of [false, true]) {
    const fixture = createDiagnosticFixture(
      context,
      "export default async ({ services: { billing: { invoices: { list } } } }) => list();",
      "components/probe/async.ts",
    );

    writeDiagnosticFile(fixture.root, [
      "services/billing/invoices/index.ts",
      "export const list = () => () => Promise.resolve([1]);",
    ]);
    writeDiagnosticFile(fixture.root, [
      "services/report/index.ts",
      "export const read = ({ services: { billing: { invoices: { list } } } }) => () => list();",
    ]);
    writeDiagnosticFile(fixture.root, [
      "components/probe/props.ts",
      `import type { ServiceTree } from "framework";
export const checked: "missing" extends keyof ServiceTree<["billing.invoices", typeof import("../../services/billing/invoices/index")]>["billing"] ? false : true = true;
export default () => ({});`,
    ]);

    if (parent)
      writeDiagnosticFile(fixture.root, [
        "services/billing/index.ts",
        "export const total = () => () => 3;",
      ]);
    const editor = createDiagnosticEditor(context, fixture);

    assert.equal(editor.getSemanticDiagnostics(fixture.file).length, 0);
    assert.equal(
      editor.getSemanticDiagnostics(
        path.join(fixture.root, "services/report/index.ts"),
      ).length,
      0,
    );

    const valid = spawnSync(
      process.execPath,
      [path.join(__dirname, "check.cjs"), "-p", fixture.directory],
      { encoding: "utf8" },
    );

    assert.equal(valid.status, 0, valid.stderr);

    const missing = path.join(fixture.root, "components/probe/async.ts");

    const invalid =
      "export default async ({ services: { billing: { missing } } }) => missing();";

    writeFileSync(missing, invalid);

    const rejected = createDiagnosticEditor(context, {
      ...fixture,
      code: invalid,
    });

    const shown = rejected.getSemanticDiagnostics(missing);
    assert.equal(shown.length, 1);
    assert.match(
      typescript.flattenDiagnosticMessageText(shown[0].messageText, "\n"),
      /Property 'missing' does not exist/,
    );

    const checked = spawnSync(
      process.execPath,
      [path.join(__dirname, "check.cjs"), "-p", fixture.directory],
      { encoding: "utf8" },
    );

    assert.equal(checked.status, 1);
    assert.match(checked.stderr, /Property 'missing' does not exist/);
  }
};

test(
  "the editor and check share nested service paths and reject missing children",
  verifyNestedServiceTypes,
);

module.exports.verifyNestedServiceTypes = verifyNestedServiceTypes;

const verifyScopedServiceDiagnostics = async (context) => {
  for (const [code, token, relative = "components/sibling/async.ts"] of [
    [
      "export default async ({ services: { rates: { weekly } } }) => weekly();",
      "rates",
    ],
    ["export default async (input) => input.services.rates.weekly();", "rates"],
    [
      "export default async ({ services: available }) => { const alias = available; return alias.rates.weekly(); };",
      "rates",
    ],
    [
      "export default async ({ services: { billing: { invoices: { list } } } }) => list();",
      "invoices",
    ],
    [
      "export default async (input: { services: { rates: { weekly(): Promise<number> } } }) => input.services.rates.weekly();",
      "rates",
    ],
    [
      "export default async (input) => input.services['rates'].weekly();",
      "'rates'",
    ],
    [
      'export default async ({ services: { "rates": { weekly } } }) => weekly();',
      '"rates"',
    ],
    [
      "export const read = ({ services: { rates: { weekly } } }) => () => weekly();",
      "rates",
      "components/sibling/services/consumer/index.ts",
    ],
  ])
    await context.test(
      code,
      verifyScopedServiceRead.bind(undefined, code, token, relative),
    );
};

const verifyScopedServiceRead = async (code, token, relative, context) => {
  const fixture = createDiagnosticFixture(context, code, relative);
  writeDiagnosticFile(fixture.root, [
    "components/sibling/render.tsx",
    "export default () => null;",
  ]);
  writeDiagnosticFile(fixture.root, [
    "components/report/render.tsx",
    "export default () => null;",
  ]);
  writeDiagnosticFile(fixture.root, [
    "components/report/services/rates/index.ts",
    "export const weekly = () => () => Promise.resolve(7);",
  ]);
  writeDiagnosticFile(fixture.root, [
    "services/billing/index.ts",
    "export const total = () => () => 1;",
  ]);
  writeDiagnosticFile(fixture.root, [
    "components/report/services/billing/invoices/index.ts",
    "export const list = () => () => Promise.resolve([]);",
  ]);

  writeDiagnosticFile(fixture.root, [
    "services/rate/index.ts",
    "export const weekly = () => () => Promise.resolve(7);",
  ]);

  const source = typescript.createSourceFile(
    fixture.file,
    code,
    typescript.ScriptTarget.Latest,
    true,
  );

  const [issue] = diagnostics.collect(source, fixture.root);
  assert.ok(issue);
  assert.equal(issue.rule, "framework/service-scope");
  assert.equal(issue.start, code.lastIndexOf(token));
  const editor = createDiagnosticEditor(context, fixture);

  const shown = editor
    .getSemanticDiagnostics(fixture.file)
    .filter(isFrameworkDiagnostic);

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
    checked.stderr.includes("[framework/service-scope]"),
    checked.stderr,
  );
  assert.ok(
    require("node:util")
      .stripVTControlCharacters(checked.stderr)
      .includes(`${path.basename(fixture.file)}:${issue.line}:${issue.column}`),
  );
  await assert.rejects(
    buildDiagnosticFixture(fixture),
    matchesDiagnostic.bind(undefined, issue),
  );
};

const verifyScopedServiceTypes = (context) => {
  const code =
    "export default async ({ services }) => { const visible: 'rates' extends keyof typeof services ? true : false = true; return services.rates.weekly(visible); };";

  const fixture = createDiagnosticFixture(
    context,
    code,
    "components/report/async.ts",
  );

  for (const [relative, source] of [
    ["components/report/render.tsx", "export default () => null;"],
    [
      "components/report/components/child/render.tsx",
      "export default () => null;",
    ],
    ["components/report/components/child/async.ts", code],
    ["components/sibling/render.tsx", "export default () => null;"],
    [
      "components/sibling/async.ts",
      "export default async ({ services }) => { const hidden: 'rates' extends keyof typeof services ? false : true = true; return hidden; };",
    ],
    [
      "components/report/services/rates/index.ts",
      "export const weekly = ({ services: { remote: { read } } }) => (value: boolean) => read(value);",
    ],
    [
      "services/remote/index.ts",
      "export const read = () => (value: boolean) => Promise.resolve(value ? 7 : 0);",
    ],
  ])
    writeDiagnosticFile(fixture.root, [relative, source]);
  const editor = createDiagnosticEditor(context, fixture);

  for (const relative of [
    "components/report/async.ts",
    "components/report/components/child/async.ts",
    "components/sibling/async.ts",
    "components/report/services/rates/index.ts",
  ]) {
    const shown = editor.getSemanticDiagnostics(
      path.join(fixture.root, relative),
    );

    assert.equal(
      shown.length,
      0,
      shown.map(describeServiceTypeDiagnostic).join("\n"),
    );
  }

  const checked = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", fixture.directory],
    { encoding: "utf8" },
  );

  assert.equal(checked.status, 0, checked.stderr);
};

const describeServiceTypeDiagnostic = (diagnostic) =>
  typescript.flattenDiagnosticMessageText(diagnostic.messageText, "\n");

module.exports.describeServiceTypeDiagnostic = describeServiceTypeDiagnostic;

const verifyScopedServiceClashes = async (context) => {
  const code = "export const weekly = () => () => Promise.resolve(7);";

  const fixture = createDiagnosticFixture(
    context,
    code,
    "components/report/services/rates/index.ts",
  );

  writeDiagnosticFile(fixture.root, [
    "components/report/render.tsx",
    "export default () => null;",
  ]);
  writeDiagnosticFile(fixture.root, ["services/rates/index.ts", code]);

  const [issue] = diagnostics.collect(
    typescript.createSourceFile(
      fixture.file,
      code,
      typescript.ScriptTarget.Latest,
      true,
    ),
    fixture.root,
  );

  assert.ok(issue);
  assert.equal(issue.rule, "framework/service-conflict");
  assert.ok(
    issue.explanation.includes(path.join(fixture.root, "services/rates")),
  );
  assert.ok(
    issue.explanation.includes(
      path.join(fixture.root, "components/report/services/rates"),
    ),
  );
  const editor = createDiagnosticEditor(context, fixture);

  const shown = editor
    .getSemanticDiagnostics(fixture.file)
    .filter(isFrameworkDiagnostic);

  assert.equal(shown.length, 1);
  assert.equal(shown[0].messageText, diagnostics.describe(issue));
  assert.equal(shown[0].start, issue.start);

  const checked = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", fixture.directory],
    { encoding: "utf8" },
  );

  assert.equal(checked.status, 1, checked.stderr);
  assert.ok(
    checked.stderr.includes("[framework/service-conflict]"),
    checked.stderr,
  );
  await assert.rejects(
    buildDiagnosticFixture(fixture),
    matchesDiagnostic.bind(undefined, issue),
  );
};

module.exports.verifyScopedServiceDiagnostics = verifyScopedServiceDiagnostics;

module.exports.verifyScopedServiceRead = verifyScopedServiceRead;

module.exports.verifyScopedServiceTypes = verifyScopedServiceTypes;

module.exports.verifyScopedServiceClashes = verifyScopedServiceClashes;

test(
  "build, check and editor reject a sibling's local service at the same key",
  verifyScopedServiceDiagnostics,
);

test(
  "local service types reach their owner and descendants and read global services",
  verifyScopedServiceTypes,
);

test(
  "visible local and global service names conflict in build, check and editor",
  verifyScopedServiceClashes,
);

const SESSION_REDUCERS = [
  {
    code: "export const replace = () => (_current: string) => (next: number) => next;",
    error: "current",
    name: "session reducer refuses a wrong explicit current type",
    value: "export default () => 6;",
  },
  {
    code: "export const overwrite = () => (_current: number) => (next: string) => next;",
    error: "string",
    name: "session reducer refuses a string result for a numeric leaf",
    value: "export default () => 6;",
  },
  {
    code: "export const add = () => current => (next: number) => current + next;",
    current: "number",
    name: "session reducer gives a numeric leaf its current type",
    value: "export default () => 6;",
  },
  {
    code: "export const convert = () => current => (next: string) => current + Number(next);",
    current: "number",
    name: "session reducer converts a string payload to a number",
    payload: "string",
    value: "export default () => 6;",
  },
  {
    code: "export const replace = () => current => (next: number | null) => current === null ? next : current + (next ?? 0);",
    current: "number | null",
    name: "session reducer preserves a nullable leaf",
    value: "export default (): number | null => null;",
  },
  {
    code: "export const replace = () => current => (next: 'dark' | 'light') => current === next ? current : next;",
    current: '"dark" | "light"',
    name: "session reducer preserves an option list union",
    options: "export default ['dark', 'light'] as const;",
    value: "export default () => 'dark';",
  },
  {
    code: "export const replace = () => (_current: 'dark' | 'light') => (next: string): string => next;",
    error: "string",
    name: "session reducer refuses a result outside its option list",
    options: "export default ['dark', 'light'] as const;",
    value: "export default () => 'dark';",
  },
  {
    code: "export const add = () => ({ count, label }) => (next: number) => ({ count: count + next, label });",
    name: "session reducer updates an object from current",
    value: "export default () => ({ count: 6, label: 'remaining' });",
  },
  {
    code: "export const replace = () => (_current: { count: number; label: string }) => (next: string) => ({ count: next, label: 'remaining' });",
    error: "count",
    name: "session reducer refuses a wrong object field type",
    value: "export default () => ({ count: 6, label: 'remaining' });",
  },
  {
    code: "export const replace = () => current => (next: number) => ({ ...current, count: current.count + next, selection: 'dark' as const });",
    group: true,
    name: "session reducer checks each child type in a group",
  },
];

const verifySessionReducer = async (entry, context) => {
  const relative = "store/slices/remaining/reducers.ts";
  const fixture = createDiagnosticFixture(context, entry.code, relative);

  for (const file of entry.group
    ? [
        ["store/slices/remaining/count/index.ts", "export default () => 6;"],
        [
          "store/slices/remaining/selection/index.ts",
          "export default () => 'dark';",
        ],
        [
          "store/slices/remaining/selection/options.ts",
          "export default ['dark', 'light'] as const;",
        ],
        [
          "store/slices/remaining/count/reducers/index.ts",
          "export const add = () => current => (next: number) => current + next;",
        ],
        [
          "store/slices/remaining/selection/reducers.ts",
          "export const replace = () => (_current: 'dark' | 'light') => (next: number) => next;",
        ],
      ]
    : [["store/slices/remaining/index.ts", entry.value]])
    writeDiagnosticFile(fixture.root, file);

  if (entry.options)
    writeDiagnosticFile(fixture.root, [
      "store/slices/remaining/options.ts",
      entry.options,
    ]);

  const { declareState } = await import("#framework/plugin/store.ts");
  const { treeOf } = await import("#framework/plugin/session.ts");
  writeDiagnosticFile(fixture.root, [
    "state.d.ts",
    declareState(treeOf(fixture.root)),
  ]);

  if (entry.payload)
    writeDiagnosticFile(fixture.root, [
      "consumer.ts",
      "import type { MarkerState } from './state'; export const convert = (session: MarkerState) => session.remaining.convert('7'); export const display = (session: MarkerState) => session.remaining.toFixed();",
    ]);

  const editor = createDiagnosticEditor(context, fixture);
  const shown = editor.getSemanticDiagnostics(fixture.file);

  if (entry.current) {
    const information = editor.getQuickInfoAtPosition(
      fixture.file,
      entry.code.indexOf("current"),
    );

    assert.equal(
      typescript.displayPartsToString(information.displayParts),
      `(parameter) current: ${entry.current}`,
    );
  }

  if (entry.error) {
    assert.equal(
      shown.length,
      1,
      shown.map(describeServiceTypeDiagnostic).join("\n"),
    );
    assert.match(
      describeServiceTypeDiagnostic(shown[0]),
      new RegExp(entry.error),
    );
    assert.equal(shown[0].file.fileName, fixture.file);
    assert.ok(shown[0].start <= entry.code.length);
  } else {
    assert.equal(
      shown.length,
      0,
      shown.map(describeServiceTypeDiagnostic).join("\n"),
    );

    if (entry.group) {
      const child = path.join(
        fixture.root,
        "store/slices/remaining/selection/reducers.ts",
      );

      const rejected = editor.getSemanticDiagnostics(child);
      assert.equal(
        rejected.length,
        1,
        rejected.map(describeServiceTypeDiagnostic).join("\n"),
      );
      assert.match(describeServiceTypeDiagnostic(rejected[0]), /number/);
      assert.equal(
        editor.getSemanticDiagnostics(
          path.join(
            fixture.root,
            "store/slices/remaining/count/reducers/index.ts",
          ),
        ).length,
        0,
      );
    }
  }

  const checked = spawnSync(
    process.execPath,
    [path.join(__dirname, "check.cjs"), "-p", fixture.directory],
    { encoding: "utf8" },
  );

  assert.equal(
    checked.status,
    entry.error || entry.group ? 1 : 0,
    checked.stderr,
  );

  if (entry.error || entry.group) {
    assert.match(checked.stderr, /reducers(?:\/index)?\.ts/);
    assert.match(checked.stderr, /TS(?:2322|1360)/);
  }
};

module.exports.SESSION_REDUCERS = SESSION_REDUCERS;

module.exports.verifySessionReducer = verifySessionReducer;

for (const entry of SESSION_REDUCERS)
  test(entry.name, verifySessionReducer.bind(undefined, entry));
