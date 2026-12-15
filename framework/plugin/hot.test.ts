import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import typescript from "typescript";
import { DevEnvironment, parseAst, resolveConfig } from "vite";
import type { EnvironmentModuleNode } from "vite";

import { compileRender, put, rootOf } from "./fixture.ts";
import framework, {
  cacheKeyOf,
  reload,
  resolveOptions,
  skinsAst,
  staleRendersOf,
  writeTypes,
} from "./index.ts";
import { moduleAst, printer } from "./syntax.ts";

export const hookContext = {
  addWatchFile() {},
  environment: { config: { mode: "development" } },
  error(): never {
    throw new Error("Fixture transform failed");
  },
};

export const select = (skin = "default") => ({
  "settings/style/skin": skin,
});

export const readDark = () => "dark.ts";

export const readDefault = () => "default.ts";

export const resolve = (file: string) => Promise.resolve({ default: file });

export type Folder = {
  skins?: Record<string, () => Promise<{ default: string }>>;
  stopFollowingSkin?: () => void;
};

export const compile = (context: TestContext) => {
  const followSkins = context.mock.fn<
    (
      path: string,
      scope: string,
      loaders: Record<string, () => Promise<{ default: string }>>,
    ) => () => void
  >(() => ignore);

  const load = context.mock.fn(resolve);

  const code = printer.printFile(
    moduleAst(
      skinsAst({
        className: "components/probe",
        skins: [
          { file: "dark.ts", name: "dark" },
          { file: "default.ts", name: "default" },
        ],
      }),
    ),
  );

  const { outputText } = typescript.transpileModule(
    (code + "\nexport { skins, stopFollowingSkin };\n")
      .replaceAll(/^import .*$/gm, "")
      .replaceAll("import(", "load(")
      .replaceAll("import.meta.hot", "false"),
    {
      compilerOptions: {
        module: typescript.ModuleKind.CommonJS,
        target: typescript.ScriptTarget.ES2022,
      },
    },
  );

  const exports: Folder = {};

  runInNewContext(outputText, {
    exports,
    followSkins,
    load,
    refreshSkin: ignore,
  });

  assert.ok(exports.skins && exports.stopFollowingSkin);

  return {
    followSkins,
    load,
    skins: exports.skins,
  };
};

export const seed = async (context: TestContext) => {
  const compiled = compile(context);
  assert.equal(compiled.followSkins.mock.callCount(), 1);
  assert.equal(compiled.load.mock.callCount(), 0);
  assert.deepEqual(await compiled.skins.default?.(), { default: "default.ts" });
  assert.equal(compiled.load.mock.callCount(), 1);
  assert.deepEqual(await compiled.skins.dark?.(), { default: "dark.ts" });
  assert.equal(compiled.load.mock.callCount(), 2);
};

await test(
  "generated dynamic skin loaders register with followSkins and import only when called",
  seed,
);

await test("stylesheet scope follows the layer declaration at any component depth", (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-style-scope-"));
  const root = path.join(cwd, "src/components/root");
  const leaf = path.join(root, "routes/leaf");
  const leafStyle = path.join(leaf, "style/index.ts");

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(path.dirname(leafStyle), { recursive: true });
  writeFileSync(path.join(root, "render.tsx"), "export default () => null;");
  writeFileSync(
    path.join(root, "style.ts"),
    'export default () => "color: red";',
  );
  writeFileSync(path.join(leaf, "render.tsx"), "export default () => null;");
  writeFileSync(
    leafStyle,
    'export const scope = "global"; export default () => "body { color: red }";',
  );

  const plugin = framework({ cwd, root: "src", runtime: "runtime.ts" });
  const scoped = compileRender(plugin, root, hookContext);
  const global = compileRender(plugin, leaf, hookContext);

  assert.ok(scoped);
  assert.ok(global);
  assert.match(scoped, /rules: `[^`]+\$\{style\.default\(\)\}/);
  assert.doesNotMatch(global, /loadRender|queryRender|const folder = lazy\(/);
  assert.match(global, /rules: style\.default\(\)/);

  writeFileSync(
    leafStyle,
    'export const scope = "invalid"; export default () => "";',
  );
  assert.throws(
    () => compileRender(plugin, leaf, hookContext),
    /export a constant style scope/,
  );
});

await test("folder modules compose optional fallbacks and install static skins", () => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-hot-"));
  const dir = path.join(cwd, "src/components/card");
  mkdirSync(path.join(dir, "placeholder"), { recursive: true });
  mkdirSync(path.join(dir, "style/skins/default"), { recursive: true });
  writeFileSync(path.join(dir, "render.tsx"), "export default () => <p />;\n");
  writeFileSync(
    path.join(dir, "placeholder/index.tsx"),
    "export default () => <p>Loading</p>;\n",
  );
  writeFileSync(
    path.join(dir, "error.tsx"),
    "export default () => <p>Failed</p>;\n",
  );
  writeFileSync(
    path.join(dir, "style/skins/default/index.ts"),
    'export default () => "";' + "\n",
  );
  writeFileSync(
    path.join(dir, "style/skins/atelier.ts"),
    'export default () => "";\n',
  );

  try {
    const plugin = framework({ cwd, root: "src", runtime: "runtime.ts" });

    const served = compileRender(plugin, dir, hookContext);

    assert.ok(served);
    assert.doesNotThrow(() =>
      parseAst(served, { lang: "tsx" }, "generated-component.tsx"),
    );
    const skin = JSON.stringify(path.join(dir, "style/skins/default/index.ts"));

    assert.equal(
      plugin.load.call(hookContext, "\0framework-skins:" + dir),
      null,
    );
    assert.ok(!served.includes(`import * as skin1 from ${skin};`));
    assert.ok(served.includes(`import(${skin})`));
    assert.match(served, /const skins = \{/);
    assert.match(served, /followSkins\(/);
    assert.doesNotMatch(served, /framework:style|CustomEvent/);

    const transformed = plugin.transform.call(
      hookContext,
      "export default () => <p />;",
      path.join(dir, "render.tsx"),
    )?.code;

    assert.ok(transformed);
    assert.doesNotMatch(
      served,
      /useSuspenseQueries|querySkin|useSelector|function Folder/,
    );
    assert.doesNotMatch(transformed, /useSuspenseQueries/);
    assert.match(served, /createElement\(FrameworkRender, props\)/);
    assert.doesNotMatch(served, /const folder = lazy\(/);
    assert.doesNotMatch(served, /\brestyle\b/);
    assert.ok(
      served.includes(
        `import Placeholder from ${JSON.stringify(path.join(dir, "placeholder/index.tsx"))};`,
      ),
    );
    const errorFile = JSON.stringify(path.join(dir, "error.tsx"));
    assert.ok(
      served.includes(
        `const ErrorFallback = lazy(() => import(${errorFile}));`,
      ),
    );
    assert.ok(served.includes("createElement(ErrorBoundary"));
    assert.ok(served.includes("createElement(Suspense"));
    assert.ok(served.includes("createElement(Placeholder, props)"));
    assert.ok(served.includes("createElement(ErrorFallback,"));
    assert.doesNotMatch(served, /function (?:View|Show|Fallback)\b/);
    assert.doesNotMatch(served, /(?:from ['"]effect['"]|\bEffect\.)/);
    assert.doesNotMatch(served, /\buse(?:Effect|Ref)\s*\(/);
    assert.ok(!served.includes("folder.replace"));

    const identity = plugin.transform.call(
      hookContext,
      "export default () => <p>Loading</p>;",
      path.join(dir, "placeholder/index.tsx"),
    );

    assert.ok(identity);
    assert.ok(identity.code.includes("Framework_components_card_placeholder"));
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
});

await test("Root enhancement preserves route validation errors", () => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-effect-error-"));
  const dir = path.join(cwd, "src/components/app");
  mkdirSync(path.join(dir, "routes/not a segment"), { recursive: true });
  writeFileSync(
    path.join(dir, "render.tsx"),
    "export default () => <main />;\n",
  );
  writeFileSync(
    path.join(dir, "routes/not a segment/render.tsx"),
    "export default () => <main />;\n",
  );

  const root = path.join(cwd, "src/components/root");
  mkdirSync(root, { recursive: true });
  writeFileSync(path.join(root, "render.tsx"), "export default () => null;");

  try {
    const plugin = framework({ cwd, root: "src", runtime: "runtime.ts" });

    assert.throws(
      () => compileRender(plugin, root, hookContext),
      /route folders must be one path segment/,
    );
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
});

await test("folder modules without fallback layers have no per-folder boundaries", () => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-no-fallback-"));
  const dir = path.join(cwd, "src/components/card");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "render.tsx"), "export default () => <p />;\n");

  try {
    const plugin = framework({ cwd, root: "src", runtime: "runtime.ts" });

    const served = compileRender(plugin, dir, hookContext);

    assert.ok(served);
    assert.ok(served.includes("export default FrameworkRender;"));
    assert.ok(
      served.includes(
        "const FrameworkRender = memo_(Framework_components_card_render_);",
      ),
    );
    assert.doesNotMatch(served, /framework:style|Promise\.all|\blazy\b/);

    const transformed = plugin.transform.call(
      hookContext,
      "export default () => <p />;",
      path.join(dir, "render.tsx"),
    );

    assert.ok(transformed);
    assert.doesNotMatch(
      transformed.code,
      /useLocale|incomingProps|framework-read:/,
    );
    assert.doesNotMatch(served, /react-error-boundary|boundary\.tsx/);
    assert.ok(!served.includes("Suspense"));

    for (const resources of ["messages", "both", "skin"]) {
      const source = path.join(dir, "i18n.ts");

      if (resources === "skin") rmSync(source);
      else writeFileSync(source, 'export default { title: "Card" };');

      if (resources !== "messages") {
        mkdirSync(path.join(dir, "style/skins"), { recursive: true });
        writeFileSync(
          path.join(dir, "style/skins/default.ts"),
          'export default () => "";',
        );
      }

      const folder = compileRender(plugin, dir, hookContext);

      assert.ok(folder);
      assert.equal(
        folder.includes("export function Folder(props)"),
        resources !== "skin",
      );
      assert.equal(folder.includes("WithBoundaries"), resources !== "skin");
      assert.doesNotMatch(folder, /ErrorBoundary/);
      assert.equal(
        folder.match(/useSuspenseQueries\(/g)?.length ?? 0,
        resources === "skin" ? 0 : 2,
      );
      assert.equal(folder.includes("query(locale)"), resources !== "skin");
      assert.doesNotMatch(folder, /querySkin|useSelector|loadedSkins/);
      assert.equal(folder.includes("loadSkin0"), resources !== "messages");
      assert.equal(
        folder.includes("createElement(IntlProvider"),
        resources !== "skin",
      );
    }
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
});

await test("the AST compiler emits only the fallback boundaries present in each folder", () => {
  for (const { error, placeholder } of [
    { error: false, placeholder: false },
    { error: false, placeholder: true },
    { error: true, placeholder: false },
    { error: true, placeholder: true },
  ]) {
    const cwd = mkdtempSync(path.join(tmpdir(), "framework-boundary-ast-"));
    const dir = path.join(cwd, "src/components/card");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, "render.tsx"),
      "export default () => <p />;\n",
    );

    if (placeholder) {
      mkdirSync(path.join(dir, "placeholder"), { recursive: true });
      writeFileSync(
        path.join(dir, "placeholder/index.tsx"),
        "export default () => <p>Loading</p>;\n",
      );
    }

    if (error) {
      mkdirSync(path.join(dir, "error"), { recursive: true });
      writeFileSync(
        path.join(dir, "error/index.tsx"),
        "export default () => <p>Failed</p>;\n",
      );
    }

    try {
      const plugin = framework({ cwd, root: "src", runtime: "runtime.ts" });

      const generated = compileRender(plugin, dir, hookContext);

      assert.ok(generated);
      assert.doesNotThrow(() =>
        parseAst(generated, { lang: "tsx" }, "generated-component.tsx"),
      );
      assert.equal(generated.includes("createElement(Suspense"), placeholder);
      assert.equal(generated.includes("createElement(ErrorBoundary"), error);
      assert.equal(
        /import ErrorBoundary from ".*\/boundary\.tsx";/.test(generated),
        error,
      );
      assert.doesNotMatch(
        generated,
        /react-error-boundary|useLocation|resetKeys/,
      );
      assert.equal(generated.includes("placeholder/index.tsx"), placeholder);
      assert.equal(generated.includes("error/index.tsx"), error);
      assert.equal(
        generated.includes("const ErrorFallback = lazy"),
        error && placeholder,
      );
      assert.doesNotMatch(generated, /(?:from ['"]effect['"]|\bEffect\.)/);
    } finally {
      rmSync(cwd, { force: true, recursive: true });
    }
  }
});

await test("a placeholder that shows its messages reads them without suspending, given the messages its boundary kept", () => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-pending-messages-"));
  const layout = path.join(cwd, "src/components/app");
  const route = path.join(layout, "routes/report");

  mkdirSync(path.join(route, "placeholder"), { recursive: true });
  writeFileSync(
    path.join(layout, "render.tsx"),
    "export default ({ children }) => <main>{children}</main>;\n",
  );
  writeFileSync(
    path.join(route, "render.tsx"),
    "export default ({ i18n }) => <p>{i18n.title}</p>;\n",
  );
  writeFileSync(
    path.join(route, "i18n.ts"),
    'export default { title: "Hi", loading: "Loading" };\n',
  );
  writeFileSync(
    path.join(route, "placeholder/index.tsx"),
    "export default ({ i18n }) => <p>{i18n.loading}</p>;\n",
  );

  try {
    const plugin = framework({ cwd, root: "src", runtime: "runtime.ts" });

    const folder = compileRender(plugin, route, hookContext) ?? "";

    // A fallback that suspends, or a boundary that renders again while its
    // content loads, makes React render that content on another lane and throw the render away.
    assert.match(folder, /const loaded = useQuery\(query\(locale\)\);/);
    assert.match(
      folder,
      /return messages \? createElement\(IntlProvider, \{\s*defaultLocale: messages\.defaultLocale,\s*locale: messages\.locale,\s*messages: messages\.messages\s*\}, createElement\(Placeholder, input\.props\)\)/,
    );
    assert.doesNotMatch(folder, /useSuspenseQuery\(/);

    assert.match(folder, /const messages = loaded\.data \?\? input\.kept;/);
    assert.match(
      folder,
      /createElement\(Pending, \{\s*kept: shown\.data,\s*props: props\s*\}\)/,
    );
    assert.equal(folder.match(/createElement\(Suspense\b/g)?.length, 1);
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
});

// Each component with translations is wrapped by a provider of
// its own, holding only its messages.
await test("every layer that shows its folder's messages is rendered inside react-intl's IntlProvider, given only them", () => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-provided-"));
  const layout = path.join(cwd, "src/components/app");
  const route = path.join(layout, "routes/report");

  mkdirSync(path.join(route, "placeholder"), { recursive: true });
  writeFileSync(
    path.join(layout, "render.tsx"),
    "export default ({ children }) => <main>{children}</main>;\n",
  );
  writeFileSync(
    path.join(route, "render.tsx"),
    "export default ({ i18n }) => <p>{i18n.title}</p>;\n",
  );
  writeFileSync(
    path.join(route, "i18n.ts"),
    'export default { failed: "Failed", loading: "Loading", title: "Hi" };\n',
  );
  writeFileSync(
    path.join(route, "placeholder/index.tsx"),
    "export default ({ i18n }) => <p>{i18n.loading}</p>;\n",
  );
  writeFileSync(
    path.join(route, "error.tsx"),
    "export default ({ i18n }) => <p>{i18n.failed}</p>;\n",
  );

  try {
    const plugin = framework({ cwd, root: "src", runtime: "runtime.ts" });

    const folder = compileRender(plugin, route, hookContext) ?? "";

    assert.match(folder, /import \{ IntlProvider \} from "react-intl";/);

    const provided = String.raw`createElement\(IntlProvider, \{\s*defaultLocale: messages\.data\.defaultLocale,\s*locale: messages\.data\.locale,\s*messages: messages\.data\.messages\s*\}, `;

    assert.match(
      folder,
      new RegExp(
        String.raw`${provided}createElement\(FrameworkRender, props\)`,
      ),
    );
    assert.match(
      folder,
      new RegExp(
        String.raw`export function Failure\(input\) \{[\s\S]*?${provided}createElement\(ErrorFallback, input\)\)`,
      ),
    );
    assert.doesNotMatch(folder, /RawIntlProvider|words/);
    assert.match(folder, /fallbackRender: [\s\S]*?createElement\(Failure, \{/);
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
});

await test("production renders share a folder query spec with compiled source and translation catalogs", (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-icu-"));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));

  const dir = path.join(cwd, "src/components/card");
  const renderFile = path.join(dir, "render.tsx");
  const sourceFile = path.join(dir, "i18n.ts");
  const translationFile = path.join(dir, "i18n/pt-br.json");
  const render = "export default ({ i18n }) => i18n.title;";

  const source =
    'export default { title: `Hi {name}`, helper: () => "local" };';

  const translation = JSON.stringify({ "components/card/title": "Oi {name}" });
  mkdirSync(path.dirname(translationFile), { recursive: true });
  writeFileSync(renderFile, render);
  writeFileSync(sourceFile, source);
  writeFileSync(translationFile, translation);

  const plugin = framework({ cwd, root: "src", runtime: "runtime.ts" });
  plugin.configResolved.call(undefined, { command: "build" });
  const translationId = `${translationFile}?framework-icu`;

  const compiledRender = plugin.transform.call(
    hookContext,
    render,
    renderFile,
  )?.code;

  const folder = compileRender(plugin, dir, hookContext);
  // No virtual module: the folder reads its messages from its own i18n file.
  assert.ok(folder?.includes(JSON.stringify(sourceFile)));
  assert.doesNotMatch(folder ?? "", /framework-messages:/);
  assert.ok(compiledRender);
  assert.doesNotMatch(compiledRender, /framework-messages:/);
  assert.match(compiledRender, /const i18n_ = translate_\(intl_\);/);

  const compiledSource = plugin.transform.call(
    hookContext,
    source,
    sourceFile,
  )?.code;

  assert.ok(compiledSource?.includes(JSON.stringify(translationId)));
  assert.match(compiledSource ?? "", /export function query\(locale\)/);
  assert.doesNotMatch(compiledSource ?? "", /import\.meta\.hot/);

  const compiledTranslation = plugin.transform.call(
    hookContext,
    translation,
    translationId,
  )?.code;

  assert.ok(compiledSource);
  assert.ok(compiledTranslation);
  assert.doesNotThrow(() => parseAst(compiledSource));
  assert.doesNotThrow(() => parseAst(compiledTranslation));
  assert.match(compiledSource, /"type":1,"value":"name"/);
  assert.match(compiledSource, /helper: \(\) => "local"/);
  assert.match(compiledTranslation, /"type":\s*1,\s*"value":\s*"name"/);
});

/** A dev server with only what the watcher handling reads; it records what is reported and sent. */
export const createWatchedServer = () => {
  const errors: string[] = [];
  const notes: string[] = [];
  const warnings: string[] = [];
  const sent: { type: "full-reload" }[] = [];

  return {
    config: {
      logger: {
        error: (message: string) => errors.push(message),
        info: (message: string) => notes.push(message),
        warn: (message: string) => warnings.push(message),
      },
    },
    environments: {
      client: {
        hot: { send: (payload: { type: "full-reload" }) => sent.push(payload) },
        moduleGraph: {
          getModuleById: () => undefined,
          getModulesByFile: () => undefined,
          idToModuleMap: new Map<string, never>(),
          invalidateModule: () => undefined,
        },
      },
    },
    errors,
    notes,
    sent,
    warnings,
    watcher: Object.assign(new EventEmitter(), { add: () => undefined }),
  };
};

/** Longer than a burst's window, so every burst emitted before it has been handled. */
export const settle = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 400);
  });

await test("a burst of file events checks the folders once and reloads once", async (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-watch-"));
  const folder = path.join(cwd, "src/components/card");

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    path.join(folder, "render.tsx"),
    "export default () => <p />;\n",
  );
  writeFileSync(path.join(folder, "Props.ts"), "export default () => ({});\n");

  const plugin = framework({ cwd, root: "src", runtime: "runtime.ts" });
  const server = createWatchedServer();

  plugin.configureServer(server);
  t.after(() => plugin.closeServer());

  for (const index of Array.from({ length: 1000 }, (_, position) => position))
    server.watcher.emit("add", path.join(folder, `file-${index}.ts`));

  await settle();

  assert.deepEqual(server.errors, []);
  assert.equal(server.warnings.length, 1);
  assert.match(server.warnings[0] ?? "", /rename to props\.ts/);
  assert.equal(server.sent.length, 1);
});

await test("a failing rebuild is reported, and the next burst rebuilds", async (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-watch-"));
  const folder = path.join(cwd, "src/components/card");
  const types = path.join(cwd, "types");

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    path.join(folder, "render.tsx"),
    "export default () => <p />;\n",
  );
  writeFileSync(types, "A file where the declarations folder belongs.\n");

  const plugin = framework({
    cwd,
    root: "src",
    runtime: "runtime.ts",
    types: "types",
  });

  const server = createWatchedServer();

  plugin.configureServer(server);
  t.after(() => plugin.closeServer());

  assert.doesNotThrow(() =>
    server.watcher.emit("add", path.join(folder, "first.ts")),
  );
  await settle();
  assert.equal(server.errors.length, 1);

  rmSync(types);
  server.watcher.emit("add", path.join(folder, "second.ts"));
  await settle();

  assert.equal(server.errors.length, 1);
  assert.ok(existsSync(path.join(types, "src/components/card/index.d.ts")));
});

await test("a burst checks only the folders it touched, and the folders above them", async (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-watch-"));
  const first = path.join(cwd, "src/components/first");
  const second = path.join(cwd, "src/components/second");

  t.after(() => rmSync(cwd, { force: true, recursive: true }));

  for (const folder of [first, second]) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      path.join(folder, "render.tsx"),
      "export default () => <p />;\n",
    );
    writeFileSync(
      path.join(folder, "Props.ts"),
      "export default () => ({});\n",
    );
  }

  const plugin = framework({ cwd, root: "src", runtime: "runtime.ts" });
  const server = createWatchedServer();

  plugin.configureServer(server);
  t.after(() => plugin.closeServer());
  server.watcher.emit("add", path.join(first, "extra.ts"));
  await settle();

  assert.deepEqual(server.warnings, [
    "[framework] components/first/Props.ts rename to props.ts: layer files are lower case",
  ]);
});

await test("declarations follow folders as they come and go, without touching the others", async (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-watch-"));
  const kept = path.join(cwd, "src/components/kept");
  const added = path.join(cwd, "src/components/added");

  const declared = (folder: string) =>
    path.join(
      cwd,
      ".framework-types",
      path.relative(cwd, folder),
      "index.d.ts",
    );

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(kept, { recursive: true });
  writeFileSync(path.join(kept, "render.tsx"), "export default () => <p />;\n");

  const plugin = framework({ cwd, root: "src", runtime: "runtime.ts" });
  const server = createWatchedServer();

  plugin.configureServer(server);
  t.after(() => plugin.closeServer());
  mkdirSync(added, { recursive: true });
  writeFileSync(
    path.join(added, "render.tsx"),
    "export default () => <p />;\n",
  );
  server.watcher.emit("addDir", added);
  server.watcher.emit("add", path.join(added, "render.tsx"));
  await settle();

  assert.ok(existsSync(declared(added)));
  assert.equal(existsSync(declared(kept)), false);

  rmSync(added, { force: true, recursive: true });
  server.watcher.emit("unlink", path.join(added, "render.tsx"));
  server.watcher.emit("unlinkDir", added);
  await settle();

  assert.equal(existsSync(path.dirname(declared(added))), false);
  assert.deepEqual(server.errors, []);
});

await test("a folder deleted before its burst is handled is not an error", async (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-watch-"));
  const gone = path.join(cwd, "src/components/gone");

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(gone, { recursive: true });
  writeFileSync(path.join(gone, "render.tsx"), "export default () => <p />;\n");

  const plugin = framework({ cwd, root: "src", runtime: "runtime.ts" });
  const server = createWatchedServer();

  plugin.configureServer(server);
  t.after(() => plugin.closeServer());
  server.watcher.emit("add", path.join(gone, "render.tsx"));
  rmSync(gone, { force: true, recursive: true });
  await settle();

  assert.deepEqual(server.errors, []);
  assert.deepEqual(server.warnings, []);
  assert.equal(server.sent.length, 1);
});

await test("rewriting every declaration removes those of gone folders, with their folders", (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-types-"));
  const kept = path.join(cwd, "src/components/kept");

  const stale = path.join(
    cwd,
    ".framework-types/src/components/gone/deeper/index.d.ts",
  );

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(kept, { recursive: true });
  writeFileSync(path.join(kept, "render.tsx"), "export default () => <p />;\n");
  mkdirSync(path.dirname(stale), { recursive: true });
  writeFileSync(stale, "export {};\n");

  writeTypes(resolveOptions({ cwd, root: "src", runtime: "runtime.ts" }));

  assert.equal(
    existsSync(path.join(cwd, ".framework-types/src/components/gone")),
    false,
  );
  assert.ok(
    existsSync(
      path.join(cwd, ".framework-types/src/components/kept/index.d.ts"),
    ),
  );
});

await test("under the dev server, a folder's i18n file takes its own hot updates and its translations' updates, and a pruned file removes its queries", (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-messages-"));
  const dir = path.join(cwd, "src/components/card");
  const renderFile = path.join(dir, "render.tsx");

  const render = "export default ({ i18n }) => <p>{i18n.title}</p>;";

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(path.join(dir, "i18n"), { recursive: true });
  writeFileSync(renderFile, render);
  writeFileSync(path.join(dir, "i18n.ts"), 'export default { title: "Hi" };');
  writeFileSync(
    path.join(dir, "i18n/pt-br.json"),
    '{"components/card/title":"Oi"}',
  );

  const plugin = framework({ cwd, root: "src", runtime: "runtime.ts" });

  const served =
    plugin.transform.call(
      hookContext,
      'export default { title: "Hi" };',
      path.join(dir, "i18n.ts"),
    )?.code ?? "";

  assert.match(
    served,
    /const source = \{ title: "Hi" \};\nexport default source;/,
  );
  assert.match(served, /import \{[^}]*\bremove\b/);
  // One spec object across the file's versions, which the folder's layers keep reading.
  assert.match(
    served,
    /const spec = Object\.assign\(import\.meta\.hot\?\.data\.spec \?\? \{\}, \{/,
  );
  // The source messages: the file accepts its own updates, so the folder's module keeps its state.
  assert.match(
    served,
    /if \(import\.meta\.hot\) \{\s*const updated = import\.meta\.hot\.data\.spec === spec;\s*import\.meta\.hot\.data\.spec = spec;\s*import\.meta\.hot\.accept\(\);\s*import\.meta\.hot\.prune\(remove\.bind\(undefined, spec\.path\)\);\s*if \(updated\)\s*refresh\(spec\);/,
  );
  assert.match(
    served,
    /import\.meta\.hot\.accept\(\["[^"\n]*i18n\/pt-br\.json"\], refreshTranslation0\)/,
  );
  assert.match(
    served,
    /export function refreshTranslation0\(modules\) \{\s*spec\.translations\["pt-BR"\] = Promise\.resolve\.bind\(Promise, modules\[0\]\);\s*refresh\(spec\);/,
  );
  // Translations load dynamically on demand instead of arriving statically with the module.
  assert.match(served, /return import\("[^"\n]*i18n\/pt-br\.json"\);/);
  assert.doesNotMatch(served, /import \* as loaded0/);
  assert.doesNotMatch(served, /invalidate\(\)/);
});

await test("under the dev server, a folder's style and default skin take their own hot updates", (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-style-hot-"));
  const dir = path.join(cwd, "src/components/card");
  const styleFile = path.join(dir, "style.ts");
  const skinFile = path.join(dir, "style/skins/default/index.ts");

  const style =
    'export const scope = "component";\nexport default () => "color: red;";\n';

  const skin = 'export default () => "color: blue;";\n';

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(path.dirname(skinFile), { recursive: true });
  writeFileSync(path.join(dir, "render.tsx"), "export default () => <p />;\n");
  writeFileSync(styleFile, style);
  writeFileSync(skinFile, skin);

  const served = framework({ cwd, root: "src", runtime: "runtime.ts" });

  const servedStyle =
    served.transform.call(hookContext, style, styleFile)?.code ?? "";

  const servedSkin =
    served.transform.call(hookContext, skin, skinFile)?.code ?? "";

  assert.match(servedStyle, /import\.meta\.hot\.accept\(/);
  assert.match(servedStyle, /next\.scope === "global"/);
  assert.match(servedStyle, /path: "components\/card"/);
  assert.doesNotMatch(servedSkin, /import\.meta\.hot|setQueryData/);
  const folder = compileRender(served, dir, hookContext) ?? "";
  assert.match(
    folder,
    /import\.meta\.hot\.accept\(\["[^"\n]*skins\/default\/index.ts"\], refreshSkin0\)/,
  );
  assert.match(folder, /refreshSkin\("components\/card", /);
  assert.match(folder, /followSkins\("components\/card", /);

  const built = framework({ cwd, root: "src", runtime: "runtime.ts" });

  built.configResolved.call(undefined, { command: "build" });

  assert.doesNotMatch(
    built.transform.call(hookContext, style, styleFile)?.code ?? "",
    /import\.meta\.hot/,
  );
});

await test("a placeholder or error layer follows the locale only when it reads the language", (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-fallback-reads-"));
  const dir = path.join(cwd, "src/components/card");

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, "render.tsx"),
    "export default ({ i18n }) => <p>{i18n.title}</p>;\n",
  );
  writeFileSync(
    path.join(dir, "i18n.ts"),
    'export default { title: "Hi", loading: "Loading" };\n',
  );

  const plugin = framework({ cwd, root: "src", runtime: "runtime.ts" });

  const served = (name: string, code: string) => {
    const file = path.join(dir, `${name}.tsx`);

    writeFileSync(file, code);

    return plugin.transform.call(hookContext, code, file)?.code ?? "";
  };

  const plain = served(
    "placeholder",
    "export default ({ className }) => <p className={className} />;\n",
  );

  const worded = served(
    "error",
    "export default ({ i18n }) => <p>{i18n.loading}</p>;\n",
  );

  const located = served(
    "placeholder",
    "export default ({ locale }) => <p>{locale}</p>;\n",
  );

  // A layer that reads the language takes react-intl's `intl` from its provider, and reads nothing
  // again.
  assert.doesNotMatch(plain, /useLocale|useSuspenseQuery|useIntl/);
  assert.match(worded, /import \{ useIntl as useIntl_ \} from "react-intl";/);
  assert.match(worded, /const i18n_ = translate_\(intl_\);/);
  assert.doesNotMatch(worded, /useLocale|useSuspenseQuery/);
  assert.match(located, /const locale_ = intl_\.locale;/);
  assert.doesNotMatch(located, /useLocale|useSuspenseQuery|translate_/);
});

/** The part of Vite's hot-update context the plugin's `hotUpdate` reads; it records what is sent. */
export const createHotContext = () => {
  const sent: { type: "full-reload" }[] = [];

  return {
    environment: {
      hot: { send: (payload: { type: "full-reload" }) => sent.push(payload) },
      moduleGraph: {
        getModuleById: () => undefined,
        invalidateModule: () => undefined,
      },
    },
    sent,
  };
};

await test("an edit of a folder's async.ts reloads the page, so no read keeps an answer its old code gave; an edit of its render stays a hot update", (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-hot-read-"));
  const folder = path.join(cwd, "src/components/report");

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    path.join(folder, "render.tsx"),
    "export default ({ routes: { data } }) => <p>{data}</p>;\n",
  );
  writeFileSync(
    path.join(folder, "async.ts"),
    "export default ({ services }) => services.rates.weekly();\n",
  );

  const plugin = framework({ cwd, root: "src", runtime: "runtime.ts" });
  const read = createHotContext();
  const render = createHotContext();

  assert.deepEqual(
    plugin.hotUpdate.call(read, { file: path.join(folder, "async.ts") }),
    [],
  );
  assert.deepEqual(read.sent, [{ type: "full-reload" }]);

  assert.equal(
    plugin.hotUpdate.call(render, { file: path.join(folder, "render.tsx") }),
    undefined,
  );
  assert.deepEqual(render.sent, []);
});

await test("an edit of a folder's state.ts or of a service reloads the page, so no flow or read keeps the code it replaces", (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-hot-flow-"));
  const folder = path.join(cwd, "src/components/panel");
  const service = path.join(cwd, "src/services/rates/index.ts");

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(folder, { recursive: true });
  mkdirSync(path.dirname(service), { recursive: true });
  writeFileSync(
    path.join(folder, "render.tsx"),
    "export default ({ state }) => <p>{String(state.idle)}</p>;\n",
  );
  writeFileSync(
    path.join(folder, "state.ts"),
    "export default () => ({ idle: {} });\n",
  );
  writeFileSync(
    service,
    "export const weekly = ({ clients }) => () => clients.rates.get();\n",
  );

  const plugin = framework({ cwd, root: "src", runtime: "runtime.ts" });
  const flow = createHotContext();
  const operations = createHotContext();

  assert.deepEqual(
    plugin.hotUpdate.call(flow, { file: path.join(folder, "state.ts") }),
    [],
  );
  assert.deepEqual(flow.sent, [{ type: "full-reload" }]);
  assert.deepEqual(plugin.hotUpdate.call(operations, { file: service }), []);
  assert.deepEqual(operations.sent, [{ type: "full-reload" }]);
});

// The slop scan of 2026-11-30: a layer kept as a folder, `async/index.ts` or
// `state/index.ts`, belongs to the folder above it, so its edits reload the page too.
await test("an edit of a read or a flow kept as a folder reloads the page as its file form does", (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-hot-folder-form-"));
  const folder = path.join(cwd, "src/components/report");
  const read = path.join(folder, "async/index.ts");
  const flow = path.join(folder, "state/index.ts");

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(path.dirname(read), { recursive: true });
  mkdirSync(path.dirname(flow), { recursive: true });
  writeFileSync(
    path.join(folder, "render.tsx"),
    "export default ({ routes: { data } }) => <p>{data}</p>;\n",
  );
  writeFileSync(
    read,
    "export default ({ services }) => services.rates.weekly();\n",
  );
  writeFileSync(flow, "export default () => ({ idle: {} });\n");

  const plugin = framework({ cwd, root: "src", runtime: "runtime.ts" });

  for (const file of [read, flow]) {
    const context = createHotContext();

    assert.deepEqual(plugin.hotUpdate.call(context, { file }), [], file);
    assert.deepEqual(context.sent, [{ type: "full-reload" }], file);
  }
});

export const verifyMessages = async (context: TestContext) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-message-types-"));
  const directory = path.join(cwd, "src/components/messages");
  const file = path.join(directory, "i18n.ts");

  const fixture = readFileSync(
    path.join(import.meta.dirname, "../runtime/__tests__/i18n-types.check.ts"),
    "utf8",
  )
    .split("export const messages = ")[1]
    ?.split("\n};")[0];

  const options = resolveOptions({ cwd, root: "src", runtime: "runtime.ts" });

  const declaration = path.join(
    options.types,
    "src/components/messages/index.d.ts",
  );

  context.after(rmSync.bind(undefined, cwd, { force: true, recursive: true }));
  assert.ok(fixture);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    path.join(directory, "render.tsx"),
    "export default () => null;",
  );
  writeFileSync(file, `export default ${fixture}\n};`);

  writeTypes(options);
  const source = readFileSync(declaration, "utf8");

  for (const [key, values] of [
    ["title", "{}"],
    ["empty/title", "{}"],
    ["empty/actions/clear", "{}"],
    ["found", '{ "count": number }'],
    ["kind", '{ "kind": string }'],
    [
      "matching",
      '{ "count": number } & { "q": string | number } & { "q": string | number }',
    ],
    ["ordinal", '{ "place": number }'],
    ["time", '{ "at": Date | number }'],
    ["repeated", '{ "value": string | number } & { "value": number }'],
    ["incompatible", '{ "value": number } & { "value": string }'],
    [
      "nested",
      '{ "kind": string } & { "count": number } & { "name": string | number }',
    ],
    ["quotedBrace", "{}"],
    ["quotedTag", "{}"],
    ["quotedArgument", '{ "count": number }'],
    ["escapedApostrophe", '{ "name": string | number }'],
    ["apostrophe", '{ "name": string | number }'],
    ["price", '{ "amount": number }'],
    ["rich", '{ "b": MessageTag } & { "name": string | number }'],
    ["updated", '{ "at": Date | number } & { "who": string | number }'],
  ])
    assert.ok(source.includes(`"components/messages/${key}": ${values};`), key);

  assert.ok(source.includes("interface MessageArguments"));
  assert.ok(source.includes("import type { MessageTag } from 'react-intl'"));
  assert.doesNotMatch(source, /components\/messages\/(?:bare|computed)/);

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
        paths: {
          framework: [path.join(import.meta.dirname, "../runtime/types.ts")],
          react: [path.resolve("node_modules/@types/react/index.d.ts")],
          "react-intl": [path.resolve("node_modules/react-intl/index.d.ts")],
        },
        plugins: [{ name: "framework-typescript-plugin", root: "src" }],
        rootDirs: [".", ".framework-types"],
        strict: true,
        target: "ES2023",
        types: [],
      },
      include: ["src", ".framework-types/src"],
    }),
  );
  writeFileSync(
    path.join(directory, "render.tsx"),
    'export default ({ i18n, intl }) => [i18n.price({ amount: 2 }), intl.formatMessage({ id: "components/messages/price" }, { amount: 2 })].join("");',
  );
  const accepted = check(cwd);

  assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
  writeFileSync(
    path.join(directory, "render.tsx"),
    'export default ({ intl }) => intl.formatMessage({ id: "components/messages/price" }, { amount: "wrong" });',
  );
  const refused = check(cwd);

  assert.notEqual(refused.status, 0);
  assert.match(refused.stdout + refused.stderr, /No overload matches/);
  writeFileSync(
    path.join(directory, "render.tsx"),
    'export default ({ intl }) => intl.formatMessage({ id: "components/messages/price" });',
  );
  const missing = check(cwd);

  assert.notEqual(missing.status, 0);
  assert.match(missing.stdout + missing.stderr, /No overload matches/);
  writeFileSync(
    path.join(directory, "render.tsx"),
    'export default ({ i18n }) => i18n.price({ amount: "wrong" });',
  );
  const wrongTree = check(cwd);

  assert.notEqual(wrongTree.status, 0);
  assert.match(
    wrongTree.stdout + wrongTree.stderr,
    /not assignable to type 'number'/,
  );

  const plugin = framework({ cwd, root: "src", runtime: "runtime.ts" });
  const server = createWatchedServer();

  plugin.configureServer(server);
  context.after(plugin.closeServer);
  writeFileSync(file, 'export default { title: "Changed {name}" };');
  server.watcher.emit("change", file);
  await settle();
  const rewritten = readFileSync(declaration, "utf8");

  assert.ok(
    rewritten.includes(
      '"components/messages/title": { "name": string | number };',
    ),
  );
  assert.doesNotMatch(rewritten, /components\/messages\/price/);
  assert.deepEqual(server.errors, []);
};

export const check = (cwd: string) =>
  spawnSync(
    process.execPath,
    [path.join(import.meta.dirname, "../typescript/check.cjs"), "-p", cwd],
    { encoding: "utf8" },
  );

await test(
  "message declarations use FormatJS contracts, type layer calls and follow source edits",
  verifyMessages,
);

export const activate = (layer: string) => {
  if (layer === "handlers") return "export const choose = () => () => null;";

  if (layer === "i18n") return 'export default { title: "Ready" };';

  if (layer === "style") return 'export default () => "color: red";';

  return "export default () => ({});";
};

export const verifyActivation = async (context: TestContext) => {
  for (const layer of [
    "state",
    "props",
    "async",
    "handlers",
    "placeholder",
    "error",
    "i18n",
    "style",
  ]) {
    for (const form of [`${layer}.ts`, `${layer}/index.ts`]) {
      const root = rootOf(context, {
        [`components/card/${form}`]: "export type Metadata = string;",
        "components/card/render.tsx": "export default () => null;",
      });

      const directory = path.join(root, "components/card");
      const file = path.join(directory, form);

      const options = resolveOptions({
        cwd: root,
        root,
        runtime: "runtime.ts",
      });

      const plugin = framework(options);
      const server = createWatchedServer();
      plugin.configureServer(server);
      context.after(plugin.closeServer.bind(undefined));
      compileRender(plugin, directory, hookContext);

      const active = activate(layer);

      put(root, [`components/card/${form}`, active]);
      server.watcher.emit("change", file);
      await settle();
      assert.equal(server.sent.length, 1, form);
      assert.ok(
        staleRendersOf(options, file).includes(
          path.join(directory, "render.tsx"),
        ),
        form,
      );

      compileRender(plugin, directory, hookContext);
      put(root, [`components/card/${form}`, "export type Metadata = string;"]);
      server.watcher.emit("change", file);
      await settle();
      assert.equal(server.sent.length, 2, form);
      assert.deepEqual(server.errors, []);
    }
  }
};

await test(
  "same-path callable edits rebuild folder entries and their renders",
  verifyActivation,
);

/** Records, each time the server reloads the page, when the render's module was last dropped. */
export const recordReload = (
  reloads: number[],
  render: EnvironmentModuleNode,
) => reloads.push(render.lastInvalidationTimestamp);

/** Whether the page asks for the folder's module again before the burst: the hot update reloaded it, or left it to Vite to update in place. */
export const isRequestedAgain = (
  handled: readonly EnvironmentModuleNode[] | undefined,
  reloaded: boolean,
) => handled === undefined || reloaded;

// The audit of 26c8111: a flat state.ts or handlers.ts that gained or lost
// its export reloaded the page, or updated it in place, before the burst dropped the render compiled
// for the old features. The page asked for the folder's module again, which recorded the new
// features, so the burst saw no change and the render stayed stale.
export const verifyLiveActivation = async (context: TestContext) => {
  for (const layer of ["state", "handlers"]) {
    const root = rootOf(context, {
      [`components/card/${layer}.ts`]: "export type Metadata = string;",
      "components/card/render.tsx": "export default () => null;",
    });

    const directory = path.join(root, "components/card");
    const file = path.join(directory, `${layer}.ts`);
    const config = await resolveConfig({ configFile: false, root }, "serve");

    const { moduleGraph } = new DevEnvironment("client", config, {
      hot: false,
    });

    const render = moduleGraph.createFileOnlyEntry(
      path.join(directory, "render.tsx"),
    );

    const reloads: number[] = [];
    const hot = { send: recordReload.bind(undefined, reloads, render) };
    const environment = { hot, moduleGraph };

    const server = {
      ...createWatchedServer(),
      environments: { client: environment },
    };

    const plugin = framework(
      resolveOptions({ cwd: root, root, runtime: "runtime.ts" }),
    );

    plugin.configureServer(server);
    context.after(plugin.closeServer.bind(undefined));
    compileRender(plugin, directory, hookContext);

    for (const code of [activate(layer), "export type Metadata = string;"]) {
      const start = Date.now();
      const before = reloads.length;

      put(root, [`components/card/${layer}.ts`, code]);
      const handled = plugin.hotUpdate.call({ environment }, { file });

      if (isRequestedAgain(handled, reloads.length > before))
        compileRender(plugin, directory, hookContext);

      server.watcher.emit("change", file);
      await settle();

      assert.ok(
        reloads.length > before && (reloads.at(-1) ?? 0) >= start,
        `${layer}: ${JSON.stringify({ reloads: reloads.slice(before), start })}`,
      );

      // The reloaded page asks for the folder's module, which records the features it now has.
      compileRender(plugin, directory, hookContext);
    }

    assert.deepEqual(server.errors, []);
  }
};

await test(
  "a flat state.ts or handlers.ts that gains or loses its export drops the render before the page reloads",
  verifyLiveActivation,
);

export const verifyStaleLayers = (context: TestContext) => {
  const root = rootOf(context, {
    "components/card/error/index.tsx": "export default () => null;",
    "components/card/placeholder.tsx": "export default () => null;",
    "components/card/render.tsx": "export default () => null;",
    "components/card/state/helpers.ts": "export const open = () => true;",
  });

  const options = resolveOptions({ cwd: root, root, runtime: "runtime.ts" });
  const file = path.join(root, "components/card/state/index.ts");
  put(root, ["components/card/state/index.ts", "export default () => ({});"]);

  assert.deepEqual(staleRendersOf(options, file).sort(), [
    path.join(root, "components/card/error/index.tsx"),
    path.join(root, "components/card/placeholder.tsx"),
    path.join(root, "components/card/render.tsx"),
  ]);
};

await test(
  "adding a folder-form flow invalidates every enhanced layer of its folder",
  verifyStaleLayers,
);

export const verifyInheritedRead = async (context: TestContext) => {
  for (const form of ["async.ts", "async/index.ts"]) {
    const root = rootOf(context, {
      "components/app/render.tsx": "export default () => null;",
      "components/app/routes/report/components/card/render.tsx":
        "export default ({ routes }) => routes;",
      "components/app/routes/report/render.tsx": "export default () => null;",
    });

    const file = path.join(
      root,
      "components/app/routes/report/components/card/render.tsx",
    );

    const read = path.join(root, "components/app/routes/report", form);
    const server = createWatchedServer();
    const config = await resolveConfig({ configFile: false, root }, "serve");
    const environment = new DevEnvironment("client", config, { hot: false });
    const module = environment.moduleGraph.createFileOnlyEntry(file);

    const watched = {
      ...server,
      environments: {
        client: {
          hot: server.environments.client.hot,
          moduleGraph: environment.moduleGraph,
        },
      },
    };

    const options = resolveOptions({ cwd: root, root, runtime: "runtime.ts" });

    environment.moduleGraph.idToModuleMap.set(file, module);
    put(root, [
      `components/app/routes/report/${form}`,
      "export default () => 1;",
    ]);
    module.transformResult = { code: "before adding read", map: null };
    reload(watched, options, [read]);
    assert.equal(module.transformResult, null, form);
    assert.ok(module.lastInvalidationTimestamp > 0);

    rmSync(read);
    module.transformResult = { code: "before removing read", map: null };
    reload(watched, options, [read]);
    assert.equal(module.transformResult, null, form);
  }
};

await test(
  "a structural reload drops descendant layers that gain or lose a nearest read",
  verifyInheritedRead,
);

export const verifyInvalidation = async (context: TestContext) => {
  for (const form of ["async.ts", "async/index.ts"]) {
    const root = rootOf(context, {
      [`components/panel/${form}`]:
        "export const save = () => () => Promise.resolve();",
      "components/panel/handlers.ts":
        "export const choose = ({ async: { save } }) => () => save();",
      "components/panel/render.tsx": "export default () => null;",
      "components/panel/state/index.ts":
        "export default ({ async: { save } }) => ({ idle: { invoke: { src: save } } });",
    });

    const directory = path.join(root, "components/panel");
    const plugin = framework({ cwd: root, root, runtime: "runtime.ts" });
    const config = await resolveConfig({ configFile: false, root }, "serve");

    const { moduleGraph } = new DevEnvironment("client", config, {
      hot: false,
    });

    const modules: EnvironmentModuleNode[] = [];

    for (const layer of ["handlers.ts", "state/index.ts"]) {
      const file = path.join(directory, layer);
      const module = moduleGraph.createFileOnlyEntry(file);

      const code = plugin.transform.call(
        hookContext,
        readFileSync(file, "utf8"),
        file,
      )?.code;

      assert.ok(code);
      module.transformResult = { code, map: null };
      moduleGraph.idToModuleMap.set(file, module);
      modules.push(module);
    }

    compileRender(plugin, directory, hookContext);
    put(root, [
      `components/panel/${form}`,
      "export const cancel = () => () => Promise.resolve();",
    ]);
    const hot = createHotContext();

    const updated = plugin.hotUpdate.call(
      { environment: { hot: hot.environment.hot, moduleGraph } },
      { file: path.join(directory, form) },
    );

    assert.deepEqual(updated, [modules[1], modules[0]]);

    for (const module of modules) {
      assert.equal(module.transformResult, null);
      assert.ok(module.file);
      assert.throws(
        plugin.transform.bind(
          hookContext,
          readFileSync(module.file, "utf8"),
          module.file,
        ),
        /async.save is not a named operation/,
      );
    }
  }
};

await test(
  "async export edits invalidate and update cached state and handlers before structural reloads",
  verifyInvalidation,
);

export const verifyImporterReload = async (context: TestContext) => {
  const root = rootOf(context, {
    "components/app/render.tsx": "export default () => null;",
    "components/app/routes/report/render.tsx": "export default () => null;",
    "components/app/routes/stock/components/child/i18n.ts":
      'export default { title: "Child" };',
    "components/app/routes/stock/components/child/render.tsx":
      "export default () => null;",
    "components/app/routes/stock/render.tsx":
      'import Child from "./components/child"; export default () => <Child />;',
  });

  const options = resolveOptions({ cwd: root, root, runtime: "runtime.ts" });
  const plugin = framework(options);
  const config = await resolveConfig({ configFile: false, root }, "serve");
  const { moduleGraph } = new DevEnvironment("client", config, { hot: false });
  const stock = path.join(root, "components/app/routes/stock");
  const child = path.join(stock, "components/child");

  const parent = moduleGraph.createFileOnlyEntry(
    path.join(stock, "render.tsx"),
  );

  const dependency = moduleGraph.createFileOnlyEntry(
    path.join(child, "render.tsx"),
  );

  const catalog = moduleGraph.createFileOnlyEntry(path.join(child, "i18n.ts"));

  const unrelated = moduleGraph.createFileOnlyEntry(
    path.join(root, "components/app/routes/report/render.tsx"),
  );

  const before = compileRender(plugin, stock, hookContext);

  const messages = plugin.transform.call(
    hookContext,
    readFileSync(path.join(child, "i18n.ts"), "utf8"),
    path.join(child, "i18n.ts"),
  )?.code;

  assert.ok(messages);
  catalog.transformResult = { code: messages, map: null };
  moduleGraph.idToModuleMap.set(path.join(child, "i18n.ts"), catalog);

  assert.ok(before);
  parent.transformResult = { code: before, map: null };
  unrelated.transformResult = { code: "retained", map: null };
  await moduleGraph.updateModuleInfo(
    parent,
    new Set([dependency]),
    null,
    new Set(),
    null,
    false,
    new Set([dependency.url]),
  );
  moduleGraph.idToModuleMap.set(path.join(stock, "render.tsx"), parent);
  moduleGraph.idToModuleMap.set(path.join(child, "render.tsx"), dependency);
  moduleGraph.idToModuleMap.set(
    path.join(root, "components/app/routes/report/render.tsx"),
    unrelated,
  );
  put(root, [
    "components/app/routes/stock/components/child/async.ts",
    "export default () => Promise.resolve(1);",
  ]);
  const server = createWatchedServer();

  reload(
    {
      ...server,
      environments: {
        client: { hot: server.environments.client.hot, moduleGraph },
      },
    },
    options,
    [path.join(child, "async.ts")],
  );

  assert.equal(unrelated.transformResult?.code, "retained");
  assert.equal(unrelated.lastInvalidationTimestamp, 0);
  assert.equal(parent.transformResult, null);
  assert.ok("invalidationState" in parent);
  assert.equal(parent.invalidationState, "HARD_INVALIDATED");
  assert.match(
    compileRender(plugin, stock, hookContext) ?? "",
    /const hold0 = useChildRead0\(\)/,
  );

  // A new catalog file has no importer until its source messages compile again.
  catalog.transformResult = { code: messages, map: null };
  put(root, [
    "components/app/routes/stock/components/child/i18n/pt-br.json",
    '{"components/app/routes/stock/components/child/title":"Filho"}',
  ]);
  reload(
    {
      ...server,
      environments: {
        client: { hot: server.environments.client.hot, moduleGraph },
      },
    },
    options,
    [path.join(child, "i18n/pt-br.json")],
  );
  assert.equal(catalog.transformResult, null);
  assert.equal(unrelated.transformResult?.code, "retained");
  assert.match(
    plugin.transform.call(
      hookContext,
      readFileSync(path.join(child, "i18n.ts"), "utf8"),
      path.join(child, "i18n.ts"),
    )?.code ?? "",
    /pt-br\.json/,
  );
};

await test(
  "structural reload recompiles importing parents and retains unrelated routes",
  verifyImporterReload,
);

export function ignore() {
  return undefined;
}

export const verifyComponentExports = (context: TestContext) => {
  const root = rootOf(context, {
    "components/app/render.tsx":
      "export default ({ routes: { outlet } }) => outlet;",
    "components/app/routes/report/async.ts": "export default async () => 1;",
    "components/app/routes/report/components/panel/async/index.ts":
      "export default async () => 2;",
    "components/app/routes/report/components/panel/render.tsx":
      "export default () => null;",
    "components/app/routes/report/components/panel/style/skins/default.ts":
      'export default () => "color: red";',
    "components/app/routes/report/error.tsx": "export default () => null;",
    "components/app/routes/report/placeholder.tsx":
      "export default () => null;",
    "components/app/routes/report/render.tsx":
      'import Panel from "./components/panel"; export default () => <Panel />;',
    "components/app/routes/report/style/skins/default.ts":
      'export default () => "color: blue";',
    "components/root/render.tsx": "export default () => null;",
  });

  const plugin = framework({ cwd: root, root, runtime: "runtime.ts" });

  for (const folder of [
    "root",
    "app/routes/report",
    "app/routes/report/components/panel",
  ]) {
    const code =
      compileRender(plugin, path.join(root, "components", folder)) ?? "";

    const program = parseAst(code, { lang: "tsx" });

    for (const statement of program.body) {
      if (statement.type !== "ExportNamedDeclaration") continue;

      assert.equal(statement.declaration?.type, "FunctionDeclaration", code);

      if (statement.declaration?.type === "FunctionDeclaration")
        assert.match(statement.declaration.id?.name ?? "", /^[A-Z]/, code);
    }
  }
};

await test(
  "generated render and Root exports contain only components for Fast Refresh",
  verifyComponentExports,
);

await test("a folder's cache key follows its props layer, so a warm module cache cannot keep the old render", (context) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-cache-key-"));
  context.after(rmSync.bind(undefined, cwd, { force: true, recursive: true }));
  const dir = path.join(cwd, "src/components/card");
  const options = resolveOptions({ cwd, root: "src", runtime: "runtime.ts" });
  const plugin = framework({ cwd, root: "src", runtime: "runtime.ts" });
  const render = path.join(dir, "render.tsx");

  put(cwd, ["src/components/card/render.tsx", "export default () => <p />;\n"]);
  put(cwd, [
    "src/components/card/props.ts",
    "export default () => ({ label: 'one' });\n",
  ]);

  const keyBefore = cacheKeyOf(options, { id: render });
  const outputBefore = compileRender(plugin, dir);

  put(cwd, [
    "src/components/card/props.ts",
    "export type Props = { label: string };\n",
  ]);

  assert.notEqual(cacheKeyOf(options, { id: render }), keyBefore);
  assert.notEqual(compileRender(plugin, dir), outputBefore);
});
