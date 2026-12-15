import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

import folders from "#framework/shared/folders.cjs";

import { read } from "./exports.ts";
import { layers } from "./flag-routes.ts";
import { hasKey, isProperty, keyOf, parse, patternOf } from "./markers.ts";
import { resolveTarget } from "./paths.ts";
import type { Callable, MarkerMember } from "./types.ts";

export const STABLE_LOCATION_KEYS = new Set(["hash", "pathname", "state"]);

export const readsUnstableLocationField = (member: MarkerMember) => {
  if (member.type === "RestElement") return true;

  const key = keyOf(member);

  return key === undefined || !STABLE_LOCATION_KEYS.has(key);
};

export const readsLocation = (member: MarkerMember) => {
  if (member.type === "RestElement") return true;

  if (!isProperty(member) || !hasKey("location", member)) return false;

  return (
    member.value.type !== "ObjectPattern" ||
    member.value.properties.some(readsUnstableLocationField)
  );
};

export const readsSearchInput = (member: MarkerMember) => {
  if (!isProperty(member)) return false;

  if (hasKey("search", member)) return true;

  if (!hasKey("routes", member)) return false;

  return (
    member.value.type !== "ObjectPattern" ||
    member.value.properties.some(readsLocation)
  );
};

export const readsSearch = (callable: Callable) =>
  Boolean(patternOf(callable)?.properties.some(readsSearchInput));

export const hasMarker = (file: string) => {
  const code = readFileSync(file, "utf8");

  return (
    (code.includes("search") || code.includes("routes")) &&
    parse(code, file).body.flatMap(read).some(readsSearch)
  );
};

export const isDirectSearchHook = (specifier: ts.ImportSpecifier) => {
  const imported = (specifier.propertyName ?? specifier.name).text;

  return imported === "useLocation" || imported === "useSearchParams";
};

export const importsSearchHook = (statement: ts.Statement) =>
  ts.isImportDeclaration(statement) &&
  !statement.importClause?.isTypeOnly &&
  ts.isStringLiteral(statement.moduleSpecifier) &&
  statement.moduleSpecifier.text === "react-router" &&
  Boolean(
    statement.importClause?.namedBindings &&
    ts.isNamedImports(statement.importClause.namedBindings) &&
    statement.importClause.namedBindings.elements.some(isDirectSearchHook),
  );

export const collectDynamic = (specifiers: string[], node: ts.Node): void => {
  if (
    ts.isCallExpression(node) &&
    node.expression.kind === ts.SyntaxKind.ImportKeyword
  ) {
    const [first] = node.arguments;

    if (first && ts.isStringLiteral(first)) specifiers.push(first.text);
  }

  ts.forEachChild(node, collectDynamic.bind(undefined, specifiers));
};

export const dynamicSpecifiers = (source: ts.SourceFile) => {
  const specifiers: string[] = [];
  collectDynamic(specifiers, source);

  return specifiers;
};

/** Whether a folder or any module it loads reads the URL search string. */
export const usesSearch = (
  root: string,
  target: string,
  visited: readonly string[] = [],
): boolean => {
  if (visited.includes(target)) return false;
  const seen = [...visited, target];

  if (folders.isComponentFolder(root, target))
    return layers
      .map(folders.findLayer.bind(undefined, target))
      .some(follows.bind(undefined, root, seen));

  const file = isFile(target)
    ? target
    : folders.findLayer(path.dirname(target), path.basename(target));

  if (!file || !folders.isCode(file) || !file.startsWith(root + path.sep))
    return false;

  if (hasMarker(file)) return true;

  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );

  if (source.statements.some(importsSearchHook)) return true;

  return (
    source.statements.some(imports.bind(undefined, root, file, seen)) ||
    dynamicSpecifiers(source).some(
      followsSpecifier.bind(undefined, root, file, seen),
    )
  );
};

export const isFile = (file: string) =>
  existsSync(file) && !folders.isDirectory(file);

export const follows = (
  root: string,
  visited: readonly string[],
  target: null | string,
) => target !== null && usesSearch(root, target, visited);

export const followsSpecifier = (
  root: string,
  file: string,
  visited: readonly string[],
  specifier: string,
) => follows(root, visited, resolveTarget({ root }, specifier, file));

export const imports = (
  root: string,
  file: string,
  visited: readonly string[],
  statement: ts.Statement,
): boolean => {
  if (
    !(ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) ||
    (ts.isImportDeclaration(statement)
      ? statement.importClause?.isTypeOnly
      : statement.isTypeOnly) ||
    !statement.moduleSpecifier ||
    !ts.isStringLiteral(statement.moduleSpecifier)
  )
    return false;

  return followsSpecifier(root, file, visited, statement.moduleSpecifier.text);
};
