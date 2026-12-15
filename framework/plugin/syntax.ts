import ts from "typescript";

import type { ImportBindings } from "./types.ts";

export const factory = ts.factory;
export const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed });

export const identifier = (name: string) => factory.createIdentifier(name);

export const string = (value: string) => factory.createStringLiteral(value);

export const property = (target: ts.Expression, name: string) =>
  factory.createPropertyAccessExpression(target, name);

export const call = (target: ts.Expression, ...args: ts.Expression[]) =>
  factory.createCallExpression(target, undefined, args);

export const object = (properties: ts.ObjectLiteralElementLike[]) =>
  factory.createObjectLiteralExpression(properties, true);

export const assignment = (
  name: string | ts.PropertyName,
  initializer: ts.Expression,
) => factory.createPropertyAssignment(name, initializer);

export const arrow = (
  body: ts.ConciseBody,
  parameters: ts.ParameterDeclaration[] = [],
  modifiers?: ts.Modifier[],
) =>
  factory.createArrowFunction(
    modifiers,
    undefined,
    parameters,
    undefined,
    factory.createToken(ts.SyntaxKind.EqualsGreaterThanToken),
    body,
  );

export const importToken = factory.createToken(ts.SyntaxKind.ImportKeyword);

export const dynamicImport = (specifier: string) => {
  if (!ts.isExpression(importToken)) throw new Error("Invalid import token");

  return call(importToken, string(specifier));
};

export const moduleAst = (statements: ts.Statement[]) =>
  factory.createSourceFile(
    statements,
    factory.createToken(ts.SyntaxKind.EndOfFileToken),
    ts.NodeFlags.None,
  );

export const importStatement = (
  specifier: string,
  { defaultName, named = [], namespace }: ImportBindings = {},
) =>
  factory.createImportDeclaration(
    undefined,
    defaultName || named.length || namespace
      ? factory.createImportClause(
          false,
          defaultName ? identifier(defaultName) : undefined,
          namespace
            ? factory.createNamespaceImport(identifier(namespace))
            : named.length
              ? factory.createNamedImports(named.map(describeImport))
              : undefined,
        )
      : undefined,
    string(specifier),
    undefined,
  );

export const expose = (name: string, exported: string) =>
  factory.createExportDeclaration(
    undefined,
    false,
    factory.createNamedExports([
      factory.createExportSpecifier(false, identifier(name), string(exported)),
    ]),
  );

export const parameter = (name: string) =>
  factory.createParameterDeclaration(undefined, undefined, identifier(name));

export const spread = (expression: ts.Expression) =>
  factory.createSpreadAssignment(expression);

export const member = (name: string, key: string) =>
  property(identifier(name), key);

export const constant = (
  name: string | ts.BindingName,
  expression: ts.Expression,
) =>
  factory.createVariableStatement(
    undefined,
    factory.createVariableDeclarationList(
      [
        factory.createVariableDeclaration(
          name,
          undefined,
          undefined,
          expression,
        ),
      ],
      ts.NodeFlags.Const,
    ),
  );

export const publish = (expression: ts.Expression) =>
  factory.createExportAssignment(undefined, false, expression);

export const statementOf = (expression: ts.Expression) =>
  factory.createExpressionStatement(expression);

export const bindingOf = (name: string) =>
  factory.createBindingElement(undefined, undefined, name);

export const functionOf = (
  name: string,
  args: string[],
  statements: ts.Statement[],
  exported = false,
) =>
  factory.createFunctionDeclaration(
    exported
      ? [factory.createModifier(ts.SyntaxKind.ExportKeyword)]
      : undefined,
    undefined,
    identifier(name),
    undefined,
    args.map(parameter),
    undefined,
    factory.createBlock(statements, true),
  );

export function describeImport(
  entry: [string, (string | undefined)?] | string,
) {
  const [name, local = name] = Array.isArray(entry) ? entry : [entry];

  return factory.createImportSpecifier(
    false,
    name === local
      ? undefined
      : /^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*$/u.test(name)
        ? identifier(name)
        : string(name),
    identifier(local),
  );
}
