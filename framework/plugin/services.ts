// Services as hooks. A service file stays as its
// author wrote it, with each operation a function of what it is given: `({ clients, services }) =>
// operation`. The framework appends, where the file is, the hook that gives it those:
// the clients from Root's context, and the other services through their own hooks.

import { Predicate } from "effect";
import MagicString from "magic-string";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import type { ESTree } from "vite";
import { parseAst } from "vite";

import diagnostics from "#framework/shared/diagnostics.cjs";
import callables from "#framework/shared/exports.cjs";
import folders from "#framework/shared/folders.cjs";

import { readNames } from "./address.ts";
import {
  isDefaultExport,
  read as readCallables,
  readDeclarations,
  reserve,
  runtimeExports,
  topLevelNames,
} from "./exports.ts";
import {
  describeAll as describeAllFlags,
  describe as describeFlags,
} from "./flags.ts";
import { hasKey, isProperty, parse, patternOf } from "./markers.ts";
import { demandsOf, exportsOf, factoryOf } from "./registry.ts";
import type {
  MarkerBinding as Binding,
  ServiceDemand as Demand,
  Injected,
  Service,
  Write,
} from "./types.ts";

export type {
  ServiceDemand as Demand,
  Injected,
  Service,
  Write,
} from "./types.ts";

/** A service's name in `services`: its folders in camel case, `exchange-rates` is `exchangeRates`. */
export const keyOf = (segment: string) => folders.camelCase(segment);

export const capitalize = (word: string) =>
  word.charAt(0).toUpperCase() + word.slice(1);

/** A service's hook, named after its path as a client's is: `exchange-rates` is `useExchangeRatesService`. */
export const hookOf = ({ segments }: Pick<Service, "segments">) =>
  `use${segments.map(keyOf).map(capitalize).join("")}Service`;

export const preparationOf = (service: Service) =>
  `prepare${service.segments.map(keyOf).map(capitalize).join("")}Service`;

export const importPreparation = (
  services: readonly Service[],
  file: string,
  name: string,
) =>
  `import { ${preparationOf(serviceNamed(services, file, name))} as prepare${localOf(name)} } from ${JSON.stringify(serviceNamed(services, file, name).index)};`;

export const prepareService = (name: string) =>
  `  const ${localOf(name)} = prepare${localOf(name)}(context);`;

/** The file itself, as the transform sees it; nothing else is read. */
export const sourceOf = (file: string, source: ts.SourceFile, name: string) =>
  name === file ? source : undefined;

/** A one-file TypeScript program over the code, for the registry's binding analysis. */
export const programOf = (code: string, file: string) => {
  const options = {
    allowJs: true,
    noLib: true,
    noResolve: true,
    strict: true,
    types: [],
  };

  const host = ts.createCompilerHost(options);
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);

  return ts.createProgram({
    host: { ...host, getSourceFile: sourceOf.bind(undefined, file, source) },
    options,
    rootNames: [file],
  });
};

/** An authored service factory returns a callable operation, not a helper's answer or a promise. */
export const isOperation = (checker: ts.TypeChecker, symbol: ts.Symbol) => {
  const factory = factoryOf(symbol);
  const signature = factory && checker.getSignatureFromDeclaration(factory);

  return Boolean(
    signature &&
    checker.getReturnTypeOfSignature(signature).getCallSignatures().length,
  );
};

export const readOperationNames = (code: string, file: string) => {
  // shortcut: inference stays in this file, use the project checker if operations return imported callables.
  const program = programOf(code, file);
  const checker = program.getTypeChecker();

  return exportsOf(file, program, checker)
    .values.filter(isOperation.bind(undefined, checker))
    .map(readOperationName);
};

export const readOperationName = (symbol: ts.Symbol) => symbol.name;

/** Only an async function or an explicit promise return proves an operation is asynchronous. */
export const isAsynchronous = (signature: ts.Signature) => {
  const declaration = signature.getDeclaration();

  if (declaration && ts.isFunctionTypeNode(declaration))
    return isPromiseType(declaration.type);

  if (
    !declaration ||
    !(
      ts.isArrowFunction(declaration) ||
      ts.isFunctionExpression(declaration) ||
      ts.isFunctionDeclaration(declaration)
    )
  )
    return false;

  if (!ts.isArrowFunction(declaration) && declaration.asteriskToken)
    return false;

  return Boolean(
    declaration.modifiers?.some(isAsyncModifier) ||
    (declaration.type && isPromiseType(declaration.type)),
  );
};

export const isPromiseType = (type: ts.TypeNode) =>
  ts.isTypeReferenceNode(type) &&
  ts.isIdentifier(type.typeName) &&
  ["Promise", "PromiseLike"].includes(type.typeName.text);

export const isAsyncModifier = (modifier: ts.ModifierLike) =>
  modifier.kind === ts.SyntaxKind.AsyncKeyword;

export const isAsynchronousOperation = (
  checker: ts.TypeChecker,
  symbol: ts.Symbol,
) => {
  const factory = factoryOf(symbol);
  const signature = factory && checker.getSignatureFromDeclaration(factory);

  const operations =
    signature &&
    checker.getReturnTypeOfSignature(signature).getCallSignatures();

  return Boolean(operations?.length && operations.every(isAsynchronous));
};

export const readAsyncNames = (code: string, file: string) => {
  const program = programOf(code, file);
  const checker = program.getTypeChecker();

  return exportsOf(file, program, checker)
    .values.filter(isAsynchronousOperation.bind(undefined, checker))
    .map(readOperationName);
};

export const operationKey = (
  root: string,
  service: Service,
  operation: string,
) => [
  "framework",
  "read",
  "operation",
  path.relative(root, service.index),
  operation,
];

export const hasOperation = (
  names: readonly string[],
  [name]: [string, string],
) => names.includes(name);

export const collect = (demands: Demand[], path: Demand) => {
  demands.push(path);
};

/** Whether a read can reach every service: the whole injection or `services` used whole. */
export const isOpen = ([field, name]: Demand) =>
  field === undefined || (field === "services" && name === undefined);

export const pathOf = ({ segments }: Service) => segments.map(keyOf).join(".");

export const overlaps = (keys: Demand, service: Service) =>
  reaches(service.segments.map(keyOf), keys) ||
  reaches(keys, service.segments.map(keyOf));

/** An operation read reaches its nearest service; a namespace read reaches every service below it. */
export const resolveDemand = (
  services: readonly Service[],
  file: string,
  demand: Demand,
) => {
  if (isOpen(demand)) return services.map(pathOf);

  if (demand[0] !== "services") return [];

  const keys = demand.slice(1);
  const reached = services.flatMap(selectPath.bind(undefined, keys));

  if (!reached.length)
    throw new Error(
      `${file}: services.${keys.join(".")} is not a service folder visible from this file`,
    );

  return reached.filter(isNearest.bind(undefined, keys, reached));
};

export const selectPath = (keys: Demand, service: Service) =>
  overlaps(keys, service) ? [pathOf(service)] : [];

export const isNearest = (keys: Demand, reached: string[], name: string) =>
  reaches(name.split("."), keys) ||
  !reached.some(isBelow.bind(undefined, name));

/** The service paths a file reaches through its injected argument, followed by binding. */
export function servicesNamed(
  code: string,
  file: string,
  services: readonly Service[] = [],
  injected: Injected = "default",
) {
  const visible = folders.visibleServices(services, file);

  return [
    ...new Set(
      demandsIn(code, file, injected).flatMap(
        resolveDemand.bind(undefined, visible, file),
      ),
    ),
  ].sort();
}

export const demandsIn = (code: string, file: string, injected: Injected) => {
  const program = programOf(code, file);
  const checker = program.getTypeChecker();
  const demands: Demand[] = [];

  for (const symbol of exportsOf(file, program, checker).values)
    if (
      injected === "every"
        ? isOperation(checker, symbol)
        : symbol.name === (injected === "default" ? "default" : injected.name)
    )
      demandsOf(symbol, checker, collect.bind(undefined, demands));

  return demands;
};

export const readsAcl = ([field]: Demand) => field === "acl";

export const readsClients = ([field]: Demand) =>
  field === undefined || field === "clients";

export const hasPath = (name: string, service: Service) =>
  pathOf(service) === name;

/** The service hook at its complete path below services/. */
export const serviceNamed = (
  services: readonly Service[],
  file: string,
  name: string,
) => {
  const service = folders
    .visibleServices(services, file)
    .find(hasPath.bind(undefined, name));

  if (!service)
    throw new Error(
      `${file}: services.${name} is not a service folder visible from this file`,
    );

  return service;
};

export const isOther = (own: string, name: string) => name !== own;

export const identifierOf = (name: string) => name.split(".").join("$");

export const localOf = (name: string) =>
  `framework${capitalize(identifierOf(name))}`;

/** A file's default export statement, if it has one. */
export const defaultExportOf = (code: string, file: string) =>
  parseAst(code, { lang: "ts", preserveParens: true }, file).body.find(
    isDefaultExport,
  );

/** Compose grouping folders and services without changing another hook's value. */
export const treeOf = (
  names: readonly string[],
  own?: string,
  prefix: string[] = [],
): string => {
  const keys = [...new Set(names.map(nextKey.bind(undefined, prefix)))].filter(
    isKey,
  );

  return `{ ${keys.map(treeEntry.bind(undefined, names, own, prefix)).join(", ")} }`;
};

export const nextKey = (prefix: string[], name: string) =>
  name.split(".")[prefix.length];

export const isKey = (key: string | undefined): key is string =>
  key !== undefined;

export const isBelow = (name: string, other: string) =>
  other.startsWith(`${name}.`);

export const treeEntry = (
  names: readonly string[],
  own: string | undefined,
  prefix: string[],
  key: string,
): string => {
  const keys = [...prefix, key];
  const name = keys.join(".");
  const children = names.filter(isBelow.bind(undefined, name));
  const nested = treeOf(children, own, keys);
  const local = localOf(name);

  const value = !names.includes(name)
    ? nested
    : !children.length
      ? name === own
        ? "frameworkService"
        : local
      : name === own
        ? `Object.defineProperties(frameworkService, Object.getOwnPropertyDescriptors(${nested}))`
        : `Object.defineProperties(Object.defineProperties(typeof ${local} === "function" ? ${branchLocalOf(name)} : {}, Object.getOwnPropertyDescriptors(${local})), Object.getOwnPropertyDescriptors(${nested}))`;

  return name === own
    ? `get ${JSON.stringify(key)}() { return ${value}; }`
    : `${JSON.stringify(key)}: ${value}`;
};

export const branchLocalOf = (name: string) =>
  `frameworkBranch${capitalize(identifierOf(name))}`;

export const hasChildren = (names: readonly string[], name: string) =>
  names.some(isBelow.bind(undefined, name));

export const forwardBranch = (name: string) =>
  `  function ${branchLocalOf(name)}(...parameters) { return ${localOf(name)}.apply(this, parameters); }`;

export const branchesOf = (names: readonly string[]) =>
  names.flatMap(forwardChild.bind(undefined, names));

export const forwardChild = (names: readonly string[], name: string) =>
  hasChildren(names, name) ? [forwardBranch(name)] : [];

export const importOf = (
  services: readonly Service[],
  file: string,
  name: string,
) => {
  const other = serviceNamed(services, file, name);

  return `import { ${hookOf(other)} as ${hookLocalOf(name)} } from ${JSON.stringify(other.index)};`;
};

export const hookLocalOf = (name: string) =>
  `useFramework${capitalize(identifierOf(name))}`;

export const callOf = (name: string) =>
  `  const ${localOf(name)} = ${hookLocalOf(name)}();`;

export const callInline = (name: string) =>
  `  const ${localOf(name)} = ${hookLocalOf(name)}(frameworkInline, frameworkFolder);`;

export const operationOf = ([name, local]: [string, string]) =>
  `${JSON.stringify(name)}: { configurable: true, enumerable: true, value: frameworkInvoke_${local} }`;

export const forward = ([, local]: [string, string]) =>
  `    function frameworkInvoke_${local}(...parameters) {\n      return ${local}(frameworkInjection).apply(this, parameters);\n    }`;

/**
 * Appends a service's hook to its file: `useExchangeRatesService()` reads the clients from Root's
 * context and the other services it names through their hooks, and returns the folder's operations,
 * made once for those.
 */
export function enhanceService({
  code,
  file,
  service,
  root = folders.serviceOwner(service),
  runtime,
  services,
}: {
  code: string;
  file: string;
  root?: string;
  runtime: string;
  service: Service;
  services: readonly Service[];
}) {
  const { name: writesExport, writes } = readWrites(file);
  const names = readOperationNames(code, file);
  const asynchronous = readAsyncNames(code, file);

  const operations = runtimeExports(code, file).filter(
    hasOperation.bind(undefined, names),
  );

  const clients = demandsIn(code, file, "every").some(readsClients);
  const hook = hookOf(service);
  const own = pathOf(service);

  const others = servicesNamed(code, file, services, "every").filter(
    isOther.bind(undefined, own),
  );

  const added = new Set([
    hook,
    "useFrameworkContext",
    "useFrameworkMemo",
    "FrameworkClients",
    "frameworkDefault",
    "frameworkDefaultOperation",
    "frameworkMade",
    "frameworkWrites",
    "frameworkLocations",
    "useFrameworkWrite",
    "createFrameworkService",
    "createFrameworkServiceContext",
    "FrameworkLoaderClients",
    "FrameworkService",
    preparationOf(service),
    ...others.map(namePreparation),
    ...writes.map(writeLocal),
    ...others.map(localOf),
    ...others.map(hookLocalOf),
  ]);

  for (const [, local] of operations) added.add(`frameworkInvoke_${local}`);

  for (const name of topLevelNames(code, file))
    if (added.has(name))
      throw new Error(
        `${file}: ${name} is the framework's name in a service file; give yours another name`,
      );

  const keys = service.segments.map(keyOf);

  const exported = names.includes("default")
    ? defaultExportOf(code, file)
    : undefined;

  const recursive =
    exported && binds(["services", ...keys], patternOf(exported.declaration));

  const servicesObject = treeOf([own, ...others], own);

  const imports = [
    `import { ${clients ? "use as useFrameworkContext, " : ""}useMemo as useFrameworkMemo } from "react";`,
    ...(clients
      ? [
          `import { Clients as FrameworkClients } from ${JSON.stringify(path.join(path.dirname(runtime), "clients.ts"))};`,
        ]
      : []),
    ...others.map(importOf.bind(undefined, services, file)),
    ...others.map(importPreparation.bind(undefined, services, file)),
    'import { createContext as createFrameworkServiceContext } from "react-router";',
    `import { Clients as FrameworkLoaderClients } from ${JSON.stringify(path.join(path.dirname(runtime), "loader.ts"))};`,
    "const FrameworkService = createFrameworkServiceContext(null);",
    ...(writes.length
      ? [
          `import { ${writesExport} as frameworkWrites } from ${JSON.stringify(path.join(path.dirname(file), "writes.ts"))};`,
          `import { useWrite as useFrameworkWrite } from ${JSON.stringify(path.join(path.dirname(runtime), "writes.ts"))};`,
        ]
      : []),
  ];

  // A default export makes the service callable, `services.a.b(…)`, with its named operations on it.
  const made = !exported
    ? "{}"
    : recursive
      ? "function (...parameters) { return frameworkDefaultOperation.apply(this, parameters); }"
      : "frameworkDefault(frameworkInjection)";

  const body = [
    ...(exported ? ["export default frameworkDefault;"] : []),
    `export function ${preparationOf(service)}(context) {`,
    "  const previous = context.get(FrameworkService);",
    "  if (previous) return previous;",
    ...(clients
      ? ["  const frameworkClients = context.get(FrameworkLoaderClients);"]
      : []),
    ...others.map(prepareService),
    `  const value = createFrameworkService(${[...(clients ? ["frameworkClients"] : []), ...others.map(localOf)].join(", ")});`,
    "  context.set(FrameworkService, value);",
    "  return value;",
    "}",
    `export function createFrameworkService(${[...(clients ? ["frameworkClients"] : []), ...others.map(localOf)].join(", ")}) {`,
    ...branchesOf(others),
    ...operations.map(forward),
    `    const frameworkInjection = { ${clients ? "clients: frameworkClients, " : ""}services: ${servicesObject} };`,
    `    const frameworkService = Object.defineProperties(${made}, { ${operations.map(operationOf).join(", ")} });`,
    ...(recursive
      ? [
          "    const frameworkDefaultOperation = frameworkDefault(frameworkInjection);",
        ]
      : []),
    "    return frameworkService;",
    "}",
    `export function ${hook}(frameworkInline = false, frameworkFolder = ${JSON.stringify(`services/${own}`)}) {`,
    ...(clients
      ? ["  const frameworkClients = useFrameworkContext(FrameworkClients);"]
      : []),
    ...others.map(callInline),
    `  const frameworkMade = useFrameworkMemo(createFrameworkService.bind(undefined${clients ? ", frameworkClients" : ""}${others.length ? `, ${others.map(localOf).join(", ")}` : ""}), [${[...(clients ? ["frameworkClients"] : []), ...others.map(localOf)].join(", ")}]);`,
    ...writes.map(writeHook.bind(undefined, own)),
    ...(writes.length
      ? [
          `  return useFrameworkMemo(() => Object.assign({}, frameworkMade, { ${writes.map(writeEntry).join(", ")} }), [frameworkMade, ${writes.map(writeLocal).join(", ")}]);`,
        ]
      : ["  return frameworkMade;"]),
    "}",
  ];

  if (writes.length)
    imports.push(
      `const frameworkLocations = [${operations.map(readLocation.bind(undefined, root, service, asynchronous)).join(", ")}];`,
    );

  const edits = new MagicString(code);

  if (exported)
    edits.overwrite(
      exported.start,
      exported.declaration.start,
      "const frameworkDefault = ",
    );

  edits.append(`\n${[...imports, ...body].join("\n")}\n`);

  return {
    code: edits.toString(),
    map: edits.generateMap({ hires: true, source: file }),
  };
}

/** Whether a default factory eagerly binds its own service from the injection. */
export const binds = (
  keys: readonly string[],
  pattern: Binding | undefined,
): boolean => {
  if (!keys.length) return pattern !== undefined;

  if (pattern?.type === "AssignmentPattern") return binds(keys, pattern.left);

  if (pattern?.type !== "ObjectPattern") return false;

  const member = pattern.properties
    .filter(isProperty)
    .find(hasKey.bind(undefined, keys[0] ?? ""));

  return binds(keys.slice(1), member?.value);
};

/** An ordinary folder provides its own read without replacing the route's context for descendants. */
export const provideRead = (code: string, file: string) => {
  const names = topLevelNames(code, file);

  const create = reserve(names, "frameworkCreateReadContext");
  const context = reserve(names, "frameworkReadData");

  const edits = new MagicString(code);
  edits.append(`
import { createContext as ${create} } from "react";
const ${context} = ${create}(undefined);
export { ${context} as "framework:data" };
`);

  return {
    code: edits.toString(),
    map: edits.generateMap({ hires: true, source: file }),
  };
};

export const importRead = (
  services: readonly Service[],
  file: string,
  names: readonly string[],
  name: string,
) =>
  importOf(services, file, name).replace(
    hookLocalOf(name),
    reserve(names, hookLocalOf(name)),
  );

export const callRead = (names: readonly string[], name: string) =>
  `  const ${localOf(name)} = ${reserve(names, hookLocalOf(name))}();`;

/** Bind only proven asynchronous operations to the folder query's lifetime. */
export const bindRead = (
  root: string,
  services: readonly Service[],
  file: string,
  invoke: string,
  name: string,
) => {
  const service = serviceNamed(services, file, name);

  const asynchronous = existsSync(service.index)
    ? readAsyncNames(readFileSync(service.index, "utf8"), service.index)
    : [];

  const source = `injection.services${name.split(".").map(accessProperty).join("")}`;

  const entries = asynchronous
    .filter(isNamedOperation)
    .map(bindReadOperation.bind(undefined, root, service, invoke, source));

  const base = asynchronous.includes("default")
    ? `${invoke}.bind(undefined, ${JSON.stringify(operationKey(root, service, "default"))}, ${source}, context)`
    : `typeof ${source} === "function" ? ${source}.bind(undefined) : {}`;

  return `  const ${localOf(name)} = ${asynchronous.length ? `Object.assign(${base}, ${source}, { ${entries.join(", ")} })` : source};`;
};

export const accessProperty = (name: string) => `[${JSON.stringify(name)}]`;

export const isNamedOperation = (name: string) => name !== "default";

export const bindReadOperation = (
  root: string,
  service: Service,
  invoke: string,
  source: string,
  operation: string,
) =>
  `${JSON.stringify(operation)}: ${invoke}.bind(undefined, ${JSON.stringify(operationKey(root, service, operation))}, ${source}[${JSON.stringify(operation)}], context)`;

export const unwrapStaticExpression = (
  node: ESTree.Expression | null | undefined,
): ESTree.Expression | undefined => {
  if (!node) return undefined;

  if (
    node.type === "ParenthesizedExpression" ||
    node.type === "TSAsExpression" ||
    node.type === "TSSatisfiesExpression"
  )
    return unwrapStaticExpression(node.expression);

  return node;
};

export const staticKeyOf = (
  property: ESTree.ObjectProperty,
): string | undefined => {
  if (property.computed) return undefined;

  if (property.key.type === "Identifier") return property.key.name;

  if (property.key.type === "Literal" && Predicate.isString(property.key.value))
    return property.key.value;

  return undefined;
};

export const collectStaticStates = (
  expression: ESTree.ObjectExpression,
  stateNames: Set<string>,
  eventNames: Set<string>,
): boolean => {
  for (const entry of expression.properties) {
    if (entry.type !== "Property") return false;

    const stateName = staticKeyOf(entry);

    if (!stateName) return false;
    stateNames.add(stateName);

    const stateValue = unwrapStaticExpression(entry.value);

    if (stateValue?.type !== "ObjectExpression") return false;

    for (const field of stateValue.properties) {
      if (field.type !== "Property") return false;

      const fieldName = staticKeyOf(field);

      if (!fieldName) return false;

      if (fieldName === "on") {
        const onValue = unwrapStaticExpression(field.value);

        if (onValue?.type !== "ObjectExpression") return false;

        for (const eventEntry of onValue.properties) {
          if (eventEntry.type !== "Property") return false;

          const eventName = staticKeyOf(eventEntry);

          if (!eventName) return false;

          if (!eventName.startsWith("xstate.")) eventNames.add(eventName);
        }
      } else if (fieldName === "states") {
        const nested = unwrapStaticExpression(field.value);

        if (
          nested?.type !== "ObjectExpression" ||
          !collectStaticStates(nested, stateNames, eventNames)
        )
          return false;
      }
    }
  }

  return true;
};

export const describeStaticChart = (
  declaration: Parameters<typeof patternOf>[0],
): undefined | { eventNames: string[]; stateNames: string[] } => {
  const rawBody =
    declaration.body.type === "BlockStatement"
      ? declaration.body.body.length === 1 &&
        declaration.body.body[0]?.type === "ReturnStatement"
        ? declaration.body.body[0].argument
        : undefined
      : declaration.body;

  const object = unwrapStaticExpression(rawBody);

  if (object?.type !== "ObjectExpression") return undefined;

  const stateNames = new Set<string>();
  const eventNames = new Set<string>();

  if (!collectStaticStates(object, stateNames, eventNames)) return undefined;

  return { eventNames: [...eventNames], stateNames: [...stateNames] };
};

/**
 * Appends to a folder's state file, where it is, the hook its render reads `state` with (a draft of
 * the state layer): `useStatechart(props)` gives XState the chart the
 * default export describes, with the services it names through their hooks, and the props the
 * component first rendered with as the flow's input.
 */
export function enhanceStatechart({
  className,
  code,
  file,
  root = path.resolve("src"),
  runtime,
  services,
}: {
  className: string;
  code: string;
  file: string;
  root?: string;
  runtime: string;
  services: readonly Service[];
}) {
  const exported = diagnostics.requireCallable(
    code,
    file,
    "state",
    defaultExportOf(code, file),
  );

  diagnostics.validate(code, file, "state", root);

  const flags = describeAllFlags(
    root,
    code,
    file,
    parseAst(code, { lang: "ts" }, file).body.flatMap(readCallables),
    "State",
    runtime,
  );

  const named = servicesNamed(code, file, services);
  const operations = operationsOf(code, file, "default");
  const operationNames = operations?.names ?? [];
  const source = folders.findLayer(path.dirname(file), "async");

  const read =
    source && defaultExportOf(readFileSync(source, "utf8"), source)
      ? source
      : undefined;

  const exports = new Map(runtimeExports(code, file));
  const context = exports.get("context");
  const description = exports.get("description");
  const guard = exports.get("guard");
  const persist = exports.get("persist");
  const view = exports.get("view");

  const [routes] = parseAst(code, { lang: "ts" }, file).body.flatMap(
    readRoutes,
  );

  // A flow saved by an older state.ts is not restored into this one (XState's persistence caveat).
  const version = createHash("sha256")
    .update(code)
    .digest("base64url")
    .slice(0, 12);

  const staticChart = describeStaticChart(exported.declaration);

  const added = new Set([
    "useStatechart",
    "useSourceStatechart",
    "useFrameworkStatechart",
    "useFrameworkMemo",
    "useFrameworkRead",
    "followFrameworkRead",
    "frameworkQuery",
    "frameworkServices",
    "frameworkStateNames",
    "frameworkEventNames",
    ...named.map(localOf),
    ...named.map(hookLocalOf),
  ]);

  for (const name of topLevelNames(code, file))
    if (added.has(name))
      throw new Error(
        `${file}: ${name} is the framework's name in a state file; give yours another name`,
      );

  const forms = readNames(patternOf(exported.declaration), "forms").length > 0;
  const needsMemo = Boolean(operations || named.length);

  const chart = [
    ...(context ? [`context: ${context}`] : []),
    ...(description ? [`description: ${description}`] : []),
    ...(flags.keys.length ? ["flags"] : []),
    ...(guard ? [`guard: ${guard}`] : []),
    `id: ${JSON.stringify(className)}`,
    ...(persist ? [`persist: ${persist}`] : []),
    ...(read
      ? ["query: frameworkQuery", "invoke: followFrameworkRead(frameworkQuery)"]
      : []),
    ...(view ? [`view: ${view}`] : []),
    "services: frameworkServices",
    ...(operations ? ["async: frameworkAsync"] : []),
    ...(staticChart
      ? ["eventNames: frameworkEventNames", "stateNames: frameworkStateNames"]
      : []),
    flags.keys.length ||
    routes ||
    forms ||
    readNames(patternOf(exported.declaration), "acl").length
      ? `states: useSourceStatechart.bind(undefined, { ${flags.keys.length ? "flags, " : ""}acl: props.acl, async: ${operations ? "frameworkAsync" : "undefined"}, forms: props.forms, props, services: frameworkServices, ${routes ? `...${routes}()` : ""} })`
      : "states: useSourceStatechart",
    `version: ${JSON.stringify(version)}`,
  ];

  const lines = [
    ...flags.imports,
    "export default useSourceStatechart;",
    ...(needsMemo
      ? ['import { useMemo as useFrameworkMemo } from "react";']
      : []),
    `import { useStatechart as useFrameworkStatechart${read ? ", follow as followFrameworkRead" : ""} } from ${JSON.stringify(path.join(path.dirname(runtime), "statechart.ts"))};`,
    ...(read
      ? [
          `import { "framework:read" as useFrameworkRead } from ${JSON.stringify(read)};`,
        ]
      : []),
    ...named.map(importOf.bind(undefined, services, file)),
    ...(operations
      ? operationNames.map(importAsync.bind(undefined, operations.file))
      : []),
    ...(staticChart
      ? [
          `const frameworkStateNames = ${JSON.stringify(staticChart.stateNames)};`,
          `const frameworkEventNames = ${JSON.stringify(staticChart.eventNames)};`,
        ]
      : []),
    ...(named.length ? [] : ["const frameworkServices = {};"]),
    "export function useStatechart(props) {",
    ...(flags.keys.length ? [`  const flags = ${flags.value};`] : []),
    ...(read ? ["  const frameworkQuery = useFrameworkRead();"] : []),
    ...operationNames.map(
      callHandledAsync.bind(undefined, code, file, className),
    ),
    ...(operations
      ? [
          `  const frameworkAsync = useFrameworkMemo(() => ({ ${operationNames.map(entryAsync).join(", ")} }), [${operationNames.map(readAsync).join(", ")}]);`,
        ]
      : []),
    ...named.map(callOf),
    ...branchesOf(named),
    ...(named.length
      ? [
          `  const frameworkServices = useFrameworkMemo(() => (${treeOf(named)}), [${named.map(localOf).join(", ")}]);`,
        ]
      : []),
    `  return useFrameworkStatechart({ ${chart.join(", ")} }, props);`,
    "}",
  ];

  const edits = new MagicString(code);

  edits.overwrite(
    exported.start,
    exported.declaration.start,
    "const useSourceStatechart = ",
  );
  edits.appendLeft(exported.end, code[exported.end - 1] === ";" ? "" : ";");
  edits.append(`\n${lines.join("\n")}\n`);

  return {
    code: edits.toString(),
    map: edits.generateMap({ hires: true, source: file }),
  };
}

/** Read the generated route hook without adding it to the flow's actions. */
export const readRoutes = (
  statement: ESTree.Program["body"][number],
): string[] => {
  if (statement.type !== "ExportNamedDeclaration") return [];

  for (const specifier of statement.specifiers)
    if (
      specifier.exported.type === "Literal" &&
      specifier.exported.value === "framework:routes" &&
      specifier.local.type === "Identifier"
    )
      return [specifier.local.name];

  return [];
};

/** Each named async operation gets the same memoized forwarding function as a service. */
export const enhanceOperations = (
  code: string,
  file: string,
  services: readonly Service[],
  runtime = path.resolve(import.meta.dirname, "../runtime/index.ts"),
  root = path.resolve("src"),
) => {
  const edits = new MagicString(code);
  const operations = runtimeExports(code, file).filter(isAsyncOperation);
  const names = topLevelNames(code, file);

  if (!operations.length)
    return { code, map: edits.generateMap({ hires: true, source: file }) };

  const declared = new Set(names);

  if (declared.has("useAsyncMemo"))
    throw new Error(
      `${file}: useAsyncMemo is the framework's name; give yours another name`,
    );

  edits.append('\nimport { useMemo as useAsyncMemo } from "react";\n');

  for (const [name, local] of operations) {
    const declaration = parse(code, file)
      .body.flatMap(readDeclarations)
      .find(matchesDeclaration.bind(undefined, name));

    const flags =
      declaration?.init?.type === "ArrowFunctionExpression"
        ? describeFlags(
            root,
            code,
            file,
            declaration.init,
            `Async_${name}`,
            runtime,
          )
        : { imports: [], keys: [], value: "{}" };

    const acl = demandsIn(code, file, { name }).some(readsAcl);
    const hook = `useAsync_${name}`;
    const named = servicesNamed(code, file, services, { name });

    if (declared.has(hook))
      throw new Error(
        `${file}: ${hook} is the framework's name; give yours another name`,
      );

    const lines = [
      ...flags.imports,
      ...named.map(importOperation.bind(undefined, services, file, name)),
      ...(acl
        ? [
            `import { useAcl as useAsyncAccess_${name} } from ${JSON.stringify(path.join(path.dirname(runtime), "acl.ts"))};`,
          ]
        : []),
      `export function ${hook}(frameworkInline = false, frameworkFolder) {`,
      ...(flags.keys.length ? [`  const flags = ${flags.value};`] : []),
      ...named.map(callOperation.bind(undefined, name)),
      ...branchesOf(named),
      ...(acl ? [`  const acl = useAsyncAccess_${name}();`] : []),
      "  return useAsyncMemo(() => {",
      forward([name, local]),
      `    const frameworkInjection = { ${flags.keys.length ? `flags: { ${flags.keys.map(assignFlag).join(", ")} }, ` : ""}${acl ? "acl, " : ""}services: ${treeOf(named)} };`,
      `    return frameworkInvoke_${local};`,
      `  }, [${[...named.map(localOf), ...(acl ? ["acl"] : []), ...flags.keys.map(dependOnFlag)].join(", ")}]);`,
      "}",
    ];

    edits.append(lines.join("\n") + "\n");
  }

  return {
    code: edits.toString(),
    map: edits.generateMap({ hires: true, source: file }),
  };
};

export const importOperation = (
  services: readonly Service[],
  file: string,
  operation: string,
  name: string,
) =>
  `import { ${hookOf(serviceNamed(services, file, name))} as useAsync_${operation}_${identifierOf(name)} } from ${JSON.stringify(serviceNamed(services, file, name).index)};`;

export const callOperation = (operation: string, name: string) =>
  `  const ${localOf(name)} = useAsync_${operation}_${identifierOf(name)}(frameworkInline, frameworkFolder);`;

/** Only state and handlers that explicitly read async reach their folder's named operations. */
export const operationsOf = (
  code: string,
  file: string,
  injected: Injected,
) => {
  const demands = demandsIn(code, file, injected).filter(readsAsync);

  if (!demands.length) return undefined;

  const directory = path.basename(file).startsWith("index.")
    ? path.dirname(path.dirname(file))
    : path.dirname(file);

  const source = folders.findLayer(directory, "async");

  if (!source)
    throw new Error(`${file}: async needs an async.ts with named operations`);

  const available = new Set(
    runtimeExports(readFileSync(source, "utf8"), source)
      .filter(isAsyncOperation)
      .map(nameOf),
  );

  const names = [
    ...new Set(demands.some(readsAll) ? [...available] : demands.map(readName)),
  ].sort();

  for (const name of names)
    if (name === "default" || !available.has(name))
      throw new Error(
        `${file}: async.${name} is not a named operation of ${source}; read the default answer through routes.data`,
      );

  return { file: source, names };
};

export const readsAsync = ([field]: Demand) => field === "async";

export const readsAll = ([, name]: Demand) => name === undefined;

export const readName = ([, name]: Demand) => name ?? "";

export const nameOf = ([name]: [string, string]) => name;

export const importAsync = (file: string, name: string) =>
  [
    // The folder's async.ts arrives with its module, as the read does, so a named operation is
    // there at once and never suspends.
    `import * as asyncSource_${name} from ${JSON.stringify(file)};`,
    `export const useAsync_${name} = (inline = false, folder) => asyncSource_${name}.useAsync_${name}(inline, folder);`,
  ].join("\n");

export const callAsync = (name: string) =>
  `  const frameworkAsync_${name} = useAsync_${name}();`;

export const entryAsync = (name: string) =>
  `${JSON.stringify(name)}: frameworkAsync_${name}`;

export const readAsync = (name: string) => `frameworkAsync_${name}`;

export const isAsyncOperation = ([name]: [string, string]) =>
  name !== "query" && name !== "stream";

/** Each entry names an operation imported from the adjacent service by reference. */
export const readWrites = (file: string) => {
  const filename = path.join(path.dirname(file), "writes.ts");

  if (!existsSync(filename)) return { name: "writes", writes: [] };

  const source = ts.createSourceFile(
    filename,
    readFileSync(filename, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );

  const named = callables.readNamed(ts, source, "writes");
  const entries = (named ?? callables.readDefault(ts, source))?.body;

  if (!entries || !ts.isArrayLiteralExpression(entries))
    throw new Error(
      `${filename}: export a pure function that returns an array of writes`,
    );

  return {
    name: named ? "writes" : "default",
    writes: entries.elements.map(readWrite.bind(undefined, source)),
  };
};

export const readWrite = (
  source: ts.SourceFile,
  entry: ts.Expression,
  index: number,
): Write => {
  const property =
    ts.isObjectLiteralExpression(entry) &&
    entry.properties.find(isWriteOperation);

  if (
    !property ||
    !ts.isPropertyAssignment(property) ||
    !ts.isIdentifier(property.initializer)
  )
    throw new Error(
      `${source.fileName}: each write needs an operation reference`,
    );

  const local = property.initializer.text;

  const imports = source.statements
    .filter(ts.isImportDeclaration)
    .flatMap(readImports);

  const imported = imports.find(hasLocal.bind(undefined, local));

  if (!imported)
    throw new Error(`${source.fileName}: import ${local} from ./index`);

  return { index, operation: imported[1] };
};

export const isWriteOperation = (property: ts.ObjectLiteralElementLike) =>
  property.name?.getText() === "operation";

export const readImports = (
  statement: ts.ImportDeclaration,
): [string, string][] => {
  if (
    !ts.isStringLiteral(statement.moduleSpecifier) ||
    !/^\.\/index(?:\.ts)?$/.test(statement.moduleSpecifier.text)
  )
    return [];

  const bindings = statement.importClause?.namedBindings;

  return bindings && ts.isNamedImports(bindings)
    ? bindings.elements.map(readImport)
    : [];
};

export const readImport = (element: ts.ImportSpecifier): [string, string] => [
  element.name.text,
  (element.propertyName ?? element.name).text,
];

export const hasLocal = (local: string, [name]: [string, string]) =>
  local === name;

export const writeLocal = ({ index }: Write) => `frameworkWrite_${index}`;

export const writeHook = (own: string, write: Write) =>
  `  const ${writeLocal(write)} = useFrameworkWrite(frameworkMade[${JSON.stringify(write.operation)}], frameworkWrites()[${write.index}], frameworkLocations, frameworkInline, frameworkFolder, ${JSON.stringify(`services/${own}.${write.operation}`)});`;

export const writeEntry = (write: Write) =>
  `${JSON.stringify(write.operation)}: ${writeLocal(write)}`;

export const reaches = (target: readonly string[], demand: Demand) =>
  demand.every(matchesSegment.bind(undefined, target));

export const matchesSegment = (
  target: readonly string[],
  segment: string,
  index: number,
) => target[index] === segment;

export const readsOperation = (
  service: Service,
  operation: string,
  directory: string,
) => {
  const file = folders.findLayer(directory, "async");

  return Boolean(
    file &&
    demandsIn(readFileSync(file, "utf8"), file, "default").some(
      reaches.bind(undefined, [
        "services",
        ...service.segments.map(keyOf),
        operation,
      ]),
    ),
  );
};

export const readLocation = (
  root: string,
  service: Service,
  asynchronous: readonly string[],
  [operation, local]: [string, string],
) => {
  const directories = folders
    .listComponentFolders(root)
    .filter(seesRead.bind(undefined, service))
    .filter(readsOperation.bind(undefined, service, operation));

  return `[${local}, ${JSON.stringify(directories.map(folders.componentPath.bind(undefined, root)))}${asynchronous.includes(operation) ? `, ${JSON.stringify(operationKey(root, service, operation))}` : ""}]`;
};

export const seesRead = (service: Service, directory: string) =>
  folders.seesService(path.join(directory, "async.ts"), service);

export const matchesDeclaration = (
  name: string,
  declaration: ESTree.VariableDeclarator,
) => declaration.id.type === "Identifier" && declaration.id.name === name;

export const dependOnFlag = (name: string) => `flags.${name}`;

export const assignFlag = (name: string) =>
  `${JSON.stringify(name)}: flags.${name}`;

export const namePreparation = (name: string) => `prepare${localOf(name)}`;

/** XState owns a refusal when every invocation of that operation has onError. */
export const callHandledAsync = (
  code: string,
  file: string,
  folder: string,
  name: string,
) =>
  `  const frameworkAsync_${name} = useAsync_${name}(${handles(code, file, name)}, ${JSON.stringify(folder)});`;

export const handles = (code: string, file: string, name: string) => {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const expression = source.statements.find(ts.isExportAssignment)?.expression;

  if (!expression || !ts.isArrowFunction(expression)) return false;
  const pattern = expression.parameters[0]?.name;

  if (!pattern || !ts.isObjectBindingPattern(pattern)) return false;

  const operations = pattern.elements.find(
    isBinding.bind(undefined, "async"),
  )?.name;

  if (!operations || !ts.isObjectBindingPattern(operations)) return false;
  const local = operations.elements.find(isBinding.bind(undefined, name))?.name;

  if (!local || !ts.isIdentifier(local)) return false;
  const invocations = collectInvocations(local.text, source);

  return invocations.length > 0 && invocations.every(hasRecovery);
};

export const isBinding = (name: string, element: ts.BindingElement) =>
  (element.propertyName ?? element.name).getText() === name;

export const collectInvocations = (
  name: string,
  node: ts.Node,
): ts.ObjectLiteralExpression[] => {
  const children: ts.ObjectLiteralExpression[] = [];
  ts.forEachChild(node, appendInvocations.bind(undefined, name, children));

  const invocation =
    ts.isPropertyAssignment(node) &&
    node.name.getText() === "invoke" &&
    ts.isObjectLiteralExpression(node.initializer)
      ? node.initializer
      : undefined;

  const source = invocation?.properties.find(
    isAssignment.bind(undefined, "src"),
  );

  return [
    ...(invocation &&
    source &&
    ts.isPropertyAssignment(source) &&
    source.initializer.getText() === name
      ? [invocation]
      : []),
    ...children,
  ];
};

export const appendInvocations = (
  name: string,
  children: ts.ObjectLiteralExpression[],
  node: ts.Node,
): void => {
  children.push(...collectInvocations(name, node));
};

export const isAssignment = (name: string, node: ts.ObjectLiteralElementLike) =>
  ts.isPropertyAssignment(node) && node.name.getText() === name;

export const hasRecovery = (invocation: ts.ObjectLiteralExpression) =>
  invocation.properties.some(isAssignment.bind(undefined, "onError"));
