import MagicString from "magic-string";
import path from "node:path";
import typescript from "typescript";
import type { ESTree, Plugin, Rolldown } from "vite";

import diagnostics from "#framework/shared/diagnostics.cjs";
import folders from "#framework/shared/folders.cjs";

import {
  readNames as readAddress,
  selectParameter,
  selectSearch,
} from "./address.ts";
import { DEFAULT_RUNTIME } from "./constants.ts";
import {
  isDefaultExport,
  read,
  readDeclarations,
  readDefault,
  readNames,
  reserve,
  topLevelNames,
} from "./exports.ts";
import {
  followsHooks,
  hasKey,
  isAddress,
  isProperty,
  keep,
  keyOf,
  parse,
  patternOf,
} from "./markers.ts";
import { locate } from "./paths.ts";
import type { Callable, RouteDataOptions as Options } from "./types.ts";

export type { RouteDataOptions as Options } from "./types.ts";

export const find = (callable: Callable) =>
  patternOf(callable)
    ?.properties.filter(isProperty)
    .find(hasKey.bind(undefined, "routes"));

export const findData = (callable: Callable) =>
  patternOf(callable)
    ?.properties.filter(isProperty)
    .find(hasKey.bind(undefined, "data"));

export const collect = (callable: Callable) =>
  readNames(patternOf(callable) ?? null);

export const reads = (
  ownsData: boolean,
  declaration: ESTree.VariableDeclarator,
) =>
  declaration.init?.type === "ArrowFunctionExpression" &&
  followsHooks(ownsData, declaration.init);

/** Keep handler exports stable while React sees the factories that read context as hooks. */
export const expose = (
  edits: MagicString,
  names: readonly string[],
  ownsData: boolean,
  statement: ESTree.Program["body"][number],
) => {
  const declarations = readDeclarations(statement);

  if (
    !declarations.some(reads.bind(undefined, ownsData)) ||
    statement.type !== "ExportNamedDeclaration" ||
    !statement.declaration
  )
    return;

  edits.remove(statement.start, statement.declaration.start);
  const aliases: string[] = [];

  for (const declaration of declarations) {
    if (declaration.id.type !== "Identifier") continue;

    const name = declaration.id.name;
    const hook = reserve(names, `useRoute_${name}`);

    edits.overwrite(declaration.id.start, declaration.id.end, hook);
    aliases.push(`export const ${name} = ${hook};`);
  }

  edits.appendRight(statement.end, `\n${aliases.join("\n")}\n`);
};

export const select = (available: readonly string[], key: string | undefined) =>
  key !== undefined &&
  (!["data", "outlet"].includes(key) || available.includes(key))
    ? [key]
    : [];

export const resolve = (key: string) =>
  `use${key.charAt(0).toUpperCase()}${key.slice(1)}`;

export const invoke = (names: readonly string[], key: string) =>
  `${JSON.stringify(key)}: ${reserve(names, resolve(key))}()`;

export const isProgrammatic = (key: string) =>
  !["data", "outlet"].includes(key);

export const isProgrammaticKey = (key: false | string): key is string =>
  typeof key === "string" && isProgrammatic(key);

/** The route inputs selected before the emitter allocates local names. */
export const describe = (
  available: readonly string[],
  callable: Callable,
  ownsData = false,
) => {
  const pattern = patternOf(callable);
  const marker = find(callable);
  const dataMarker = ownsData ? findData(callable) : undefined;

  const routeKeys = !marker
    ? []
    : marker.value.type === "ObjectPattern"
      ? marker.value.properties
          .filter(isProperty)
          .map(keyOf)
          .flatMap(select.bind(undefined, available))
      : available;

  return {
    dataMarker,
    keys: [...new Set([...routeKeys, ...(dataMarker ? ["data"] : [])])],
    marker,
    markers: [
      ...(pattern?.properties.filter(isAddress) ?? []),
      ...(dataMarker ? [dataMarker] : []),
    ],
    parameters: readAddress(pattern, "params"),
    pattern,
    routeKeys,
    search: readAddress(pattern, "search"),
  };
};

export const available = (root: string, file: string) => {
  const { dir, layer } = locate(file);
  const features = folders.featuresOf(root, dir);

  return [
    ...(features.route.read &&
    !(features.async.callable && ["error", "placeholder"].includes(layer))
      ? ["data"]
      : []),
    ...(features.route.outlet ? ["outlet"] : []),
  ];
};

export const importHook = (names: readonly string[], key: string) => {
  const hook = resolve(key);

  return `import { ${hook} as ${reserve(names, hook)} } from "react-router";`;
};

/** Replace the marker in the layer itself, where React permits the context read. */
export const rewrite = (
  code: string,
  edits: MagicString,
  use: string,
  context: string,
  outlet: string,
  available: readonly string[],
  names: readonly string[],
  layer: string,
  start: number,
  ownsData: boolean,
  callable: Callable,
) => {
  const {
    dataMarker,
    keys,
    marker,
    markers,
    parameters,
    pattern,
    routeKeys,
    search,
  } = describe(available, callable, ownsData);

  if (!pattern || !markers.length || !callable.body) return false;

  const routeParameters = reserve(names, "frameworkParams");
  const searchParameters = reserve(names, "frameworkSearchParams");

  const declarations = [
    ...(parameters.length
      ? [`const ${routeParameters} = ${reserve(names, "useParams")}();`]
      : []),
    ...(search.length
      ? [
          `const [${searchParameters}] = ${reserve(names, "useSearchParams")}();`,
        ]
      : []),
  ];

  const address = [
    ...(pattern.properties
      .filter(isProperty)
      .some(hasKey.bind(undefined, "params"))
      ? [
          `params: { ${parameters.map(selectParameter.bind(undefined, routeParameters)).join(", ")} }`,
        ]
      : []),
    ...(pattern.properties
      .filter(isProperty)
      .some(hasKey.bind(undefined, "search"))
      ? [
          `search: { ${search.map(selectSearch.bind(undefined, searchParameters)).join(", ")} }`,
        ]
      : []),
  ];

  const values = [
    ...(routeKeys.includes("data") ? [`data: ${use}(${context})`] : []),
    ...(routeKeys.includes("outlet") ? [`outlet: ${outlet}`] : []),
    ...routeKeys.filter(isProgrammatic).map(invoke.bind(undefined, names)),
  ];

  const injection = [
    ...address,
    ...(dataMarker ? [`data: ${use}(${context})`] : []),
    ...(marker ? [`routes: { ${values.join(", ")} }`] : []),
  ];

  const hooks = [
    ...keys,
    ...(parameters.length ? ["params"] : []),
    ...(search.length ? ["searchParams"] : []),
  ];

  if (layer === "props") {
    const source = reserve(names, "usePrepareRouteProps");
    const hook = reserve(names, "useRouteProps");
    edits.overwrite(start, callable.start, `export const ${source} = `);
    edits.append(
      `\nexport function ${hook}(props) {\n${declarations.join("\n")}\nreturn ${source}({ ...props, ${injection.join(", ")} });\n}\nexport default ${hook};\n`,
    );

    return hooks;
  }

  if (layer === "state") {
    const hook = reserve(names, "useFlowRoutes");
    edits.append(
      `\nfunction ${hook}() { ${declarations.join("\n")} return { ${injection.join(", ")} }; }\nexport { ${hook} as "framework:routes" };\n`,
    );

    return hooks;
  }

  keep(code, edits, pattern, markers);
  const bindings = markers.map(readBinding.bind(undefined, code)).join(", ");
  const declaration = `${declarations.join("\n")}\nconst { ${bindings} } = { ${injection.join(", ")} };`;

  if (callable.body.type === "BlockStatement")
    edits.appendLeft(callable.body.start + 1, `\n${declaration}\n`);
  else {
    edits.appendLeft(callable.body.start, `{\n${declaration}\nreturn (`);
    edits.appendRight(callable.body.end, `);\n}`);
  }

  return hooks;
};

export const readBinding = (
  code: string,
  member: Parameters<typeof isAddress>[0],
) => code.slice(member.start, member.end);

export const transform = (options: Options, code: string, id: string) => {
  const [file = id, query] = id.split("?");
  const { dir: directory, layer } = locate(file);

  if (
    query ||
    !file.startsWith(options.root + path.sep) ||
    !folders.CODE.test(file) ||
    !["error", "handlers", "placeholder", "props", "render", "state"].includes(
      layer,
    ) ||
    !folders.isComponentFolder(options.root, directory)
  )
    return null;

  const features = folders.featuresOf(options.root, directory);

  const ownsData = Boolean(
    features.async.callable && !["error", "placeholder"].includes(layer),
  );

  if (!(
    code.includes("routes") ||
    code.includes("search") ||
    code.includes("params") ||
    (ownsData && code.includes("data"))
  ))
    return null;

  const source = typescript.createSourceFile(
    file,
    code,
    typescript.ScriptTarget.Latest,
    true,
  );

  const issue = diagnostics.collect(source, options.root).find(isRouteIssue);

  if (issue)
    throw Object.assign(
      new Error(diagnostics.describe(issue)),
      diagnostics.toVite(issue),
    );

  diagnostics.validate(code, file, layer, options.root);

  const program = parse(code, file);
  const edits = new MagicString(code);

  const callables = program.body.flatMap(
    layer === "handlers" ? read : readDefault,
  );

  const names = [...topLevelNames(code, file), ...callables.flatMap(collect)];
  const use = reserve(names, "useRouteData");

  const context = reserve(names, "RouteData");
  // React Router's own <Outlet /> element, not useOutlet(): the layer then does not follow the route
  // context, which changes on every navigation, even to the same address; only Outlet renders again.
  const outletComponent = reserve(names, "RouteOutlet");

  const create = reserve(names, "createRouteOutlet");

  const outlet = `${create}(${outletComponent})`;

  const selected = available(options.root, file);

  const changed = callables.map(
    rewrite.bind(
      undefined,
      code,
      edits,
      use,
      context,
      outlet,
      selected,
      names,
      layer,
      program.body.find(isDefaultExport)?.start ?? 0,
      ownsData,
    ),
  );

  if (!changed.some(Boolean)) return null;

  if (layer === "handlers")
    program.body.forEach(expose.bind(undefined, edits, names, ownsData));

  const hooks = [...new Set(changed.flat().filter(isProgrammaticKey))];
  const runtime = options.runtime ?? DEFAULT_RUNTIME;

  const imports = [
    ...hooks.map(importHook.bind(undefined, names)),
    ...(changed.flat().includes("outlet")
      ? [
          `import { createElement as ${create} } from "react";`,
          `import { Outlet as ${outletComponent} } from "react-router";`,
        ]
      : []),
    ...(changed.flat().includes("data")
      ? [
          `import { use as ${use} } from "react";`,
          features.async.callable &&
          path.basename(path.dirname(directory)) !== "routes"
            ? `import { "framework:data" as ${context} } from ${JSON.stringify(features.async.file)};`
            : `import { RouteData as ${context} } from ${JSON.stringify(path.join(path.dirname(runtime), "route.ts"))};`,
        ]
      : []),
  ];

  edits.prepend(imports.join("\n") + "\n");

  return {
    code: edits.toString(),
    map: edits.generateMap({ hires: true, source: id }),
  };
};

export const isRouteIssue = (
  issue: ReturnType<typeof diagnostics.collect>[number],
) => issue.rule === "framework/routes-key";

export default (options: Options): Plugin => {
  const resolved = {
    root: path.resolve(options.root),
    runtime: path.resolve(options.runtime ?? DEFAULT_RUNTIME),
  };

  function compile(
    this: Rolldown.TransformPluginContext,
    code: string,
    id: string,
  ) {
    try {
      return transform(resolved, code, id);
    } catch (cause) {
      if (cause instanceof Error) this.error(cause);
      throw cause;
    }
  }

  return { enforce: "pre", name: "framework:route-data", transform: compile };
};
