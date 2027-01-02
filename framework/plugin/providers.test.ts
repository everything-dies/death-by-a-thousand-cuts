import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import type { TestContext } from "node:test";

import { runInNewContext } from "node:vm";
import { createElement, isValidElement } from "react";
import { matchRoutes } from "react-router";
import type { RouteObject } from "react-router";

import type { Observers } from "#framework/runtime/errors";

import { rootOf } from "./fixture.ts";
import { declarationOf, resolveOptions } from "./index.ts";
import { provide } from "./providers.ts";
import { accessOf, carry } from "./routes.ts";

await test("Root's module is wrapped with the environment and the session, and no clients' provider while nothing reads the clients' context", () => {
  const code = provide(
    "/framework/runtime/index.ts",
    "function A() {}\nexport default memo(A);\n",
  );

  assert.match(code, /const FrameworkView = memo\(A\);/);
  assert.match(
    code,
    /const frameworkEnvironment = Object\.freeze\(\{"mode":"development"\}\);/,
  );
  assert.doesNotMatch(code, /FrameworkClients|virtual:@\/framework\/clients/);
  assert.match(
    code,
    /Environment,\s+\{ value: frameworkEnvironment \},\s+createFrameworkElement\(\s+Session,\s+null,\s+createFrameworkElement\(\s+QueryClientProvider,\s+\{ client: queries \},\s+children,/,
  );
  assert.match(code, /export function FrameworkProviders\(\{ children \}\)/);
  assert.match(
    code,
    /export function FrameworkLayout\(props\) \{\s+return createFrameworkElement\(FrameworkProviders, null, createFrameworkElement\(FrameworkView, props\)\);/,
  );
  assert.match(code, /export default FrameworkRoot;/);
  assert.doesNotMatch(code, /from "(?:react-router(?:\/dom)?|@tanstack\/react-query)"/);
});

await test("Root holds the clients the services read: an earlier client is made once, a hook client is called, names nest", () => {
  const code = provide(
    "/framework/runtime/index.ts",
    "function A() {}\nexport default memo(A);\n",
    [
      { file: "/src/clients/kraken/index.ts", hook: false, name: "kraken" },
      {
        file: "/src/clients/rest/fetch/index.ts",
        hook: true,
        name: "rest.fetch",
      },
    ],
    "/src/environment.ts",
  );

  assert.match(code, /^\/\/ framework:clients \["kraken","rest\.fetch"\]$/m);
  assert.match(
    code,
    /const frameworkClient0 = useFrameworkMemo\(\(\) => createFrameworkClient0\(frameworkInjection\), \[\]\);/,
  );
  assert.match(
    code,
    /const frameworkClient1 = createFrameworkClient1\(frameworkInjection\);/,
  );
  assert.match(
    code,
    /\{ "kraken": frameworkClient0, "rest": \{ "fetch": frameworkClient1 \} \}/,
  );
  assert.match(
    code,
    /const frameworkInjection = \{ env: frameworkConfiguration\.env \};/,
  );
  assert.match(
    code,
    /createFrameworkElement\(FrameworkClients, null, children\)/,
  );
});

// A failure no folder's error layer shows bubbles up to the app's, which the
// framework always provides, loaded with the app.
await test("Root's route element wraps its providers with the app's last error boundary", () => {
  const code = provide(
    "/framework/runtime/index.ts",
    "function A() {}\nexport default memo(A);\n",
  );

  assert.match(
    code,
    /import \{ Catch as FrameworkBoundary \} from ".*\/boundary\.tsx";/,
  );
  assert.match(
    code,
    /import \{ Failure as FrameworkFailure \} from "\/framework\/runtime\/failure\.ts";/,
  );
  assert.match(
    code,
    /const \{ reset \} = useQueryErrorResetBoundary\(\);\s+return createFrameworkElement\(\s+FrameworkBoundary,\s+\{ FallbackComponent: FrameworkFailure, folder: "components\/root", onReset: reset \},\s+createFrameworkElement\(\s+Environment,/,
  );
});

await test("Root owns a browser data router made once per mount; its render names no router", () => {
  const code = provide("/framework/runtime/index.ts", "export default View;\n");

  assert.match(
    code,
    /createFrameworkBrowserRouter\(routes, \{ \.\.\.options, basename: import\.meta\.env\.BASE_URL \}\)/,
  );
  assert.match(
    code,
    /return createRouter\(createFrameworkRoutes\(props\), \{ getContext:/,
  );
  assert.match(
    code,
    /createFrameworkElement\(FrameworkRouter, \{ createRouter: createFrameworkBrowser, root: props \}\)/,
  );
  assert.match(code, /clientsRef\.current = clients/);
  assert.match(
    code,
    /useFrameworkState\(createFrameworkRouter.bind\(undefined, props, createRouter, clientsRef\)\)/,
  );
  assert.match(
    code,
    /useFrameworkStore\(subscribeFrameworkActivity.bind\(undefined, router\), ignoreFrameworkActivity, ignoreFrameworkActivity\)/,
  );
  assert.match(
    code,
    /createFrameworkElement\(FrameworkRouterProvider, \{ router \}\)/,
  );
  assert.doesNotMatch(code, /loader:/);
});

export const verifySplit = (context: TestContext) => {
  const root = rootOf(context, {
    "components/app/render.tsx": "export default () => null;",
    "components/app/routes/observatory/render.tsx":
      "export default () => null;",
    "components/app/routes/observatory/error.tsx": "export default () => null;",
    "components/app/routes/stock/render.tsx": "export default () => null;",
    "components/app/routes/stock/placeholder.tsx": "export default () => null;",
    "components/app/routes/stock/error.tsx": "export default () => null;",
    "components/app/routes/stock/async.ts": "export default async () => 1;",
  });
  const code = provide(
    "/framework/runtime/index.ts",
    "export default View;\n",
    [],
    null,
    root,
    undefined,
    root,
  );

  assert.match(
    code,
    /function loadFrameworkRoute\d+\(\) \{ return import\(".*\/routes\/observatory\/render\.tsx"\); \}/,
  );
  assert.match(
    code,
    /frameworkQueryOptions\(\{ queryKey: \["framework:route", "components\/app\/routes\/observatory"\], queryFn: loadFrameworkRoute\d+, retry: false \}\)/,
  );
  assert.match(
    code,
    /queries.fetchQuery\(frameworkRoute\d+\).then\(readyFrameworkRoute\).then\(readFrameworkComponent\)/,
  );
  assert.match(
    code,
    /path: "stock", HydrateFallback: FrameworkPending.bind\(undefined, \{ Component: FrameworkPending\d+ \}\), lazy: \{ Component: loadFrameworkComponent\d+, loader: loadFrameworkLoader\d+ \}, errorElement: createFrameworkElement\(FrameworkRouteFailure/,
  );
  assert.match(
    code,
    /function loadFrameworkError\d+\(\) \{ return import\(".*\/routes\/observatory\/error\.tsx"\); \}/,
  );
  assert.doesNotMatch(code, /import FrameworkRouteFailure\d+ from/);
  assert.doesNotMatch(code, /frameworkLazy/);
};

await test(
  "a split route loads its module through Query and uses native lazy routes and retry",
  verifySplit,
);

export const verifyUnguarded = (context: TestContext) => {
  const root = rootOf(context, {
    "components/app/render.tsx": "export default () => null;",
    "components/app/routes/bare/render.tsx": "export default () => null;",
  });

  const code = provide(
    "/framework/runtime/index.ts",
    "export default View;\n",
    [],
    null,
    root,
  );

  assert.match(
    code,
    /path: "bare", HydrateFallback: FrameworkPending.bind\(undefined, \{ Component: FrameworkPending\d+ \}\), lazy: \{ Component: loadFrameworkComponent0 \}/,
  );
  assert.doesNotMatch(code, /FrameworkRouteBoundary|FrameworkRouteFailure/);
};

await test(
  "a split route without an error layer leaves failures to its parent",
  verifyUnguarded,
);

export const verifyDeclarations = (context: TestContext) => {
  const root = rootOf(context, {
    "components/notice/render.tsx": "export default () => null;",
    "components/root/render.tsx": "export default () => null;",
    "components/root/types.ts": "export type Props = { label: string };",
  });

  const options = resolveOptions({
    root,
    runtime: "/framework/runtime/index.ts",
  });

  const declaration = declarationOf(options, `${root}/components/root`);

  assert.match(declaration, /ComponentType, ReactNode/);
  assert.match(declaration, /ComponentType<Props & \{ className\?: string \}>/);
  assert.match(
    declaration,
    /export declare const FrameworkProviders: ComponentType<\{ children\?: ReactNode \}>/,
  );
  assert.match(
    declaration,
    /export declare const FrameworkLayout: typeof Component/,
  );
  assert.match(
    declaration,
    /export declare const FrameworkRoot: typeof Component/,
  );
  assert.match(
    declaration,
    /FrameworkRouter: ComponentType<\{ createRouter: \(routes: RouteObject\[\], options: Pick<MemoryRouterOpts, "getContext">\) => RouterProviderProps\["router"\]/,
  );
  assert.doesNotMatch(
    declarationOf(options, `${root}/components/notice`),
    /FrameworkProviders|FrameworkLayout|FrameworkRoot|FrameworkRouter/,
  );
};

await test(
  "only Root declares the shared provider component beside its layout and router",
  verifyDeclarations,
);

export const renderProviders = () => null;

export const renderView = () => null;

export const renderLayout = () => null;

/** The route tree that Root's generated module gives to React Router. */
export const routesOf = (code: string) => {
  const start = code.indexOf("function createFrameworkRoutes(props)");
  const end = code.indexOf("function createFrameworkRouter(");

  return runInNewContext(
    `${code.slice(start, end)}; createFrameworkRoutes({ label: "Root" });`,
    {
      createFrameworkElement: createElement,
      FrameworkLayout: renderLayout,
      FrameworkPending: renderLayout,
      FrameworkPending0: renderLayout,
      FrameworkProviders: renderProviders,
      FrameworkView: renderView,
      loadFrameworkComponent0: renderLayout,
    },
  );
};

export const verifyRouteTree = () => {
  const [route] = routesOf(
    provide("/framework/runtime/index.ts", "export default View;\n"),
  );

  assert.ok(isValidElement<{ children: unknown }>(route.element));
  assert.equal(route.element.type, renderView);
  assert.ok(isValidElement<{ label: string }>(route.element));
  assert.equal(route.element.props.label, "Root");
};

await test(
  "the application route tree renders Root inside the router providers",
  verifyRouteTree,
);

export const identify = ({ route: { id = "root" } }: { route: RouteObject }) =>
  id;

export const matchedAt = (
  context: TestContext,
  files: Record<string, string>,
  address: string,
) =>
  matchRoutes(
    routesOf(
      provide(
        "/framework/runtime/index.ts",
        "export default View;\n",
        [],
        null,
        rootOf(context, files),
      ),
    ),
    address,
  )?.map(identify);

export const verifyAddress = (context: TestContext) => {
  const app = { "components/app/render.tsx": "export default () => null;" };

  const catchAll = {
    ...app,
    "components/app/routes/*/render.tsx": "export default () => null;",
  };

  assert.deepEqual(matchedAt(context, app, "/"), ["root"]);
  assert.equal(matchedAt(context, app, "/nowhere"), undefined);
  assert.deepEqual(matchedAt(context, catchAll, "/"), [
    "root",
    "components/app/routes/*",
  ]);
};

await test(
  "an app with no route folders shows Root at its base address, and a catch-all route keeps that address",
  verifyAddress,
);

export const verifyNested = (context: TestContext) => {
  const root = rootOf(context, {
    "components/app/render.tsx": "export default () => null;",
    "components/app/routes/parent/error.tsx": "export default () => null;",
    "components/app/routes/parent/render.tsx": "export default () => null;",
    "components/app/routes/parent/routes/:id/error.tsx":
      "export default () => null;",
    "components/app/routes/parent/routes/:id/render.tsx":
      "export default () => null;",
    "components/app/routes/parent/routes/:id/routes/leaf/error.tsx":
      "export default () => null;",
    "components/app/routes/parent/routes/:id/routes/leaf/render.tsx":
      "export default () => null;",
    "components/app/routes/parent/routes/bare/render.tsx":
      "export default () => null;",
    "components/app/routes/parent/routes/index/error.tsx":
      "export default () => null;",
    "components/app/routes/parent/routes/index/render.tsx":
      "export default () => null;",
  });

  const code = provide(
    "/framework/runtime/index.ts",
    "export default View;\n",
    [],
    null,
    root,
  );

  const parent = carry(root, `${root}/components/app/routes/parent`, "PARENT");

  const child = carry(
    root,
    `${root}/components/app/routes/parent/routes/:id`,
    "CHILD",
  );

  assert.doesNotMatch(code, /import FrameworkRouteFailure\d+ from/);
  assert.match(
    code,
    /function loadFrameworkError0\(\) \{ return import\(".*\/parent\/error\.tsx"\); \}/,
  );
  assert.match(
    code,
    /function loadFrameworkError1\(\) \{ return import\(".*\/routes\/:id\/error\.tsx"\); \}/,
  );
  assert.match(
    code,
    /function loadFrameworkError2\(\) \{ return import\(".*\/routes\/leaf\/error\.tsx"\); \}/,
  );
  assert.match(
    code,
    /errorElement: createFrameworkElement\(FrameworkRouteFailure, \{ fallback: FrameworkFailure, folder: "components\/app\/routes\/parent\/routes\/:id", load: loadFrameworkError1 \}\)/,
  );
  assert.doesNotMatch(parent, /framework:route-error:/);
  assert.doesNotMatch(child, /framework:route-error:/);
  assert.equal(carry(root, `${root}/components/app`, "APP"), "APP");
  assert.equal(
    carry(root, `${root}/components/app/routes/parent/routes/bare`, "BARE"),
    "BARE",
  );
};

await test(
  "both top-level and nested split errors load lazily on demand",
  verifyNested,
);

export const verifyLaunch = (context: TestContext) => {
  const root = rootOf(context, {
    "components/app/render.tsx": "export default () => null;",
    "components/app/routes/guarded/acl.ts":
      "export default ({ acl: { allowed } }) => allowed;",
    "components/app/routes/guarded/render.tsx": "export default () => null;",
    "components/app/routes/guarded/routes/plain/render.tsx":
      "export default () => null;",
    "components/app/routes/inert/async.ts": "export type Metadata = string;",
    "components/app/routes/inert/render.tsx": "export default () => null;",
    "components/app/routes/live/async.ts":
      "export const stream = {}; export default async function* () { yield 1; };",
    "components/app/routes/live/render.tsx": "export default () => null;",
    "components/app/routes/park/render.tsx": "export default () => null;",
    "components/app/routes/reading/async.ts": "export default async () => 1;",
    "components/app/routes/reading/components/hidden/async.ts":
      "export default async () => 3;",
    "components/app/routes/reading/components/hidden/render.tsx":
      "export default () => null;",
    "components/app/routes/reading/components/visible/async.ts":
      "export default async () => 2;",
    "components/app/routes/reading/components/visible/render.tsx":
      "export default () => null;",
    "components/app/routes/reading/render.tsx":
      'import Visible from "./components/visible"; import Hidden from "./components/hidden"; export default ({ visible }) => <><Visible />{visible && <Hidden />}</>;',
    "components/app/routes/report/components/rates/async.ts":
      "export default async () => 4;",
    "components/app/routes/report/components/rates/render.tsx":
      "export default () => null;",
    "components/app/routes/report/render.tsx":
      'import Rates from "./components/rates"; export default () => <><header>Static</header><Rates /></>;',
  });

  const code = provide(
    "/framework/runtime/index.ts",
    "export default View;\n",
    [],
    null,
    root,
    undefined,
    `${root}/.framework-types`,
  );

  const launch = readFileSync(
    `${root}/.framework-types/routes/components/app/routes/reading/loader.js`,
    "utf8",
  );

  assert.match(
    code,
    /path: "reading", HydrateFallback: FrameworkPending.bind\(undefined, \{ Component: FrameworkPending\d+ \}\), lazy: \{ Component: loadFrameworkComponent\d+, loader: loadFrameworkLoader\d+/,
  );
  assert.doesNotMatch(
    code,
    /path: "(?:park|inert|report|live|plain)", HydrateFallback: FrameworkPending.bind\(undefined, \{ Component: FrameworkPending\d+ \}\), lazy: \{ Component: loadFrameworkComponent\d+, loader:/,
  );
  assert.match(launch, /reading\/async\.ts/);
  assert.doesNotMatch(
    launch,
    /visible|hidden|render\.tsx|sourceRead|queryKey:/,
  );
  assert.match(launch, /read\(prepare0\(input\), input.signal\)/);
  assert.doesNotMatch(launch, /prepare1/);
  assert.doesNotMatch(code, /import .* from .*reading\/async\.ts/);
  assert.equal(
    existsSync(
      `${root}/.framework-types/routes/components/app/routes/report/loader.js`,
    ),
    false,
  );
  assert.equal(
    existsSync(
      `${root}/.framework-types/routes/components/app/routes/guarded/routes/plain/loader.js`,
    ),
    false,
  );
  assert.match(
    readFileSync(
      `${root}/.framework-types/routes/components/app/routes/guarded/loader.js`,
      "utf8",
    ),
    /access0\(input\)/,
  );
};

await test(
  "route loaders prepare only their own finite reads or access and leave static descendants local",
  verifyLaunch,
);

await test("only statically flag-reading routes receive a lazy provider above their updating parents", (context) => {
  const root = rootOf(context, {
    "clients/flags/definitions.ts":
      "export const fallbacks = { stockCount: false };",
    "components/app/render.tsx": "export default () => null;",
    "components/app/routes/products/components/row/render.tsx":
      "export default ({ flags: { stockCount } }) => <li>{String(stockCount)}</li>;",
    "components/app/routes/products/frame.js":
      'export { default } from "./components/row";',
    "components/app/routes/products/render.tsx":
      'import Row from "./frame"; export default () => <Row />;',
    "components/app/routes/products/routes/:id/render.tsx":
      "export default () => <dialog open />;",
    "components/app/routes/report/render.tsx":
      'export const load = () => import("../products/components/row"); export default () => <h1>Report</h1>;',
  });

  const code = provide(
    "/framework/runtime/index.ts",
    "export default App;",
    [],
    null,
    root,
  );

  assert.match(
    code,
    /return import\("\/framework\/runtime\/flag-provider\.tsx"\)/,
  );
  assert.match(
    code,
    /FrameworkFlags\), children: \[\{ id: "components\/app\/routes\/products", path: "products"/,
  );
  assert.match(
    code,
    /children: \[\{ id: "components\/app\/routes\/products\/routes\/:id", path: ":id"/,
  );
  assert.doesNotMatch(
    code,
    /FrameworkFlags\), children: \[\{ id: "components\/app\/routes\/report", path: "report"/,
  );
  assert.doesNotMatch(code, /from "@openfeature/);
  assert.equal(
    code.match(/element: createFrameworkElement\(FrameworkFlags\)/g)?.length,
    1,
  );
});

await test("a flag read in the shared frame keeps its provider above the frame", (context) => {
  const root = rootOf(context, {
    "components/root/render.tsx":
      "export default ({ flags: { stockCount } }) => String(stockCount);",
  });

  const code = provide(
    "/framework/runtime/index.ts",
    "export default Root;",
    [],
    null,
    root,
  );

  assert.match(
    code,
    /import \{ OpenFeatureProvider \} from "@openfeature\/react-sdk"/,
  );
  assert.match(
    code,
    /createFrameworkElement\(OpenFeatureProvider, null, children\)/,
  );
});

export const verifyObservers = (context: TestContext) => {
  const root = rootOf(context, {
    "observers/console/index.ts": "export default () => {};",
    "observers/ignored/other.ts": "export default () => {};",
    "observers/lab/index.ts": "export default () => {};",
  });

  const code = provide(
    "/framework/runtime/index.ts",
    "export default View;\n",
    [],
    null,
    root,
  );

  const calls = code.split("\n").filter(isObserver);
  const received: Observers[] = [];
  const failures = new EventTarget();
  const observe = (value: Observers) => received.push(value);
  runInNewContext(calls.join("\n"), {
    frameworkFailures: failures,
    observeFramework0: observe,
    observeFramework1: observe,
  });
  assert.equal(received.length, 2);

  for (const value of received) assert.equal(value.failures, failures);
  assert.equal(code.includes("observers/ignored/other.ts"), false);
  assert.ok(code.indexOf(calls[0] ?? "") < code.indexOf("const FrameworkView"));
};

export const isObserver = (line: string) => /^observeFramework\d+\(/.test(line);

await test(
  "each observer folder starts once before rendering with the same emitter",
  verifyObservers,
);

export const verifyAccessFolders = (context: TestContext) => {
  const root = rootOf(context, {
    "components/app/acl.ts": "export default () => true;",
    "components/app/render.tsx": "export default () => null;",
    "components/app/routes/:id/acl.ts": "export default () => true;",
    "components/app/routes/:id/async/acl.ts": "export default () => false;",
    "components/app/routes/:id/async/index.ts": "export default async () => 1;",
    "components/app/routes/:id/render.tsx": "export default () => null;",
  });

  assert.deepEqual(accessOf(root, `${root}/components/app/routes/:id/async`), [
    `${root}/components/app/acl.ts`,
    `${root}/components/app/routes/:id/acl.ts`,
  ]);
};

await test(
  "access preparation visits component folders and excludes indexed-layer helpers",
  verifyAccessFolders,
);

export const verifyRootFailureLayer = (context: TestContext) => {
  const root = rootOf(context, {
    "components/root/failure.ts":
      "export default ({ services: { monitoring } }) => (failure) => { monitoring.report(failure); };",
    "components/root/render.tsx": "export default () => null;",
  });

  const code = provide(
    "/framework/runtime/index.ts",
    "export default View;\n",
    [{ file: "/src/clients/beacon/index.ts", hook: false, name: "beacon" }],
    "/src/environment.ts",
    root,
  );

  assert.match(
    code,
    /import \{ "framework:failure" as FrameworkRootFailure \} from ".*\/components\/root\/failure\.ts";/,
  );
  assert.match(
    code,
    /createFrameworkElement\(FrameworkClients, null, createFrameworkElement\(FrameworkFragment, null, createFrameworkElement\(FrameworkRootFailure\), createFrameworkElement\(FrameworkBoundary, \{ FallbackComponent: FrameworkFailure, folder: "components\/root", onReset: reset \}, children\)\)\)/,
  );
};

await test(
  "Root mounts components/root/failure.ts inside clients and beside an inner root error boundary",
  verifyRootFailureLayer,
);

export const verifyRootActivityLayer = (context: TestContext) => {
  const root = rootOf(context, {
    "components/root/activity.ts":
      "export const match = { live: false };\nexport default ({ services: { lab } }) => (event) => { lab.observe(event); };",
    "components/root/failure.ts":
      "export default ({ services: { monitoring } }) => (failure) => { monitoring.report(failure); };",
    "components/root/render.tsx": "export default () => null;",
  });

  const code = provide(
    "/framework/runtime/index.ts",
    "export default View;\n",
    [{ file: "/src/clients/beacon/index.ts", hook: false, name: "beacon" }],
    "/src/environment.ts",
    root,
  );

  assert.match(
    code,
    /import \{ "framework:activity" as FrameworkRootActivity \} from ".*\/components\/root\/activity\.ts";/,
  );
  assert.match(code, /createFrameworkElement\(FrameworkRootActivity\)/);
  assert.match(code, /createFrameworkElement\(FrameworkRootFailure\)/);
};

await test(
  "Root mounts components/root/activity.ts alongside components/root/failure.ts inside clients",
  verifyRootActivityLayer,
);

export const verifyRootTelemetryLayer = (context: TestContext) => {
  const root = rootOf(context, {
    "components/root/render.tsx": "export default () => null;",
    "components/root/telemetry.ts": "export const listen = () => () => {};",
  });

  const code = provide(
    "/framework/runtime/index.ts",
    "export default View;\n",
    [],
    null,
    root,
  );

  assert.match(code, /framework:telemetry-listener.*FrameworkRootTelemetry/);
  assert.match(code, /createFrameworkElement\(FrameworkRootTelemetry\)/);
};

await test("Root mounts its telemetry listener", verifyRootTelemetryLayer);
