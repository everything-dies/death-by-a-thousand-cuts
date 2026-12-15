import { readFileSync } from "node:fs";
import ts from "typescript";

import type { Entry } from "./types.ts";

export type { Entry } from "./types.ts";

export const unwrap = (node: ts.Expression): ts.Expression =>
  ts.isSatisfiesExpression(node) ||
  ts.isAsExpression(node) ||
  ts.isParenthesizedExpression(node)
    ? unwrap(node.expression)
    : node;

export const isDefault = (node: ts.Node): node is ts.ExportAssignment =>
  ts.isExportAssignment(node);

export const read = (file: string) => {
  const code = readFileSync(file, "utf8");
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const statement = source.statements.find(isDefault);
  const value = statement && unwrap(statement.expression);

  if (!statement || !value || !ts.isObjectLiteralExpression(value))
    throw Error(`${file}: mocks need a default object literal`);

  return { code, source, statement, value };
};

export const name = (node: ts.PropertyName) =>
  ts.isIdentifier(node) || ts.isStringLiteral(node) ? node.text : undefined;

export const isEntry = (node: ts.ObjectLiteralElementLike): node is Entry =>
  ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node);

export const readEntries = (value: ts.ObjectLiteralExpression) =>
  value.properties.filter(isEntry);

export const valueOf = (entry: Entry) =>
  ts.isShorthandPropertyAssignment(entry) ? entry.name : entry.initializer;

export const readNamed = (file: string, exported: string) => {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );

  for (const statement of source.statements) {
    if (
      !ts.isVariableStatement(statement) ||
      !statement.modifiers?.some(isExport)
    )
      continue;

    for (const declaration of statement.declarationList.declarations) {
      if (
        !ts.isIdentifier(declaration.name) ||
        declaration.name.text !== exported ||
        !declaration.initializer
      )
        continue;
      const value = unwrap(declaration.initializer);

      if (!ts.isObjectLiteralExpression(value))
        throw Error(`${file}: ${exported} needs an object literal`);

      return value;
    }
  }

  return undefined;
};

export const isExport = (modifier: ts.ModifierLike) =>
  modifier.kind === ts.SyntaxKind.ExportKeyword;
