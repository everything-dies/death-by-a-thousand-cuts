// The TypeScript plugin's transform: the annotations it inserts must leave the file valid
// TypeScript, whatever the shape of the function they annotate.
const assert = require("node:assert/strict");
const {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");
const ts = require("typescript");

const { createMapping, createTransformer } = require("./transform.cjs");

let root;
let transformer;

before(() => {
  root = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "framework-transform-")),
  );
  mkdirSync(path.join(root, "clients", "rest"), { recursive: true });
  mkdirSync(path.join(root, "services", "demo"), { recursive: true });
  writeFileSync(
    path.join(root, "clients", "rest", "index.ts"),
    "export default () => ({});\n",
  );
  writeFileSync(
    path.join(root, "services", "demo", "index.ts"),
    "export const list = () => () => Promise.resolve([]);\n",
  );
  mkdirSync(path.join(root, "components", "prepared"), { recursive: true });
  writeFileSync(
    path.join(root, "components", "prepared", "render.tsx"),
    "export default ({ label }) => <p>{label}</p>;\n",
  );
  writeFileSync(
    path.join(root, "components", "prepared", "props.ts"),
    "export default ({ className }) => ({ label: className });\n",
  );
  mkdirSync(path.join(root, "components", "plain"), { recursive: true });
  writeFileSync(
    path.join(root, "components", "plain", "render.tsx"),
    "export default ({ className }) => <p className={className} />;\n",
  );
  transformer = createTransformer(ts, { root, runtime: "framework" });
});

after(() => rmSync(root, { force: true, recursive: true }));

const transform = (relative, text) =>
  transformer.transform(path.join(root, relative), text);

const syntaxErrors = (text, fileName = "seen.ts") =>
  ts
    .transpileModule(text, { fileName, reportDiagnostics: true })
    .diagnostics.map((diagnostic) =>
      ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
    );

const checkEvents = () => {
  const directory = path.join(root, "components", "event-types");

  const state =
    "export type Events = { pick: { obsolete: number } }; export const choose = ({ event }) => event; export default () => ({ idle: { on: { pick: { actions: choose } } } });";

  const render = "export default ({ state }) => state;";

  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, "state.ts"), state);
  writeFileSync(path.join(directory, "render.tsx"), render);
  const signature = transformer.signature(path.join(directory, "render.tsx"));

  assert.doesNotMatch(
    transform("components/event-types/state.ts", state).text,
    /\.Events/,
  );
  assert.doesNotMatch(
    transform("components/event-types/render.tsx", render).text,
    /events:/,
  );

  writeFileSync(
    path.join(directory, "types.ts"),
    "export type Events = { pick: { id: string } };",
  );

  for (const [layer, source] of [
    ["state.ts", state],
    ["render.tsx", render],
    ["handlers.ts", "export const pick = ({ state }) => state;"],
  ]) {
    const seen = transform(`components/event-types/${layer}`, source).text;

    assert.match(seen, /event-types\/types"\)\.Events/);
    assert.doesNotMatch(seen, /event-types\/state"\)\.Events/);
    assert.deepEqual(syntaxErrors(seen), []);
  }

  assert.notEqual(
    transformer.signature(path.join(directory, "render.tsx")),
    signature,
  );
};

test("state and consumer annotations read Events from types.ts", checkEvents);

module.exports.checkEvents = checkEvents;

test("a service operation that takes one bare parameter gets parentheses around it", () => {
  const text =
    "export const list = injected => () => Promise.resolve(injected);\n";

  const { insertions, text: seen } = transform("services/demo/index.ts", text);
  assert.deepEqual(syntaxErrors(seen), []);
  assert.match(
    seen,
    /^export const list = \(injected: .*Injection<.*>\) => \(\) =>/,
  );
  const mapping = createMapping(insertions);
  const original = text.lastIndexOf("injected");
  assert.equal(
    seen.slice(mapping.toSeen(original)).startsWith("injected"),
    true,
  );
  assert.equal(mapping.toOriginal(mapping.toSeen(original)), original);
});

test("the async default and named exports receive injected services", () => {
  const dir = path.join(root, "components", "async-layer");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "render.tsx"), "export default () => null;\n");

  const text =
    "export default ({ services }) => services;\nexport const save = ({ services }) => services;\n";

  writeFileSync(path.join(dir, "async.ts"), text);
  const seen = transform("components/async-layer/async.ts", text).text;
  assert.match(seen, /export default \(\{ services \}: .*ReadInjection<.*>\)/);
  assert.match(
    seen,
    /export const save = \(\{ services \}: .*AsyncInjection<.*>\)/,
  );
  assert.deepEqual(syntaxErrors(seen), []);
});

test("a render beside a props.ts gets what props.ts returns; props.ts gets what the render would have", () => {
  const render = transform(
    "components/prepared/render.tsx",
    "export default ({ label }) => <p>{label}</p>;\n",
  ).text;

  const props = transform(
    "components/prepared/props.ts",
    "export default ({ className }) => ({ label: className });\n",
  ).text;

  const plain = transform(
    "components/plain/render.tsx",
    "export default ({ className }) => <p className={className} />;\n",
  ).text;

  assert.match(
    render,
    /\(\{ label \}: import\("framework"\)\.PreparedProps<typeof import\(".*\/components\/prepared\/props"\), undefined, import\("framework"\)\.RenderProps<[^>]*>> & import\("framework"\)\.Access & import\("framework"\)\.RouteProps<undefined, false>\)/,
  );
  assert.match(
    props,
    /\(\{ className \}: import\("framework"\)\.RenderProps<\{ {2}\}>\)/,
  );
  assert.match(plain, /RenderProps<\{ {2}\}>/);
  assert.deepEqual(syntaxErrors(render, "seen.tsx"), []);
});

test("named handlers get the injected values, and the render gets their returned functions", () => {
  const preparedDir = path.join(root, "components", "prepared");

  const handlerSource =
    "export const choose = ({ services, entity }) => (key: string) => [services, entity, key];\n";

  writeFileSync(path.join(preparedDir, "handlers.ts"), handlerSource);

  const handler = transform(
    "components/prepared/handlers.ts",
    handlerSource,
  ).text;

  const prepared = transform(
    "components/prepared/render.tsx",
    "export default ({ handlers }) => <Button onPress={handlers.choose} />;\n",
  ).text;

  assert.match(
    handler,
    /HandlerArgs<\{ .* \}, .*Clients<.*, .*ServiceTree<.*>/,
  );
  assert.match(
    prepared,
    /PreparedProps<.*\/components\/prepared\/props"\), typeof import\(".*\/components\/prepared\/handlers"\), import\("framework"\)\.RenderProps</,
  );
  assert.deepEqual(syntaxErrors(handler), []);

  const plainDir = path.join(root, "components", "plain");
  writeFileSync(
    path.join(plainDir, "handlers.ts"),
    "export const choose = ({ user }) => () => user;\n",
  );

  const plain = transform(
    "components/plain/render.tsx",
    "export default ({ handlers }) => <Button onPress={handlers.choose} />;\n",
  ).text;

  assert.match(
    plain,
    /RenderProps<\{ handlers: typeof import\(".*\/components\/plain\/handlers"\) \}>/,
  );
  rmSync(path.join(preparedDir, "handlers.ts"));
  rmSync(path.join(plainDir, "handlers.ts"));
});

test("a handler event type must match the attribute that receives it", () => {
  const dir = path.join(root, "components", "event-type");
  mkdirSync(dir, { recursive: true });
  const handlerFile = path.join(dir, "handlers.ts");
  const renderFile = path.join(dir, "render.tsx");
  const frameworkDir = path.join(root, "node_modules", "framework");
  mkdirSync(frameworkDir, { recursive: true });
  writeFileSync(
    path.join(frameworkDir, "index.d.ts"),
    "export type Clients<T> = unknown;\nexport type ServiceTree<T> = unknown;\nexport type HandlerArgs<F, C, S, P, A> = {};\nexport type RenderProps<F> = F extends { handlers: infer H } ? { handlers: { [K in keyof H]: H[K] extends (given: never) => infer Fn ? Fn : never } } : {};\n",
  );

  const renderSource =
    "declare namespace JSX { interface Element {} }\ndeclare function Button(props: { onPress: (value: string) => unknown }): JSX.Element;\nexport default ({ handlers }) => <Button onPress={handlers.choose} />;\n";

  writeFileSync(renderFile, renderSource);

  const check = (eventType) => {
    const handlerSource =
      "export const choose = ({}) => (value: " + eventType + ") => value;\n";

    writeFileSync(
      handlerFile,
      transform("components/event-type/handlers.ts", handlerSource).text,
    );
    writeFileSync(
      renderFile,
      transform("components/event-type/render.tsx", renderSource).text,
    );

    const program = ts.createProgram([handlerFile, renderFile], {
      jsx: ts.JsxEmit.Preserve,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Node10,
      noEmit: true,
      strict: true,
      target: ts.ScriptTarget.ES2020,
      types: [],
    });

    return ts
      .getPreEmitDiagnostics(program)
      .map((diagnostic) =>
        ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
      );
  };

  assert.ok(
    check("number").some((message) =>
      message.includes("not assignable to type"),
    ),
  );
  assert.deepEqual(check("string"), []);
});

test("an i18n.ts keeps its source without a const assertion", () => {
  const dir = path.join(root, "components", "plain");
  const file = path.join(dir, "i18n.ts");

  const text =
    "export default {\n  title: 'Products',\n  found: '{count, plural, one {# product} other {# products}}',\n}\n";

  writeFileSync(file, text);
  const { insertions, text: seen } = transformer.transform(file, text);
  assert.equal(
    seen,
    "export default {\n  title: 'Products',\n  found: '{count, plural, one {# product} other {# products}}',\n}\n",
  );
  assert.equal(insertions.length, 0);
  // Already read one way: left alone.
  const typed = "export default { title: 'Products' } as const\n";
  assert.equal(transformer.transform(file, typed).text, typed);
  rmSync(file);
});

test("a folder's messages reach its render, placeholder and error types", () => {
  const dir = path.join(root, "components", "plain");
  writeFileSync(
    path.join(dir, "i18n.ts"),
    "export default { title: 'Products' }\n",
  );
  writeFileSync(
    path.join(dir, "placeholder.tsx"),
    "export default ({ i18n }) => <p>{i18n.title}</p>;\n",
  );

  const render = transformer.transform(
    path.join(dir, "render.tsx"),
    "export default ({ className }) => <p className={className} />;\n",
  ).text;

  assert.match(
    render,
    /RenderProps<\{ i18n: typeof import\(".*components\/plain\/i18n"\); path: "components\/plain" \}>/,
  );

  const placeholder = transformer.transform(
    path.join(dir, "placeholder.tsx"),
    "export default ({ i18n }) => <p>{i18n.title}</p>;\n",
  ).text;

  assert.match(
    placeholder,
    /PlaceholderProps<typeof import\(".*components\/plain\/i18n"\), unknown, "components\/plain">/,
  );
  rmSync(path.join(dir, "i18n.ts"));
  rmSync(path.join(dir, "placeholder.tsx"));
});

module.exports = { root, syntaxErrors, transform, transformer };

test("slice reducers keep their explicit curried types", () => {
  const directory = path.join(root, "store/slices/counter");

  const text =
    "export const add = () => (current: number) => (next: number) => current + next;\n";

  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, "index.ts"), "export default () => 0;\n");
  writeFileSync(path.join(directory, "reducers.ts"), text);
  const result = transform("store/slices/counter/reducers.ts", text);

  assert.match(result.text, /\(current: number\) => \(next: number\)/);
  assert.match(result.text, /satisfies .*current: ReturnType/);
  assert.deepEqual(syntaxErrors(result.text), []);
});

const checkExports = () => {
  const refused = [
    "export default function read({ services }) { return services; }",
    "const read = ({ services }) => services; export default read;",
    "const read = ({ services }) => services; export { read as default };",
    "export default (({ services }) => services);",
    "export function read({ services }) { return services; }",
    "export async function read({ services }) { return services; }",
    "export let read = ({ services }) => services;",
    "export var read = ({ services }) => services;",
    "const read = ({ services }) => services; export { read };",
  ];

  for (const source of refused)
    assert.deepEqual(
      transform("components/plain/handlers.ts", source).insertions,
      [],
      source,
    );
};

test(
  "only default arrows and named constants receive injected annotations",
  checkExports,
);

module.exports.checkExports = checkExports;

const verifyRoutes = () => {
  const report = path.join(root, "components/host/routes/report");
  const child = path.join(report, "components/trades");
  const nested = path.join(report, "routes/detail");
  const grandchild = path.join(child, "components/leaf");

  for (const directory of [report, child, nested, grandchild]) {
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      path.join(directory, "render.tsx"),
      "export default () => null;",
    );
  }

  writeFileSync(
    path.join(report, "async.ts"),
    "export default async () => ({ trades: [] });",
  );
  writeFileSync(
    path.join(nested, "async.ts"),
    "export const save = () => undefined;",
  );

  for (const layer of [
    "error",
    "handlers",
    "placeholder",
    "props",
    "render",
    "state",
  ]) {
    const source =
      layer === "handlers"
        ? "export const choose = ({ routes }) => () => routes.data;"
        : "export default ({ routes }) => routes.data;";

    const seen = transformer.transform(
      path.join(child, `${layer}.tsx`),
      source,
    ).text;

    assert.ok(seen.includes(`${report}/async`), layer);
    assert.ok(!seen.includes("async:"), layer);
  }

  writeFileSync(
    path.join(child, "async.ts"),
    'export default () => ({ feed: "panel" });',
  );

  const own = transformer.transform(
    path.join(child, "render.tsx"),
    "export default ({ routes }) => routes.data;",
  ).text;

  const descendant = transformer.transform(
    path.join(grandchild, "render.tsx"),
    "export default ({ routes }) => routes.data;",
  ).text;

  assert.ok(own.includes(`${child}/async`));
  assert.ok(descendant.includes(`${report}/async`));
  assert.ok(!descendant.includes(`${child}/async`));

  const inherited = transformer.transform(
    path.join(nested, "props.ts"),
    "export default ({ routes }) => routes.data;",
  ).text;

  assert.ok(inherited.includes(`${report}/async`));
  writeFileSync(
    path.join(nested, "async.ts"),
    "export default () => ({ detail: true });",
  );

  const nearest = transformer.transform(
    path.join(nested, "props.ts"),
    "export default ({ routes }) => routes.data;",
  ).text;

  const outside = transform(
    "components/plain/render.tsx",
    "export default ({ className }) => className;",
  ).text;

  assert.ok(nearest.includes(`${nested}/async`));
  assert.ok(!nearest.includes(`${report}/async`));
  assert.ok(!outside.includes("route:"));
};

test(
  "all component layers use the nearest default route read, skipping named-only reads",
  verifyRoutes,
);

module.exports.verifyRoutes = verifyRoutes;

const verifyShortcuts = () => {
  const source =
    'export default ({ handlers, label }) => ({ "]": { label, run: handlers.next } });';

  const seen = transform("components/prepared/shortcuts.ts", source).text;
  assert.deepEqual(syntaxErrors(seen), []);
  assert.match(seen, /PreparedProps</);
  assert.match(seen, /\)\s*: import\("framework"\)\.Shortcuts/);

  const empty = transform(
    "components/prepared/shortcuts.ts",
    'export default () => ({ "/": { focus: "input", label: "Search" } });',
  ).text;

  assert.deepEqual(syntaxErrors(empty), []);
  assert.match(empty, /\)\s*: import\("framework"\)\.Shortcuts/);
};

test(
  "shortcuts receive prepared values and check their return, including parameterless declarations",
  verifyShortcuts,
);

module.exports.verifyShortcuts = verifyShortcuts;
