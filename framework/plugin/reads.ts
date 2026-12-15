import MagicString from "magic-string";
import path from "node:path";

import diagnostics from "#framework/shared/diagnostics.cjs";

import { describe, selectParameter, selectSearch } from "./address.ts";
import { reserve, runtimeExports, topLevelNames } from "./exports.ts";
import { describe as describeFlags, evaluate } from "./flags.ts";
import { lower } from "./interim.ts";
import { classify, isCritical, read as readClassification } from "./routes.ts";
import {
  bindRead,
  branchesOf,
  callRead,
  defaultExportOf,
  importPreparation,
  importRead,
  localOf,
  prepareService,
  servicesNamed,
  treeOf,
} from "./services.ts";
import type { Classification, Service } from "./types.ts";

/** The async module holds its service hooks and the query shared by its parent and render. */
export const prepareRead = ({
  classification,
  className,
  code,
  file,
  root = path.resolve("src"),
  runtime,
  services,
}: {
  classification?: Classification;
  className: string;
  code: string;
  file: string;
  root?: string;
  runtime: string;
  services: readonly Service[];
}) => {
  const named = servicesNamed(code, file, services);
  const directory = path.dirname(runtime);

  const exported = diagnostics.requireCallable(
    code,
    file,
    "async",
    defaultExportOf(code, file),
  );

  diagnostics.validate(code, file, "async", root);

  const flags = describeFlags(
    root,
    code,
    file,
    exported.declaration,
    "Read",
    runtime,
  );

  const exports = new Map(runtimeExports(code, file));
  const stream = exports.get("stream") ?? "undefined";
  const query = exports.get("query") ?? "undefined";

  const names = [...topLevelNames(code, file), ...named.map(localOf)];

  const { acl, parameters, search } = describe(exported.declaration);

  const useAcl = reserve(names, "useReadAcl");
  const source = reserve(names, "sourceRead");
  const invoke = reserve(names, "invokeRead");
  const load = reserve(names, "loadRead");
  const use = reserve(names, "useRead");
  const mark = reserve(names, "frameworkMarkFailure");
  const prepare = reserve(names, "frameworkRead");
  const useParameters = reserve(names, "useFrameworkParams");
  const useSearch = reserve(names, "useFrameworkSearchParams");
  const routeParameters = reserve(names, "frameworkParams");
  const searchParameters = reserve(names, "frameworkSearchParams");
  const injection = reserve(names, "frameworkReadInjection");
  const options = reserve(names, "frameworkReadOptions");
  const operation = reserve(names, "frameworkReadOperation");

  const live =
    readClassification(classification ?? {}, file) ??
    classify(root, code, file, services);

  const critical = isCritical(root, file, live);
  const prepareLoader = reserve(names, "prepareLoaderRead");
  const createOptions = reserve(names, "createReadOptions");

  const address = [
    ...(flags.keys.length ? ["flags"] : []),
    ...(acl ? ["acl"] : []),
    ...(parameters.length
      ? [
          `params: { ${parameters.map(selectParameter.bind(undefined, routeParameters)).join(", ")} }`,
        ]
      : []),
    ...(search.length
      ? [
          `search: { ${search.map(selectSearch.bind(undefined, searchParameters)).join(", ")} }`,
        ]
      : []),
  ];

  const edits = new MagicString(code);
  edits.overwrite(
    exported.start,
    exported.declaration.start,
    `const ${source} = `,
  );
  edits.appendLeft(exported.end, code[exported.end - 1] === ";" ? "" : ";");

  const lines = [
    ...flags.imports,
    `export default ${source};`,
    `export { ${use} as "framework:read" };`,
    lower(code, file, services, runtime, root, classification),
    ...(!address.length
      ? [
          `const ${options} = { ...${query}, queryKey: ["framework", "read", ${JSON.stringify(className)}] };`,
          `export { ${options} as "framework:query" };`,
        ]
      : []),
    `import { markFailure as ${mark} } from ${JSON.stringify(path.join(directory, "errors.ts"))};`,
    `import { read as ${prepare} } from ${JSON.stringify(path.join(directory, "queries.ts"))};`,
    `import { invoke as ${operation} } from ${JSON.stringify(path.join(directory, "operations.ts"))};`,
    ...named.map(importRead.bind(undefined, services, file, names)),
    ...named.map(importPreparation.bind(undefined, services, file)),
    ...(flags.keys.length
      ? [
          'import { OpenFeature as frameworkOpenFeature } from "@openfeature/web-sdk";',
        ]
      : []),
    ...(acl
      ? [
          `import { useAcl as ${useAcl} } from ${JSON.stringify(path.join(directory, "acl.ts"))};`,
        ]
      : []),

    ...(parameters.length
      ? [`import { useParams as ${useParameters} } from "react-router";`]
      : []),
    ...(search.length
      ? [`import { useSearchParams as ${useSearch} } from "react-router";`]
      : []),
    `export function ${invoke}(injection, context) {`,
    "  context?.signal?.throwIfAborted();",
    ...named.map(bindRead.bind(undefined, root, services, file, operation)),
    ...branchesOf(named),
    `  return ${source}({ ...injection, services: ${treeOf(named)}, signal: context?.signal });`,
    "}",
    `export function ${load}(injection, context) {`,
    "  // Consume the signal before deferring, so the last observer can cancel this read.",
    "  const queryContext = { ...context, signal: context?.signal };",
    `  return Promise.resolve(injection).then(${invoke}.bind(undefined, injection, queryContext)).catch(${mark}.bind(undefined, "read"));`,
    "}",
    `export { ${prepareLoader} as "framework:prepare" };`,
    `export function ${prepareLoader}({ context, params: ${routeParameters}, request }, acl = { allowed: true }) {`,
    ...named.map(prepareService),
    ...branchesOf(named),
    ...(flags.keys.length
      ? [
          "  const frameworkFlagClient = frameworkOpenFeature.getClient();",
          `  const flags = { ${flags.selected.map(evaluate.bind(undefined, "frameworkFlagClient")).join(", ")} };`,
        ]
      : []),
    ...(search.length
      ? [`  const ${searchParameters} = new URL(request.url).searchParams;`]
      : []),
    `  const ${injection} = { services: ${treeOf(named)}, ${parameters.length ? "" : "params: {}, "}${search.length ? "" : "search: {}, "}${address.join(", ")} };`,
    `  return ${createOptions}(${injection});`,
    "}",
    `export function ${createOptions}(injection) {`,
    ...(flags.keys.length ? ["  const { flags } = injection;"] : []),
    ...(acl ? ["  const { acl } = injection;"] : []),
    ...(parameters.length
      ? [`  const { params: ${routeParameters} } = injection;`]
      : []),
    // Search inputs have already been selected from URLSearchParams.
    ...(search.length ? ["  const { search } = injection;"] : []),
    `  return ${critical ? "{ ..." : ""}${prepare}(${address.length ? `["framework", "read", ${JSON.stringify(className)}, { ${address.map(reuseSearch).join(", ")} }]` : `${options}.queryKey`}, ${load}.bind(undefined, injection), ${stream}, ${query}${live ? ", true" : ""})${critical ? ", refetchOnMount: false }" : ""};`,
    "}",
    `export function ${use}() {`,
    ...(flags.keys.length ? [`  const flags = ${flags.value};`] : []),
    ...named.map(callRead.bind(undefined, names)),
    ...branchesOf(named),
    ...(acl ? [`  const acl = ${useAcl}();`] : []),
    ...(parameters.length
      ? [`  const ${routeParameters} = ${useParameters}();`]
      : []),
    ...(search.length
      ? [`  const [${searchParameters}] = ${useSearch}();`]
      : []),
    `  const ${injection} = { services: ${treeOf(named)}, ${parameters.length ? "" : "params: {}, "}${search.length ? "" : "search: {}, "}${address.join(", ")} };`,
    `  return ${createOptions}(${injection});`,
    "}",
  ];

  edits.append(`\n${lines.join("\n")}\n`);

  return {
    code: edits.toString(),
    map: edits.generateMap({ hires: true, source: file }),
  };
};

export const reuseSearch = (entry: string) =>
  entry.startsWith("search:") ? "search" : entry;
