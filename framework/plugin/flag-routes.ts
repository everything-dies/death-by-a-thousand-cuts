import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

import folders from "#framework/shared/folders.cjs";

import { read } from "./exports.ts";
import { find } from "./flags.ts";
import { parse } from "./markers.ts";
import { resolveTarget } from "./paths.ts";

export const layers = [
  "acl",
  "async",
  "error",
  "handlers",
  "placeholder",
  "props",
  "render",
  "shortcuts",
  "state",
];

export const hasMarker = (file: string) => {
  const code = readFileSync(file, "utf8");

  return (
    code.includes("flags") && parse(code, file).body.flatMap(read).some(find)
  );
};

/** Follow static imports only. Lazy panels keep their own provider boundary. */
export const uses = (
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

  return source.statements.some(imports.bind(undefined, root, file, seen));
};

export const isFile = (file: string) =>
  existsSync(file) && !folders.isDirectory(file);

export const follows = (
  root: string,
  visited: readonly string[],
  target: null | string,
) => target !== null && uses(root, target, visited);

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
  const target = resolveTarget({ root }, statement.moduleSpecifier.text, file);

  return follows(root, visited, target);
};
