import { getResponse, http, HttpResponse } from "msw";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { on, once } from "node:events";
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
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setInterval } from "node:timers/promises";
import { promisify } from "node:util";
import { matchRoutes } from "react-router";
import type { RouteObject } from "react-router";
import { titleToPath } from "storybook/internal/csf";
import ts from "typescript";
import { build, createServer, resolveConfig } from "vite";

import type { Mocks } from "#framework/runtime/types";

import { read } from "./head.ts";
import { render as renderLabel } from "./labels.ts";
import { responseHandlers } from "./network.ts";
import {
  componentPath,
  isUsedImport,
  listComponentFolders,
  markFallbacks,
  nameSegment,
  readStates,
  readVariations,
  resolveStoriesOptions,
  storiesPlugin,
  titleOf,
  writeStories,
} from "./stories.ts";
import { hasChildComponents, migrateLegacyPath } from "./titles.ts";
import { put } from "../plugin/fixture.ts";
import framework from "../plugin/index.ts";

const network = {
  passthroughHosts: ["placehold.co", "tiles.openfreemap.org"],
  emptyResponse: (url: URL) =>
    url.pathname === "/products" ? { products: [], total: 0 } : undefined,
};

const workshop = (context: TestContext) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-workshop-"));
  context.after(rmSync.bind(undefined, cwd, { force: true, recursive: true }));
  symlinkSync(path.resolve("node_modules"), path.join(cwd, "node_modules"));

  for (const folder of [
    "root",
    "app",
    "app/components/palette",
    "app/routes/index",
    "app/routes/report",
    "app/routes/orders",
    "app/routes/stock",
    "app/routes/observatory",
    "app/routes/*",
    "app/routes/products",
    "app/routes/products/routes/:id",
    "app/routes/products/routes/:id/components/detail",
    "app/routes/products/routes/edit",
  ]) {
    put(cwd, [
      `src/components/${folder}/render.tsx`,
      "export default () => null;",
    ]);
  }

  put(cwd, [
    "src/components/app/routes/report/mocks.ts",
    "export default { typical: {} };",
  ]);
  put(cwd, [
    "src/components/app/routes/*/mocks.ts",
    "export default { typical: {}, live: {} };",
  ]);
  put(cwd, [
    "src/components/app/routes/products/routes/:id/components/detail/mocks.ts",
    'export const addresses = { typical: "/products/1" }; export default { typical: {}, outOfStock: {} };',
  ]);
  for (const name of [
    "countries",
    "dummyjson",
    "emsc",
    "frankfurter",
    "hsl",
    "kraken",
  ]) {
    put(cwd, [`src/clients/${name}/index.ts`, "export default () => null;"]);
    put(cwd, [`src/clients/${name}/mocks.ts`, "export const handlers = [];"]);
  }

  return resolveStoriesOptions({
    cwd,
    root: "src",
    localeCount: 2,
    skinCount: 4,
  });
};

await test("each example's props are written as they are, so the type check compares them with the component's", (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-stories-"));
  const dir = path.join(cwd, "src/components/notice");

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, "render.tsx"),
    "export default ({ message }) => <p>{message}</p>;\n",
  );
  writeFileSync(
    path.join(dir, "mocks.ts"),
    [
      "export default {",
      '  typical: { message: "Hello" },',
      "  Bare: {},",
      "};",

      "",
    ].join("\n"),
  );

  writeStories(resolveStoriesOptions({ cwd, root: "src" }));

  const story = readFileSync(
    path.join(cwd, ".cache/framework/stories/components/notice.stories.tsx"),
    "utf8",
  );

  assert.ok(
    story.includes(
      'args: propVariations["typical"] satisfies ComponentProps<typeof Component>',
    ),
  );
  assert.ok(story.includes('name: "Bare", args: propVariations["Bare"]'));
  assert.ok(
    story.includes(
      "render: (args: ComponentProps<typeof Component>) => <Component {...args} />",
    ),
  );
  assert.ok(!story.includes("as ComponentProps"));
});

/** Writes a folder with a flow, a placeholder and an error layer, and examples named after words a module cannot declare. */
export const writeCharted = (dir: string) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, "render.tsx"),
    "export default ({ message }) => <p>{message}</p>;\n",
  );
  writeFileSync(
    path.join(dir, "mocks.ts"),
    [
      "export default {",
      '  typical: { message: "Default" },',
      '  "break": { message: "Break" },',
      '  "eval": { message: "Eval" },',
      '  "let": { message: "Let" },',
      '  "type": { message: "Type" },',
      "};",

      "",
    ].join("\n"),
  );
  writeFileSync(
    path.join(dir, "state.ts"),
    "export default () => ({ shown: {} });\n",
  );
  writeFileSync(
    path.join(dir, "placeholder.tsx"),
    "export default () => <p>Loading</p>;\n",
  );
  writeFileSync(
    path.join(dir, "error.tsx"),
    "export default () => <p>Failed</p>;\n",
  );
};

// Fundamentals, the slop scan's bugs 5 and 8: every layer is named as such in the docs, and a story
// named after a reserved word, `eval` or `arguments` is still a valid export.
await test("a folder's flow, placeholder and error are listed as layers, and every example's export is declarable", (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-stories-"));

  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  writeCharted(path.join(cwd, "src/components/charted"));
  writeStories(resolveStoriesOptions({ cwd, root: "src" }));

  const story = readFileSync(
    path.join(cwd, ".cache/framework/stories/components/charted.stories.tsx"),
    "utf8",
  );

  for (const layer of ["state", "placeholder", "error"])
    assert.ok(story.includes(`"layer": "${layer}"`), layer);

  assert.ok(!story.includes('"layer": "module"'));
  assert.ok(story.includes("export const break_ = "));
  assert.ok(story.includes("export const eval_ = "));
  assert.ok(story.includes("export const let_ = "));
  assert.ok(story.includes("export const type = "));
});

export const verifyRoutes = (context: TestContext) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-story-routes-"));
  const directory = path.join(cwd, "src/components/trades");

  context.after(rmSync.bind(undefined, cwd, { force: true, recursive: true }));
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    path.join(directory, "render.tsx"),
    "export default () => null;",
  );
  writeFileSync(
    path.join(directory, "mocks.ts"),
    'export default { typical: {}, Both: { label: "trade" } }; export const routes = { typical: { data: { trades: [] } }, Both: { data: { trades: [] } } };',
  );
  writeStories(resolveStoriesOptions({ cwd, root: "src" }));

  const story = readFileSync(
    path.join(cwd, ".cache/framework/stories/components/trades.stories.tsx"),
    "utf8",
  );

  assert.match(story, /import \{ RouteData \} from/);
  assert.ok(
    story.includes(
      '<RouteData value={routeExamples["typical"].data}><Component {...args} /></RouteData>',
    ),
  );
  assert.ok(
    story.includes(
      '<RouteData value={routeExamples["Both"].data}><Component {...args} /></RouteData>',
    ),
  );
};

await test(
  "route data examples provide context beside or instead of component props",
  verifyRoutes,
);

export const verifyProviders = (context: TestContext) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-story-providers-"));
  const root = path.join(cwd, "src/components/root");
  const child = path.join(cwd, "src/components/notice");

  context.after(rmSync.bind(undefined, cwd, { force: true, recursive: true }));
  mkdirSync(root, { recursive: true });
  mkdirSync(child, { recursive: true });
  writeFileSync(path.join(root, "render.tsx"), "export default () => null;");
  writeFileSync(path.join(child, "render.tsx"), "export default () => null;");

  writeStories(resolveStoriesOptions({ cwd, root: "src" }));

  const story = readFileSync(
    path.join(cwd, ".cache/framework/stories/components/notice.stories.tsx"),
    "utf8",
  );

  const rootStory = readFileSync(
    path.join(cwd, ".cache/framework/stories/components/root.stories.tsx"),
    "utf8",
  );

  assert.match(story, /import \{ FrameworkProviders \} from/);
  assert.match(
    story,
    /import \{ OpenFeatureProvider \} from "@openfeature\/react-sdk"/,
  );
  assert.doesNotMatch(story, /framework\/storybook\/flags|clients\/flags/);
  assert.doesNotMatch(rootStory, /framework\/storybook\/flags|clients\/flags/);
  assert.ok(
    story.includes(
      `<FrameworkProviders><OpenFeatureProvider><WithLocale><WithRoutes initialEntries={["/"]} routes={[{ path: "/", element: <Render /> }]}><Story /></WithRoutes></WithLocale></OpenFeatureProvider></FrameworkProviders>`,
    ),
  );
  assert.match(story, /decorators: \[provide\]/);
  assert.match(story, /Story: ComponentType/);
  assert.match(story, /import \{ synchronize \} from/);
  assert.match(story, /beforeEach: synchronize/);
  assert.doesNotMatch(story, /@storybook\//);
  assert.match(story, /excludeStories: \["provide","loadSource0"\]/);
  assert.match(rootStory, /import \{ FrameworkLayout as Component \} from/);
  assert.match(rootStory, /import \{ synchronize \} from/);
  assert.match(rootStory, /beforeEach: synchronize/);
  assert.doesNotMatch(rootStory, /@storybook\//);
  assert.doesNotMatch(rootStory, /FrameworkProviders|WithLocale/);
  assert.match(rootStory, /decorators: \[provide\]/);
  assert.ok(
    rootStory.includes(
      `<WithRoutes initialEntries={["/"]} routes={[{ path: "/", element: <Render /> }]}><Story /></WithRoutes>`,
    ),
  );
};

await test(
  "folder stories get Root's providers and Root's story gets them once",
  verifyProviders,
);

export const verifyStorage = async () => {
  const storybook = await resolveConfig(
    {
      configFile: false,
      plugins: [storiesPlugin(resolveStoriesOptions({ root: "src" }))],
    },
    "serve",
  );

  const app = await resolveConfig({ configFile: false }, "serve");
  const importer = path.resolve("framework/runtime/session.ts");

  const storybookStorage = await storybook.createResolver()(
    "redux-persist/lib/storage/index.js",
    importer,
  );

  const appStorage = await app.createResolver()(
    "redux-persist/lib/storage/index.js",
    importer,
  );

  assert.equal(
    storybookStorage,
    realpathSync("node_modules/redux-persist/lib/storage/session.js"),
  );
  assert.equal(
    appStorage,
    realpathSync("node_modules/redux-persist/lib/storage/index.js"),
  );
};

await test(
  "only Storybook replaces the local storage adapter with session storage",
  verifyStorage,
);

export const execute = promisify(execFile);

export const readName = ({ name }: { name: string }) => name;

export const verifyStages = async (context: TestContext) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-story-stages-"));
  const directory = path.join(cwd, "src/components/row");

  context.after(rmSync.bind(undefined, cwd, { force: true, recursive: true }));
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    path.join(directory, "render.tsx"),
    "export default ({ label }) => <tr><td>{label}</td></tr>;",
  );
  writeFileSync(
    path.join(directory, "mocks.ts"),
    'export default { typical: { label: "Hello" }, stage: { label: "Hello" }, Stage: { label: "Other" } } satisfies Mocks<{ label: string }>;',
  );

  const configuration = path.join(cwd, ".storybook");
  mkdirSync(configuration);
  symlinkSync(path.resolve("node_modules"), path.join(cwd, "node_modules"));
  writeFileSync(
    path.join(configuration, "main.js"),
    'export default { framework: "@storybook/react-vite", stories: ["../.cache/framework/stories/**/*.stories.tsx"] };',
  );

  for (const file of ["stage.tsx", "stage/index.tsx"]) {
    const stage = path.join(directory, file);
    mkdirSync(path.dirname(stage), { recursive: true });
    writeFileSync(
      stage,
      "export default ({ children }) => <table><tbody>{children}</tbody></table>;",
    );
    writeStories(resolveStoriesOptions({ cwd, root: "src" }));

    const story = readFileSync(
      path.join(cwd, ".cache/framework/stories/components/row.stories.tsx"),
      "utf8",
    );

    assert.match(story, /import Stage from .*stage/);
    assert.match(
      story,
      /export const stage = \(Story: ComponentType\) => <Stage><Story \/><\/Stage>/,
    );
    assert.match(story, /decorators: \[stage, provide\]/);
    assert.match(
      story,
      /excludeStories: \["stage","provide","loadSource0","loadSource1","loadSource2"\]/,
    );
    assert.ok(story.includes('"layer": "stage"'));
    assert.ok(story.includes(`"name": "${file}"`));
    assert.ok(story.includes('args: propVariations["stage"]'));
    assert.match(story, /export const stage_1 =/);
    assert.match(story, /export const Stage_2 =/);
    assert.doesNotMatch(story, /name: 'Live'|as ComponentProps|@storybook\//);

    const output = await execute(process.execPath, [
      "--input-type=module",
      "-e",
      `import { buildIndex } from "storybook/internal/core-server";
       console.log(JSON.stringify(await buildIndex({ configDir: ${JSON.stringify(configuration)}, ignorePreview: true })));`,
    ]);

    const index: { entries: Record<string, { name: string }> } = JSON.parse(
      output.stdout,
    );

    const entries = Object.values(index.entries);

    assert.equal(entries.length, 3);
    assert.deepEqual(entries.map(readName).sort(), [
      "Stage",
      "stage",
      "typical",
    ]);
    rmSync(stage);
  }
};

await test(
  "folder stages decorate typed parent examples and appear in docs",
  verifyStages,
);

export const verifyWatchedLayers = async (context: TestContext) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-story-watch-"));
  const directory = path.join(cwd, "src/components/notice");
  const options = resolveStoriesOptions({ cwd, root: "src" });

  context.after(rmSync.bind(undefined, cwd, { force: true, recursive: true }));
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    path.join(directory, "render.tsx"),
    "export default () => null;",
  );

  const server = await createServer({
    configFile: false,
    plugins: [storiesPlugin(options)],
    root: cwd,
    server: { watch: null, ws: false },
  });

  context.after(server.close.bind(server));

  for (const layer of ["mocks.ts", "mocks/index.ts"]) {
    const file = path.join(directory, layer);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "export default { typical: {}, First: {} };");
    writeStories(options);
    writeFileSync(file, "export default { typical: {}, Updated: {} };");
    server.watcher.emit("change", file);

    const story = readFileSync(
      path.join(options.out, "components/notice.stories.tsx"),
      "utf8",
    );

    assert.match(story, /name: "Updated"/);
    assert.doesNotMatch(story, /name: "First"/);
    rmSync(file);
  }
};

await test(
  "mock variations follow edits to both mocks layer forms",
  verifyWatchedLayers,
);

export const verifyDependencies = async (context: TestContext) => {
  const options = workshop(context);
  const configuration = await resolveConfig(
    {
      configFile: false,
      plugins: [storiesPlugin(options)],
    },
    "serve",
  );

  for (const dependency of [
    "@formatjs/icu-messageformat-parser",
    "@hookform/resolvers/effect-ts",
    "@tanstack/query-core",
    "@tanstack/react-query",
    "@xstate/react",
    "effect/Predicate",
    "react-error-boundary",
    "react-hook-form",
    "react-intl",
    "react-router/dom",
    "rxjs",
    "xstate",
  ])
    assert.ok(
      configuration.optimizeDeps.include?.includes(dependency),
      dependency,
    );

  for (const dependency of ["mqtt", "effect"])
    assert.ok(
      !configuration.optimizeDeps.include?.includes(dependency),
      dependency,
    );
  assert.ok(
    configuration.optimizeDeps.entries?.includes(
      path.join(options.root, "clients/hsl/index.ts"),
    ),
  );
};

await test(
  "Storybook prebundles the dependencies imported by framework transforms",
  verifyDependencies,
);

/** The local name of the index route's lazy loader in a generated shell story. */
export const INDEX_ROUTE =
  /export const (loadRoute\d+) = async \(\) => \(\{ Component: \(await import\("[^"]*\/routes\/index"\)\)\.default/;

export const verifyFixtures = (context: TestContext) => {
  const options = workshop(context);
  writeStories(options);

  for (const component of [
    "root",
    "app",
    "app/routes/report",
    "app/routes/index",
  ]) {
    const source = readFileSync(
      path.join(options.out, `components/${component}.stories.tsx`),
      "utf8",
    );

    for (const client of [
      "countries",
      "dummyjson",
      "emsc",
      "frankfurter",
      "hsl",
      "kraken",
    ])
      assert.ok(source.includes(`/clients/${client}/mocks`), client);
    assert.match(source, /play: ready/);
    assert.match(
      source,
      /import \{ mswLoader \} from 'msw-storybook-addon\/csf3'/,
    );
    assert.match(source, /import \{ start \} from .*storybook\/network/);
    assert.match(source, /loaders: \[mswLoader\(start\)\]/);
    assert.match(source, /msw: \[\.\.\.handlers0/);
    assert.doesNotMatch(source, /@storybook\//);
    assert.doesNotMatch(source, /frameworkRouter/);
    assert.doesNotMatch(source, /import Route\d+ from/);

    if (component !== "root") {
      assert.match(source, /lazy: loadRoute\d+/);
      assert.match(
        source,
        /export const loadRoute\d+ = async \(\) => \(\{ Component: \(await import\(/,
      );
      assert.match(source, /excludeStories: .*loadRoute/);
    }

    if (component === "app/routes/report") {
      assert.match(source, /initialEntries=\{\["\/report"\]\}/);
      assert.match(source, /element: <Application \/>/);

      continue;
    }

    assert.doesNotMatch(source, /MemoryRouter/);

    if (component === "app/routes/index") continue;

    assert.ok(source.includes('name: "index"'));
    assert.match(source, /<Component .*args/);

    for (const route of [
      "observatory",
      "orders",
      "products",
      "report",
      "stock",
    ])
      assert.ok(!source.includes(`name: "${route}", render: render${route}`));

    if (component === "root") {
      assert.match(source, /FrameworkRouter as Component/);
      assert.match(
        source,
        /renderindex = .*createRouter=\{createAt.bind\(undefined, \["\/"\]\)\}/,
      );
      assert.doesNotMatch(
        source,
        /import Route\d+ from|element: <Route\d+|OpenFeatureProvider/,
      );

      continue;
    }

    assert.match(source, /WithRoutes initialEntries/);

    const [, index] = INDEX_ROUTE.exec(source) ?? [];

    // Loaders retain path order, including routes before the index.
    assert.ok(index, "the index route's lazy loader");
    assert.ok(source.includes(`{ index: true, lazy: ${index} }`), index);
  }
};

await test(
  "every story receives handlers and ready checks, and shells keep only their own entry",
  verifyFixtures,
);

export const verifyRouteParameters = (context: TestContext) => {
  const options = workshop(context);

  writeStories(options);

  for (const route of ["stock", "report", "orders", "observatory"]) {
    const source = readFileSync(
      path.join(options.out, `components/app/routes/${route}.stories.tsx`),
      "utf8",
    );

    assert.ok(source.includes(`route: "/${route}"`), route);
  }

  for (const folder of ["app", "app/routes/index", "app/routes/*"]) {
    const source = readFileSync(
      path.join(
        options.out,
        `components/${folder.replace("*", "splat")}.stories.tsx`,
      ),
      "utf8",
    );

    assert.doesNotMatch(source, /route: "\//, folder);
  }
};

await test(
  "generated route parameters use the top-level route",
  verifyRouteParameters,
);

export const verifyResponseModes = async (context: TestContext) => {
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: new URL("https://workshop.example"),
  });

  context.after(Reflect.deleteProperty.bind(undefined, globalThis, "location"));

  const generic = await getResponse(
    responseHandlers("empty"),
    new Request("https://example.com/items"),
  );

  assert.deepEqual(await generic?.json(), []);

  for (const [mode, status, message] of [
    ["unauthorized", 401, "Session expired."],
    ["error", 503, "Simulated service failure."],
  ] as const) {
    const handlers = responseHandlers(mode, network);

    const response = await getResponse(
      handlers,
      new Request("https://dummyjson.com/products"),
    );

    assert.equal(response?.status, status);
    assert.deepEqual(await response.json(), { message });

    for (const url of [
      "https://workshop.example/products",
      "https://placehold.co/240x180",
      "https://tiles.openfreemap.org/styles/positron",
    ])
      assert.equal(await getResponse(handlers, new Request(url)), undefined);
  }

  const empty = await getResponse(
    responseHandlers("empty", network),
    new Request("https://dummyjson.com/products"),
  );
  assert.equal(empty?.status, 200);
  assert.deepEqual(await empty.json(), { products: [], total: 0 });
};

await test(
  "workshop responses preserve assets and return service-specific JSON",
  verifyResponseModes,
);

export const readFixtureProducts = () => HttpResponse.json({ total: 1 });

export const verifySlowResponse = async () => {
  const url = "https://dummyjson.com/products";
  const started = performance.now();

  const response = await getResponse(
    [...responseHandlers("slow"), http.get(url, readFixtureProducts)],
    new Request(url),
  );

  assert.ok(performance.now() - started >= 2950);
  assert.equal(response?.status, 200);
  assert.deepEqual(await response.json(), { total: 1 });
};

await test("slow responses delay the normal fixture", verifySlowResponse);

export const verifyFallbacks = () => {
  const options = resolveStoriesOptions({ root: "src" });
  const code = 'import { Suspense as Boundary, memo } from "react";';
  const file = path.resolve("src/components/root/render.tsx");
  const marked = markFallbacks(options, code, file)?.code;
  assert.ok(marked);
  assert.match(marked, /Suspense as Boundary.*storybook\/react.ts/);
  assert.match(marked, /import \{ memo \} from "react"/);
  assert.match(
    markFallbacks(
      options,
      code,
      path.resolve(
        ".framework-types/routes/components/app/routes/observatory/start.js",
      ),
    )?.code ?? "",
    /Suspense as Boundary.*storybook\/react.ts/,
  );
  assert.equal(markFallbacks(options, code, `${file}?raw`), null);
  assert.equal(
    markFallbacks(options, code, path.resolve("src/clients/probe/index.ts")),
    null,
  );

  for (const imports of [
    "Suspense",
    "memo, Suspense",
    "memo, Suspense, useState",
  ])
    assert.ok(
      markFallbacks(options, `import { ${imports} } from "react";`, file),
    );
};

await test(
  "only Storybook marks generated Suspense fallbacks without replacing other React imports",
  verifyFallbacks,
);

export const verifyProduction = async (context: TestContext) => {
  const { cwd, root } = workshop(context);
  const runtime = path.resolve("framework/runtime/index.ts");
  put(cwd, [
    "index.html",
    '<script type="module" src="/src/main.ts"></script>',
  ]);
  put(cwd, [
    "src/main.ts",
    'import App from "./components/app/render.tsx"; console.log(App);',
  ]);
  const result = await build({
    root: cwd,
    configFile: false,
    plugins: [framework({ cwd, root, runtime })],
    build: { write: false },
    logLevel: "silent",
  });
  assert.ok("output" in result);

  for (const output of result.output) {
    assert.doesNotMatch(output.fileName, /mockServiceWorker/);

    if (output.type !== "chunk") continue;

    for (const identifier of Object.keys(output.modules))
      assert.doesNotMatch(
        identifier,
        /node_modules\/(msw|msw-storybook-addon)\/|\/mocks\.ts|framework\/storybook/,
      );
    assert.doesNotMatch(output.code, /mockServiceWorker|Mock Service Worker/);
  }
};

await test(
  "the production app contains neither MSW code nor a worker file",
  verifyProduction,
);

export const verifyWorker = async (context: TestContext) => {
  const options = resolveStoriesOptions({ root: "src" });

  const server = await createServer({
    configFile: false,
    plugins: [storiesPlugin(options)],
    server: { host: "127.0.0.1", port: 0, watch: null, ws: false },
  });

  context.after(server.close.bind(server));
  await server.listen();
  const address = server.resolvedUrls?.local[0];
  assert.ok(address);
  const response = await fetch(new URL("mockServiceWorker.js", address));
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Mock Service Worker/);
};

await test(
  "the story server serves MSW's installed worker without a public file",
  verifyWorker,
);

export const verifyDynamicRoutes = (context: TestContext) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-story-parameters-"));
  const root = path.join(cwd, "src/components/app");
  const catalogue = path.join(root, "routes/products");
  const product = path.join(catalogue, "routes/:id");
  const reviews = path.join(product, "components/reviews");
  const index = path.join(product, "routes/index");
  const edit = path.join(product, "routes/edit");
  const options = resolveStoriesOptions({ cwd, root: "src" });

  context.after(rmSync.bind(undefined, cwd, { force: true, recursive: true }));

  for (const directory of [root, catalogue, product, reviews, index, edit]) {
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      path.join(directory, "render.tsx"),
      "export default () => null;",
    );
  }

  writeFileSync(
    path.join(catalogue, "mocks.ts"),
    "export default { typical: {} };",
  );
  writeStories(options);

  for (const folder of ["/components/reviews"]) {
    const source = readFileSync(
      path.join(
        options.out,
        `components/app/routes/products/routes/param-id${folder}.stories.tsx`,
      ),
      "utf8",
    );

    assert.match(source, /initialEntries=\{\["\/products\/1"\]\}/);
    assert.match(source, /route: "\/products"/);
    assert.match(
      source,
      /path: "\/products\/1", element: <Render pattern="\/products\/:id" \/>/,
    );
    assert.match(source, /element: <Application \/>/);
  }

  const source = readFileSync(
    path.join(options.out, "components/app/routes/products.stories.tsx"),
    "utf8",
  );

  assert.doesNotMatch(source, /initialEntries=\{\["\/products\/1"\]\}/);
  assert.match(source, /path: ":id"/);
  assert.match(source, /name: "typical"/);
  assert.match(source, /initialEntries=\{\["\/products"\]\}/);

  const parent = readFileSync(
    path.join(
      options.out,
      "components/app/routes/products/routes/param-id.stories.tsx",
    ),
    "utf8",
  );

  assert.match(parent, /initialEntries=\{\["\/products\/1"\]\}/);
  assert.match(
    parent,
    /path: "\/products\/1", element: <Render pattern="\/products\/:id" \/>/,
  );

  const indexLoader = parent.match(
    /index: true, lazy: loadWithParameters\.bind\(undefined, "\/products\/:id", (loadRoute\d+)\)/,
  );

  assert.ok(indexLoader?.[1]);
  assert.ok(parent.includes(`export const ${indexLoader[1]} =`));
  assert.match(
    parent,
    /path: "edit", lazy: loadWithParameters\.bind\(undefined, "\/products\/:id", loadRoute\d+\)/,
  );

  const nested = readFileSync(
    path.join(
      options.out,
      "components/app/routes/products/routes/param-id/routes/index.stories.tsx",
    ),
    "utf8",
  );

  assert.match(nested, /initialEntries=\{\["\/products\/1\/"\]\}/);
  assert.match(nested, /routes=\{\[\{ path: "\/products\/1\/", children:/);
};

await test(
  "dynamic route folders and their children receive matched fixture parameters",
  verifyDynamicRoutes,
);

export const verifyHead = () => {
  const document =
    '<html><head><style id="document-reset">@layer reset, styles;</style><style>body{margin:0}</style></head></html>';

  const reset = document.match(
    /<style id="document-reset">[\s\S]*?<\/style>/,
  )?.[0];

  assert.ok(reset);
  assert.equal(read(document), reset);
  assert.throws(read.bind(undefined, ""), /document reset/);
  assert.match(reset, /@layer reset, styles;/);
  assert.doesNotMatch(document, /framework:style|installStyle/);
};

await test("the preview copies only the layered document reset", verifyHead);

export const verifyStates = (context: TestContext) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-story-states-"));
  const directory = path.join(cwd, "src/components/flow");
  const state = path.join(directory, "state.ts");

  context.after(rmSync.bind(undefined, cwd, { force: true, recursive: true }));
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    path.join(directory, "render.tsx"),
    "export default () => null;",
  );
  writeFileSync(
    state,
    `
    export const context = () => ({ message: "Initial", count: 1 });
    export const examples = { "following.ready": { context: { message: "Example" } } };
    export default () => ({
      following: {
        states: {
          waiting: {},
          ready: { invoke: { src: read, onDone: "waiting" } },
          ...(allowed && { conditional: {} }),
        },
      },
      finished: { type: "final" },
    });
  `,
  );
  assert.deepEqual(readStates(state), [
    "following",
    "following.waiting",
    "following.ready",
    "following.conditional",
    "finished",
  ]);
  const options = resolveStoriesOptions({ cwd, root: "src" });
  writeStories(options);

  const story = readFileSync(
    path.join(options.out, "components/flow.stories.tsx"),
    "utf8",
  );

  for (const name of readStates(state)) {
    assert.equal(story.split(`name: ${JSON.stringify(name)},`).length - 1, 1);
    assert.ok(story.includes(`state=${JSON.stringify(name)}`));
  }

  assert.ok(
    story.includes('context={stateExamples["following.ready"].context}'),
  );
  assert.ok(
    story.includes('state="following.waiting"><Component {...args} />'),
  );
  assert.match(story, /name: 'Live'/);
  assert.match(story, /import \{ examples as stateExamples \} from/);
};

await test(
  "each chart state has one held story, including nested states and example context",
  verifyStates,
);

export const verifyStateAdapter = () => {
  const options = resolveStoriesOptions({ root: "src" });
  const file = path.resolve("src/components/flow/state.ts");
  const source = `import { useStatechart as useFrameworkStatechart, follow as followFrameworkRead } from ${JSON.stringify(path.resolve("framework/runtime/statechart.ts"))};`;
  const output = markFallbacks(options, source, file)?.code;

  assert.ok(output);
  assert.ok(output.includes(path.resolve("framework/storybook/statechart.ts")));
  assert.match(output, /follow as followFrameworkRead/);
  assert.equal(
    markFallbacks(
      options,
      source,
      path.resolve("framework/runtime/statechart.ts"),
    ),
    null,
  );
};

await test(
  "only Storybook redirects compiled chart hooks to its snapshot adapter",
  verifyStateAdapter,
);

export const hasWatched = (
  server: Awaited<ReturnType<typeof createServer>>,
  directory: string,
  file: string,
) => server.watcher.getWatched()[directory]?.includes(file);

export const verifyCacheWatcher = async (context: TestContext) => {
  const cwd = realpathSync(
    mkdtempSync(path.join(tmpdir(), "framework-story-cache-")),
  );

  const directory = path.join(cwd, "src/components/notice");
  const options = resolveStoriesOptions({ cwd, root: "src" });
  symlinkSync(path.resolve("node_modules"), path.join(cwd, "node_modules"));
  const props = path.join(directory, "mocks.ts");
  const story = path.join(options.out, "components/notice.stories.tsx");

  context.after(rmSync.bind(undefined, cwd, { force: true, recursive: true }));
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    path.join(directory, "render.tsx"),
    "export default () => null;",
  );
  writeFileSync(props, "export default { typical: {}, First: {} };");
  writeStories(options);

  const server = await createServer({
    configFile: false,
    plugins: [storiesPlugin(options)],
    root: cwd,
    server: {
      host: "127.0.0.1",
      port: 0,
      watch: { interval: 20, usePolling: true },
      ws: false,
    },
  });

  context.after(server.close.bind(server));
  const watching = once(server.watcher, "ready");
  await server.listen();
  await watching;

  for await (const _tick of setInterval(20, undefined, {
    signal: AbortSignal.timeout(10_000),
  })) {
    if (
      server.watcher.getWatched()[directory]?.includes("mocks.ts") &&
      hasWatched(server, path.dirname(story), path.basename(story))
    )
      break;
  }

  const changes = on(server.watcher, "all", {
    signal: AbortSignal.timeout(10_000),
  });

  writeFileSync(props, "export default { typical: {}, Updated: {} };");

  for await (const [, file] of changes) {
    if (file === story) break;
  }

  assert.match(readFileSync(story, "utf8"), /name: "Updated"/);
};

await test(
  "Vite watches generated stories in the hidden cache after a real source edit",
  verifyCacheWatcher,
);

export const isCanonical = (entry: { tags: string[] }) =>
  entry.tags.includes("canonical");

export const verifyTree = async (context: TestContext) => {
  const options = workshop(context);
  writeStories(options);

  const overview = readFileSync(path.join(options.out, "overview.mdx"), "utf8");
  assert.match(overview, /"localeCount":2,"skinCount":4/);
  const configDir = path.join(options.cwd, ".storybook");
  symlinkSync(
    path.resolve("node_modules"),
    path.join(options.cwd, "node_modules"),
  );
  put(options.cwd, [
    ".storybook/main.js",
    'export default { framework: "@storybook/react-vite", addons: ["@storybook/addon-docs"], stories: ["../.cache/framework/stories/**/*.stories.tsx", "../.cache/framework/stories/**/*.mdx"] };',
  ]);
  const output = await execute(process.execPath, [
    "--input-type=module",
    "-e",
    `import { buildIndex } from "storybook/internal/core-server"; console.log(JSON.stringify(await buildIndex({ configDir: ${JSON.stringify(configDir)}, ignorePreview: true })));`,
  ]);

  const index: {
    entries: Record<string, { tags: string[]; title: string; type: string }>;
  } = JSON.parse(output.stdout);

  const entries = Object.values(index.entries);
  const stories = entries.filter(isStoryEntry);
  const docs = entries.filter(isDocsEntry);
  const canonical = stories.filter(isCanonical);
  assert.equal(canonical.length, listComponentFolders(options.root).length);
  assert.ok(index.entries["workshop-overview--docs"]);
  assert.equal(docs.length, listComponentFolders(options.root).length + 1);

  const allFolders = listComponentFolders(options.root).map(
    componentPath.bind(undefined, options.root),
  );

  for (const folder of allFolders) {
    const title = titleOf(folder, hasChildComponents(folder, allFolders));
    assert.equal(
      canonical.filter(matchesTitle.bind(undefined, title)).length,
      1,
      title,
    );
    assert.equal(
      docs.filter(matchesTitle.bind(undefined, title)).length,
      1,
      `${title} docs`,
    );
  }

  for (const entry of entries) {
    assert.ok(titleToPath(entry.title).length > 0, entry.title);

    if (entry.type === "docs") continue;

    assert.equal(entry.type, "story");
    assert.ok(entry.tags.includes("test"));
    assert.ok(
      entry.tags.includes("canonical") !== entry.tags.includes("variant"),
    );
  }

  for (const identifier of [
    "workshop-overview--docs",
    "compositions-app--index",
    "compositions-app--docs",
    "pages-splat--live",
    "compositions-root--index",
  ])
    assert.ok(index.entries[identifier], identifier);

  // Every title stays within Group / Domain / Component (max 3 segments) and omits glue folders.
  for (const folder of allFolders) {
    const title = titleOf(folder, hasChildComponents(folder, allFolders));
    assert.ok(title.split("/").length <= 3, title);
    assert.doesNotMatch(title, /\/(?:components|routes)(?:\/|$)/);
  }

  // Single-story components hoist Docs directly onto the leaf by omitting the duplicate story in dev.
  assert.ok(index.entries["pages-report--typical"]);
  assert.equal(
    index.entries["pages-report--typical"]?.tags.includes("dev"),
    false,
  );
  assert.ok(index.entries["pages-report--docs"]?.tags.includes("dev"));
};

export const isStoryEntry = (entry: { type: string }) => entry.type === "story";

export const isDocsEntry = (entry: { type: string }) => entry.type === "docs";

export const matchesTitle = (title: string, entry: { title: string }) =>
  entry.title === title;

await test(
  "each exact source folder has one canonical render and retains tested variants",
  verifyTree,
);

export const verifyLifecycle = (context: TestContext) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-story-tree-"));
  const parent = path.join(cwd, "src/components/app");
  const child = path.join(parent, "routes/:id");
  const renamed = path.join(parent, "routes/:key");
  const options = resolveStoriesOptions({ cwd, root: "src" });
  context.after(rmSync.bind(undefined, cwd, { force: true, recursive: true }));
  mkdirSync(child, { recursive: true });
  writeFileSync(path.join(parent, "render.tsx"), "export default () => null;");
  writeFileSync(path.join(child, "render.tsx"), "export default () => null;");
  assert.equal(writeStories(options), 2);
  assert.match(
    readFileSync(
      path.join(options.out, "components/app/routes/param-id.stories.tsx"),
      "utf8",
    ),
    /title: "Pages\/:id"/,
  );
  renameSync(child, renamed);
  assert.equal(writeStories(options), 2);
  assert.equal(
    existsSync(
      path.join(options.out, "components/app/routes/param-id.stories.tsx"),
    ),
    false,
  );
  assert.match(
    readFileSync(
      path.join(options.out, "components/app/routes/param-key.stories.tsx"),
      "utf8",
    ),
    /title: "Pages\/:key"/,
  );
  rmSync(renamed, { recursive: true });
  assert.equal(writeStories(options), 1);
  assert.equal(
    existsSync(
      path.join(options.out, "components/app/routes/param-key.stories.tsx"),
    ),
    false,
  );
};

await test(
  "the folder tree follows source creation, rename and removal without stale entries",
  verifyLifecycle,
);

await test("mock variations share the literal and shorthand reader", (context) => {
  const directory = mkdtempSync(path.join(tmpdir(), "framework-mocks-"));
  context.after(() => rmSync(directory, { force: true, recursive: true }));
  const file = path.join(directory, "mocks.ts");
  writeFileSync(
    file,
    'const empty = {}; export default { typical: { text: "240" }, empty } satisfies Mocks<Props>;',
  );
  assert.deepEqual(readVariations(file), ["typical", "empty"]);
});

await test("sidebar labels humanize story, group, and docs names", () => {
  const entry = {
    depth: 2,
    exportName: "index",
    id: "pages-index--index",
    importPath: "./index.stories.tsx",
    name: "index",
    parent: "pages-index",
    prepared: false,
    subtype: "story",
    tags: ["canonical", "single"],
    title: "Pages/index",
    type: "story",
  } as const;

  assert.equal(renderLabel({ ...entry, tags: [...entry.tags] }), "Default");
  assert.equal(
    renderLabel({ ...entry, name: "typical", tags: ["canonical"] }),
    "Typical",
  );
  assert.equal(
    renderLabel({ ...entry, name: "filteredProducts", tags: ["variant"] }),
    "Filtered products",
  );
  assert.equal(
    renderLabel({
      children: [],
      depth: 1,
      id: "pages-create-link",
      name: "create-link",
      parent: "pages",
      tags: [],
      type: "component",
    }),
    "Create link",
  );
  assert.equal(
    renderLabel({
      depth: 1,
      id: "pages-report--docs",
      importPath: "./report.stories.tsx",
      name: "report",
      parent: "pages",
      prepared: false,
      tags: ["dev", "autodocs", "single"],
      title: "Pages/report",
      type: "docs",
    }),
    "Report",
  );
  assert.equal(
    renderLabel({
      depth: 1,
      id: "pages-splat--docs",
      importPath: "./splat.stories.tsx",
      name: "splat",
      parent: "pages",
      prepared: false,
      tags: ["dev", "autodocs", "single"],
      title: "Pages/splat",
      type: "docs",
    }),
    "*",
  );
});

await test("component mocks require typical for empty props and callback props", () => {
  const empty: Record<never, never> extends Mocks<Record<never, never>>
    ? true
    : false = false;

  const callbacks: Record<never, never> extends Mocks<{ close: () => void }>
    ? true
    : false = false;

  const missing: { empty: { label: string } } extends Mocks<{ label: string }>
    ? true
    : false = false;

  assert.equal(empty, false);
  assert.equal(callbacks, false);
  assert.equal(missing, false);
});

export const verifyOwnRender = (context: TestContext) => {
  const options = workshop(context);
  writeStories(options);

  const palette = readFileSync(
    path.join(options.out, "components/app/components/palette.stories.tsx"),
    "utf8",
  );

  assert.match(palette, /\{ path: "\/", element: <Render \/> \}/);
  assert.doesNotMatch(palette, /<Application \/>, children: \[\{ index: true/);

  const detail = readFileSync(
    path.join(
      options.out,
      "components/app/routes/products/routes/param-id/components/detail.stories.tsx",
    ),
    "utf8",
  );

  assert.match(detail, /parameters: \{ storyAddress = "\/products\/1" \}/);
  assert.match(
    detail,
    /initialEntries=\{\[storyAddress\]\} routes=\{\[\{ path: storyAddress, element: <Render pattern="\/products\/:id" \/> \}/,
  );
  assert.match(
    detail,
    /export const typical = \{[^\n]*parameters: \{ storyAddress: addressExamples\["typical"\] satisfies string \}/,
  );
  assert.doesNotMatch(detail, /export const outOfStock = \{[^\n]*parameters:/);
  assert.doesNotMatch(
    detail,
    /path: ":id", lazy: loadRoute\d+, children: \[[^\]]*index: true/,
  );
};

await test(
  "a component's story renders its component, not the app's index page at its address",
  verifyOwnRender,
);

export const verifySiblings = (context: TestContext) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-story-siblings-"));
  const parent = path.join(cwd, "src/components/app");
  const options = resolveStoriesOptions({ cwd, root: "src" });
  context.after(rmSync.bind(undefined, cwd, { force: true, recursive: true }));
  mkdirSync(parent, { recursive: true });
  writeFileSync(path.join(parent, "render.tsx"), "export default () => null;");

  for (const segment of [":id", "param-id", "literal-param-id"]) {
    const folder = path.join(parent, "routes", segment);
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      path.join(folder, "render.tsx"),
      "export default () => null;",
    );
  }

  assert.equal(writeStories(options), 4);

  for (const segment of [":id", "param-id", "literal-param-id"]) {
    const file = path.join(
      options.out,
      "components/app/routes",
      `${nameSegment(segment)}.stories.tsx`,
    );

    assert.ok(readFileSync(file, "utf8").includes(`title: "Pages/${segment}"`));
  }

  assert.equal(nameSegment(":id"), "param-id");
  assert.equal(nameSegment("param-id"), "literal-param-id");
  assert.equal(nameSegment("literal-param-id"), "literal-literal-param-id");
  rmSync(path.join(parent, "routes/param-id"), { recursive: true });
  assert.equal(writeStories(options), 3);
  assert.equal(
    existsSync(
      path.join(
        options.out,
        "components/app/routes/literal-param-id.stories.tsx",
      ),
    ),
    false,
  );
  assert.equal(
    existsSync(
      path.join(options.out, "components/app/routes/param-id.stories.tsx"),
    ),
    true,
  );
};

await test(
  "parameter and literal sibling folders keep separate story files and titles",
  verifySiblings,
);

await test("lazy loader filtering uses the complete loader name", () => {
  assert.equal(
    isUsedImport(
      "{ path: '/other', lazy: loadRoute10 }",
      "export const loadRoute1 = async () => ({})",
    ),
    false,
  );
  assert.equal(
    isUsedImport(
      "{ path: '/own', lazy: loadRoute1 }",
      "export const loadRoute1 = async () => ({})",
    ),
    true,
  );
});

export const matchesProperty = (
  name: string,
  property: ts.ObjectLiteralElementLike,
) =>
  ts.isPropertyAssignment(property) &&
  (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) &&
  property.name.text === name;

export const readProperty = (
  node: ts.ObjectLiteralExpression,
  name: string,
) => {
  const property = node.properties.find(matchesProperty.bind(undefined, name));

  return property && ts.isPropertyAssignment(property)
    ? property.initializer
    : undefined;
};

export const readFixtureRoutes = (expression: ts.Expression): RouteObject[] => {
  assert.ok(ts.isArrayLiteralExpression(expression));

  return expression.elements.map(readFixtureRoute);
};

export const readFixtureRoute = (expression: ts.Expression): RouteObject => {
  assert.ok(ts.isObjectLiteralExpression(expression));
  const element = readProperty(expression, "element");
  const path = readProperty(expression, "path");
  const children = readProperty(expression, "children");

  const rendered =
    element && ts.isJsxSelfClosingElement(element)
      ? element.tagName.getText()
      : undefined;

  if (readProperty(expression, "index"))
    return { element: rendered, index: true };

  if (path) assert.ok(ts.isStringLiteral(path));

  return {
    children: children ? readFixtureRoutes(children) : undefined,
    element: rendered,
    path: path?.text,
  };
};

export const collectFixtureRoutes = (
  trees: RouteObject[][],
  node: ts.Node,
): void => {
  if (
    ts.isJsxAttribute(node) &&
    node.name.getText() === "routes" &&
    node.initializer &&
    ts.isJsxExpression(node.initializer) &&
    node.initializer.expression
  )
    trees.push(readFixtureRoutes(node.initializer.expression));
  ts.forEachChild(node, collectFixtureRoutes.bind(undefined, trees));
};

export const readFixtureTree = (source: string) => {
  const trees: RouteObject[][] = [];
  collectFixtureRoutes(
    trees,
    ts.createSourceFile(
      "story.tsx",
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    ),
  );
  assert.equal(trees.length, 1);
  assert.ok(trees[0]);

  return trees[0];
};

export const verifyFixtureRoute = (
  options: ReturnType<typeof resolveStoriesOptions>,
  file: string,
  address: string,
) => {
  const source = readFileSync(path.join(options.out, file), "utf8");
  const matches = matchRoutes(readFixtureTree(source), address);
  assert.equal(matches?.at(-1)?.route.element, "Render", file);
};

export const verifyRoutePriority = async (context: TestContext) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-story-priority-"));
  const root = path.join(cwd, "src");
  const options = resolveStoriesOptions({ cwd, root: "src" });
  context.after(rmSync.bind(undefined, cwd, { force: true, recursive: true }));

  for (const folder of [
    "components/app",
    "components/app/routes/index",
    "components/app/routes/index/components/notice",
    "components/app/routes/products",
    "components/app/routes/products/routes/:id",
    "components/app/routes/products/routes/:id/routes/index",
    "components/app/routes/products/routes/:id/components/detail",
    "components/app/routes/products/routes/1",
  ]) {
    mkdirSync(path.join(root, folder), { recursive: true });
    writeFileSync(
      path.join(root, folder, "render.tsx"),
      "export default () => null;",
    );
  }

  writeStories(options);

  for (const [file, address] of [
    ["components/app/routes/index/components/notice.stories.tsx", "/"],
    [
      "components/app/routes/products/routes/param-id/components/detail.stories.tsx",
      "/products/1",
    ],
  ]) {
    assert.ok(file && address);
    await context.test(
      file,
      verifyFixtureRoute.bind(undefined, options, file, address),
    );
  }
};

await test(
  "stories win against index ancestors and literal parameter siblings",
  verifyRoutePriority,
);

export const verifySourceLoading = (context: TestContext) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-story-sources-"));
  const folder = path.join(cwd, "src/components/example");
  const options = resolveStoriesOptions({ cwd, root: "src" });
  context.after(rmSync.bind(undefined, cwd, { force: true, recursive: true }));
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, "render.tsx"), "export default () => null;");
  writeFileSync(
    path.join(folder, "mocks.ts"),
    "export default { typical: {}, loadSource0: {} };",
  );
  writeStories(options);

  const source = readFileSync(
    path.join(options.out, "components/example.stories.tsx"),
    "utf8",
  );

  assert.doesNotMatch(source, /^import .*\?raw/m);
  assert.match(
    source,
    /export const loadSource0 = \(\) => import\("[^"]+\?raw"\)/,
  );
  assert.match(source, /const sources = \[loadSource0, loadSource1\]/);
  assert.match(source, /excludeStories: .*"loadSource0"/);
  assert.match(source, /export const loadSource0_1 =/);
  assert.match(source, /<FolderDocs key=\{folder.path\}/);
};

await test(
  "folder source imports remain deferred and outside the story catalogue",
  verifySourceLoading,
);

export const verifySplatTitle = (context: TestContext) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-story-splat-"));
  const parent = path.join(cwd, "src/components/app");
  const options = resolveStoriesOptions({ cwd, root: "src" });
  context.after(rmSync.bind(undefined, cwd, { force: true, recursive: true }));
  mkdirSync(parent, { recursive: true });
  writeFileSync(path.join(parent, "render.tsx"), "export default () => null;");

  for (const segment of ["*", "splat", "literal-splat"]) {
    const folder = path.join(parent, "routes", segment);
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      path.join(folder, "render.tsx"),
      "export default () => null;",
    );
  }

  assert.equal(writeStories(options), 4);
  assert.equal(titleOf("components/app/routes/*"), "Pages/splat");
  assert.equal(titleOf("components/app/routes/splat"), "Pages/literal-splat");
  assert.equal(
    titleOf("components/app/routes/literal-splat"),
    "Pages/literal-literal-splat",
  );

  for (const segment of ["*", "splat", "literal-splat"]) {
    const title = titleOf(`components/app/routes/${segment}`);
    assert.ok(titleToPath(title).length > 0, title);

    const file = path.join(
      options.out,
      "components/app/routes",
      `${nameSegment(segment)}.stories.tsx`,
    );

    assert.ok(
      readFileSync(file, "utf8").includes(`title: ${JSON.stringify(title)}`),
    );
  }

  assert.equal(
    renderLabel({
      children: [],
      depth: 1,
      id: "pages-splat",
      name: "splat",
      parent: "pages",
      tags: [],
      type: "component",
    }),
    "*",
  );
  assert.equal(
    renderLabel({
      children: [],
      depth: 1,
      id: "pages-literal-splat",
      name: "literal-splat",
      parent: "pages",
      tags: [],
      type: "component",
    }),
    "Splat",
  );
};

await test(
  "catch-all route folders get valid Storybook titles and render as * in the sidebar",
  verifySplatTitle,
);

await test("legacy components-* and shell-* Storybook paths migrate to Primitives, Compositions, and Pages IDs", () => {
  assert.equal(
    migrateLegacyPath("/story/components-app--index"),
    "/story/compositions-app--index",
  );
  assert.equal(
    migrateLegacyPath("/docs/components-app--docs"),
    "/docs/compositions-app--docs",
  );
  assert.equal(
    migrateLegacyPath("/story/components-app-routes-report--index"),
    "/story/pages-report--index",
  );
  assert.equal(
    migrateLegacyPath(
      "/story/components-app-routes-products-routes-id-components-detail--index",
    ),
    "/story/primitives-products-id-detail--index",
  );
  assert.equal(
    migrateLegacyPath(
      "/story/components-app-components-lab-components-panel--index",
    ),
    "/story/compositions-lab-panel--index",
  );
  assert.equal(
    migrateLegacyPath("/story/components-root--index"),
    "/story/compositions-root--index",
  );
  assert.equal(
    migrateLegacyPath("/story/shell-app--index"),
    "/story/compositions-app--index",
  );
  assert.equal(migrateLegacyPath("/story/compositions-app--index"), undefined);
  assert.equal(migrateLegacyPath("/docs/workshop-overview--docs"), undefined);
});

export const verifyTaxonomyAndIsolation = (context: TestContext) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-story-taxonomy-"));
  const parent = path.join(cwd, "src/components/app/components/panel");
  const child = path.join(parent, "components/badge");
  const overlay = path.join(cwd, "src/components/app/components/sheet");

  context.after(rmSync.bind(undefined, cwd, { force: true, recursive: true }));
  mkdirSync(child, { recursive: true });
  mkdirSync(overlay, { recursive: true });
  writeFileSync(path.join(parent, "render.tsx"), "export default () => null;");
  writeFileSync(path.join(child, "render.tsx"), "export default () => null;");
  writeFileSync(
    path.join(overlay, "render.tsx"),
    'import Modal from "@/components/app/components/modal";\nexport default () => <Modal />;\n',
  );

  const options = resolveStoriesOptions({ cwd, root: "src" });
  writeStories(options);

  const parentStory = readFileSync(
    path.join(options.out, "components/app/components/panel.stories.tsx"),
    "utf8",
  );

  const childStory = readFileSync(
    path.join(
      options.out,
      "components/app/components/panel/components/badge.stories.tsx",
    ),
    "utf8",
  );

  const overlayStory = readFileSync(
    path.join(options.out, "components/app/components/sheet.stories.tsx"),
    "utf8",
  );

  assert.match(parentStory, /title: "Compositions\/panel"/);
  assert.doesNotMatch(parentStory, /inline: false/);
  assert.match(childStory, /title: "Primitives\/panel\/badge"/);
  assert.doesNotMatch(childStory, /inline: false/);
  assert.match(overlayStory, /title: "Primitives\/sheet"/);
  assert.match(overlayStory, /story: \{ iframeHeight: 540, inline: false \}/);
};

await test(
  "folders classify into Primitives and Compositions automatically and isolate overlay docs in iframes",
  verifyTaxonomyAndIsolation,
);
