import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";
import typescript from "typescript";

import folders from "#framework/shared/folders.cjs";
import { scanRoutes } from "#framework/shared/routes.ts";
import transformers from "#framework/typescript/transform.cjs";

import { compileRender, put, rootOf } from "./fixture.ts";
import framework, { declarationOf, resolveOptions } from "./index.ts";
import { planRoute } from "./routes.ts";

export const ignore = () => undefined;

export const fail = (): never => {
  throw new Error("Fixture transform failed");
};

export const hooks = {
  addWatchFile: ignore,
  environment: { config: { mode: "development" } },
  error: fail,
};

export const inertFiles = {
  async: "export type Metadata = string;",
  error: "export type Metadata = string;",
  handlers: "export type Metadata = string;",
  i18n: "export type Metadata = string;",
  placeholder: "export type Metadata = string;",
  props: "export type Metadata = string;",
  state: "export type Metadata = string;",
  style: "export type Metadata = string;",
};

export const compileLayer = (
  fixture: ReturnType<typeof prepare>,
  layer: string,
) => {
  const { directory, plugin, transformer } = fixture;
  const file = folders.findLayer(directory, layer);
  assert.ok(file);
  const source = readFileSync(file, "utf8");

  return {
    code: plugin.transform.call(hooks, source, file)?.code,
    types: transformer.transform(file, source).text,
  };
};

export const compile = (
  fixture: ReturnType<typeof prepare>,
  layers: string[],
) => ({
  folder: compileRender(fixture.plugin, fixture.directory, hooks),
  layers: layers.map(compileLayer.bind(undefined, fixture)),
});

export const verifyInert = (
  layer: string,
  declaration: string,
  form: string,
  context: TestContext,
) => {
  const fixture = prepare(context, "inert");
  put(fixture.root, [
    "components/inert/render.tsx",
    "export default ({ className }) => className;",
  ]);

  const layers = [
    "render",
    ...["placeholder", "error"].filter(isOtherLayer.bind(undefined, layer)),
  ];

  if (layer !== "props") {
    put(fixture.root, [
      "components/inert/props.ts",
      "export default ({ className }) => ({ className });",
    ]);
    layers.push("props");
  }

  for (const companion of ["placeholder", "error"].filter(
    isOtherLayer.bind(undefined, layer),
  ))
    put(fixture.root, [
      `components/inert/${companion}.tsx`,
      "export default ({ className }) => className;",
    ]);
  const absent = compile(fixture, layers);
  put(fixture.root, [`components/inert/${form}`, declaration]);
  assert.deepEqual(compile(fixture, layers), absent, layer);
};

export const isOtherLayer = (layer: string, candidate: string) =>
  layer !== candidate;

export const verifyInertFiles = async (context: TestContext) => {
  for (const [layer, declaration] of Object.entries(inertFiles))
    for (const form of [`${layer}.ts`, `${layer}/index.ts`])
      await context.test(
        form,
        verifyInert.bind(undefined, layer, declaration, form),
      );
};

export const prepare = (context: TestContext, name: string) => {
  const root = rootOf(context, {
    [`components/${name}/render.tsx`]: "export default () => null;",
  });

  const directory = path.join(root, "components", name);
  const plugin = framework({ cwd: root, root, runtime: "runtime.ts" });

  const transformer = transformers.createTransformer(typescript, {
    root,
    runtime: "framework",
  });

  return { directory, plugin, root, transformer };
};

await test("inert layers compile exactly as absent layers", verifyInertFiles);

export const verifyState = (context: TestContext) => {
  for (const form of ["state.ts", "state/index.ts"]) {
    const { directory, plugin, root, transformer } = prepare(context, "state");
    const render = path.join(directory, "render.tsx");
    const source = "export default ({ state }) => state;";

    assert.doesNotMatch(
      plugin.transform.call(hooks, source, render)?.code ?? "",
      /useStatechart/,
    );

    put(root, [
      "components/state/types.ts",
      "export type Events = { open: {} };",
    ]);

    for (const declaration of [
      "export type Metadata = string;",
      "export default () => ({ idle: {} });",
      "export type Metadata = string;",
    ]) {
      const signature = transformer.signature(render);
      put(root, [`components/state/${form}`, declaration]);
      const active = declaration.includes("export default");
      const output = plugin.transform.call(hooks, source, render)?.code ?? "";
      const typed = transformer.transform(render, source).text;

      assert.equal(output.includes("useStatechart"), active, form);
      assert.equal(typed.includes("state: typeof import"), active, form);
      assert.notEqual(transformer.signature(render), signature);
      assert.equal(
        (
          plugin.transform.call(hooks, declaration, path.join(directory, form))
            ?.code ?? declaration
        ).includes("useFrameworkStatechart"),
        active,
      );
    }

    put(root, [`components/state/${form}`, "export default 42;"]);
    assert.ok(
      folders.problems(root).some(isDefaultProblem),
      "a malformed declaration keeps its source diagnostic",
    );
  }
};

export const isDefaultProblem = ({ message }: { message: string }) =>
  message.includes("write `export default (...) => …`");

await test(
  "state activation follows the default chart, in either authoring form",
  verifyState,
);

export const verifyProps = (context: TestContext) => {
  for (const form of ["props.ts", "props/index.ts"]) {
    const { directory, plugin, root, transformer } = prepare(context, "props");
    const render = path.join(directory, "render.tsx");
    const source = "export default ({ locale, intl }) => locale + intl.locale;";
    put(root, ["components/props/render.tsx", source]);

    for (const declaration of [
      "export type Props = { label: string };",
      "export const examples = { plain: { label: 'hello' } };",
      "export default () => ({ label: 'hello' });",
      "export type Props = { label: string };",
      "export default 42;",
    ]) {
      const signature = transformer.signature(render);
      put(root, [`components/props/${form}`, declaration]);
      const active = declaration.includes("export default ()");
      const output = plugin.transform.call(hooks, source, render)?.code ?? "";
      const typed = transformer.transform(render, source).text;

      // The render names `locale` and `intl`: it gets them whether or not props.ts shapes its
      // inputs, as its types (`PreparedProps`) say.
      assert.ok(output.includes("useIntl"), form);
      assert.equal(output.includes("propsFile_"), active, form);
      assert.equal(typed.includes("PreparedProps<"), active, form);
      assert.notEqual(transformer.signature(render), signature);
      assert.equal(
        plugin.transform.call(hooks, declaration, path.join(directory, form)),
        null,
        "types and examples remain authored modules",
      );
    }

    assert.ok(folders.problems(root).some(isDefaultProblem));
  }
};

await test(
  "a render keeps the language inputs it names, beside an inert or an active props.ts",
  verifyProps,
);

export const verifyEager = (context: TestContext) => {
  const { directory, plugin } = prepare(context, "plain");
  const output = compileRender(plugin, directory, hooks);

  assert.ok(output);
  assert.match(output, /export default FrameworkRender;/);
  assert.doesNotMatch(output, /createElement|useIntl|useStatechart/);

  const identified = plugin.transform.call(
    hooks,
    "export default () => null;",
    path.join(directory, "render.tsx"),
  );

  assert.match(
    identified?.code ?? "",
    /memo_\(Framework_components_plain_render_\)/,
  );
  assert.doesNotMatch(
    identified?.code ?? "",
    /incomingProps|useIntl|useStatechart|createHandlers/,
  );
};

await test(
  "a plain eager entry forwards the render's existing identity",
  verifyEager,
);

export const ignoreResolution = () => Promise.resolve(null);

export const verifyExports = async (context: TestContext) => {
  const { directory, plugin, root } = prepare(context, "plain");

  const source =
    "export const Folder = 'consumer'; export const folder = 1; export const WithBoundaries = 2; export const FrameworkRender = 3; export default () => null;";

  put(root, ["components/plain/render.tsx", source]);
  put(root, [
    "components/plain/async.ts",
    "export default () => Promise.resolve('ready');",
  ]);

  const resolved = await plugin.resolveId.call(
    { resolve: ignoreResolution },
    "./components/plain",
    path.join(root, "main.ts"),
  );

  const code = compileRender(plugin, directory) ?? "";

  assert.equal(resolved, path.join(directory, "render.tsx"));
  assert.match(
    declarationOf(
      resolveOptions({ cwd: root, root, runtime: "runtime.ts" }),
      directory,
    ),
    /export \* from '\.\/render'/,
  );
  assert.match(code, /export const Folder = 'consumer'/);
  assert.match(code, /export const folder = 1/);
  assert.match(code, /export const WithBoundaries = 2/);
  assert.match(code, /export function Folder_\(props\)/);
  assert.match(code, /const FrameworkRender_ = memo_/);
  assert.match(code, /fallback: null/);
  assert.doesNotMatch(code, /queryRender|loadRender|resolveFolder|lazy\(/);
};

await test(
  "folder imports resolve to render files and preserve exports beside collision-free boundaries",
  verifyExports,
);

export const verifyWatches = (context: TestContext) => {
  const { directory, plugin, root } = prepare(context, "watched");
  put(root, [
    "components/watched/async.ts",
    "export const save = () => () => Promise.resolve();",
  ]);

  for (const [layer, source] of [
    [
      "state",
      "export default ({ async: { save } }) => ({ idle: { invoke: { src: save } } });",
    ],
    [
      "handlers",
      "export const choose = ({ async: { save } }) => () => save();",
    ],
  ]) {
    const watch = context.mock.fn(ignore);
    const file = path.join(directory, `${layer}.ts`);
    put(root, [`components/watched/${layer}.ts`, source ?? ""]);
    plugin.transform.call(
      { ...hooks, addWatchFile: watch },
      source ?? "",
      file,
    );
    assert.deepEqual(watch.mock.calls[0]?.arguments, [
      path.join(directory, "async.ts"),
    ]);
  }
};

await test(
  "state and handler transforms watch the async file they inspect",
  verifyWatches,
);

export const verifyHandlers = (context: TestContext) => {
  for (const form of ["handlers.ts", "handlers/index.ts"]) {
    const { directory, plugin, root, transformer } = prepare(
      context,
      "handlers",
    );

    const render = path.join(directory, "render.tsx");

    for (const declaration of [
      "export type Click = () => void;",
      "export declare const choose: () => void;",
      "export const choose = () => () => 'chosen';",
      "export type Click = () => void;",
    ]) {
      put(root, [`components/handlers/${form}`, declaration]);
      const active = declaration.includes("export const");

      const output = plugin.transform.call(
        hooks,
        declaration,
        path.join(directory, form),
      );

      assert.equal(output?.code.includes("createHandlers") ?? false, active);
      assert.deepEqual(folders.problems(root), [], declaration);
      assert.equal(
        (
          plugin.transform.call(hooks, "export default () => null;", render)
            ?.code ?? ""
        ).includes("createHandlers"),
        active,
      );
    }

    const source =
      "export default ({ handlers }) => Object.keys(handlers).length;";

    put(root, ["components/handlers/render.tsx", source]);
    assert.match(transformer.transform(render, source).text, /handlers: \{\}/);
    const output = plugin.transform.call(hooks, source, render)?.code ?? "";

    assert.doesNotMatch(output, /createHandlers/);
    assert.match(output, /const handlers_ = \{\}/);
    put(root, [`components/handlers/${form}`, "export const choose = 42;"]);
    assert.ok(folders.problems(root).some(isHandlerProblem));
  }
};

export const isHandlerProblem = ({ message }: { message: string }) =>
  message.includes("handler choose is not a function");

await test(
  "inert handlers skip factories and preserve an explicit empty handlers read",
  verifyHandlers,
);

export const verifyFallbacks = (context: TestContext) => {
  for (const layer of ["placeholder", "error"]) {
    for (const form of [`${layer}.tsx`, `${layer}/index.tsx`]) {
      const { directory, plugin, root } = prepare(context, "fallback");
      put(root, [
        `components/fallback/${form}`,
        "export type Props = { label: string };",
      ]);
      assert.doesNotMatch(
        compileRender(plugin, directory, hooks) ?? "",
        /Suspense|ErrorBoundary|Fallback|Placeholder/,
      );
      const source = "export default () => <p>Static</p>;";
      put(root, [`components/fallback/${form}`, source]);

      const output =
        plugin.transform.call(hooks, source, path.join(directory, form))
          ?.code ?? "";

      assert.doesNotMatch(output, /incomingProps|className_|useIntl|translate/);
      put(root, [`components/fallback/${form}`, "export default 42;"]);
      assert.ok(folders.problems(root).some(isDefaultProblem));
    }
  }
};

await test("a static fallback adds no unused input bindings", verifyFallbacks);

export const verifyKeys = (context: TestContext) => {
  for (const [binding, expected] of [
    ["['locale']: language", ["locale"]],
    ['["intl"]: formatter', ["intl"]],
    ["[`locale`]: language", ["locale"]],
    // An unknown key names nothing: the folder's files decide, and this folder has no i18n file.
    ["[key]: value", []],
    ["...rest", []],
    ["locale: language", ["locale"]],
  ] as const) {
    const { directory, root } = prepare(context, "keys");
    put(root, [
      "components/keys/render.tsx",
      `export default ({ ${binding} }) => null;`,
    ]);
    assert.deepEqual(folders.readsOf(root, directory).all, expected, binding);
  }

  for (const binding of ["[key]: value", "...rest"]) {
    const { directory, root } = prepare(context, "provided");
    put(root, [
      "components/provided/render.tsx",
      `export default ({ ${binding} }) => null;`,
    ]);
    put(root, [
      "components/provided/i18n.ts",
      'export default { title: "Title" };',
    ]);
    assert.deepEqual(
      folders.readsOf(root, directory).all,
      ["intl", "locale", "i18n"],
      binding,
    );
  }
};

await test(
  "literal computed bindings are precise; unknown keys get what the folder's files provide",
  verifyKeys,
);

export const verifyEffects = (context: TestContext) => {
  for (const layer of ["props", "async", "handlers", "state"]) {
    for (const form of [`${layer}.ts`, `${layer}/index.ts`]) {
      const { directory, plugin, root } = prepare(context, "effects");
      put(root, [
        `components/effects/${form}`,
        "globalThis.observed = true; export type Metadata = string;",
      ]);

      const output =
        plugin.transform.call(
          hooks,
          "export default () => null;",
          path.join(directory, "render.tsx"),
        )?.code ?? "";

      assert.ok(
        output.includes(
          `import ${JSON.stringify(path.join(directory, form))};`,
        ),
        form,
      );
      assert.doesNotMatch(
        output,
        /createHandlers|useStatechart|propsFile|useRead/,
      );
    }
  }
};

await test(
  "inactive declarations preserve their authored module effects",
  verifyEffects,
);

export const verifyBindings = (context: TestContext) => {
  for (const layer of ["render", "placeholder", "error"])
    for (const binding of [
      "",
      "i18n",
      "intl",
      "locale",
      "className",
      "i18n, intl, locale, className",
    ]) {
      const { directory, plugin, root } = prepare(context, "bindings");
      put(root, [
        "components/bindings/i18n.ts",
        'export default { title: "Ready" };',
      ]);
      const source = `export default (${binding ? `{ ${binding} }` : ""}) => null;`;
      const file = path.join(directory, `${layer}.tsx`);
      put(root, [`components/bindings/${layer}.tsx`, source]);
      const output = plugin.transform.call(hooks, source, file)?.code ?? "";

      const language =
        binding.includes("i18n") ||
        binding.includes("intl") ||
        binding.includes("locale");

      assert.equal(
        output.includes("useIntl_()"),
        language,
        `${layer}: ${binding}`,
      );
      assert.equal(
        output.includes("const locale_"),
        binding.includes("locale"),
        `${layer}: ${binding}`,
      );
      assert.equal(
        output.includes("locale: locale_"),
        binding.includes("locale"),
        `${layer}: ${binding}`,
      );
      assert.equal(
        output.includes("className_"),
        binding.includes("className"),
        `${layer}: ${binding}`,
      );
      assert.equal(
        output.includes("translate_"),
        binding.includes("i18n"),
        `${layer}: ${binding}`,
      );
      assert.equal(
        /intl: intl_/.test(output),
        binding.includes("intl"),
        `${layer}: ${binding}`,
      );
      assert.equal(
        output.includes("incomingProps_"),
        Boolean(binding),
        `${layer}: ${binding}`,
      );
      assert.equal(
        (output.match(/useIntl_\(\)/g) ?? []).length,
        language ? 1 : 0,
      );
      assert.match(
        compileRender(plugin, directory, hooks) ?? "",
        /IntlProvider/,
      );
    }
};

await test(
  "each layer binds only the class and language names it reads",
  verifyBindings,
);

export const verifyOpaque = (context: TestContext) => {
  const { directory, plugin, root } = prepare(context, "opaque");
  const source = "export default props => props;";
  put(root, ["components/opaque/render.tsx", source]);
  put(root, [
    "components/opaque/props.ts",
    "export default () => ({ label: 'Ready' });",
  ]);

  const output =
    plugin.transform.call(hooks, source, path.join(directory, "render.tsx"))
      ?.code ?? "";

  // A layer that names nothing gets what its folder's files
  // provide. No i18n file: no react-intl.
  assert.match(output, /className: className_/);
  assert.doesNotMatch(output, /useIntl/);

  put(root, [
    "components/opaque/i18n.ts",
    'export default { title: "Title" };',
  ]);

  const provided =
    plugin.transform.call(hooks, source, path.join(directory, "render.tsx"))
      ?.code ?? "";

  assert.match(provided, /locale: locale_/);
  assert.match(provided, /intl: intl_/);
  assert.match(provided, /useIntl_\(\)/);
};

await test(
  "an opaque render gets the language only where its folder's i18n file provides it",
  verifyOpaque,
);

export const verifyWork = (context: TestContext) => {
  for (const [layer, declaration] of [
    ["async", "export default () => Promise.resolve(1);"],
    ["state", "export default () => ({ idle: {} });"],
  ] as const) {
    const { directory, plugin, root } = prepare(context, "work");
    put(root, [`components/work/${layer}.ts`, declaration]);

    const output =
      plugin.transform.call(
        hooks,
        "export default () => null;",
        path.join(directory, "render.tsx"),
      )?.code ?? "";

    const folder = compileRender(plugin, directory, hooks) ?? "";

    assert.doesNotMatch(output, /className_|useIntl|translate_/);

    if (layer === "async") {
      assert.doesNotMatch(output, /incomingProps_/);
      assert.match(folder, /useRead\(\)/);
      assert.match(folder, /RouteData/);
    } else {
      assert.match(output, /useStatechart_\(prepared_\)/);
      assert.doesNotMatch(output, /state: state_/);
    }
  }
};

await test(
  "unread reads and flows still run without binding unused inputs",
  verifyWork,
);

export const verifyPreparedBindings = (context: TestContext) => {
  for (const [layer, declaration] of [
    ["props", "export default ({ locale }) => ({ locale });"],
    ["handlers", "export const choose = ({ locale }) => () => locale;"],
    [
      "state",
      "export default ({ props: { locale, className } }) => ({ idle: {} });",
    ],
  ] as const) {
    const { directory, plugin, root } = prepare(context, "prepared");
    put(root, [`components/prepared/${layer}.ts`, declaration]);

    const output =
      plugin.transform.call(
        hooks,
        "export default () => null;",
        path.join(directory, "render.tsx"),
      )?.code ?? "";

    assert.match(output, /locale: locale_/);
    assert.doesNotMatch(output, /intl: intl_/);
    assert.equal((output.match(/useIntl_\(\)/g) ?? []).length, 1);
    assert.equal(output.includes("className: className_"), layer === "state");
  }
};

await test(
  "prepared inputs retain the names read by props, handlers and flows",
  verifyPreparedBindings,
);

export const verifyNested = (context: TestContext) => {
  const { directory, plugin, root, transformer } = prepare(context, "nested");
  const render = path.join(directory, "render.tsx");

  const source =
    "export default ({ i18n: { heading: { title } }, intl: { formatNumber } }) => <p>{title}{formatNumber(1)}</p>;";

  put(root, ["components/nested/render.tsx", source]);
  put(root, [
    "components/nested/i18n.ts",
    "export default { heading: { title: 'Nested messages' } };",
  ]);
  put(root, [
    "components/nested/state.ts",
    "export const isReady = ({ props: { intl: { formatNumber } } }) => !!formatNumber(1); export default () => ({ idle: {} });",
  ]);
  const read = folders.readsOf(root, directory);

  assert.deepEqual(read.names.render, ["i18n", "intl"]);
  assert.deepEqual(read.byLayer.render, ["intl", "i18n"]);
  assert.deepEqual(read.byLayer.state, ["intl"]);
  const output = plugin.transform.call(hooks, source, render)?.code;

  assert.ok(output);
  assert.match(output, /translate_\(intl_\)/);
  assert.match(output, /heading: \{ title \}/);
  assert.match(output, /formatNumber/);
  const typed = transformer.transform(render, source).text;

  assert.match(typed, /heading: \{ title \}/);
  assert.match(typed, /RenderProps</);
  assert.deepEqual(
    typescript.transpileModule(typed, {
      fileName: render,
      reportDiagnostics: true,
    }).diagnostics,
    [],
  );
};

await test(
  "nested message and formatter bindings stay visible to readsOf, transforms and typing",
  verifyNested,
);

export const verifyPrefetch = (context: TestContext) => {
  const root = rootOf(context, {
    "components/parent/async.ts":
      "export default () => Promise.resolve('parent');",
    "components/parent/components/first/async.ts":
      "export default ({ services: { rates } }) => rates.read();",
    "components/parent/components/first/i18n.ts":
      'export default { title: "First" };',
    "components/parent/components/first/render.tsx":
      "export default () => null;",
    "components/parent/components/first/style.ts":
      'export default () => "color: red";',
    "components/parent/components/first/style/skins/dark.ts":
      'export default () => "color: white";',
    "components/parent/components/first/style/skins/default.ts":
      'export default () => "color: blue";',
    "components/parent/components/second/async/index.ts":
      "export default () => Promise.resolve('second');",
    "components/parent/components/second/render.tsx":
      "export default () => null;",
    "components/parent/render.tsx":
      'import Second from "./components/second"; import First from "./components/first"; import Again from "@/components/parent/components/second"; export default () => <><section><First /></section><Second /><Again /></>;',
    "services/rates/index.ts":
      "export const read = () => () => Promise.resolve(1);",
  });

  const directory = path.join(root, "components/parent");
  const plugin = framework({ cwd: root, root, runtime: "runtime.ts" });
  const code = compileRender(plugin, directory) ?? "";

  const source = typescript.createSourceFile(
    "generated.tsx",
    code,
    typescript.ScriptTarget.Latest,
    true,
  );

  const boundary = source.statements.find(isBoundary);
  assert.ok(boundary && boundary.body);
  const body = boundary.body.statements.map(printStatement);

  assert.match(
    code,
    /"framework:read" as useChildRead0.*second\/async\/index.ts/,
  );
  assert.match(code, /"framework:read" as useChildRead1.*first\/async.ts/);
  assert.deepEqual(body.slice(0, 5), [
    "const holdOwn = useRead();",
    "const hold0 = useChildRead0();",
    "usePrefetchQuery(hold0);",
    "const hold1 = useChildRead1();",
    "usePrefetchQuery(hold1);",
  ]);
  assert.match(
    body[5] ?? "",
    /^return createElement\(Fragment, null, createElement\(Hold, \{\s+options: holdOwn\s+\}\), createElement\(Hold, \{\s+options: hold0/,
  );
  assert.doesNotMatch(
    code,
    /queryChildMessages|queryChildSkin|readChildSkin|prefetchLocale|useSelector/,
  );
  assert.equal(code.match(/= useChildRead\d\(\)/g)?.length, 2);

  const first =
    compileRender(plugin, path.join(directory, "components/first")) ?? "";

  assert.match(first, /"framework:read" as useRead.*first\/async.ts/);
  const file = path.join(directory, "components/first/async.ts");

  const read =
    plugin.transform.call(hooks, readFileSync(file, "utf8"), file)?.code ?? "";

  assert.match(read, /useFrameworkRates\(\)/);
  assert.match(
    read,
    /return sourceRead\(\{ \.\.\.injection, services: \{ "rates": frameworkRates \}, signal: context\?\.signal \}\);/,
  );
  assert.doesNotMatch(read, /import\(.*first\/async.ts/);
  assert.match(
    read,
    /queryKey: \["framework", "read", "components\/parent\/components\/first"\]/,
  );
  assert.match(read, /frameworkRead\(frameworkReadOptions.queryKey,/);
  assert.match(first, /import \* as style from .*first\/style.ts/);
  assert.match(first, /return import\(".*skins\/default.ts"\);/);
  // Skins load dynamically on demand instead of arriving statically with the module.
  assert.match(first, /return import\(".*skins\/dark.ts"\);/);
  assert.doesNotMatch(first, /import \* as skin\d+/);
  assert.doesNotMatch(first, /queryReader|queryStyle|framework-skins:/);
};

export const isBoundary = (
  statement: typescript.Statement,
): statement is typescript.FunctionDeclaration =>
  typescript.isFunctionDeclaration(statement) &&
  statement.name?.text === "WithBoundaries";

export const printStatement = (statement: typescript.Statement) =>
  statement.getText();

await test(
  "parents prefetch unconditional children once in import order with the child's existing queries",
  verifyPrefetch,
);

export const verifyConditionalPrefetch = (context: TestContext) => {
  const { directory, plugin, root } = prepare(context, "parent");
  put(root, [
    "components/parent/components/child/async.ts",
    "export default () => Promise.resolve('child');",
  ]);
  put(root, [
    "components/parent/components/child/render.tsx",
    "export default () => null;",
  ]);

  for (const markup of [
    "({ visible }) => <main>{visible && <Child />}</main>",
    "({ visible }) => visible ? <Child /> : null",
    "({ visible }) => visible ? null : <Child />",
    "({ visible }) => visible ? <Child /> : <section><Child /></section>",
    "({ items }) => <main>{items.map(renderItem)}</main>",
    "({ items }) => <main>{items.map(() => <Child />)}</main>",
    "({ visible }) => { if (visible) return <Child />; return null; }",
    "({ visible }) => { if (visible) return null; return <Child />; }",
    "({ visible }) => { if (visible) return <Child />; else return <section><Child /></section>; }",
    "({ visible }) => { switch (visible) { case true: return <Child />; default: return null; } }",
    "() => <Wrapper><Child /></Wrapper>",
    "() => <Wrapper content={<Child />} />",
    "() => { const child = <Child />; return child; }",
    "({ Child }) => <Child />",
    "() => { const Child = Wrapper; return <Child />; }",
    "({ Group }) => <Group><Child /></Group>",
    "() => <child />",
  ]) {
    put(root, [
      "components/parent/render.tsx",
      `import { Fragment as Group } from "react"; import Child from "./components/child"; import child from "./components/child"; export const renderItem = () => <Child />; export default ${markup};`,
    ]);

    const code = compileRender(plugin, directory) ?? "";
    assert.doesNotMatch(code, /useChildRead|createElement\(Hold/, markup);
  }
};

await test(
  "conditions, lists, body branches and component wrappers never prefetch their children",
  verifyConditionalPrefetch,
);

export const verifyMixedPrefetch = (context: TestContext) => {
  const { directory, plugin, root } = prepare(context, "parent");

  for (const child of ["always", "hidden"])
    for (const [file, source] of [
      ["render.tsx", "export default () => null;"],
      ["async.ts", "export default () => Promise.resolve('child');"],
    ] as const)
      put(root, [`components/parent/components/${child}/${file}`, source]);

  for (const markup of [
    "({ visible }) => <main>{visible && <Hidden />}<Always /></main>",
    "({ visible }) => { const describe = () => { return <Hidden />; }; return <><Always />{visible && describe()}</>; }",
    "() => ((<main>{(<Always />)}</main>) satisfies unknown)",
    "() => <Group><Always /></Group>",
    "() => <React.Fragment><Always /></React.Fragment>",
    "() => <DefaultReact.Fragment><Always /></DefaultReact.Fragment>",
    "() => { { const Always = Hidden; } return <Always />; }",
    "({ items }) => { for (const Always of items) { consume(Always); } return <Always />; }",
  ]) {
    put(root, [
      "components/parent/render.tsx",
      `import DefaultReact, { Fragment as Group } from "react"; import * as React from "react"; import Hidden from "./components/hidden"; import Always from "./components/always"; export default ${markup};`,
    ]);

    const code = compileRender(plugin, directory) ?? "";
    assert.match(code, /"framework:read" as useChildRead0.*always\/async.ts/);
    assert.equal(code.match(/= useChildRead\d\(\)/g)?.length, 1);
    assert.doesNotMatch(code, /useChildRead1|hidden\/async.ts/);
  }
};

await test(
  "a hidden sibling or nested function does not remove an unconditional child's early read",
  verifyMixedPrefetch,
);

export const verifyReservedRender = (context: TestContext) => {
  for (const [form, source] of [
    ["render.ts", "export const createRow = () => null;"],
    ["render/index.ts", "export default 42;"],
  ] as const) {
    const root = rootOf(context, { [`components/helpers/${form}`]: source });
    const directory = path.join(root, "components/helpers");
    const plugin = framework({ cwd: root, root, runtime: "runtime.ts" });

    assert.throws(
      compileRender.bind(undefined, plugin, directory, hooks),
      /\[framework\/callable-export\] render is a reserved layer file and requires a callable default export\./,
    );
  }
};

await test(
  "reserved render helpers stop generation with a rename diagnostic",
  verifyReservedRender,
);

export const verifyReadTransform = (context: TestContext) => {
  const root = rootOf(context, {
    "components/panel/async.ts":
      "export default () => Promise.resolve('ready'); export const save = () => () => Promise.resolve('saved');",
    "components/panel/render.tsx": "export default () => null;",
  });

  const file = path.join(root, "components/panel/async.ts");
  const plugin = framework({ cwd: root, root, runtime: "runtime.ts" });

  const transformed = plugin.transform.call(
    hooks,
    readFileSync(file, "utf8"),
    file,
  );

  assert.ok(transformed);
  assert.match(transformed.code, /export \{ useRead as "framework:read" \}/);
  assert.match(transformed.code, /const sourceRead =/);
  assert.match(transformed.code, /return Promise.resolve\(injection\)/);
  assert.doesNotMatch(transformed.code, /activity\.ts|frameworkHold/);
  assert.match(transformed.code, /export default/);
  assert.match(transformed.code, /export const save/);

  const collision =
    "export default async () => 1; export const useRead = () => 2;";

  put(root, ["components/panel/async.ts", collision]);
  const renamed = plugin.transform.call(hooks, collision, file);
  assert.ok(renamed);
  assert.match(renamed.code, /export \{ useRead_ as "framework:read" \}/);
  assert.match(renamed.code, /export const useRead =/);
};

await test(
  "async transforms retain reads and named operations beside the shared read hook",
  verifyReadTransform,
);

export const verifyExamples = (context: TestContext) => {
  for (const form of ["props.ts", "props/index.ts"]) {
    const { directory, plugin, root, transformer } = prepare(
      context,
      "examples",
    );

    const render = path.join(directory, "render.tsx");
    const source = "export default ({ label }) => label;";
    put(root, ["components/examples/render.tsx", source]);
    put(root, [
      "components/examples/types.ts",
      "export type Props = { label: string };",
    ]);

    const options = resolveOptions({ cwd: root, root, runtime: "runtime.ts" });

    const absent = {
      code: compileRender(plugin, directory),
      declaration: declarationOf(options, directory),
      types: transformer.transform(render, source).text,
    };

    put(root, [
      `components/examples/${form}`,
      'export const examples = { Plain: { props: { label: "Hello" } } };',
    ]);
    put(root, [
      "components/examples/stage.tsx",
      'import type { PropsWithChildren } from "react"; export default ({ children }: PropsWithChildren) => <section>{children}</section>;',
    ]);

    const output = compileRender(plugin, directory) ?? "";

    assert.deepEqual(folders.problems(root), []);
    assert.equal(declarationOf(options, directory), absent.declaration);
    assert.equal(transformer.transform(render, source).text, absent.types);
    assert.doesNotMatch(output, /propsFile_|stage/);
    assert.ok(absent.code);
    assert.match(absent.declaration, /ComponentType<Props &/);
    assert.match(absent.types, /passed: .*\.Props/);
    assert.equal(
      plugin.transform.call(
        hooks,
        readFileSync(path.join(directory, "stage.tsx"), "utf8"),
        path.join(directory, "stage.tsx"),
      ),
      null,
    );
    assert.equal(transformer.isLayer(path.join(directory, "stage.tsx")), false);
  }
};

await test(
  "examples-only props keep parent props and declarations, and stages stay outside the app",
  verifyExamples,
);

export const verifyAccessRoute = (context: TestContext) => {
  const root = rootOf(context, {
    "components/root/render.tsx": "export default () => null;",
    "components/root/routes/panel/acl.ts": "export default () => false;",
    "components/root/routes/panel/async.ts":
      "export default async ({ acl: { allowed } }) => allowed;",
    "components/root/routes/panel/render.tsx": "export default () => null;",
  });

  const plans = scanRoutes(root).map(planRoute.bind(undefined, root));
  assert.equal(plans.length, 1);
  assert.deepEqual(plans[0]?.access, [
    path.join(root, "components/root/routes/panel/acl.ts"),
  ]);
  assert.deepEqual(plans[0]?.reads, [
    path.join(root, "components/root/routes/panel/async.ts"),
  ]);
  const plugin = framework({ cwd: root, root, runtime: "runtime.ts" });

  const folder =
    compileRender(plugin, path.join(root, "components/root/routes/panel")) ??
    "";

  assert.match(folder, /useRead\(\)/);
  assert.match(folder, /ProvideAccess/);
};

await test(
  "a protected route plans access before its critical read and keeps its view provider",
  verifyAccessRoute,
);
