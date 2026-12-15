import path from "node:path";
import ts from "typescript";

import exportsOfSource from "#framework/shared/exports.cjs";
import folders from "#framework/shared/folders.cjs";

import type { RegistryDemand as Demand } from "./types.ts";

export type { RegistryDemand as Demand } from "./types.ts";

export const {
  camelCase,
  findLayer,
  listClients,
  listComponentFolders,
  listServices,
} = folders;

export const fields = new Set(["acl", "clients", "services", "async"]);

export const prefixOf = (prefix: readonly string[], path: readonly string[]) =>
  prefix.length <= path.length &&
  prefix.every(matchesPrefix.bind(undefined, path));

export const literalKey = (node: ts.Node | undefined) =>
  node && (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node))
    ? node.text
    : undefined;

const factoryOf = (symbol: ts.Symbol) => {
  const node = symbol.valueDeclaration;

  if (!node) return undefined;

  if (ts.isArrowFunction(node)) return node;

  if (ts.isVariableDeclaration(node) && node.parent.flags & ts.NodeFlags.Const)
    return exportsOfSource.readInitializer(ts, node)[0];

  return exportsOfSource.isDefault(ts, node) ? node.expression : undefined;
};

function isTypeOnlyAlias(symbol: ts.Symbol, checker: ts.TypeChecker) {
  const seen = new Set<ts.Symbol>();
  let alias: ts.Symbol | undefined = symbol;

  while (alias && alias.flags & ts.SymbolFlags.Alias && !seen.has(alias)) {
    if (alias.declarations?.some(ts.isTypeOnlyImportOrExportDeclaration))
      return true;

    seen.add(alias);
    alias = checker.getImmediateAliasedSymbol(alias);
  }

  return false;
}

function exportsOf(file: string, program: ts.Program, checker: ts.TypeChecker) {
  const source = program.getSourceFile(file);
  const module = source && checker.getSymbolAtLocation(source);

  const open = !source || source.statements.some(isOpenExport);

  const values = (module ? checker.getExportsOfModule(module) : []).filter(
    isValue.bind(undefined, checker),
  );

  return { open, values };
}

// Follow literal reads of the injected argument. A value that escapes this
// analysis keeps its entire subtree, including aliases passed to helpers.
function demandsOf(
  symbol: ts.Symbol,
  checker: ts.TypeChecker,
  demand: (path: readonly string[]) => void,
) {
  const fn = factoryOf(symbol);

  if (!fn?.body) {
    demand([]);

    return;
  }

  const bindings = new Map<ts.Symbol, readonly string[]>();

  const bind = (node: ts.BindingName, path: readonly string[]) => {
    if (ts.isIdentifier(node)) {
      const variable = checker.getSymbolAtLocation(node);

      if (variable) bindings.set(variable, path);

      return;
    }

    if (!ts.isObjectBindingPattern(node) || !node.elements.length) {
      demand(path);

      return;
    }

    for (const element of node.elements) {
      const name = element.propertyName ?? element.name;
      const key = ts.isIdentifier(name) ? name.text : literalKey(name);

      if (element.dotDotDotToken || key === undefined) demand(path);
      else if (path.length || fields.has(key)) {
        const child = [...path, key];

        if (element.initializer) demand(child);
        bind(element.name, child);
      }
    }
  };

  const input = fn.parameters[0];

  if (input?.dotDotDotToken) demand([]);
  else if (input) bind(input.name, []);

  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node)) {
      const symbol = ts.isShorthandPropertyAssignment(node.parent)
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(node);

      const binding = symbol && bindings.get(symbol);

      if (node.text === "arguments" || node.text === "eval") demand([]);

      if (
        binding &&
        !(
          (ts.isBindingElement(node.parent) || ts.isParameter(node.parent)) &&
          node.parent.name === node
        )
      ) {
        const keys = [...binding];
        let expression: ts.Node = node;

        while (expression.parent) {
          const parent = expression.parent;

          if (
            !(
              ts.isPropertyAccessExpression(parent) ||
              ts.isElementAccessExpression(parent)
            ) ||
            parent.expression !== expression
          )
            break;

          const key = ts.isPropertyAccessExpression(parent)
            ? parent.name.text
            : literalKey(parent.argumentExpression);

          if (key === undefined) break;
          keys.push(key);
          expression = parent;
        }

        demand(keys);
      }
    }

    ts.forEachChild(node, visit);
  };

  // Parameter defaults can close over an earlier destructured property.
  for (const parameter of fn.parameters) visit(parameter);
  visit(fn.body);
}

export function planRegistry(root: string) {
  const clients = listClients(root);
  const services = listServices(root);

  const layers = listComponentFolders(root).flatMap(readLayers);

  const files = [...layers.map(readFile), ...services.map(readIndex)];

  const program = ts.createProgram(files, {
    allowJs: true,
    noLib: true,
    noResolve: true,
    types: [],
  });

  const checker = program.getTypeChecker();

  const rows = services.map(describeService.bind(undefined, program, checker));

  const pending: Demand[] = [];
  const availableClients = new Set<string>();
  const demand = collectDemand.bind(undefined, pending);

  for (const directory of listComponentFolders(root).filter(hasAcl))
    demand(path.join(directory, "acl.ts"), ["services", "auth", "permissions"]);

  for (const { file, layer } of layers) {
    const { open, values } = exportsOf(file, program, checker);

    if (open && layer === "handlers") demand(file, []);

    for (const symbol of values)
      if (
        layer === "telemetry"
          ? symbol.name === "listen"
          : (layer !== "handlers") === (symbol.name === "default")
      )
        demandsOf(
          symbol,
          checker,
          demandLayer.bind(undefined, file, layer, program, checker, demand),
        );
  }

  for (const { file, path: requested } of pending) {
    const [field, ...path] = requested;

    if (!field || field === "clients") {
      const [client] = path;

      if (client !== undefined) availableClients.add(client);
      else availableClients.add("*");
    }

    if (field && field !== "services") continue;

    for (const row of rows.filter(folders.seesService.bind(undefined, file))) {
      if (!prefixOf(path, row.path) && !prefixOf(row.path, path)) continue;

      row.used = true;

      if (row.open) demand(row.index, []);

      for (const symbol of row.values) {
        const name = symbol.name;
        const operation = name === "default" ? row.path : [...row.path, name];

        if (row.keep.has(name)) continue;

        if (!prefixOf(operation, path) && !prefixOf(path, operation)) continue;

        row.keep.add(name);
        demandsOf(symbol, checker, demand.bind(undefined, row.index));
      }
    }
  }

  return {
    clients: clients.map(describeClient.bind(undefined, availableClients)),
    services: rows.map(describeServicePlan),
  };
}

export const hasAcl = (directory: string) =>
  Boolean(findLayer(directory, "acl"));

export { demandsOf, exportsOf, factoryOf, isTypeOnlyAlias };

/** Follow a layer's async marker into its own file, excluding the automatic default read. */
export const demandLayer = (
  file: string,
  layer: string,
  program: ts.Program,
  checker: ts.TypeChecker,
  demand: (file: string, path: readonly string[]) => void,
  requested: readonly string[],
) => {
  const [field, name] = requested;

  if (field !== "async") return demand(file, requested);

  if (layer === "async" || name === "default") return;

  const directory = path.basename(file).startsWith("index.")
    ? path.dirname(path.dirname(file))
    : path.dirname(file);

  const source = findLayer(directory, "async");

  if (!source) return;

  for (const symbol of exportsOf(source, program, checker).values)
    if (
      symbol.name !== "default" &&
      (name === undefined || symbol.name === name)
    )
      demandsOf(symbol, checker, demand.bind(undefined, source));
};

export const collectDemand = (
  pending: Demand[],
  file: string,
  path: readonly string[],
) => {
  const [field] = path;

  if (field !== undefined && !["clients", "services"].includes(field)) return;

  if (!pending.some(matchesDemand.bind(undefined, file, path)))
    pending.push({ file, path });
};

export const matchesDemand = (
  file: string,
  path: readonly string[],
  demand: Demand,
) =>
  demand.file === file &&
  demand.path.length === path.length &&
  prefixOf(path, demand.path);

export function matchesPrefix(
  path: readonly string[],
  key: string,
  index: number,
) {
  return key === path[index];
}

export function isOpenExport(node: ts.Statement) {
  return ts.isExportDeclaration(node) && !node.isTypeOnly && !node.exportClause;
}

export function isValue(checker: ts.TypeChecker, symbol: ts.Symbol) {
  return (
    symbol.flags & ts.SymbolFlags.Value ||
    (symbol.flags & ts.SymbolFlags.Alias && !isTypeOnlyAlias(symbol, checker))
  );
}

export function readLayers(directory: string) {
  return [
    "activity",
    "async",
    "failure",
    "handlers",
    "state",
    "telemetry",
  ].flatMap(readLayer.bind(undefined, directory));
}

export function readLayer(directory: string, layer: string) {
  const file = findLayer(directory, layer);

  return file ? [{ file, layer }] : [];
}

export function readFile({ file }: { file: string; layer: string }) {
  return file;
}

export function readIndex({ index }: { index: string; segments: string[] }) {
  return index;
}

export function describeService(
  program: ts.Program,
  checker: ts.TypeChecker,
  entry: { index: string; segments: string[] },
) {
  return {
    ...entry,
    ...exportsOf(entry.index, program, checker),
    keep: new Set<string>(),
    path: entry.segments.map(camelCase),
    used: false,
  };
}

export function describeClient(
  availableClients: Set<string>,
  client: { folder: string; index: string },
) {
  return {
    ...client,
    used:
      availableClients.has("*") ||
      availableClients.has(camelCase(client.folder.split("/")[0] ?? "")),
  };
}

export function describeServicePlan({
  index,
  keep,
  open,
  segments,
  used,
}: {
  index: string;
  keep: Set<string>;
  open: boolean;
  path: string[];
  segments: string[];
  used: boolean;
  values: ts.Symbol[];
}) {
  return {
    exports: open && used ? undefined : [...keep].sort(compareNames),
    index,
    segments,
    used,
  };
}

export function compareNames(first: string, second: string) {
  return first < second ? -1 : Number(first > second);
}
