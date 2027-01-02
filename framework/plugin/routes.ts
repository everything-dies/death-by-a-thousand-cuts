import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

import folders from "#framework/shared/folders.cjs";
import { scanRoutes } from "#framework/shared/routes.ts";
import type { ScannedRoute } from "#framework/shared/types.ts";

import { writeDeclaration } from "./declarations.ts";
import { uses } from "./flag-routes.ts";
import { readRedirect } from "./pages.ts";
import { usesSearch } from "./search-routes.ts";
import {
  demandsIn,
  pathOf,
  readOperationNames,
  servicesNamed,
} from "./services.ts";
import type {
  Classification,
  RoutePlanned as Planned,
  Service,
} from "./types.ts";

export type { Classification, RoutePlanned as Planned } from "./types.ts";

export const CLASSIFICATION = "framework:route-read";

export const read = (classification: Classification, file: string) => {
  const live: unknown =
    classification.getModuleInfo?.(file)?.meta[CLASSIFICATION];

  return live === true || live === false
    ? live
    : classification.describeRead?.(file)?.live;
};

export const planRoute = (
  root: string,
  route: ScannedRoute,
  index: number,
): Planned => plan(root, {}, route, index);

export const plan = (
  root: string,
  classification: Classification,
  route: ScannedRoute,
  index: number,
): Planned => {
  const directory = path.join(root, route.folder);
  const features = folders.featuresOf(root, directory);

  const render = folders.findLayer(directory, "render");
  const reads = listReads(root, directory, classification);

  const access =
    reads.length || features.acl.callable ? accessOf(root, directory) : [];

  return {
    access,
    error: features.error.callable ? features.error.file : null,
    flags: uses(root, directory),
    index,
    reads,
    render,
    route,
    search: usesSearch(root, directory),
    split: features.route.split || reads.length > 0 || access.length > 0,
  };
};

/** Only the route folder's own finite read delays its navigation. */
export const listReads = (
  root: string,
  directory: string,
  classification: Classification = {},
): string[] => {
  const features = folders.featuresOf(root, directory);
  const read = features.async.callable && features.async.file;

  return read && !isLive(root, read, classification) ? [read] : [];
};

export const isCritical = (root: string, file: string, live: boolean) =>
  !live && scanRoutes(root).some(ownsRead.bind(undefined, root, file));

export const ownsRead = (root: string, file: string, route: ScannedRoute) =>
  folders.findLayer(path.join(root, route.folder), "async") === file;

/** A descendant loader repeats ancestor checks because Router runs loaders in parallel. */
export const accessOf = (root: string, directory: string): string[] => {
  if (directory === root || !directory.startsWith(root + path.sep)) return [];

  const access = folders.isComponentFolder(root, directory)
    ? folders.findLayer(directory, "acl")
    : null;

  return [
    ...accessOf(root, path.dirname(directory)),
    ...(access ? [access] : []),
  ];
};

export const isLive = (
  root: string,
  file: string,
  classification: Classification = {},
) => {
  const live = read(classification, file);

  if (live !== undefined) return live;

  return classify(
    root,
    readFileSync(file, "utf8"),
    file,
    folders.listServices(root),
  );
};

export const classify = (
  root: string,
  code: string,
  file: string,
  services: readonly Service[],
  program?: ts.Program,
) => {
  if (
    /export\s+(?:const\s+stream\b|default\s+async\s*function\s*\*)/.test(code)
  )
    return true;
  const named = servicesNamed(code, file, services);
  const reached = services.filter(reachesService.bind(undefined, named));

  if (!reached.length) return false;

  return reached.some(
    readsLive.bind(
      undefined,
      program ?? createProgram(root, reached),
      demandsIn(code, file, "default"),
    ),
  );
};

export const reachesService = (
  named: string[],
  service: ReturnType<typeof folders.listServices>[number],
) => named.includes(pathOf(service));

export const indexOf = ({ index }: Service) => index;

export const createProgram = (root: string, services: readonly Service[]) =>
  ts.createProgram(services.map(indexOf), {
    allowJs: true,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    paths: { "@/*": [path.join(root, "*")] },
    strict: true,
    target: ts.ScriptTarget.ESNext,
    types: [],
  });

export const readsLive = (
  program: ts.Program,
  demands: ReturnType<typeof demandsIn>,
  service: Service,
) => {
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(service.index);
  const symbol = source && checker.getSymbolAtLocation(source);

  if (!source || !symbol) return false;

  const names = readOperationNames(source.text, service.index);

  return checker
    .getExportsOfModule(symbol)
    .filter(isReadOperation.bind(undefined, demands, service, names))
    .some(returnsLive.bind(undefined, checker));
};

export const isReadOperation = (
  demands: ReturnType<typeof demandsIn>,
  service: ReturnType<typeof folders.listServices>[number],
  names: string[],
  symbol: ts.Symbol,
) =>
  names.includes(symbol.name) &&
  demands.some(reachesOperation.bind(undefined, service, symbol.name));

export const reachesOperation = (
  service: ReturnType<typeof folders.listServices>[number],
  operation: string,
  demand: readonly string[],
) => {
  const prefix = ["services", ...service.segments.map(folders.camelCase)];

  return (
    demand.every(matchesDemand.bind(undefined, [...prefix, operation])) ||
    (operation === "default" &&
      prefix.every(matchesDemand.bind(undefined, demand)) &&
      demand.length === prefix.length)
  );
};

export const matchesDemand = (
  target: readonly string[],
  segment: string,
  index: number,
) => target[index] === segment;

export const returnsLive = (checker: ts.TypeChecker, symbol: ts.Symbol) => {
  const declaration = symbol.valueDeclaration;

  if (!declaration) return false;

  return checker
    .getTypeOfSymbolAtLocation(symbol, declaration)
    .getCallSignatures()
    .some(returnsLiveOperation.bind(undefined, checker));
};

export const returnsLiveOperation = (
  checker: ts.TypeChecker,
  signature: ts.Signature,
) =>
  checker
    .getReturnTypeOfSignature(signature)
    .getCallSignatures()
    .some(returnsIterable.bind(undefined, checker));

export const returnsIterable = (
  checker: ts.TypeChecker,
  signature: ts.Signature,
) =>
  checker
    .getApparentType(
      checker.getAwaitedType(checker.getReturnTypeOfSignature(signature)) ??
        checker.getReturnTypeOfSignature(signature),
    )
    .getProperties()
    .some(isAsyncIterator);

export const isAsyncIterator = (symbol: ts.Symbol) =>
  symbol.name.startsWith("__@asyncIterator");

export const write = (types: string, runtime: string, plan: Planned) => {
  const file = path.join(types, "routes", plan.route.folder, "loader.js");
  const access = plan.access;

  writeDeclaration(
    file,
    [
      `import { read } from ${JSON.stringify(path.join(runtime, "loader.ts"))};`,
      `import { prepare } from ${JSON.stringify(path.join(runtime, "route.ts"))};`,
      ...access.map(importAccess),
      ...plan.reads.map(importRead),
      "export const load = async (module, navigation) => {",
      "  const input = prepare(module, navigation);",
      ...plan.access.map(checkAccess.bind(undefined, access)),
      ...plan.reads.map(callRead),
      "  return null;",
      "};",
      "export default load;",
    ].join("\n"),
  );

  return file;
};

export const importAccess = (file: string, index: number) =>
  `import { "framework:access" as access${index} } from ${JSON.stringify(file)};`;

export const checkAccess = (access: string[], file: string) =>
  `  if (!await access${access.indexOf(file)}(input)) return null;`;

export const importRead = (file: string, index: number) =>
  `import { "framework:prepare" as prepare${index} } from ${JSON.stringify(file)};`;

export const callRead = (_file: string, index: number) =>
  `  await read(prepare${index}(input), input.signal);`;

export const include = (types: string, runtime: string, plan: Planned) => {
  const { access, error, index, reads, render, route, split } = plan;

  return split
    ? [
        `function loadFrameworkRoute${index}() { return import(${JSON.stringify(render)}); }`,
        `const frameworkRoute${index} = frameworkQueryOptions({ queryKey: ["framework:route", ${JSON.stringify(route.folder)}], queryFn: loadFrameworkRoute${index}, retry: false });`,
        `function loadFrameworkComponent${index}() { return queries.fetchQuery(frameworkRoute${index}).then(readyFrameworkRoute).then(readFrameworkComponent); }`,
        ...(reads.length || access.length
          ? [
              `function loadFrameworkLoader${index}() { return import(${JSON.stringify(write(types, runtime, plan))}).then(bindFrameworkLoader.bind(undefined, frameworkRoute${index})); }`,
            ]
          : []),
        `function loadFrameworkPending${index}() { return queries.ensureQueryData(frameworkRoute${index}).then(readyFrameworkRoute).then(readFrameworkPending); }`,
        `const FrameworkPending${index} = lazyFrameworkPending(loadFrameworkPending${index});`,
        ...(error
          ? [
              `function loadFrameworkError${index}() { return import(${JSON.stringify(error)}); }`,
            ]
          : []),
      ].join("\n")
    : `import FrameworkRoute${index} from ${JSON.stringify(render)};`;
};

export const isGuarded = ({ error, split }: Planned) => split && Boolean(error);

/** Exposes a split route's placeholder so HydrateFallback can show it while the route loads. */
export const carry = (root: string, directory: string, code: string) => {
  if (path.basename(path.dirname(directory)) !== "routes") return code;

  return [
    code,
    ...(folders.featuresOf(root, directory).placeholder.callable ||
    /export function Placeholder\(/.test(code)
      ? [
          `export function FrameworkRoutePlaceholder() { return createElement(${/export function Pending\(/.test(code) ? "Pending, { props: {} }" : "Placeholder"}); }`,
        ]
      : []),
  ].join("\n");
};

export const isChild = (owner: string, { route }: Planned) =>
  route.owner === owner;

export const isNested = ({ route }: Planned, { route: parent }: Planned) =>
  parent.folder === route.owner;

export const isTop = (plans: Planned[], plan: Planned) =>
  !plans.some(isNested.bind(undefined, plan));

export const print = (plans: Planned[], plan: Planned): string => {
  const { access, error, index, reads, route, split } = plan;
  const children = plans.filter(isChild.bind(undefined, route.folder));

  const content = split
    ? `HydrateFallback: FrameworkPending.bind(undefined, { Component: FrameworkPending${index} }), lazy: { Component: loadFrameworkComponent${index}${reads.length || access.length ? `, loader: loadFrameworkLoader${index}` : ""} }${error ? `, errorElement: createFrameworkElement(FrameworkRouteFailure, { fallback: FrameworkFailure, folder: ${JSON.stringify(route.folder)}, load: loadFrameworkError${index} })` : ""}`
    : `element: createFrameworkElement(FrameworkRoute${index})`;

  const value = `{ id: ${JSON.stringify(route.folder)}, ${route.name === "index" ? "index: true" : `path: ${JSON.stringify(route.name)}`}, ${content}${children.length ? `, children: [${children.map(print.bind(undefined, plans)).join(", ")}]` : ""} }`;

  return plan.flags && !inherits(plans, plan)
    ? `{ element: createFrameworkElement(FrameworkFlags), children: [${value}] }`
    : value;
};

export const inherits = (plans: Planned[], plan: Planned): boolean => {
  const parent = plans.find(isNested.bind(undefined, plan));

  return Boolean(parent && (parent.flags || inherits(plans, parent)));
};

/** Router retains the old matches until critical reads finish; each folder observes its cache. */
export const declare = (
  root: null | string,
  runtime: string,
  types: string,
  classification: Classification = {},
) => {
  const routes = root ? scanRoutes(root) : [];
  const plans = routes.map(plan.bind(undefined, root ?? "", classification));

  const gate = Boolean(
    root &&
    !usesSearch(root, path.join(root, "components/root")) &&
    plans.some(skipsSearch),
  );

  const searchRoutes = plans.filter(hasSearch).map(folderOf);
  const preloadable = plans.filter(isPreloadable.bind(undefined, plans));
  const hasSplit = plans.some(isSplit);
  const hasGuarded = plans.some(isGuarded);

  const routeImports = [
    "createBrowserRouter as createFrameworkBrowserRouter",
    "Outlet as FrameworkOutlet",
    "RouterProvider as FrameworkRouterProvider",
    "queryOptions as frameworkQueryOptions",
    ...(gate ? ["gateRouter as gateFrameworkRouter"] : []),
    ...(preloadable.length
      ? [
          "matchRoute as matchFrameworkRoute",
          "registerPreload as registerFrameworkPreload",
        ]
      : []),
    ...(hasSplit ? ["readyRoute as readyFrameworkRoute"] : []),
    ...(hasGuarded ? ["RouteFailure as FrameworkRouteFailure"] : []),
  ];

  return [
    'import { use as useFrameworkContext, useRef as useFrameworkRef, useState as useFrameworkState, useSyncExternalStore as useFrameworkStore } from "react";',
    `import { Clients as FrameworkRouterClients } from ${JSON.stringify(path.join(runtime, "clients.ts"))};`,
    `import { provide as provideFrameworkContext } from ${JSON.stringify(path.join(runtime, "loader.ts"))};`,
    `import { subscribe as subscribeFrameworkActivity, ignore as ignoreFrameworkActivity } from ${JSON.stringify(path.join(runtime, "activity-hook.ts"))};`,
    'import { lazy as lazyFrameworkPending, Suspense as FrameworkPendingBoundary } from "react";',
    `import { subscribe as subscribeFrameworkFailures, ignore as ignoreFrameworkFailures } from ${JSON.stringify(path.join(runtime, "snapshot.ts"))};`,
    `import { ${routeImports.join(", ")} } from ${JSON.stringify(path.join(runtime, "route.ts"))};`,
    ...(gate
      ? [
          `const frameworkSearchRoutes = new Set(${JSON.stringify(searchRoutes)});`,
        ]
      : []),
    ...(plans.some(hasFlags)
      ? [
          'import { lazy as lazyFrameworkFlags, Suspense as FrameworkFlagsSuspense } from "react";',
          `function loadFrameworkFlags() { return import(${JSON.stringify(path.join(runtime, "flag-provider.tsx"))}); }`,
          "const FrameworkFlagProvider = lazyFrameworkFlags(loadFrameworkFlags);",
          "export function FrameworkFlags() { return createFrameworkElement(FrameworkFlagsSuspense, { fallback: null }, createFrameworkElement(FrameworkFlagProvider, null, createFrameworkElement(FrameworkOutlet))); }",
        ]
      : []),
    ...plans.map(include.bind(undefined, types, runtime)),
    ...describe(plans),
    ...declarePreload(plans, preloadable),
    "function createFrameworkRoutes(props) {",
    // React Router matches a route with no path only through its children, so Root takes the base
    // address when the app has no routes. A catch-all route keeps that address in an app that has one.
    `  const routes = [{ ${plans.length ? "" : 'path: "", '}element: createFrameworkElement(FrameworkView, props), children: [${plans
      .filter(isTop.bind(undefined, plans))
      .map(print.bind(undefined, plans))
      .join(", ")}] }];`,
    `  return ${preloadable.length ? "frameworkLoadedRoutes.size ? routes.map(resolveFrameworkRoute) : routes" : "routes"};`,
    "}",
    "function createFrameworkRouter(props, createRouter, clientsRef) {",
    "  return createRouter(createFrameworkRoutes(props), { getContext: provideFrameworkContext.bind(undefined, clientsRef) });",
    "}",
    "function createFrameworkBrowser(routes, options) {",
    // Vite's own base, not the app's decoded environment, which has no BASE_URL: the router fell back
    // to "/" and showed its 404 on every route under a prefix.
    "  return createFrameworkBrowserRouter(routes, { ...options, basename: import.meta.env.BASE_URL });",
    "}",
    "export function FrameworkRouter({ createRouter, root: props }) {",
    "  return createFrameworkElement(FrameworkProviders, null, createFrameworkElement(FrameworkRouterContent, { createRouter, root: props }));",
    "}",
    "function FrameworkRouterContent({ createRouter, root: props }) {",
    "  const clients = useFrameworkContext(FrameworkRouterClients);",
    "  const clientsRef = useFrameworkRef(clients);",
    "  clientsRef.current = clients;",
    "  const [router] = useFrameworkState(createFrameworkRouter.bind(undefined, props, createRouter, clientsRef));",
    ...(gate
      ? [
          "  const [view] = useFrameworkState(gateFrameworkRouter.bind(undefined, router, frameworkSearchRoutes));",
        ]
      : []),
    "  useFrameworkStore(subscribeFrameworkActivity.bind(undefined, router), ignoreFrameworkActivity, ignoreFrameworkActivity);",
    "  useFrameworkStore(subscribeFrameworkFailures.bind(undefined, router), ignoreFrameworkFailures, ignoreFrameworkFailures);",
    `  return createFrameworkElement(FrameworkRouterProvider, { router${gate ? ": view" : ""} });`,
    "}",
    "export function FrameworkRoot(props) {",
    "  return createFrameworkElement(FrameworkRouter, { createRouter: createFrameworkBrowser, root: props });",
    "}",
    "export default FrameworkRoot;",
  ];
};

export const describe = (plans: Planned[]) =>
  plans.some(isSplit)
    ? [
        "function readFrameworkComponent({ default: Component }) { return Component; }",
        "function bindFrameworkLoader(module, { default: load }) { return load.bind(undefined, module); }",
        "function readFrameworkPending(module) { return { default: module.FrameworkRoutePlaceholder ?? FrameworkEmpty }; }",
        "export function FrameworkEmpty() { return null; }",
        "export function FrameworkPending({ Component }) { return createFrameworkElement(FrameworkPendingBoundary, { fallback: null }, createFrameworkElement(Component)); }",
      ]
    : [];

export const isSplit = ({ split }: Planned) => split;

export const hasFlags = ({ flags }: Planned) => flags;

export const hasSearch = ({ search }: Planned) => search;

export const skipsSearch = ({ search }: Planned) => !search;

export const folderOf = ({ route: { folder } }: Planned) => folder;

export const isPreloadable = (plans: Planned[], plan: Planned) =>
  plan.split &&
  !plan.reads.length &&
  !plan.access.length &&
  plan.route.name !== "*" &&
  !plan.route.name.startsWith(":") &&
  !plans.some(isNested.bind(undefined, plan));

export const printPreloadEntry = ({ index, route }: Planned) =>
  `[${JSON.stringify(route.name)}, ${JSON.stringify(route.folder)}, frameworkRoute${index}]`;

export const matchesPreloadName = (name: string, { route }: Planned) =>
  route.name === name;

export const readRedirectPreload = (
  preloadable: Planned[],
  { render, route }: Planned,
) => {
  if (route.owner !== "components/app" || route.name !== "index") return [];

  const targetName = readRedirect(render);

  if (!targetName) return [];

  const target = preloadable.find(
    matchesPreloadName.bind(undefined, targetName),
  );

  return target
    ? [
        `["", ${JSON.stringify(target.route.folder)}, frameworkRoute${target.index}]`,
      ]
    : [];
};

export const declarePreload = (plans: Planned[], preloadable: Planned[]) =>
  preloadable.length
    ? [
        "const frameworkLoadedRoutes = new Map();",
        "function storeFrameworkRoute(folder, module) { frameworkLoadedRoutes.set(folder, module.default); }",
        "function ignoreFrameworkPreload() { return undefined; }",
        "function matchesFrameworkPreload(pathname, entry) { return matchFrameworkRoute(import.meta.env.BASE_URL, pathname, entry[0]); }",
        `const frameworkPreloadRoutes = [${[...preloadable.map(printPreloadEntry), ...plans.flatMap(readRedirectPreload.bind(undefined, preloadable))].join(", ")}];`,
        "function preloadFrameworkRoute() {",
        '  if (typeof window === "undefined") return Promise.resolve();',
        "  const matched = frameworkPreloadRoutes.find(matchesFrameworkPreload.bind(undefined, window.location.pathname));",
        "  if (!matched || frameworkLoadedRoutes.has(matched[1])) return Promise.resolve();",
        "  return queries.fetchQuery(matched[2]).then(readyFrameworkRoute).then(storeFrameworkRoute.bind(undefined, matched[1]), ignoreFrameworkPreload);",
        "}",
        "function resolveFrameworkRoute(route) {",
        "  const Component = frameworkLoadedRoutes.get(route.id);",
        "  const children = route.children ? route.children.map(resolveFrameworkRoute) : undefined;",
        "  if (!Component) return children ? { ...route, children } : route;",
        "  const { HydrateFallback: _fallback, lazy: _lazy, ...rest } = route;",
        "  return children ? { ...rest, Component, children } : { ...rest, Component };",
        "}",
        "registerFrameworkPreload(preloadFrameworkRoute);",
      ]
    : [];
