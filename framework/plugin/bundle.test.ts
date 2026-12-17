import babel from "@rolldown/plugin-babel";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import type { Profiler } from "node:inspector";
import { Session } from "node:inspector/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { build, createServer } from "vite";
import type { Plugin, Rolldown } from "vite";

import { scanRoutes } from "#framework/shared/routes.ts";

import core from "./core.ts";
import { leaves } from "./fixture.ts";
import framework, {
  locateStateDeclaration,
  resolveOptions,
  writeSessionDeclaration,
} from "./index.ts";
import pages, { emit as emitPages, readsClient } from "./pages.ts";
import { planRegistry } from "./registry.ts";
import routeData from "./route-data.ts";
import {
  CLASSIFICATION,
  isChild,
  isNested,
  isTop,
  planRoute,
} from "./routes.ts";
import type { Planned } from "./routes.ts";

export const runtime = path.resolve(import.meta.dirname, "../runtime/index.ts");
export const modules = path.resolve(import.meta.dirname, "../../node_modules");

// The bundle budget accepts the measured loader excess and permits no later growth.
export const READING_RAW_BYTE_BUDGET = 1472;
export const READING_GZIP_BYTE_BUDGET = 812;

export const CLASSIFICATION_BUILD_PROGRAM_BUDGET = 43;

function fixture(t: TestContext, sources: Record<string, string>) {
  const cwd = realpathSync(
    mkdtempSync(path.join(tmpdir(), "framework-bundle-")),
  );

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  symlinkSync(modules, path.join(cwd, "node_modules"), "junction");

  for (const [file, code] of Object.entries(sources)) {
    const target = path.join(cwd, "src", file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, code);
  }

  return cwd;
}

export const readCode = ({ code }: Rolldown.OutputChunk) => code;

export const classificationFixture = (context: TestContext) =>
  fixture(context, {
    ...leaves,
    "components/app/render.tsx":
      "export default ({ routes: { outlet } }) => outlet;",
    "components/app/routes/first/async.ts":
      "export default ({ services: { rates: { read } } }) => read();",
    "components/app/routes/first/render.tsx":
      "export default ({ routes: { data } }) => data;",
    "components/app/routes/second/async/index.ts":
      "export default ({ services: { rates: { read } } }) => read();",
    "components/app/routes/second/render.tsx":
      "export default ({ routes: { data } }) => data;",
    "components/root/render.tsx":
      'import App from "../app"; export default () => <App />;',
    "main.ts":
      'import Root from "./components/root"; globalThis.fixtureApp = Root;',
    "services/rates/index.ts": "export const read = () => async () => 1;",
  });

export const classificationFiles = (cwd: string) =>
  ["first", "second"].map(classificationFile.bind(undefined, cwd));

export const classificationFile = (cwd: string, name: string) =>
  path.join(
    cwd,
    "src/components/app/routes",
    name,
    name === "first" ? "async.ts" : "async/index.ts",
  );

export const checkClassifications = (files: string[], live: boolean) =>
  function (this: Pick<Rolldown.PluginContext, "getModuleInfo">) {
    for (const file of files)
      assert.equal(this.getModuleInfo(file)?.meta[CLASSIFICATION], live);
  };

export const countCalls = (name: string, script: Profiler.ScriptCoverage) =>
  script.functions.filter(isFunction.bind(undefined, name)).reduce(addCalls, 0);

export const countPrograms = (script: Profiler.ScriptCoverage) =>
  script.functions
    .filter(
      isProgram.bind(undefined, readFileSync(new URL(script.url), "utf8")),
    )
    .reduce(addCalls, 0);

export const isProgram = (source: string, entry: Profiler.FunctionCoverage) =>
  entry.functionName === "createProgram" &&
  source
    .slice(entry.ranges[0]?.startOffset)
    .startsWith("function createProgram(");

export const isFunction = (name: string, entry: Profiler.FunctionCoverage) =>
  entry.functionName === name;

export const addCalls = (total: number, entry: Profiler.FunctionCoverage) =>
  total + (entry.ranges[0]?.count ?? 0);

export const readCoverage = (
  suffix: string,
  scripts: Profiler.ScriptCoverage[],
) => {
  const script = scripts.find(isScript.bind(undefined, suffix));
  assert.ok(script, suffix);

  return script;
};

export const isScript = (suffix: string, script: Profiler.ScriptCoverage) =>
  script.url.endsWith(suffix);

export const verifyClassificationBuilds = async (context: TestContext) => {
  const cwd = classificationFixture(context);
  const session = new Session();
  session.connect();

  try {
    await session.post("Profiler.enable");
    await session.post("Profiler.startPreciseCoverage", {
      callCount: true,
      detailed: false,
    });

    for (const live of [false, true]) {
      if (live)
        writeFileSync(
          path.join(cwd, "src/services/rates/index.ts"),
          "export const read = () => async function* () { yield 1; };",
        );

      const chunks = await buildSplit(cwd, false, [
        {
          buildEnd: checkClassifications(classificationFiles(cwd), live),
          name: "check-route-classifications",
        },
      ]);

      const { result } = await session.post("Profiler.takePreciseCoverage");
      const compiler = readCoverage("/typescript/lib/typescript.js", result);
      const routes = readCoverage("/framework/plugin/routes.ts", result);
      const programs = countPrograms(compiler);
      const classificationPrograms = countCalls("readsLive", routes);
      context.diagnostic(
        JSON.stringify({ classificationPrograms, live, programs }),
      );
      assert.equal(classificationPrograms, 2);
      assert.ok(
        programs >= classificationPrograms &&
          programs <= CLASSIFICATION_BUILD_PROGRAM_BUDGET,
      );
      assert.equal(chunks.some(hasFirstLoader), !live);
    }

    await session.post("Profiler.stopPreciseCoverage");
  } finally {
    session.disconnect();
  }
};

export const hasFirstLoader = ({ facadeModuleId }: Rolldown.OutputChunk) =>
  facadeModuleId?.endsWith("/routes/first/loader.js") ?? false;

export const verifyInterimPrograms = async (context: TestContext) => {
  const cwd = fixture(context, {
    ...leaves,
    "components/catalog/async.ts":
      "export default ({ services: { rates: { read } } }) => read();",
    "components/catalog/render.tsx":
      "export default ({ async: { data } }) => <p>{data}</p>;",
    "components/root/render.tsx":
      'import Catalog from "../catalog"; export default () => <Catalog />;',
    "main.ts":
      'import Root from "./components/root"; globalThis.fixtureApp = Root;',
    "services/rates/index.ts": "export const read = () => async () => 1;",
    "services/rates/mocks.ts":
      'export default { read: { typical: "INTERIM_PROGRAM_CHECK" } };',
  });

  const session = new Session();
  session.connect();

  try {
    await session.post("Profiler.enable");
    await session.post("Profiler.startPreciseCoverage", {
      callCount: true,
      detailed: false,
    });
    const chunks = await buildSplit(cwd);
    const { result } = await session.post("Profiler.takePreciseCoverage");
    const routes = readCoverage("/framework/plugin/routes.ts", result);

    assert.match(chunks.map(readCode).join("\n"), /INTERIM_PROGRAM_CHECK/);
    assert.equal(countCalls("readsLive", routes), 1);
    assert.equal(countCalls("createProgram", routes), 1);
  } finally {
    session.disconnect();
  }
};

export async function checkPagePrograms(
  this: Rolldown.PluginContext,
  options: Rolldown.OutputOptions,
  bundle: Rolldown.OutputBundle,
) {
  const session = new Session();
  session.connect();

  try {
    await session.post("Profiler.enable");
    await session.post("Profiler.startPreciseCoverage", {
      callCount: true,
      detailed: false,
    });
    emitPages.call(this, "src", options, bundle);
    const { result } = await session.post("Profiler.takePreciseCoverage");

    const routes = result.find(
      isScript.bind(undefined, "/framework/plugin/routes.ts"),
    );

    const compiler = readCoverage("/typescript/lib/typescript.js", result);

    assert.equal(routes ? countCalls("createProgram", routes) : 0, 0);
    assert.equal(routes ? countCalls("readsLive", routes) : 0, 0);
    assert.equal(countPrograms(compiler), 1, "only the client origin program");
  } finally {
    session.disconnect();
  }
}

export const verifyPagePrograms = async (context: TestContext) => {
  const cwd = classificationFixture(context);
  writeFileSync(path.join(cwd, "index.html"), "<head></head><body></body>");

  const result = await build({
    build: { write: false },
    configFile: false,
    logLevel: "silent",
    plugins: [
      {
        generateBundle: { handler: checkPagePrograms, order: "post" },
        name: "check-page-programs",
      },
    ],
    root: cwd,
  });

  assert.ok(!Array.isArray(result) && "output" in result);
  assert.deepEqual(result.output.map(readOutputName).sort(), [
    "first.html",
    "index.html",
    "second.html",
  ]);
};

export const readOutputName = ({ fileName }: { fileName: string }) => fileName;

export const verifyClientPaths = () => {
  assert.equal(
    readsClient([["clients", "rest", "fetch"]], { folder: "rest/fetch" }),
    true,
  );
  assert.equal(
    readsClient([["clients", "rest", "fetch"]], { folder: "rest/axios" }),
    false,
  );
  assert.equal(
    readsClient([["clients", "rest", "fetch", "get"]], {
      folder: "rest/axios",
    }),
    false,
  );
  assert.equal(
    readsClient([["clients", "rest", "fetchClient"]], {
      folder: "rest/fetch-client",
    }),
    true,
  );
};

export const verifyClientPrefixes = () => {
  for (const folder of ["rest/fetch", "rest/axios"])
    assert.equal(readsClient([["clients", "rest"]], { folder }), true);

  assert.equal(
    readsClient([["clients", "rest"]], { folder: "graphql" }),
    false,
  );
};

export const verifyPageCollision = async (context: TestContext) => {
  const cwd = fixture(context, {});
  writeFileSync(path.join(cwd, "index.html"), "<head></head><body></body>");

  const routePages = pages({ root: "src" });

  const fallback: Plugin = {
    generateBundle: {
      handler(_options, bundle) {
        if (bundle["404.html"])
          this.error(
            "404.html: framework:pages and fixture:pages-fallback both emit this file.",
          );
        this.emitFile({ fileName: "404.html", source: "", type: "asset" });
      },
      order: "post",
    },
    name: "fixture:pages-fallback",
  };

  const options = {
    build: { write: false },
    configFile: false as const,
    logLevel: "silent" as const,
    plugins: [routePages, fallback],
    root: cwd,
  };

  const result = await build(options);
  assert.ok(!Array.isArray(result) && "output" in result);
  assert.deepEqual(result.output.map(readOutputName).sort(), [
    "404.html",
    "index.html",
  ]);

  const directory = path.join(cwd, "src/components/app/routes/404");
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    path.join(directory, "render.tsx"),
    "export default () => null;",
  );
  writeFileSync(
    path.join(cwd, "src/components/app/render.tsx"),
    "export default () => null;",
  );

  await assert.rejects(
    build(options),
    /404\.html.*framework:pages.*fixture:pages-fallback/,
  );

  await assert.rejects(
    build({ ...options, plugins: [fallback, routePages] }),
    /404\.html.*framework:pages.*components\/app\/routes\/404/,
  );
};

export const verifyClassificationChanges = async (context: TestContext) => {
  const cwd = classificationFixture(context);

  const server = await createServer({
    configFile: false,
    logLevel: "silent",
    plugins: [
      core({ root: path.join(cwd, "src"), runtime }),
      framework({ cwd, root: "src", runtime }),
    ],
    root: cwd,
    server: { watch: null, ws: false },
  });

  try {
    const container = server.environments.client.pluginContainer;
    await container.buildStart();
    const file = classificationFiles(cwd)[1];
    assert.ok(file);
    const service = path.join(cwd, "src/services/rates/index.ts");
    const root = path.join(cwd, "src/components/root/render.tsx");
    assert.equal(
      container.getModuleInfo(file)?.meta[CLASSIFICATION],
      undefined,
    );
    const finite = await server.transformRequest(root);
    await server.transformRequest(file);
    assert.equal(container.getModuleInfo(file)?.meta[CLASSIFICATION], false);

    const loader = /function loadFrameworkLoader1\(/;

    assert.match(finite?.code ?? "", loader);

    writeFileSync(
      service,
      "export const read = () => async function* () { yield 1; };",
    );
    await container.watchChange(service, { event: "update" });
    assert.equal(
      container.getModuleInfo(file)?.meta[CLASSIFICATION],
      undefined,
    );
    const streaming = await server.transformRequest(root);
    const liveRead = await server.transformRequest(file);
    assert.equal(container.getModuleInfo(file)?.meta[CLASSIFICATION], true);
    assert.doesNotMatch(streaming?.code ?? "", loader);
    assert.match(
      liveRead?.code ?? "",
      /loadRead\.bind\(undefined, injection\), undefined, undefined, true\)/,
    );

    writeFileSync(file, "export default async () => 1;");
    await container.watchChange(file, { event: "update" });
    assert.equal(
      container.getModuleInfo(file)?.meta[CLASSIFICATION],
      undefined,
    );
    const edited = await server.transformRequest(root);
    assert.match(edited?.code ?? "", loader);

    const compiled = await server.transformRequest(file);
    assert.equal(container.getModuleInfo(file)?.meta[CLASSIFICATION], false);
    assert.match(compiled?.code ?? "", /refetchOnMount: false/);
  } finally {
    await server.close();
  }
};

export const verifyUnreadSibling = async (context: TestContext) => {
  const cwd = fixture(context, {
    ...leaves,
    "clients/unused/index.ts":
      "export default () => { throw new Error('UNREAD_SIBLING_CLIENT_INITIALIZED'); };",
    "components/first/async.ts":
      "export default async ({ services: { billing: { list } } }) => list();",
    "components/first/render.tsx":
      "export default ({ routes: { data } }) => <p>{data}</p>;",
    "components/first/services/billing/index.ts":
      "export const list = (): (() => Promise<string>) => Promise.resolve.bind(Promise, 'FIRST_SERVICE');",
    "components/root/render.tsx":
      'import First from "@/components/first"; export default () => <First />;',
    "components/second/render.tsx": "export default () => null;",
    "components/second/services/billing/index.ts":
      "export const list = ({ clients: { unused } }): (() => unknown) => unused;",
    "main.ts":
      'import Root from "./components/root"; globalThis.fixtureApp = Root;',
  });

  const result = await build({
    build: {
      reportCompressedSize: false,
      rolldownOptions: { input: path.join(cwd, "src/main.ts") },
      write: false,
    },
    cacheDir: path.join(cwd, ".vite"),
    configFile: false,
    logLevel: "silent",
    plugins: [
      core({ root: path.join(cwd, "src"), runtime }),
      framework({ cwd, root: "src", runtime }),
    ],
    root: cwd,
  });

  assert.ok(!Array.isArray(result) && "output" in result);
  const code = result.output.filter(isChunk).map(readCode).join("\n");
  assert.match(code, /FIRST_SERVICE/);
  assert.equal(code.includes("UNREAD_SIBLING_CLIENT_INITIALIZED"), false);

  const plan = planRegistry(path.join(cwd, "src"));
  assert.equal(plan.clients[0]?.used, false);
  assert.deepEqual(plan.services.map(readServiceUsage), [true, false]);
};

export const readServiceUsage = ({ used }: { used: boolean }) => used;

export const hasFacade = (file: string, chunk: Rolldown.OutputChunk) =>
  chunk.facadeModuleId === file;

// Services as hooks: a module is in the bundle only if something imports
// it. Root holds the clients the services read; a service in use is made whole, every operation of it,
// by its one hook; a service nothing reads, and its top-level side effects, stay out.
await test("the production bundle carries only what is imported and defers static route views", async (t) => {
  const cwd = fixture(t, {
    ...leaves,
    "clients/inventory/index.ts":
      'export default () => ({ get: () => "USED_CLIENT" });',
    "clients/unused/index.ts": 'export default () => "UNUSED_CLIENT";',
    "clients/unused/meta.ts":
      'export default () => ({ exportAs: "inventory" });',
    "components/app/render.tsx":
      "export default ({ routes: { outlet } }) => outlet;",
    "components/app/routes/deferred/render.tsx":
      'export default ({ routes: { outlet } }) => [outlet, "DEFERRED_VIEW"];',
    "components/app/routes/deferred/routes/:id/components/shell/render.tsx":
      "export default ({ children }) => <section>DEFERRED_DIALOG_SHELL:{children}</section>;",
    "components/app/routes/deferred/routes/:id/error.tsx":
      'import Shell from "./components/shell"; export default () => <Shell>DEFERRED_CHILD_FAILURE</Shell>;',
    "components/app/routes/deferred/routes/:id/render.tsx":
      'export default ({ routes: { outlet } }) => [outlet, "DEFERRED_PARAMETER"];',
    "components/app/routes/deferred/routes/:id/routes/leaf/error.tsx":
      'export default () => "DEFERRED_GRANDCHILD_FAILURE";',
    "components/app/routes/deferred/routes/:id/routes/leaf/render.tsx":
      'export default () => "DEFERRED_GRANDCHILD_VIEW";',
    "components/app/routes/deferred/routes/:id/style.ts":
      'export default () => "DEFERRED_SINGLE_STYLE";',
    "components/app/routes/deferred/style/index.ts":
      'export default () => "DEFERRED_SHARED_STYLE";',
    "components/app/routes/deferred/style/skins/default/index.ts":
      'export default () => "DEFERRED_SKIN";',
    "components/app/routes/global/error.tsx": "export default () => null;",
    "components/app/routes/global/render.tsx":
      'export default () => "DEFERRED_GLOBAL_VIEW";',
    "components/app/routes/global/style.ts":
      'export const scope = "global"; export default () => "DEFERRED_GLOBAL_STYLE";',
    "components/app/routes/global/style/skins/default.ts":
      'export default () => "EAGER_GLOBAL_DEFAULT_SKIN";',
    "components/app/routes/index/render.tsx":
      'export default () => "EAGER_INDEX";',
    "components/app/routes/recoverable/error.tsx":
      "export default ({ className, error: { message }, i18n: { failed }, resetErrorBoundary }) => <button className={className} onClick={resetErrorBoundary}>EAGER_ERROR_LAYER:{failed}:{message}</button>;",
    "components/app/routes/recoverable/i18n.ts":
      'export default { failed: "EAGER_ERROR_MESSAGES" };',
    "components/app/routes/recoverable/i18n/pt-br.json":
      '{"components/app/routes/recoverable/failed":"EAGER_ERROR_PORTUGUESE"}',
    "components/app/routes/recoverable/placeholder.tsx":
      'export default () => "DEFERRED_RECOVERABLE_PLACEHOLDER";',
    "components/app/routes/recoverable/props.ts":
      'export default () => ({ label: "DEFERRED_RECOVERABLE_PROPS" });',
    "components/app/routes/recoverable/render.tsx":
      "export default ({ label }) => <p>DEFERRED_RECOVERABLE_VIEW:{label}</p>;",
    "components/app/routes/recoverable/style.ts":
      'export default () => "EAGER_ERROR_STYLE";',
    "components/app/routes/recoverable/style/skins/dark.ts":
      'export default () => "EAGER_ERROR_DARK_SKIN";',
    "components/app/routes/recoverable/style/skins/default.ts":
      'export default () => "EAGER_ERROR_DEFAULT_SKIN";',
    "components/app/routes/report/async/index.ts":
      "export default ({ services: reads }) => reads.report.load();",
    "components/app/routes/report/render.tsx":
      "export default ({ routes: { data } }) => data;",
    "components/root/render.tsx":
      'import App from "@/components/app";\nexport default () => <App />;',
    "main.ts":
      'import Root from "./components/root"; globalThis.fixtureApp = Root;',
    "services/details/index.ts":
      "export const get = ({ clients: { inventory } }) => () => inventory.get();",
    "services/initialization/index.ts": `
    globalThis.bundleFixture = "PRESERVED_INITIALIZATION";
    export default () => () => "UNUSED_INITIALIZATION_OPERATION";
  `,
    "services/report/index.ts": `
    export const load = ({ services }) => () => services.details["get"]() + "USED_OPERATION";
    export const edit = () => () => "UNUSED_OPERATION";
  `,
    "services/unused/index.ts": 'export default () => () => "UNUSED_SERVICE";',
  });

  const result = await build({
    build: {
      reportCompressedSize: false,
      rolldownOptions: { input: path.join(cwd, "src/main.ts") },
      write: false,
    },
    cacheDir: path.join(cwd, ".vite"),
    configFile: false,
    logLevel: "silent",
    // Root's providers read the environment and the session, which the core plugins serve.
    plugins: [
      core({ root: path.join(cwd, "src"), runtime }),
      framework({ cwd, root: "src", runtime }),
    ],
    root: cwd,
  });

  const chunks = [result]
    .flat()
    .flatMap((build) => {
      if (!("output" in build)) throw new Error("Expected a production bundle");

      return build.output;
    })
    .filter(
      (output): output is Rolldown.OutputChunk => output.type === "chunk",
    );

  const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const initial = new Set<Rolldown.OutputChunk>();

  const visit = (chunk: Rolldown.OutputChunk | undefined) => {
    if (!chunk || initial.has(chunk)) return;

    initial.add(chunk);

    for (const imported of chunk.imports) visit(byName.get(imported));
  };

  visit(chunks.find(({ isEntry }) => isEntry));
  const startup = [...initial].map(({ code }) => code).join("\n");
  const bundle = chunks.map(({ code }) => code).join("\n");

  assert.match(startup, /EAGER_INDEX/);
  assert.doesNotMatch(startup, /EAGER_ERROR_LAYER/);
  assert.doesNotMatch(startup, /EAGER_ERROR_MESSAGES/);
  assert.doesNotMatch(startup, /EAGER_ERROR_PORTUGUESE/);
  assert.doesNotMatch(startup, /EAGER_ERROR_STYLE/);
  assert.doesNotMatch(startup, /EAGER_ERROR_DEFAULT_SKIN/);
  assert.doesNotMatch(startup, /EAGER_ERROR_DARK_SKIN/);
  assert.doesNotMatch(startup, /EAGER_GLOBAL_DEFAULT_SKIN/);
  assert.doesNotMatch(startup, /DEFERRED_/);
  assert.match(bundle, /EAGER_ERROR_LAYER/);
  assert.match(bundle, /EAGER_ERROR_MESSAGES/);
  assert.match(bundle, /EAGER_ERROR_PORTUGUESE/);
  assert.match(bundle, /EAGER_ERROR_STYLE/);
  assert.match(bundle, /EAGER_ERROR_DEFAULT_SKIN/);
  assert.match(bundle, /EAGER_ERROR_DARK_SKIN/);
  assert.match(bundle, /EAGER_GLOBAL_DEFAULT_SKIN/);
  assert.match(bundle, /DEFERRED_GLOBAL_STYLE/);
  assert.match(bundle, /DEFERRED_RECOVERABLE_VIEW/);
  assert.match(bundle, /DEFERRED_RECOVERABLE_PROPS/);
  assert.match(bundle, /DEFERRED_RECOVERABLE_PLACEHOLDER/);
  assert.match(bundle, /DEFERRED_VIEW/);
  assert.match(bundle, /DEFERRED_PARAMETER/);
  assert.match(bundle, /DEFERRED_CHILD_FAILURE/);
  assert.match(bundle, /DEFERRED_DIALOG_SHELL/);
  assert.match(bundle, /DEFERRED_GRANDCHILD_FAILURE/);

  initial.clear();
  visit(
    chunks.find(
      hasFacade.bind(
        undefined,
        path.join(cwd, "src/components/app/routes/deferred/render.tsx"),
      ),
    ),
  );
  const parent = [...initial].map(readCode).join("\n");

  assert.doesNotMatch(
    parent,
    /DEFERRED_CHILD_FAILURE|DEFERRED_DIALOG_SHELL|DEFERRED_PARAMETER|DEFERRED_GRANDCHILD_FAILURE|DEFERRED_GRANDCHILD_VIEW|DEFERRED_SKIN/,
  );

  initial.clear();
  visit(
    chunks.find(
      hasFacade.bind(
        undefined,
        path.join(
          cwd,
          "src/components/app/routes/deferred/routes/:id/render.tsx",
        ),
      ),
    ),
  );
  const child = [...initial].map(readCode).join("\n");

  assert.doesNotMatch(
    child,
    /DEFERRED_GRANDCHILD_FAILURE|DEFERRED_GRANDCHILD_VIEW/,
  );
  assert.match(bundle, /DEFERRED_SINGLE_STYLE/);
  assert.match(bundle, /DEFERRED_SHARED_STYLE/);
  assert.match(bundle, /DEFERRED_SKIN/);
  assert.match(bundle, /USED_OPERATION/);
  assert.match(bundle, /USED_CLIENT/);
  // The report service is in use, and its one hook makes every operation of it.
  assert.match(bundle, /UNUSED_OPERATION/);
  assert.doesNotMatch(
    bundle,
    /UNUSED_SERVICE|UNUSED_CLIENT|UNUSED_INITIALIZATION|PRESERVED_INITIALIZATION/,
  );
  assert.ok(
    chunks.every(({ moduleIds }) =>
      moduleIds.every(
        (id) => !/\/(clients|services)\/unused\/index\.ts$/.test(id),
      ),
    ),
  );
});

await test("an opaque branch keeps its operations and aliases keep their lexical scope", (t) => {
  const cwd = fixture(t, {
    "components/app/handlers.ts": `
      export const clicked = ({ services: reads }) => () => {
        const shadow = (reads) => reads.extra.someMethod();
        return Object.keys(reads.stock).map(shadow);
      };
    `,
    "components/app/render.tsx": "export default () => null;",
    "services/extra/index.ts": "export const someMethod = () => () => 5;",
    "services/stock/history/index.ts":
      "export default () => () => 4; export type Snapshot = string;",
    "services/stock/index.ts": `
      import type { Snapshot } from "./history/index";
      export type { Snapshot };
      export default () => () => 1;
      export const add = () => () => 2;
      export const remove = () => () => 3;
    `,
  });

  const { services } = planRegistry(path.join(cwd, "src"));

  assert.deepEqual(
    services.map(({ exports, segments, used }) => [
      segments.join("."),
      exports,
      used,
    ]),
    [
      ["extra", [], false],
      ["stock", ["add", "default", "remove"], true],
      ["stock.history", ["default"], true],
    ],
  );
});

export { fixture };

export const verifyNamespaceReads = (context: TestContext) => {
  const cwd = fixture(context, {
    "clients/inventory/index.ts": "export default () => ({ get: () => 1 });",
    "clients/unused/index.ts": "export default () => null;",
    "components/app/async.ts":
      "export default ({ services: { stock } }) => stock.load();",
    "components/app/render.tsx": "export default () => null;",
    "services/stock/index.ts": `
      export const load = ({ services: { stock } }) => () => stock["recent"]();
      export const recent = ({ clients: { inventory } }) => () => inventory.get();
      export const deadline = (signal) => signal;
    `,
  });

  const { clients, services } = planRegistry(path.join(cwd, "src"));

  assert.deepEqual(services[0]?.exports, ["load", "recent"]);

  for (const { folder, used } of clients)
    assert.equal(used, folder === "inventory", folder);
};

await test(
  "a service namespace bound whole demands only the members read by layers and operations",
  verifyNamespaceReads,
);

export const verifyNamespaceEscapes = (context: TestContext) => {
  for (const expression of [
    "consume(stock)",
    "({ ...stock })",
    "stock[key]",
    "stock",
  ]) {
    const cwd = fixture(context, {
      "components/app/async.ts": `export default ({ services: { stock } }) => ${expression};`,
      "components/app/render.tsx": "export default () => null;",
      "services/stock/index.ts": `
        export const load = () => () => 1;
        export const remove = () => () => 2;
      `,
      "services/unused/index.ts": "export const load = () => () => 3;",
    });

    const { services } = planRegistry(path.join(cwd, "src"));

    assert.deepEqual(services[0]?.exports, ["load", "remove"], expression);
    assert.deepEqual(services[1]?.exports, [], expression);
  }
};

await test(
  "a service namespace that escapes keeps its whole path",
  verifyNamespaceEscapes,
);

export const verifyDeepClient = (context: TestContext) => {
  const cwd = fixture(context, {
    "clients/inventory/index.ts": "export default () => ({ get: () => 1 });",
    "clients/unused/index.ts": "export default () => null;",
    "components/app/async.ts":
      "export default ({ services: { stock: { load } } }) => load();",
    "components/app/render.tsx": "export default () => null;",
    "services/stock/index.ts":
      "export const load = ({ clients: { inventory: { get } } }) => () => get();",
  });

  const { clients, services } = planRegistry(path.join(cwd, "src"));

  assert.deepEqual(services[0]?.exports, ["load"]);

  for (const { folder, used } of clients)
    assert.equal(used, folder === "inventory", folder);
};

await test(
  "an operation calls a client member bound three levels deep",
  verifyDeepClient,
);

export const verifyOpaqueInjections = (context: TestContext) => {
  for (const source of [
    "export default (input) => consume(input);",
    "export default ({ ...input }) => input;",
    "export default (...input) => input;",
    "export default () => arguments[0];",
  ]) {
    const cwd = fixture(context, {
      "clients/inventory/index.ts": "export default () => null;",
      "clients/unused/index.ts": "export default () => null;",
      "components/app/async.ts": source,
      "components/app/render.tsx": "export default () => null;",
      "services/stock/index.ts": "export const load = () => () => 1;",
    });

    const { clients, services } = planRegistry(path.join(cwd, "src"));

    assert.deepEqual(services[0]?.exports, ["load"], source);

    for (const { used } of clients) assert.equal(used, true, source);
  }
};

await test(
  "an injection that cannot be followed demands every client and service",
  verifyOpaqueInjections,
);

export const isChunk = (
  output: Rolldown.OutputAsset | Rolldown.OutputChunk,
): output is Rolldown.OutputChunk => output.type === "chunk";

export const listModules = ({ moduleIds }: Rolldown.OutputChunk) => moduleIds;

export const verifyInert = async (context: TestContext) => {
  const cwd = fixture(context, {
    "components/absent/render.tsx": "export default () => null;",
    "components/flat/async.ts": "export type Metadata = string;",
    "components/flat/error.tsx": "export type Props = { label: string };",
    "components/flat/handlers.ts": "export type Click = () => void;",
    "components/flat/i18n.ts": "export type Metadata = string;",
    "components/flat/placeholder.tsx": "export type Props = { label: string };",
    "components/flat/props.ts": "export type Props = { label: string };",
    "components/flat/render.tsx":
      "export default ({ className }) => <p className={className}>FLAT:</p>;",
    "components/flat/state.ts": "export type Metadata = string;",
    "components/flat/style.ts": "export type Metadata = string;",
    "components/flat/types.ts": "export type Events = { open: {} };",
    "components/nested/async/index.ts": "export type Metadata = string;",
    "components/nested/error/index.tsx":
      "export type Props = { label: string };",
    "components/nested/handlers/index.ts": "export type Click = () => void;",
    "components/nested/i18n/index.ts": "export type Metadata = string;",
    "components/nested/placeholder/index.tsx":
      "export type Props = { label: string };",
    "components/nested/props/index.ts":
      'globalThis.layerObserved = "AUTHORED_LAYER_EFFECT"; export const examples = { plain: { label: "PRESERVED_EXAMPLE" } };',
    "components/nested/render.tsx":
      'export default ({ className }) => "NESTED:" + className;',
    "components/nested/state/index.ts": "export type Metadata = string;",
    "components/nested/style/index.ts": "export type Metadata = string;",
    "components/nested/types.ts": "export type Events = { open: {} };",
    "main.ts":
      'import Absent from "./components/absent"; import Flat from "./components/flat"; import Nested from "./components/nested"; import { examples } from "./components/nested/props"; globalThis.fixtureApp = [Absent, Flat, Nested, examples];',
  });

  const result = await build({
    build: {
      reportCompressedSize: false,
      rolldownOptions: { input: path.join(cwd, "src/main.ts") },
      write: false,
    },
    configFile: false,
    logLevel: "silent",
    plugins: [
      framework({ cwd, root: "src", runtime }),
      react(),
      babel({ presets: [reactCompilerPreset()] }),
    ],
    root: cwd,
  });

  assert.ok(!Array.isArray(result) && "output" in result);
  const chunks = result.output.filter(isChunk);
  const included = chunks.flatMap(listModules).join("\n");

  assert.doesNotMatch(
    included,
    /xstate|react-intl|react-aria|react-query|react-error-boundary|runtime\/statechart/,
  );
  assert.match(chunks.map(readCode).join("\n"), /FLAT:|NESTED:/);
  assert.match(chunks.map(readCode).join("\n"), /PRESERVED_EXAMPLE/);
  assert.match(chunks.map(readCode).join("\n"), /AUTHORED_LAYER_EFFECT/);
  assert.match(included, /react.compiler.runtime/);
};

await test(
  "inert layers add no feature dependencies to the production entry",
  verifyInert,
);

export async function runFixture(
  cwd: string,
  sourceRoot = "src",
  plugins: Plugin[] = [],
) {
  await build({
    build: {
      lib: {
        entry: path.join(
          cwd,
          sourceRoot,
          existsSync(path.join(cwd, sourceRoot, "main.test.ts"))
            ? "main.test.ts"
            : "main.ts",
        ),
        fileName: () => "fixture.mjs",
        formats: ["es"],
      },
      reportCompressedSize: false,
      rolldownOptions: {
        external: ["node:assert/strict"],
        output: { entryFileNames: "fixture.mjs" },
      },
      ssr: true,
    },
    configFile: false,
    logLevel: "silent",
    plugins: [
      core({ root: path.join(cwd, sourceRoot), runtime }),
      framework({ cwd, root: sourceRoot, runtime }),
      ...plugins,
    ],
    root: cwd,
    ssr: { noExternal: true },
  });

  await import(pathToFileURL(path.join(cwd, "dist/fixture.mjs")).href);
}

export const verifySlices = async (context: TestContext) => {
  const cwd = fixture(context, {
    "components/probe/render.tsx": `
      export default ({ session: { settings, settings: { i18n: { locale: { set } } } } }) => {
        set("fr-FR");
        return settings.i18n.locale + ":" + settings.style.skin;
      };
    `,
    "main.ts": `
      import assert from "node:assert/strict";
      import { combineSlices, configureStore } from "@reduxjs/toolkit";
      import { combine } from "${path.join(path.dirname(runtime), "session.ts")}";
      import { frameworkSlice as settings } from "./store/slices/settings/reducers.ts";
      import { "frameworkSlice" as locale } from "./store/slices/settings/i18n/locale";
      import { "frameworkSlice" as skin } from "./store/slices/settings/style/skin";
      import { "frameworkSlice" as recent } from "./store/slices/workspaces/views/saved/recent";
      import { createElement } from "react";
      import { renderToString } from "react-dom/server";
      import { Provider } from "react-redux";
      import Probe from "./components/probe/render.tsx";
      const slices = import.meta.glob("./store/slices/**/index.ts", { eager: true, import: "frameworkSlice" });
      const parents = import.meta.glob("./store/slices/**/reducers.ts", { eager: true });
      const store = configureStore({ reducer: combine(combineSlices(...Object.values(slices)), parents) });
      const start = store.getState();
      assert.deepEqual(start, {
        "settings/i18n/locale": "en-US",
        "settings/style/skin": "default",
        "workspaces/views/saved/recent": []
      });
      assert.equal(locale.name, "settings/i18n/locale");
      assert.equal(locale.reducerPath, "settings/i18n/locale");
      assert.equal(locale.selectors.read(start), "en-US");
      const action = locale.actions.set("pt-BR");
      assert.equal(action.type, "settings/i18n/locale/set");
      assert.ok(locale.actions.set.match(action));
      store.dispatch(action);
      assert.equal(store.getState()["settings/i18n/locale"], "pt-BR");
      assert.equal(store.getState()["workspaces/views/saved/recent"], start["workspaces/views/saved/recent"]);
      store.dispatch(skin.actions.set("dark"));
      store.dispatch(recent.actions.add("north"));
      assert.deepEqual(store.getState()["workspaces/views/saved/recent"], ["north"]);
      store.dispatch(recent.actions.set(["south"]));
      assert.deepEqual(store.getState()["workspaces/views/saved/recent"], ["south"]);
      store.dispatch(recent.actions.set([]));
      assert.deepEqual(store.getState()["workspaces/views/saved/recent"], []);
      const changed = store.getState();
      store.dispatch({ type: "unrelated" });
      assert.equal(store.getState(), changed);
      store.dispatch(locale.actions.set("pt-BR"));
      assert.equal(store.getState(), changed);
      assert.equal(renderToString(createElement(Provider, { store }, createElement(Probe))), "pt-BR:dark");
      assert.equal(store.getState()["settings/i18n/locale"], "fr-FR");
      const beforeParent = store.getState();
      const parentAction = settings.actions.set({ i18n: { locale: "nl-NL" } });
      assert.equal(parentAction.type, "settings/set");
      store.dispatch(parentAction);
      assert.equal(store.getState()["settings/i18n/locale"], "nl-NL");
      assert.equal(store.getState()["settings/style/skin"], "default");
      assert.equal(store.getState()["workspaces/views/saved/recent"], beforeParent["workspaces/views/saved/recent"]);
      store.dispatch(settings.actions.merge({ style: { skin: "dark" } }));
      assert.equal(store.getState()["settings/i18n/locale"], "nl-NL");
      assert.equal(store.getState()["settings/style/skin"], "dark");
    `,
    "store/slices/settings/i18n/locale/index.ts":
      'export default () => "en-US";',
    "store/slices/settings/i18n/locale/reducers.ts":
      "export const set = () => (current) => (next) => next;",
    "store/slices/settings/reducers.ts": `
      export const merge = () => (current) => (next) => ({ ...current, ...next });
    `,
    "store/slices/settings/style/skin/index.ts":
      'export default () => "default";',
    "store/slices/workspaces/views/saved/recent/index.ts":
      "export default () => [];",
    "store/slices/workspaces/views/saved/recent/reducers.ts":
      "export const add = () => (current) => (next) => [...current, next];",
  });

  await runFixture(cwd);
};

await test(
  "flat slices preserve unrelated values and layer reads and writes use selectors and actions",
  verifySlices,
);

export const verifyPersistence = async (context: TestContext) => {
  const cwd = fixture(context, {
    ...leaves,
    "main.ts": `
      import assert from "node:assert/strict";
      import { combineSlices, createSelector } from "@reduxjs/toolkit";
      import { persistStore } from "redux-persist";
      import { create, key } from "${path.join(path.dirname(runtime), "session.ts")}";
      import { frameworkSlice as locale } from "./store/slices/settings/i18n/locale";
      import { frameworkSlice as skin } from "./store/slices/settings/style/skin";
      const reducer = combineSlices(locale, skin);
      export const assemble = (locale, skin) => ({ i18n: { locale }, style: { skin } });
      const select = createSelector([locale.selectors.read, skin.selectors.read], assemble);
      export const get = (entries, name) => Promise.resolve(entries[name] ?? null);
      export const remove = (entries, name) => { delete entries[name]; return Promise.resolve(); };
      export const set = (entries, name, value) => { entries[name] = value; return Promise.resolve(); };
      export const memory = (entries) => ({ getItem: get.bind(undefined, entries), removeItem: remove.bind(undefined, entries), setItem: set.bind(undefined, entries) });
      export const serialize = ([key, value]) => [key, JSON.stringify(value)];
      export const stored = (values, version = 1) => ({ ["persist:" + key]: JSON.stringify(Object.fromEntries(Object.entries({ ...values, _persist: { rehydrated: true, version } }).map(serialize))) });
      export const restore = (store, resolve) => { persistStore(store, undefined, resolve); };
      export const rehydrate = async (entries) => {
        const store = create(memory(entries), reducer);
        await new Promise(restore.bind(undefined, store));
        return store;
      };
      const initial = await rehydrate({});
      assert.deepEqual(select(initial.getState()), { i18n: { locale: "en-US" }, style: { skin: "default" } });
      assert.equal(select(initial.getState()), select(initial.getState()));
      assert.equal(select.recomputations(), 1);
      const early = create(memory(stored({ "settings/i18n/locale": "pt-BR" })), reducer);
      const restoration = new Promise(restore.bind(undefined, early));
      early.dispatch(locale.actions.set("fr-FR"));
      assert.equal(early.getState()["settings/i18n/locale"], "fr-FR");
      await restoration;
      assert.equal(early.getState()["settings/i18n/locale"], "pt-BR");
      early.dispatch(locale.actions.set("en-US"));
      assert.equal(early.getState()["settings/i18n/locale"], "en-US");
      const restored = await rehydrate(stored({ "settings/i18n/locale": "pt-BR" }));
      assert.deepEqual(select(restored.getState()), { i18n: { locale: "pt-BR" }, style: { skin: "default" } });
      const empty = await rehydrate(stored({ "settings/i18n/locale": null }));
      assert.equal(locale.selectors.read(empty.getState()), null);
      const unversioned = await rehydrate({ ["persist:" + key]: JSON.stringify({ settings: JSON.stringify({ i18n: { locale: "pt-BR" } }) }) });
      assert.deepEqual(select(unversioned.getState()), { i18n: { locale: "en-US" }, style: { skin: "default" } });
      const obsolete = await rehydrate(stored({ settings: { i18n: { locale: "pt-BR" }, style: { skin: "dark" } } }, -1));
      assert.deepEqual(select(obsolete.getState()), { i18n: { locale: "en-US" }, style: { skin: "default" } });
      assert.equal(Object.hasOwn(obsolete.getState(), "settings"), false);
    `,
  });

  await runFixture(cwd);
};

await test(
  "persistence restores flat slices, defaults missing slices, preserves null, and discards obsolete nested sessions",
  verifyPersistence,
);

export const verifyRootSession = async (context: TestContext) => {
  const cwd = fixture(context, {
    ...leaves,
    "components/root/render/index.tsx":
      'import { before, after } from "../../../startup"; export default () => [before, after];',
    "main.ts": `
      import assert from "node:assert/strict";
      import { combineSlices, createSlice } from "@reduxjs/toolkit";
      import Root from "./components/root";
      import { before, after } from "./startup";
      import { synchronize } from "${path.resolve(import.meta.dirname, "../storybook/session.ts")}";
      import { configure, refresh, replace as accept, store } from "${path.join(path.dirname(runtime), "session.ts")}";
      import { frameworkSlice as locale } from "./store/slices/settings/i18n/locale";
      import { frameworkSlice as skin } from "./store/slices/settings/style/skin";
      assert.ok(Root);
      assert.equal(before, "en-US");
      assert.equal(after, "pt-BR");
      assert.equal(store.getState()["settings/i18n/locale"], "pt-BR");
      assert.equal(store.getState()["settings/style/skin"], "atelier");
      await synchronize({ globals: { locale: "en-US", mode: "dark", skin: "default" } });
      assert.equal(store.getState()["settings/style/mode"], "dark");
      assert.equal(store.getState()["settings/i18n/locale"], "en-US");
      assert.equal(store.getState()["settings/style/skin"], "default");
      await synchronize({ globals: { locale: "pt-BR", skin: "atelier" } });
      assert.equal(store.getState()["settings/style/mode"], "dark");
      assert.equal(store.getState()["settings/i18n/locale"], "pt-BR");
      assert.equal(store.getState()["settings/style/skin"], "atelier");
      await synchronize({ globals: { locale: "", skin: null } });
      assert.equal(store.getState()["settings/i18n/locale"], "pt-BR");
      assert.equal(store.getState()["settings/style/skin"], "atelier");
      const reducer = combineSlices(locale, skin);
      configure(reducer);
      store.dispatch(locale.actions.set("pt-BR"));
      export const replace = (_state, action) => "UPDATED:" + action.payload;
      const updated = createSlice({ initialState: "fr-FR", name: "settings/i18n/locale", reducers: { set: replace } });
      refresh(reducer, [{ frameworkSlice: updated }, undefined]);
      assert.equal(store.getState()["settings/i18n/locale"], "pt-BR");
      store.dispatch(updated.actions.set("nl-NL"));
      assert.equal(store.getState()["settings/i18n/locale"], "UPDATED:nl-NL");
      assert.equal(store.getState()["settings/style/skin"], "atelier");
      const added = createSlice({ initialState: 3, name: "new/value", reducers: {} });
      accept(undefined);
      accept({ reducer: 42 });
      accept({ reducer: combineSlices(updated, skin, added) });
      assert.equal(store.getState()["new/value"], 3);
      assert.equal(store.getState()["settings/i18n/locale"], "UPDATED:nl-NL");
      accept({ reducer: combineSlices(updated, skin) });
      assert.equal(Object.hasOwn(store.getState(), "new/value"), false);
    `,
    "startup.ts": `
      import assert from "node:assert/strict";
      import { store } from "${path.join(path.dirname(runtime), "session.ts")}";
      import { frameworkSlice as locale } from "./store/slices/settings/i18n/locale";
      import { frameworkSlice as settings } from "./store/slices/settings/reducers";
      export const before = store.getState()["settings/i18n/locale"];
      assert.equal(before, "en-US");
      store.dispatch(settings.actions.set({ i18n: { locale: "de-DE" }, style: { mode: "light", skin: "atelier" } }));
      assert.equal(store.getState()["settings/style/skin"], "atelier");
      store.dispatch(locale.actions.set("pt-BR"));
      export const after = store.getState()["settings/i18n/locale"];
      assert.equal(after, "pt-BR");
    `,
    "store/slices/settings/i18n/locale/helpers/index.ts":
      'export default () => "unrelated helper";',
    "store/slices/settings/i18n/locale/reducers.ts":
      "export const set = () => (current) => (next) => next;",
    "store/slices/settings/i18n/locale/selectors/index.ts":
      'export const derive = () => "derived value";',
    "store/slices/settings/reducers.ts":
      "export const set = () => (current) => (next) => next;",
    "store/slices/settings/style/mode/index.ts":
      'export default () => "light";',
    "store/slices/settings/style/mode/options.ts":
      'export default ["light", "dark"] as const;',
  });

  renameSync(path.join(cwd, "src"), path.join(cwd, "application"));

  await runFixture(cwd, "application");
};

await test(
  "startup imports read and write a custom root before Root evaluates, and hot reducers preserve values",
  verifyRootSession,
);

export const verifyDeclarations = (context: TestContext) => {
  const cwd = fixture(context, {
    "main.ts": `
      import type { MarkerState, State } from "../.framework-types/src/store/state";
      const locale: State["settings"]["i18n"]["locale"] = "en-US";
      const skin: State["settings"]["style"]["skin"] = "default";
      const rejectsNumbers: number extends State["settings"]["i18n"]["locale"] ? false : true = true;
      const rejectsMissing: "missing" extends keyof State["settings"] ? false : true = true;
      const writes: Parameters<MarkerState["settings"]["i18n"]["locale"]["set"]>[0] = locale;
      const rejectsWriteNumbers: number extends Parameters<MarkerState["settings"]["i18n"]["locale"]["set"]>[0] ? false : true = true;
      const empty: null = null;
      const nullable: Parameters<MarkerState["empty"]["set"]>[0] = empty;
      const skinPayload: Parameters<MarkerState["settings"]["style"]["skin"]["set"]>[0] = "dark";
      export const replace = (session: MarkerState) => [session.empty.set(nullable), session.settings.style.skin.set(skinPayload)];
      export const write = ({ settings: { i18n: { locale: { set } } } }: MarkerState) => set("pt-BR");
    `,
    "store/slices/settings/i18n/locale/reducers.ts":
      "export const set = () => (current: string) => (next: string) => next;",
    ...leaves,
    "store/slices/empty/index.ts": "export default () => null;",
  });

  const options = resolveOptions({ cwd, root: "src", runtime });
  writeSessionDeclaration(options);
  const declaration = locateStateDeclaration(options);

  const argumentsForCheck = [
    path.join(modules, "typescript/bin/tsc"),
    "--noEmit",
    "--strict",
    "--moduleResolution",
    "bundler",
    "--module",
    "esnext",
    "--target",
    "es2023",
    "--types",
    "node",
    path.join(cwd, "src/main.ts"),
  ];

  execFileSync(process.execPath, argumentsForCheck, { cwd });
  writeFileSync(
    path.join(cwd, "src/store/slices/settings/i18n/locale/index.ts"),
    "export default () => 1;",
  );
  writeSessionDeclaration(options);
  assert.throws(
    execFileSync.bind(undefined, process.execPath, argumentsForCheck, { cwd }),
  );
  rmSync(path.join(cwd, "src/store/slices"), { recursive: true });
  writeSessionDeclaration(options);
  assert.equal(existsSync(declaration), false);
};

await test(
  "session declarations preserve the nested layer types and follow slice edits",
  verifyDeclarations,
);

export const verifyOutlets = async (context: TestContext) => {
  const cwd = fixture(context, {
    ...leaves,
    "components/app/render.tsx":
      "export default ({ routes: { outlet } }) => <main>{outlet}</main>;",
    "components/app/routes/index/render.tsx":
      "export default () => <p>INDEX_ROUTE</p>;",
    "components/app/routes/other/placeholder.tsx":
      "export default () => <p>WAITING</p>;",
    "components/app/routes/other/render.tsx":
      "export default () => <p>OTHER_ROUTE</p>;",
    "components/app/routes/report/async.ts":
      'export default async () => ({ title: "REPORT_DATA", trades: "TRADE_DATA" });',
    "components/app/routes/report/components/trades/props.ts":
      "export default ({ routes: { data: { trades } } }) => ({ trades });",
    "components/app/routes/report/components/trades/render.tsx":
      "export default ({ trades }) => <p>{trades}</p>;",
    "components/app/routes/report/props.ts":
      "export default ({ routes: { data: { title }, outlet } }) => ({ title, content: outlet });",
    "components/app/routes/report/render.tsx":
      'import Trades from "./components/trades"; export default ({ title, content }) => <article>{title}<Trades />{content}</article>;',
    "components/app/routes/report/routes/:id/render.tsx":
      "export default ({ routes: { params: { id } } }) => <p>{id}</p>;",
    "components/root/render.tsx":
      'import App from "@/components/app"; export const queries = "ROOT_EXPORT"; export default () => <App />;',
    "main.ts": `
      import assert from "node:assert/strict";
      import { createElement } from "react";
      import { renderToReadableStream } from "react-dom/server.node";
      import { createMemoryRouter, RouterProvider } from "react-router";
      import { createFrameworkRoutes, FrameworkProviders, queries } from "./components/root";
      assert.equal(queries, "ROOT_EXPORT");

      export const completeNavigation = (router, resolve) => {
        if (router.state.initialized) resolve();
      };
      export const waitForNavigation = (router, resolve) => {
        router.subscribe(completeNavigation.bind(undefined, router, resolve));
        completeNavigation(router, resolve);
      };
      export const show = async (address) => {
        const router = createMemoryRouter(createFrameworkRoutes({}), { basename: "/example", initialEntries: [address] });
        await new Promise(waitForNavigation.bind(undefined, router));
        const stream = await renderToReadableStream(createElement(FrameworkProviders, null, createElement(RouterProvider, { router })));
        await stream.allReady;
        const html = await new Response(stream).text();
        router.dispose();

        return html;
      };

      assert.match(await show("/example/"), /INDEX_ROUTE/);
      const report = await show("/example/report/42");
      assert.match(report, /<main>/);
      assert.match(report, /REPORT_DATA/);
      assert.match(report, /TRADE_DATA/);
      assert.match(report, />42</);
      assert.doesNotMatch(report, /OTHER_ROUTE|INDEX_ROUTE/);
      const other = await show("/example/other");
      assert.match(other, /OTHER_ROUTE/);
      assert.doesNotMatch(other, /REPORT_DATA|TRADE_DATA|INDEX_ROUTE/);
    `,
  });

  await runFixture(cwd, "src", [
    { name: "expose-test-routes", transform: exposeRoutes },
  ]);
};

export const exposeRoutes = (code: string, file: string) =>
  file.endsWith("/components/root/render.tsx")
    ? code + "\nexport { createFrameworkRoutes };\n"
    : null;

await test(
  "compiled folder routes render matching and nested outlets with inherited data under a memory data router",
  verifyOutlets,
);

export const verifyAsyncPlan = (context: TestContext) => {
  const cwd = fixture(context, {
    "clients/details/index.ts": "export default () => 2;",
    "clients/reads/index.ts": "export default () => 1;",
    "clients/saves/index.ts": "export default () => 3;",
    "clients/unused/index.ts": "export default () => 4;",
    "components/panel/async.ts":
      "export default async ({ services: { reads: { load } } }) => load(); export const detail = ({ services: { details: { load } } }) => load; export const save = ({ services: { saves: { load } } }) => load; export const unused = ({ services: { unused: { load } } }) => load;",
    "components/panel/handlers.ts":
      "export const choose = ({ async: { save } }) => () => save();",
    "components/panel/render.tsx": "export default () => null;",
    "components/panel/state.ts":
      "export default ({ async: { detail } }) => ({ waiting: { invoke: { src: detail } } });",
    "services/details/index.ts":
      "export const load = ({ clients: { details } }) => () => details;",
    "services/reads/index.ts":
      "export const load = ({ clients: { reads } }) => () => reads;",
    "services/saves/index.ts":
      "export const load = ({ clients: { saves } }) => () => saves;",
    "services/unused/index.ts":
      "export const load = ({ clients: { unused } }) => () => unused;",
  });

  const plan = planRegistry(path.join(cwd, "src"));

  assert.deepEqual(plan.clients.map(readUsage), [
    ["details", true],
    ["reads", true],
    ["saves", true],
    ["unused", false],
  ]);
  assert.deepEqual(plan.services.map(readExports), [
    ["details", ["load"]],
    ["reads", ["load"]],
    ["saves", ["load"]],
    ["unused", []],
  ]);
};

export const readUsage = ({
  folder,
  used,
}: {
  folder: string;
  used: boolean;
}) => [folder, used];

export const readExports = ({
  exports,
  segments,
}: {
  exports: string[] | undefined;
  segments: string[];
}) => [segments.join("/"), exports];

await test(
  "named async operations select exactly the clients and services state and handlers use",
  verifyAsyncPlan,
);

export const verifyConcurrentReads = async (
  unconditional: boolean,
  context: TestContext,
) => {
  const cwd = fixture(context, {
    ...leaves,
    "components/parent/async.ts":
      'import { parent, startedParent } from "@/probe"; export default () => { startedParent.resolve(); return parent.promise; };',
    "components/parent/components/child/async.ts":
      "export default ({ services: { rates } }) => rates.read();",
    "components/parent/components/child/render.tsx":
      "export default ({ routes: { data } }) => <p>{data}</p>;",
    "components/parent/render.tsx": unconditional
      ? 'import Child from "./components/child"; export default ({ routes: { data } }) => <main>{data}<section><Child /></section></main>;'
      : 'import Child from "./components/child"; export default ({ visible, routes: { data } }) => <main>{data}{visible && <Child />}</main>;',
    "components/root/render.tsx":
      'import Parent from "@/components/parent"; export default ({ visible }) => <Parent visible={visible} />;',
    "main.ts": `
      import assert from "node:assert/strict";
      import { createElement } from "react";
      import { renderToReadableStream } from "react-dom/server.node";
      import { FrameworkLayout as Root } from "./components/root";
      import { parent, startedChild, startedParent, calls } from "./probe";

      const hidden = await renderToReadableStream(createElement(Root, { visible: false }));
      await startedParent.promise;
      ${unconditional ? "await startedChild.promise;" : ""}
      assert.deepEqual(calls, ${unconditional ? '["child"]' : "[]"});
      parent.resolve("PARENT_DATA");
      await hidden.allReady;
      const hiddenHtml = await new Response(hidden).text();
      assert.match(hiddenHtml, /PARENT_DATA/);
      assert.${unconditional ? "match" : "doesNotMatch"}(hiddenHtml, /CHILD_DATA/);
      assert.deepEqual(calls, ${unconditional ? '["child"]' : "[]"});

      const visible = await renderToReadableStream(createElement(Root, { visible: true }));
      await visible.allReady;
      assert.match(await new Response(visible).text(), /CHILD_DATA/);
      assert.deepEqual(calls, ["child"]);
    `,
    "probe.ts": `
      export const calls: string[] = [];
      export const parent = Promise.withResolvers<string>();
      export const startedParent = Promise.withResolvers<void>();
      export const startedChild = Promise.withResolvers<void>();
    `,
    "services/rates/index.ts": `
      import { calls, startedChild } from "@/probe";
      export const read = () => () => {
        calls.push("child");
        startedChild.resolve();

        return Promise.resolve("CHILD_DATA");
      };
    `,
  });

  await runFixture(cwd);
};

await test(
  "an unconditional child's service read starts before its parent resolves",
  { timeout: 60_000 },
  verifyConcurrentReads.bind(undefined, true),
);

await test(
  "a hidden child's service read starts only when its element renders",
  { timeout: 60_000 },
  verifyConcurrentReads.bind(undefined, false),
);

export const verifyProviders = async (context: TestContext) => {
  const cwd = fixture(context, {
    ...leaves,
    "clients/probe/index.ts": 'export default () => "CLIENT";',
    "components/probe/async.ts":
      "export default ({ services: { probe } }) => probe.read();",
    "components/probe/render.tsx":
      "export default ({ children, environment: { mode }, session: { settings: { i18n: { locale } } }, routes: { data } }) => <p>{mode}:{locale}:{children}:{data}</p>;",
    "components/root/render.tsx":
      'export default () => { throw new Error("Root view must not render in the shared providers"); };',
    "locale.test.tsx":
      `import { useLocale } from ${JSON.stringify(path.resolve(import.meta.dirname, "../runtime/i18n.ts"))}; export default () => useLocale().locale;`,
    "main.test.ts": `
      import assert from "node:assert/strict";
      import { createElement } from "react";
      import { renderToReadableStream } from "react-dom/server.node";
      import { FrameworkProviders } from "./components/root";
      import Probe from "./components/probe";
      import Locale from "./locale.test";
      import { WithLocale } from "${path.resolve(import.meta.dirname, "../storybook/locale.tsx")}";
      import { synchronize } from "${path.resolve(import.meta.dirname, "../storybook/session.ts")}";

      await synchronize({ globals: { locale: "pt-BR" } });
      const stream = await renderToReadableStream(createElement(FrameworkProviders, null, createElement(WithLocale, null, createElement(Probe, null, createElement(Locale)))));
      await stream.allReady;
      const html = await new Response(stream).text();

      assert.match(html.replaceAll("<!-- -->", ""), /production:pt-BR:pt-BR:CLIENT/);

      await synchronize({ globals: {} });
      const kept = await renderToReadableStream(createElement(FrameworkProviders, null, createElement(WithLocale, null, createElement(Probe, null, createElement(Locale)))));
      await kept.allReady;

      assert.match((await new Response(kept).text()).replaceAll("<!-- -->", ""), /production:pt-BR:pt-BR:CLIENT/);

      await synchronize({ globals: { locale: "en-US" } });
      const switched = await renderToReadableStream(createElement(FrameworkProviders, null, createElement(WithLocale, null, createElement(Probe, null, createElement(Locale)))));
      await switched.allReady;

      assert.match((await new Response(switched).text()).replaceAll("<!-- -->", ""), /production:en-US:en-US:CLIENT/);
    `,
    "services/probe/index.ts":
      "export const read = ({ clients: { probe } }) => () => Promise.resolve(probe);",
  });

  await runFixture(cwd);
};

await test(
  "the shared providers render a story's children with the environment, session, queries and clients",
  verifyProviders,
);

export const verifyReadNames = async (context: TestContext) => {
  const cwd = fixture(context, {
    ...leaves,
    "components/probe/async.ts": `
      export const loadRead = () => () => "LOAD";
      export const invokeRead = () => () => "INVOKE";
      export const sourceRead = () => () => "SOURCE";
      export const frameworkReadData = "CONTEXT";
      export const frameworkCreateReadContext = "CREATE";
      const sourceRead_ = "READ";
      export default () => sourceRead_;
    `,
    "components/probe/render.tsx":
      "export default ({ routes: { data } }) => data;",
    "main.test.ts": `
      import assert from "node:assert/strict";
      import read, { loadRead, invokeRead, sourceRead, frameworkReadData, frameworkCreateReadContext, "framework:read" as usePrepared } from "./components/probe/async";
      assert.equal(loadRead()(), "LOAD");
      assert.equal(invokeRead()(), "INVOKE");
      assert.equal(sourceRead()(), "SOURCE");
      assert.equal(frameworkReadData, "CONTEXT");
      assert.equal(frameworkCreateReadContext, "CREATE");
      assert.equal(read(), "READ");
      assert.equal(await usePrepared().queryFn(), "READ");
    `,
  });

  await runFixture(cwd);
};

await test(
  "async helpers preserve permitted authored read names and existing suffixes",
  verifyReadNames,
);

export const verifySliceNames = async (context: TestContext) => {
  const cwd = fixture(context, {
    ...leaves,
    "main.ts": `
      import assert from "node:assert/strict";
      import initialize, { readSession, frameworkSlice } from "./store/slices/settings/i18n/locale";
      import { frameworkSlice as settings, readSession as readParent } from "./store/slices/settings/reducers";
      import { store } from "${path.join(path.dirname(runtime), "session.ts")}";
      assert.equal(initialize(), "pt-BR");
      assert.equal(readSession(), "AUTHORED");
      assert.equal(readParent(), "AUTHORED_PARENT");
      assert.equal(frameworkSlice.selectors.read(store.getState()), "pt-BR");
      store.dispatch(frameworkSlice.actions.set("nl-NL"));
      assert.equal(frameworkSlice.selectors.read(store.getState()), "nl-NL");
      store.dispatch(settings.actions.set({ i18n: { locale: "fr-FR" } }));
      assert.equal(frameworkSlice.selectors.read(store.getState()), "fr-FR");
    `,
    "store/slices/settings/i18n/locale/index.ts": `
      const initializeSession = "pt-BR";
      const initializeSession_ = "";
      export const readSession = () => "AUTHORED";
      const createSessionSlice = "";
      const reduceSession0 = "";
      const operationSession0 = "";
      export default () => initializeSession + initializeSession_ + createSessionSlice + reduceSession0 + operationSession0;
    `,
    "store/slices/settings/i18n/locale/reducers.ts":
      "export const set = () => (current) => (next) => next;",
    "store/slices/settings/reducers.ts": `
      const createSessionSlice = "";
      const createSessionSelector = "";
      const matchSessionActions = "";
      const reduceSessionLevel = "";
      const selectSettings = "";
      const assembleselectSettings_ = "";
      const sliceSettingsI18nLocale = "";
      const operationSession0 = "";
      const reduceSession0 = "";
      export const readSession = () => "AUTHORED_PARENT";
      export const set = () => (current) => (next) => next;
    `,
  });

  await runFixture(cwd);
};

await test(
  "leaf and parent slice helpers preserve authored names and operations",
  verifySliceNames,
);

export const verifyUnlisted = async (context: TestContext) => {
  const cwd = fixture(context, {
    "components/app/i18n/pt-br.json": "{}",
    "components/app/render.tsx": "export default () => null;",
    "components/app/style/skins/default/index.ts":
      'import { css } from "framework";\n\nexport default () => css`& { color: red; }`;',
    "store/slices/settings/i18n/locale/index.ts":
      'export default () => "en-US";',
    "store/slices/settings/i18n/locale/options.ts":
      'export default ["en-US", "pt-BR"] as const;',
    "store/slices/settings/style/skin/index.ts":
      'export default () => "default";',
    "store/slices/settings/style/skin/options.ts":
      'export default ["default"] as const;',
  });

  const options = {
    build: {
      rolldownOptions: {
        input: path.join(cwd, "src/components/app/render.tsx"),
      },
      write: false,
    },
    cacheDir: path.join(cwd, ".vite"),
    configFile: false as const,
    logLevel: "silent" as const,
    plugins: [
      core({ root: path.join(cwd, "src"), runtime }),
      framework({ cwd, root: "src", runtime }),
    ],
    resolve: { alias: { framework: runtime } },
    root: cwd,
  };

  await build(options);

  for (const [file, name] of [
    ["components/app/style/skins/blueprint/index.ts", "blueprint"],
    ["components/app/i18n/fr-fr.json", "fr-FR"],
  ] as const) {
    const target = path.join(cwd, "src", file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(
      target,
      file.endsWith(".json") ? "{}" : 'export default () => "";',
    );
    await assert.rejects(
      build(options),
      new RegExp(`name "${name}" is not in the list`),
    );
    rmSync(target);
  }
};

await test(
  "the build stops on a skin folder or a translation outside the app's lists",
  verifyUnlisted,
);

export const verifyRouteHooks = async (context: TestContext) => {
  for (const layer of ["handlers", "state"]) {
    const source =
      layer === "handlers"
        ? "export const close = ({ routes: { navigate, searchParams } }) => navigate.bind(undefined, searchParams[0].toString());"
        : 'export default ({ routes: { navigate } }) => ({ open: { exit: navigate.bind(undefined, "/catalogue") } });';

    const cwd = fixture(context, {
      [`components/dialog/${layer}.ts`]: source,
      "components/dialog/render.tsx": "export default () => null;",
    });

    const file = path.join(cwd, `src/components/dialog/${layer}.ts`);

    const options = {
      build: { rolldownOptions: { input: file }, write: false },
      configFile: false as const,
      logLevel: "silent" as const,
      plugins: [routeData({ root: path.join(cwd, "src"), runtime })],
      root: cwd,
    };

    await build(options);
    writeFileSync(file, source.replace("navigate", "missing"));
    await assert.rejects(
      build(options),
      /routes\.missing names no React Router hook/,
    );
  }
};

await test(
  "Vite builds route hook imports and stops on an unknown hook in either program layer",
  verifyRouteHooks,
);

/** The previous emitter supplies the byte baseline, with the same fixture and Vite settings. */
export const disableEarlyReads = (code: string, file: string) => {
  if (!file.endsWith("/components/root/render.tsx")) return null;
  const root = path.resolve(path.dirname(file), "../..");
  const plans = scanRoutes(root).map(planRoute.bind(undefined, root));
  const start = code.indexOf("import { use as useFrameworkContext");
  assert.ok(start >= 0);
  const end = code.indexOf("function createFrameworkRouter(", start);
  const searchRoutes = code.match(/const frameworkSearchRoutes = [^\n]+;/)?.[0];

  return (
    code.slice(0, start) +
    [
      'import { Suspense as FrameworkSuspense, use as useFrameworkContext, useState as useFrameworkState, useSyncExternalStore as useFrameworkStore } from "react";',
      'import { queryOptions as frameworkQueryOptions, useSuspenseQuery as useFrameworkSuspenseQuery, useQueryErrorResetBoundary as useFrameworkQueryErrorResetBoundary } from "@tanstack/react-query";',
      'import { createBrowserRouter as createFrameworkBrowserRouter } from "react-router";',
      'import { RouterProvider as FrameworkRouterProvider } from "react-router/dom";',
      `import { Clients as FrameworkRouterClients } from ${JSON.stringify(path.join(path.dirname(runtime), "clients.ts"))};`,
      `import { provide as provideFrameworkContext } from ${JSON.stringify(path.join(path.dirname(runtime), "loader.ts"))};`,
      `import { subscribe as subscribeFrameworkActivity, ignore as ignoreFrameworkActivity } from ${JSON.stringify(path.join(path.dirname(runtime), "activity.ts"))};`,
      `import { subscribe as subscribeFrameworkFailures, ignore as ignoreFrameworkFailures } from ${JSON.stringify(path.join(path.dirname(runtime), "snapshot.ts"))};`,
      ...(searchRoutes
        ? [
            `import { gateRouter as gateFrameworkRouter } from ${JSON.stringify(path.join(path.dirname(runtime), "route.ts"))};`,
            searchRoutes,
          ]
        : []),
      ...plans.map(includePrevious.bind(undefined, plans)),
      `function createFrameworkRoutes(props) { return [{ element: createFrameworkElement(FrameworkProviders, null, createFrameworkElement(FrameworkView, props)), children: [${plans.filter(isTop.bind(undefined, plans)).map(printPrevious.bind(undefined, plans)).join(", ")}] }]; }`,
    ].join("\n") +
    "\n" +
    code.slice(end)
  );
};

export const guardPrevious = (
  { error, index }: Planned,
  parent: Planned | undefined,
) =>
  error && !parent?.split
    ? [`import FrameworkRouteFailure${index} from ${JSON.stringify(error)};`]
    : [];

export const identifyPrevious = (folder: string) =>
  JSON.stringify(`framework:route-error:${folder}`);

export const includePrevious = (plans: Planned[], plan: Planned) => {
  const { error, index, render, route, split } = plan;
  const parent = plans.find(isNested.bind(undefined, plan));

  return !split
    ? `import FrameworkRoute${index} from ${JSON.stringify(render)};`
    : [
        `function loadFrameworkRoute${index}() { return import(${JSON.stringify(render)}); }`,
        `const frameworkRoute${index} = frameworkQueryOptions({ queryKey: ["framework:route", ${JSON.stringify(route.folder)}], queryFn: loadFrameworkRoute${index}, retry: false });`,
        `export function FrameworkRoute${index}() { const { data: { default: Component } } = useFrameworkSuspenseQuery(frameworkRoute${index}); return createFrameworkElement(Component); }`,
        ...guardPrevious(plan, parent),
        ...(error
          ? [
              `export function FrameworkRouteBoundary${index}() { ${parent?.split ? `const { data: { ${identifyPrevious(route.folder)}: FrameworkRouteFailure${index} } } = useFrameworkSuspenseQuery(frameworkRoute${parent.index}); ` : ""}const { reset } = useFrameworkQueryErrorResetBoundary(); return createFrameworkElement(FrameworkBoundary, { FallbackComponent: FrameworkRouteFailure${index}, onReset: reset }, createFrameworkElement(FrameworkRoute${index})); }`,
            ]
          : []),
      ].join("\n");
};

export const printPrevious = (plans: Planned[], plan: Planned): string => {
  const { error, index, route, split } = plan;
  const children = plans.filter(isChild.bind(undefined, route.folder));
  const element = `createFrameworkElement(FrameworkRoute${split && error ? "Boundary" : ""}${index})`;

  return `{ ${route.name === "index" ? "index: true" : `path: ${JSON.stringify(route.name)}`}, element: ${split ? `createFrameworkElement(FrameworkSuspense, { fallback: null }, ${element})` : element}${children.length ? `, children: [${children.map(printPrevious.bind(undefined, plans)).join(", ")}]` : ""} }`;
};

export const buildSplit = async (
  cwd: string,
  baseline = false,
  plugins: Plugin[] = [],
) => {
  const result = await build({
    build: {
      reportCompressedSize: false,
      rolldownOptions: {
        input: path.join(cwd, "src/main.ts"),
        output: {
          chunkFileNames: "[name].js",
          entryFileNames: "entry.js",
        },
      },
      write: false,
    },
    configFile: false,
    logLevel: "silent",
    plugins: [
      core({ root: path.join(cwd, "src"), runtime }),
      framework({ cwd, root: "src", runtime }),
      ...(baseline
        ? [
            {
              enforce: "pre" as const,
              name: "baseline-route-reads",
              transform: disableEarlyReads,
            },
          ]
        : []),
      ...plugins,
    ],
    root: cwd,
  });

  assert.ok(!Array.isArray(result) && "output" in result);

  return result.output.filter(isChunk);
};

export const importsOf = (
  chunks: Rolldown.OutputChunk[],
  chunk: Rolldown.OutputChunk,
): Rolldown.OutputChunk[] => [
  chunk,
  ...chunk.imports.flatMap(findImport.bind(undefined, chunks)),
];

export const findImport = (chunks: Rolldown.OutputChunk[], name: string) => {
  const chunk = chunks.find(matchesFile.bind(undefined, name));
  assert.ok(chunk, name);

  return importsOf(chunks, chunk);
};

export const matchesFile = (name: string, chunk: Rolldown.OutputChunk) =>
  chunk.fileName === name;

export const bytesOf = (chunks: Rolldown.OutputChunk[]) => {
  const unique = [...new Set(chunks)];

  return {
    gzip: unique.map(compressChunk).reduce(addBytes, 0),
    raw: unique.map(measureChunk).reduce(addBytes, 0),
  };
};

export const measureChunk = ({ code }: Rolldown.OutputChunk) =>
  Buffer.byteLength(code);

export const compressChunk = ({ code }: Rolldown.OutputChunk) =>
  gzipSync(code).byteLength;

export const addBytes = (total: number, size: number) => total + size;

export const readAlias = (specifier: string) =>
  / as ([\w$]+)$/.exec(specifier.trim())?.[1];

export const isPresent = (value: string | undefined): value is string =>
  value !== undefined;

export const firstUse = (body: string, alias: string) => {
  const index = body.search(new RegExp(`(?<![.\\w$])${alias}(?![\\w$])`));

  return index < 0 ? Number.POSITIVE_INFINITY : index;
};

export const compareUse = (body: string, left: string, right: string) =>
  firstUse(body, left) - firstUse(body, right);

export const matchesAt = (aliases: string[], alias: string, index: number) =>
  aliases[index] === alias;

export const remapAlias = (
  ordered: string[],
  aliases: string[],
  match: string,
) => aliases[ordered.indexOf(match)] ?? match;

export const maskImportedNames = (code: string) => {
  const masked = code.replaceAll(/(?<=import\{[^}]*)[\w$]+(?= as )/g, "_");
  const entryImport = /import\{([^}]+)\}from"\.\/entry\.js";/.exec(masked);

  if (!entryImport?.[1]) return masked;

  const aliases = entryImport[1].split(",").map(readAlias).filter(isPresent);

  if (aliases.length < 2) return masked;

  const splitAt = entryImport.index + entryImport[0].length;
  const body = masked.slice(splitAt);
  const ordered = [...aliases].sort(compareUse.bind(undefined, body));

  if (ordered.every(matchesAt.bind(undefined, aliases))) return masked;

  const pattern = new RegExp(
    `(?<![.\\w$])(?:${aliases.join("|")})(?![\\w$])`,
    "g",
  );

  return (
    masked.slice(0, splitAt) +
    body.replaceAll(pattern, remapAlias.bind(undefined, ordered, aliases))
  );
};

export const measureNavigation = (
  chunks: Rolldown.OutputChunk[],
  initial: Rolldown.OutputChunk,
  entries: Rolldown.OutputChunk[],
) =>
  bytesOf(
    entries
      .flatMap(importsOf.bind(undefined, chunks))
      .filter(isAdditionalChunk.bind(undefined, importsOf(chunks, initial))),
  );

export const isAdditionalChunk = (
  initial: Rolldown.OutputChunk[],
  chunk: Rolldown.OutputChunk,
) => !initial.includes(chunk);

export const describeDownload = (
  chunks: Rolldown.OutputChunk[],
  initial: Rolldown.OutputChunk,
  entries: Rolldown.OutputChunk[],
) =>
  [...new Set(entries.flatMap(importsOf.bind(undefined, chunks)))].flatMap(
    describeAdditionalChunk.bind(undefined, importsOf(chunks, initial)),
  );

export const describeAdditionalChunk = (
  initial: Rolldown.OutputChunk[],
  chunk: Rolldown.OutputChunk,
) => (isAdditionalChunk(initial, chunk) ? [describeChunk(chunk)] : []);

export const describeChunk = (chunk: Rolldown.OutputChunk) => ({
  file: chunk.fileName,
  gzip: compressChunk(chunk),
  modules: Object.entries(chunk.modules).map(describeRenderedModule),
  raw: measureChunk(chunk),
});

export const describeRenderedModule = ([file, module]: [
  string,
  Rolldown.OutputChunk["modules"][string],
]) => ({
  classification:
    file.includes("/framework/runtime/") ||
    file.includes("/node_modules/") ||
    file.startsWith("\0")
      ? "shared runtime"
      : "route only",
  file,
  renderedLength: module.renderedLength,
});

export const selectEntry = ({ isEntry }: Rolldown.OutputChunk) => isEntry;

export const verifySplitBytes = async (context: TestContext) => {
  const cwd = fixture(context, {
    ...leaves,
    "components/app/render.tsx":
      "export default ({ routes: { outlet } }) => outlet;",
    "components/app/routes/park/render.tsx":
      "export default () => <p>PARK_ONLY</p>;",
    "components/app/routes/reading/async.ts":
      "export default ({ services: { reading } }) => reading();",
    "components/app/routes/reading/render.tsx":
      "export default ({ routes: { data } }) => <p>READING_VIEW:{data}</p>;",
    "components/root/render.tsx":
      'import App from "../app"; export default () => <App />;',
    "main.ts":
      'import Root from "./components/root"; globalThis.fixtureApp = Root;',
    "services/reading/index.ts":
      'export default () => () => Promise.resolve("READING_SERVICE_ONLY");',
  });

  const baseline = await buildSplit(cwd, true);
  const early = await buildSplit(cwd);
  const initialBaseline = baseline.find(selectEntry);
  const initialEarly = early.find(selectEntry);
  assert.ok(initialBaseline && initialEarly);
  const initial = bytesOf(importsOf(early, initialEarly));
  const previous = bytesOf(importsOf(baseline, initialBaseline));
  context.diagnostic(JSON.stringify({ initial, previous }));
  assert.ok(
    initial.raw <= previous.raw,
    `first-load raw bytes: ${initial.raw} > ${previous.raw}`,
  );
  assert.ok(
    initial.gzip <= previous.gzip,
    `first-load gzip bytes: ${initial.gzip} > ${previous.gzip}`,
  );
  const parkPath = path.join(cwd, "src/components/app/routes/park/render.tsx");
  const park = early.find(hasFacade.bind(undefined, parkPath));
  const oldPark = baseline.find(hasFacade.bind(undefined, parkPath));
  assert.ok(park && oldPark);
  assert.doesNotMatch(
    importsOf(early, initialEarly).map(readCode).join("\n"),
    /READING_SERVICE_ONLY|READING_VIEW/,
  );
  const start = early.find(hasStart);

  const reading = early.find(
    hasFacade.bind(
      undefined,
      path.join(cwd, "src/components/app/routes/reading/render.tsx"),
    ),
  );

  assert.ok(start && reading);

  const previousReading = baseline.find(
    hasFacade.bind(
      undefined,
      path.join(cwd, "src/components/app/routes/reading/render.tsx"),
    ),
  );

  assert.ok(previousReading);

  const previousStart = baseline.find(hasPreviousStart);

  const readingDownload = measureNavigation(early, initialEarly, [
    start,
    reading,
  ]);

  const previousReadingDownload = measureNavigation(
    baseline,
    initialBaseline,
    previousStart ? [previousStart, previousReading] : [previousReading],
  );

  context.diagnostic(
    JSON.stringify({ previousReadingDownload, readingDownload }),
  );

  context.diagnostic(
    JSON.stringify({
      afterDownload: describeDownload(early, initialEarly, [start, reading]),
      beforeDownload: describeDownload(
        baseline,
        initialBaseline,
        previousStart ? [previousStart, previousReading] : [previousReading],
      ),
    }),
  );

  // Only exported import letters may change. Local bindings and the body must stay identical.
  assert.equal(bytesOf([park]).raw, bytesOf([oldPark]).raw);
  assert.equal(
    maskImportedNames(readCode(park)),
    maskImportedNames(readCode(oldPark)),
  );
  assert.ok(
    readingDownload.raw <=
      previousReadingDownload.raw + READING_RAW_BYTE_BUDGET,
    `reading navigation raw bytes: ${readingDownload.raw} > ${previousReadingDownload.raw} + ${READING_RAW_BYTE_BUDGET}`,
  );
  assert.ok(
    readingDownload.gzip <=
      previousReadingDownload.gzip + READING_GZIP_BYTE_BUDGET,
    `reading navigation gzip bytes: ${readingDownload.gzip} > ${previousReadingDownload.gzip} + ${READING_GZIP_BYTE_BUDGET}`,
  );
  assert.doesNotMatch(
    importsOf(early, start).map(readCode).join("\n"),
    /READING_VIEW/,
  );
  context.diagnostic(
    JSON.stringify({
      park: bytesOf([park]),
      reading: bytesOf([reading]),
      start: bytesOf([start]),
    }),
  );

  const leaked = await buildSplit(cwd, false, [
    { enforce: "pre", name: "deliberate-eager-read", transform: leakRead },
  ]);

  const leakedEntry = leaked.find(selectEntry);
  assert.ok(leakedEntry);
  const leakedInitial = importsOf(leaked, leakedEntry);
  assert.match(leakedInitial.map(readCode).join("\n"), /READING_SERVICE_ONLY/);
  assert.ok(bytesOf(leakedInitial).raw > initial.raw);
  assert.ok(bytesOf(leakedInitial).gzip > initial.gzip);
};

export const leakRead = (code: string, file: string) =>
  file.endsWith("/components/root/render.tsx")
    ? code +
      `\nimport { "framework:read" as useLeakedRead } from ${JSON.stringify(path.join(path.dirname(file), "../app/routes/reading/async.ts"))};\nglobalThis.leakedRead = useLeakedRead;\n`
    : null;

export const hasStart = ({ facadeModuleId }: Rolldown.OutputChunk) =>
  facadeModuleId?.endsWith("/routes/reading/loader.js") ?? false;

export const hasPreviousStart = ({ facadeModuleId }: Rolldown.OutputChunk) =>
  facadeModuleId?.endsWith("/routes/reading/start.js") ?? false;

await test(
  "route loaders add no first-load or unrelated-route bytes and split options from the view",
  verifySplitBytes,
);

export const verifyLoaderOwnership = async (context: TestContext) => {
  const cwd = fixture(context, {
    "components/app/routes/:name/async.ts":
      "export default ({ params: { name }, search: { days }, services: { probe }, signal }) => probe(name, days, signal);",
    "components/app/routes/:name/render.tsx": "export default () => null;",
    "main.test.ts": `
      import assert from "node:assert/strict";
      import { createElement } from "react";
      import { renderToReadableStream } from "react-dom/server.node";
      import { MemoryRouter, Routes, Route } from "react-router";
      import { QueryObserver } from "@tanstack/react-query";
      import { read as wait } from "${path.join(path.dirname(runtime), "loader.ts")}";
      import { queries as client, read } from "${path.join(path.dirname(runtime), "queries.ts")}";
      import { "framework:read" as useRead } from "./components/app/routes/:name/async.ts";
      import { calls, started } from "./probe.ts";

      const prepared = Promise.withResolvers();
      export const Prepare = () => {
        prepared.resolve(useRead());

        return null;
      };
      const rendered = await renderToReadableStream(createElement(MemoryRouter, { initialEntries: ["/Ada?days=3&ignored=1"] }, createElement(Routes, null, createElement(Route, { path: "/:name", element: createElement(Prepare) }))));
      await rendered.allReady;
      const options = await prepared.promise;
      assert.deepEqual(options.queryKey, ["framework", "read", "components/app/routes/:name", { params: { name: "Ada" }, search: { days: "3" } }]);
      const immediate = new AbortController();
      const abandoned = wait(options, immediate.signal).catch(() => undefined);
      immediate.abort();
      await abandoned;
      assert.equal(calls.length, 0);
      const first = new AbortController();
      const second = new AbortController();
      const firstRead = wait(options, first.signal).catch(() => undefined);
      await started.promise;
      assert.equal(calls.length, 1);
      assert.equal(calls[0].name, "Ada");
      assert.equal(calls[0].days, "3");
      assert.equal(calls[0].signal.aborted, false);
      const secondRead = wait(options, second.signal).catch(() => undefined);
      first.abort();
      assert.equal(calls[0].signal.aborted, false);
      second.abort();
      await Promise.all([firstRead, secondRead]);
      assert.equal(calls[0].signal.aborted, true);

      export const complete = () => Promise.resolve("cached");
      export const ignore = () => undefined;
      const finite = read(["finite"], complete);
      await wait({ ...finite, staleTime: Infinity });
      await wait({ ...finite, staleTime: Infinity });
      assert.equal(client.getQueryState(["finite"]).fetchStatus, "idle");
      assert.equal(client.getQueryData(["finite"]), "cached");

      const closed = Promise.withResolvers();
      const updated = Promise.withResolvers();
      export const resolveAbort = (signal, resolve) => signal.addEventListener("abort", resolve, { once: true });
      export async function* open({ signal }) {
        try {
          yield "initial";
          await new Promise(resolveAbort.bind(undefined, signal));
        } finally {
          closed.resolve();
        }
      }
      export const load = (context) => Promise.resolve(open(context));
      const live = read(["live"], load);
      export const receive = (result) => { if (result.data === "initial") updated.resolve(); };
      const observer = new QueryObserver(client, live);
      const finish = observer.subscribe(receive);
      const holding = new QueryObserver(client, { ...live, enabled: false });
      const stopLive = holding.subscribe(ignore);
      await updated.promise;
      stopLive();
      assert.equal(client.getQueryState(["live"]).fetchStatus, "fetching");
      finish();
      await closed.promise;
      assert.equal(client.getQueryState(["live"]).fetchStatus, "idle");

      const attempts = [];
      export const importModule = () => {
        attempts.push("module");

        return attempts.length === 1 ? Promise.reject(new Error("module failed")) : Promise.resolve({ default: "recovered" });
      };
      const module = { queryKey: ["module"], queryFn: importModule, retry: false };
      await assert.rejects(client.fetchQuery(module), /module failed/);
      assert.equal(client.getQueryState(["module"]).status, "error");
      assert.equal(attempts.length, 1);
      assert.deepEqual(await client.fetchQuery(module), { default: "recovered" });
      assert.equal(attempts.length, 2);
      client.clear();
    `,
    "probe.ts": `
      export const calls = [];
      export const started = Promise.withResolvers();
      export const rejectOnAbort = (signal, _resolve, reject) => signal.addEventListener("abort", reject.bind(undefined, new Error("aborted")), { once: true });
      export const request = (name, days, signal) => {
        calls.push({ name, days, signal });
        started.resolve();

        return new Promise(rejectOnAbort.bind(undefined, signal));
      };
    `,
    "services/probe/index.ts":
      'import { request } from "@/probe"; export const forward = (name, days, signal) => request(name, days, signal); export default () => forward;',
  });

  await runFixture(cwd);
};

await test(
  "route loader ownership shares generated options, cancels only the last owner, and leaves streams local",
  verifyLoaderOwnership,
);

export const readNestedFixture = (mode: string) => {
  const operation =
    "export const refresh = ({ services: { billing: { invoices: { list } } } }) => () => list();";

  if (mode === "whole")
    return `export default async ({ services: { billing } }) => consume(billing); ${operation}`;

  if (mode === "parent")
    return `export default async ({ services: { billing: { total, invoices: { list } } } }) => [total(), await list()]; ${operation}`;

  return `export default async ({ services: { billing: { invoices: { list } } } }) => list(); ${operation}`;
};

export const verifyNestedBundle = async (context: TestContext) => {
  for (const mode of ["leaf", "whole", "parent"]) {
    const cwd = fixture(context, {
      ...leaves,
      "components/app/async.ts": readNestedFixture(mode),
      "components/app/handlers.ts":
        "export const refresh = ({ async: { refresh } }) => () => refresh();",
      "components/app/render.tsx":
        "export default ({ routes: { data }, handlers: { refresh } }) => <button onClick={refresh}>{data}</button>;",
      "main.ts":
        'import App from "./components/app"; globalThis.fixtureApp = App;',
      "services/billing/invoices/index.ts":
        'export const list = () => () => Promise.resolve("NESTED_INVOICES");',
      "services/billing/unused/index.ts":
        'globalThis.unusedService = "NESTED_UNUSED_EFFECT"; export const list = () => () => Promise.resolve("NESTED_UNUSED");',
      "services/unused/index.ts":
        'export const list = () => () => "UNRELATED_UNUSED";',
    });

    if (mode === "parent")
      writeFileSync(
        path.join(cwd, "src/services/billing/index.ts"),
        'export const total = () => () => "PARENT_BILLING";',
      );

    const chunks = await buildSplit(cwd);
    const code = chunks.map(readCode).join("\n");

    assert.match(code, /NESTED_INVOICES/);
    assert.equal(code.includes("PARENT_BILLING"), mode === "parent");
    assert.equal(code.includes("NESTED_UNUSED_EFFECT"), mode === "whole");
    assert.doesNotMatch(code, /UNRELATED_UNUSED/);
  }
};

await test(
  "nested reads include only their service and whole grouping reads include descendants",
  verifyNestedBundle,
);

export const verifyLocalServiceBundle = async (context: TestContext) => {
  const cwd = fixture(context, {
    ...leaves,
    "components/report/async.ts":
      "export default ({ services: { billing: { invoices: { list } } } }) => list();",
    "components/report/components/child/async.ts":
      "export default ({ services: { billing: { invoices: { list } } } }) => list();",
    "components/report/components/child/render.tsx":
      "export default ({ routes: { data } }) => data;",
    "components/report/render.tsx":
      'import Child from "./components/child"; export default ({ routes: { data } }) => <div>{data}<Child /></div>;',
    "components/report/services/billing/invoices/index.ts":
      'export const list = ({ services: { remote: { read } } }) => () => Promise.resolve(read() + "LOCAL_INVOICES");',
    "components/report/services/unused/index.ts":
      'globalThis.unusedLocal = "UNUSED_LOCAL_EFFECT"; export const read = () => () => "UNUSED_LOCAL_SERVICE";',
    "main.ts":
      'import Report from "./components/report"; globalThis.fixtureApp = Report;',
    "services/remote/index.ts":
      'export const read = () => () => "GLOBAL_REMOTE";',
  });

  const result = await build({
    build: {
      minify: false,
      rolldownOptions: { input: path.join(cwd, "src/main.ts") },
      write: false,
    },
    configFile: false,
    logLevel: "silent",
    plugins: [
      core({ root: path.join(cwd, "src"), runtime }),
      framework({ cwd, root: "src", runtime }),
    ],
    root: cwd,
  });

  assert.ok("output" in result);
  const code = result.output.filter(isChunk).map(readCode).join("\n");
  assert.match(code, /LOCAL_INVOICES/);
  assert.match(code, /GLOBAL_REMOTE/);
  assert.doesNotMatch(code, /UNUSED_LOCAL_EFFECT|UNUSED_LOCAL_SERVICE/);
};

await test(
  "local nested services supply owner and descendant reads and exclude unused services",
  verifyLocalServiceBundle,
);

await test(
  "an unread sibling cannot insert a failing client into Root",
  verifyUnreadSibling,
);

export const containsModule = (file: string, chunk: Rolldown.OutputChunk) =>
  chunk.moduleIds.includes(file);

export const verifyInterimBundle = async (context: TestContext) => {
  const cwd = fixture(context, {
    ...leaves,
    "components/app/render.tsx":
      "export default ({ routes: { outlet } }) => outlet;",
    "components/app/routes/legacy/async.ts":
      "export default ({ services: { report: { remove } } }) => remove();",
    "components/app/routes/legacy/placeholder.tsx":
      "export default () => <p>Loading</p>;",
    "components/app/routes/legacy/render.tsx":
      "export default ({ routes: { data } }) => <p>{data}</p>;",
    "components/app/routes/report/async.ts":
      "export default ({ services: { report: { read } } }) => read();",
    "components/app/routes/report/render.tsx":
      "export default ({ routes: { data } }) => <section><p>{data}</p></section>;",
    "components/root/render.tsx":
      'import App from "../app"; export default () => <App />;',
    "main.ts":
      'import Root from "./components/root"; globalThis.fixtureApp = Root;',
    "services/report/index.ts":
      'export const read = () => async () => "REAL_REPORT"; export const remove = () => async () => "REMOVED_REPORT";',
    "services/report/mocks.ts":
      'export default { read: { typical: "INTERIM_REPORT_ONLY", refused: "UNUSED_REFUSAL" }, remove: { typical: "UNUSED_REMOVAL" } };',
    "services/unused/index.ts":
      'export const read = () => async () => "UNUSED_SERVICE";',
    "services/unused/mocks.ts":
      'throw Error("UNUSED_MOCK_MODULE"); export default { read: { typical: "UNUSED_MOCK" } };',
  });

  const chunks = await buildSplit(cwd);

  const report = chunks.find(
    containsModule.bind(
      undefined,
      path.join(cwd, "src/components/app/routes/report/render.tsx"),
    ),
  );

  assert.ok(report);

  const mocked = chunks.find(
    containsModule.bind(
      undefined,
      path.join(cwd, "src/components/app/routes/report/async.ts"),
    ),
  );

  assert.ok(mocked);
  assert.match(mocked.code, /INTERIM_REPORT_ONLY/);
  assert.ok(report.imports.includes(mocked.fileName));
  assert.equal(
    report.moduleIds.includes(path.join(cwd, "src/services/report/mocks.ts")),
    false,
  );
  assert.doesNotMatch(
    chunks.map(readCode).join("\n"),
    /UNUSED_REFUSAL|UNUSED_REMOVAL|UNUSED_MOCK/,
  );
  const entry = chunks.find(isEntry);
  assert.ok(entry);
  assert.doesNotMatch(
    importsOf(chunks, entry).map(readCode).join("\n"),
    /INTERIM_REPORT_ONLY/,
  );
};

export const isEntry = (chunk: Rolldown.OutputChunk) => chunk.isEntry;

await test(
  "interim chunks contain only selected mock variations and keep them outside the initial entry",
  verifyInterimBundle,
);

export const verifyLoaderPreparation = async (context: TestContext) => {
  const cwd = fixture(context, {
    ...leaves,
    "clients/flags/definitions.ts": "export const fallbacks = { limit: 3 };",
    "clients/flags/index.ts": "export default () => ({});",
    "components/app/render.tsx": "export default () => null;",
    "components/app/routes/parent/acl.ts":
      'import { calls, access } from "@/probe"; export default ({ acl: { allowed } }) => { calls.push("parent"); return allowed && access.parent; };',
    "components/app/routes/parent/render.tsx": "export default () => null;",
    "components/app/routes/parent/routes/:name/acl.ts":
      'import { calls, access } from "@/probe"; export default ({ acl: { allowed } }) => { calls.push("child"); return allowed && access.child; };',
    "components/app/routes/parent/routes/:name/async.ts":
      "export default ({ params: { name: person }, search: { days = '7' }, flags: { limit }, services: { probe: { list } }, signal }) => list(person, days, limit, signal);",
    "components/app/routes/parent/routes/:name/components/group/components/leaf/async.ts":
      'import { calls } from "@/probe"; export default async () => { calls.push("leaf"); return "leaf"; };',
    "components/app/routes/parent/routes/:name/components/group/components/leaf/render.tsx":
      "export default () => null;",
    "components/app/routes/parent/routes/:name/components/group/render.tsx":
      'import Leaf from "./components/leaf"; export default () => <Leaf />;',
    "components/app/routes/parent/routes/:name/components/hidden/async.ts":
      'export default async () => { throw Error("conditional read started"); };',
    "components/app/routes/parent/routes/:name/components/hidden/render.tsx":
      "export default () => null;",
    "components/app/routes/parent/routes/:name/components/live/async.ts":
      "export default async ({ services: { probe: { watch } } }) => watch();",
    "components/app/routes/parent/routes/:name/components/live/render.tsx":
      "export default () => null;",
    "components/app/routes/parent/routes/:name/render.tsx":
      'import Group from "./components/group"; import Hidden from "./components/hidden"; import Live from "./components/live"; export default ({ visible }) => <><Group /><Live />{visible && <Hidden />}</>;',
    "components/root/render.tsx": "export default () => null;",
    "main.ts": `
      import assert from "node:assert/strict";
      import { createElement } from "react";
      import { renderToString } from "react-dom/server";
      import { InMemoryProvider, OpenFeature } from "@openfeature/web-sdk";
      import { OpenFeatureProvider } from "@openfeature/react-sdk";
      import { MemoryRouter, Routes, Route } from "react-router";
      import { createFrameworkRoutes } from "./components/root";
      import { "framework:prepare" as prepare, "framework:read" as useRead } from "./components/app/routes/parent/routes/:name/async.ts";
      import { provide } from "${path.join(path.dirname(runtime), "loader.ts")}";
      import { queries } from "${path.join(path.dirname(runtime), "queries.ts")}";
      import { Clients } from "${path.join(path.dirname(runtime), "clients.ts")}";
      import { calls, access, list, profile } from "./probe.ts";
      await OpenFeature.setProviderAndWait(new InMemoryProvider({ limit: { defaultVariant: "on", variants: { on: 5 }, disabled: false } }));
      const clients = { probe: { list, profile } };
      const routes = createFrameworkRoutes({});
      const parent = routes[0].children.find(route => route.path === "parent");
      const child = parent.children[0].children?.[0] ?? parent.children[0];
      const loader = await child.lazy.loader();
      const input = { context: provide({ current: clients }), params: { name: "Ada", unused: "hidden" }, request: new Request("https://example.test/parent/Ada?unused=hidden&days=2&days=9") };
      const options = prepare(input);
      export const Probe = () => { assert.deepEqual(useRead().queryKey, options.queryKey); return null; };
      renderToString(createElement(OpenFeatureProvider, null, createElement(Clients, { value: clients }, createElement(MemoryRouter, { initialEntries: ["/parent/Ada?unused=hidden&days=2&days=9"] }, createElement(Routes, null, createElement(Route, { path: "/parent/:name", element: createElement(Probe) }))))));
      assert.deepEqual(options.queryKey, ["framework", "read", "components/app/routes/parent/routes/:name", { flags: { limit: 5 }, params: { name: "Ada" }, search: { days: "2" } }]);
      await loader(input);
      assert.deepEqual(calls, ["profile", "parent", "child", ["Ada", "2", 5]]);
      assert.deepEqual(queries.getQueryData(options.queryKey), ["Ada", "2", 5]);
      const fallback = prepare({ ...input, request: new Request("https://example.test/parent/Ada") });
      assert.deepEqual(await queries.ensureQueryData(fallback), ["Ada", "7", 5]);
      queries.clear();
      calls.length = 0;
      access.parent = false;
      await loader({ ...input, context: provide({ current: clients }) });
      assert.deepEqual(calls, ["profile", "parent"]);
      queries.clear();
      calls.length = 0;
      access.parent = true;
      access.child = false;
      await loader({ ...input, context: provide({ current: clients }) });
      assert.deepEqual(calls, ["profile", "parent", "child"]);
      queries.clear();
    `,
    "probe.ts": `
      export const calls = [];
      export const access = { parent: true, child: true };
      export const list = async (...input) => { calls.push(input.slice(0, 3)); return input.slice(0, 3); };
      export const profile = async () => { calls.push("profile"); return { allowed: true }; };
    `,
    "services/auth/index.ts":
      "export const profile = ({ clients: { probe: { profile } } }) => async () => profile(); export const permissions = () => person => person;",
    "services/probe/index.ts":
      "export const list = ({ clients: { probe: { list } } }) => async (...input) => list(...input); export const watch = () => async function* () { throw Error('live read started'); };",
  });

  await runFixture(cwd, "src", [
    { name: "expose-loader-routes", transform: exposeRoutes },
  ]);
};

await test(
  "route loaders share inputs and defaults, repeat ancestor access in order, and exclude all descendant reads",
  verifyLoaderPreparation,
);

export const verifyLoaderLifecycle = async (context: TestContext) => {
  const cwd = fixture(context, {
    ...leaves,
    "components/app/render.tsx":
      "export default ({ routes: { outlet } }) => outlet;",
    "components/app/routes/reading/async.ts":
      "export default ({ services: { probe: { get } }, signal }) => get(signal);",
    "components/app/routes/reading/error.tsx":
      'import { retry } from "@/probe"; export default ({ error: { message }, resetErrorBoundary }) => { retry.resolve(resetErrorBoundary); return <p>READ_FAILED:{message}</p>; };',
    "components/app/routes/reading/i18n.ts":
      'export default { waiting: "WAITING_DESTINATION" };',
    "components/app/routes/reading/placeholder.tsx":
      "export default ({ i18n: { waiting } }) => <p>{waiting}</p>;",
    "components/app/routes/reading/render.tsx":
      "export default ({ routes: { data } }) => <p>RESULT:{data}</p>;",
    "components/root/render.tsx":
      'import App from "../app"; export default () => <App />;',
    "main.ts": `
      import assert from "node:assert/strict";
      import { once } from "node:events";
      import { createElement } from "react";
      import { renderToReadableStream } from "react-dom/server.node";
      import { createMemoryRouter, RouterProvider } from "react-router";
      import { createFrameworkRoutes, FrameworkProviders } from "./components/root";
      import { provide } from "${path.join(path.dirname(runtime), "loader.ts")}";
      import { queries } from "${path.join(path.dirname(runtime), "queries.ts")}";
      import { changes, reads, retry } from "./probe.ts";
      import { query as messages } from "./components/app/routes/reading/i18n.ts";
      export const show = async router => {
        const stream = await renderToReadableStream(createElement(FrameworkProviders, null, createElement(RouterProvider, { router })));
        await stream.allReady;

        return new Response(stream).text();
      };
      await queries.ensureQueryData(messages("en-US"));
      const started = once(changes, "read");
      const router = createMemoryRouter(createFrameworkRoutes({}), { initialEntries: ["/reading"], getContext: provide.bind(undefined, { current: {} }) });
      await started;
      assert.equal(router.state.initialized, false);
      assert.match(await show(router), /WAITING_DESTINATION/);
      assert.equal(reads.length, 1);
      const completed = Promise.withResolvers();
      export const receive = state => { if (state.initialized) completed.resolve(); };
      const stop = router.subscribe(receive);
      reads[0].reject(Error("unavailable"));
      await completed.promise;
      assert.match(await show(router), /READ_FAILED:.*unavailable/);
      const reset = await retry.promise;
      const restarted = once(changes, "read");
      const revalidated = reset();
      await restarted;
      assert.equal(reads.length, 2);
      reads[1].resolve(7);
      await revalidated;
      const html = await show(router);
      assert.match(html, /RESULT:.*7/);
      assert.doesNotMatch(html, /READ_FAILED|WAITING_DESTINATION/);
      assert.equal(reads.length, 2);
      stop();
      router.dispose();
      queries.clear();
    `,
    "probe.ts": `
      export const reads = [];
      export const retry = Promise.withResolvers();
      export const changes = new EventTarget();
      export const get = (signal) => {
        const pending = Promise.withResolvers();
        reads.push({ ...pending, signal });
        changes.dispatchEvent(new Event("read"));

        return pending.promise;
      };
    `,
    "services/probe/index.ts":
      'import { get as request } from "@/probe"; export const get = () => async signal => request(signal);',
  });

  await runFixture(cwd, "src", [
    { name: "expose-loader-lifecycle", transform: exposeRoutes },
  ]);
};

await test(
  "the first visit shows its folder placeholder and folder Retry revalidates the generated loader",
  verifyLoaderLifecycle,
);

await test(
  "one build classifies each route read once and the next build follows changed service types",
  verifyClassificationBuilds,
);

await test(
  "transforming a read and its render reuses one interim classification per build",
  verifyInterimPrograms,
);

await test(
  "the page hook creates no route classification programs",
  verifyPagePrograms,
);

await test(
  "preconnect discovery compares full client paths",
  verifyClientPaths,
);

await test(
  "preconnect discovery includes descendants of a broader client demand",
  verifyClientPrefixes,
);

await test(
  "a minimal build rejects a route document and fallback with the same file name in either order",
  verifyPageCollision,
);

export const isOutputAsset = (
  entry: Rolldown.OutputAsset | Rolldown.OutputChunk,
): entry is Rolldown.OutputAsset => entry.type === "asset";

export const verifyOnDemandPreload = async (context: TestContext) => {
  const cwd = fixture(context, {
    "components/app/i18n.ts": 'export default { brand: "BRAND_EN" };',
    "components/app/i18n/es.json": '{"components/app/brand":"BRAND_ES"}',
    "components/app/i18n/pt-br.json": '{"components/app/brand":"BRAND_PT"}',
    "components/app/render.tsx":
      "export default ({ i18n: { brand }, routes: { outlet } }) => [brand, outlet];",
    "components/app/routes/index/render.tsx":
      'export default () => "INDEX_VIEW";',
    "components/app/routes/other/error.tsx":
      'export default () => "OTHER_ERROR";',
    "components/app/routes/other/render.tsx":
      'export default () => "OTHER_VIEW";',
    "components/app/routes/other/style/skins/aurora/index.ts":
      'export default () => "AURORA_OTHER";',
    "components/app/routes/report/error.tsx":
      'export default () => "REPORT_ERROR";',
    "components/app/routes/report/i18n.ts":
      'export default { title: "REPORT_EN" };',
    "components/app/routes/report/i18n/es.json":
      '{"components/app/routes/report/title":"REPORT_ES"}',
    "components/app/routes/report/i18n/pt-br.json":
      '{"components/app/routes/report/title":"REPORT_PT"}',
    "components/app/routes/report/render.tsx":
      "export default ({ i18n: { title } }) => title;",
    "components/app/routes/report/style/skins/aurora/index.ts":
      'export default () => "AURORA_REPORT";',
    "components/app/routes/report/style/skins/paper/index.ts":
      'export default () => "PAPER_REPORT";',
    "components/app/style/skins/default/index.ts":
      'export default () => "DEFAULT_APP";',
    "components/app/style/skins/paper/index.ts":
      'export default () => "PAPER_APP";',
    "components/root/render.tsx":
      'import App from "@/components/app"; export default () => <App />;',
    "components/root/style/skins/aurora/index.ts":
      'export default () => "AURORA_ROOT";',
    "components/root/style/skins/default/index.ts":
      'export default () => "DEFAULT_ROOT";',
    "components/root/style/skins/paper/index.ts":
      'export default () => "PAPER_ROOT";',
    "main.ts":
      'import Root from "./components/root"; globalThis.fixtureApp = Root;',
    "store/slices/settings/i18n/locale/index.ts":
      'import options from "./options"; export default () => options[0];',
    "store/slices/settings/i18n/locale/options.ts":
      'export default ["pt-BR", "en-US", "es"] as const;',
    "store/slices/settings/style/skin/index.ts":
      'import options from "./options"; export default () => options[0];',
    "store/slices/settings/style/skin/options.ts":
      'export default ["aurora", "default", "paper"] as const;',
  });

  writeFileSync(
    path.join(cwd, "index.html"),
    '<!doctype html><html><head></head><body><script type="module" src="/src/main.ts"></script></body></html>',
  );

  const result = await build({
    build: { reportCompressedSize: false, write: false },
    cacheDir: path.join(cwd, ".vite"),
    configFile: false,
    logLevel: "silent",
    plugins: [
      core({ root: path.join(cwd, "src"), runtime }),
      framework({ cwd, root: "src", runtime }),
    ],
    root: cwd,
  });

  assert.ok(!Array.isArray(result) && "output" in result);
  const assets = result.output.filter(isOutputAsset);
  const chunks = result.output.filter(isChunk);
  const entry = chunks.find(isEntry);
  const reportAsset = assets.find(hasFileName.bind(undefined, "report.html"));

  assert.ok(entry);
  assert.ok(reportAsset);

  const reportHtml = String(reportAsset.source);

  const preloaded = [...reportHtml.matchAll(/(?:src|href)="\/([^"]+\.js)"/g)]
    .map(readCaptured)
    .map(findChunkByFile.bind(undefined, chunks));

  const preloadedCode = preloaded.map(readCode).join("\n");

  assert.doesNotMatch(
    entry.code,
    /AURORA_ROOT|DEFAULT_ROOT|PAPER_ROOT|DEFAULT_APP|PAPER_APP|BRAND_PT|BRAND_ES|OTHER_ERROR|REPORT_ERROR/,
  );
  assert.match(preloadedCode, /AURORA_ROOT/);
  assert.match(preloadedCode, /DEFAULT_APP/);
  assert.match(preloadedCode, /AURORA_REPORT/);
  assert.match(preloadedCode, /BRAND_PT/);
  assert.match(preloadedCode, /REPORT_PT/);
  assert.doesNotMatch(
    preloadedCode,
    /DEFAULT_ROOT|PAPER_ROOT|PAPER_APP|PAPER_REPORT|BRAND_ES|REPORT_ES|AURORA_OTHER|OTHER_VIEW|OTHER_ERROR|REPORT_ERROR/,
  );
};

export const hasFileName = (fileName: string, asset: Rolldown.OutputAsset) =>
  asset.fileName === fileName;

export const readCaptured = (match: RegExpExecArray) => match[1] ?? "";

export const findChunkByFile = (
  chunks: Rolldown.OutputChunk[],
  fileName: string,
) => {
  const found = chunks.find(matchesFile.bind(undefined, fileName));

  assert.ok(found, fileName);

  return found;
};

await test(
  "on-demand asset splitting and route preloads follow the declared initial skin and locale without hardcoding",
  verifyOnDemandPreload,
);

await test(
  "development reclassifies service and read edits through Vite's watch hook",
  verifyClassificationChanges,
);
