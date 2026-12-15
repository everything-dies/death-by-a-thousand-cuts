// What a consumer file declares at its top level, read from its own source: the names it binds, and
// the runtime exports the framework calls (its handlers, its services' operations).
import { parseAst } from "vite";
import type { ESTree } from "vite";

/** The top-level names a file declares or imports. */
export function topLevelNames(code: string, file: string) {
  const names: string[] = [];

  for (const statement of parseAst(
    code,
    { lang: /[jt]sx$/.test(file) ? "tsx" : "ts" },
    file,
  ).body) {
    const declaration =
      statement.type === "ExportNamedDeclaration"
        ? statement.declaration
        : statement;

    if (statement.type === "ImportDeclaration") {
      for (const specifier of statement.specifiers)
        names.push(specifier.local.name);
    } else if (declaration?.type === "VariableDeclaration") {
      for (const each of declaration.declarations)
        names.push(...readNames(each.id));
    } else if (
      (declaration?.type === "FunctionDeclaration" ||
        declaration?.type === "ClassDeclaration") &&
      declaration.id
    )
      names.push(declaration.id.name);
  }

  return names;
}

export const readNames = (pattern: ESTree.Node | null): string[] => {
  if (!pattern) return [];

  if (pattern.type === "Identifier") return [pattern.name];

  if (pattern.type === "AssignmentPattern") return readNames(pattern.left);

  if (pattern.type === "RestElement") return readNames(pattern.argument);

  if (pattern.type === "ArrayPattern")
    return pattern.elements.flatMap(readNames);

  if (pattern.type === "ObjectPattern")
    return pattern.properties.flatMap(readProperty);

  return [];
};

export const readProperty = (
  property: Extract<
    ESTree.Node,
    { type: "ObjectPattern" }
  >["properties"][number],
) =>
  readNames(
    property.type === "RestElement" ? property.argument : property.value,
  );

/** Whether a statement is the layer's default arrow. */
export const isDefaultExport = (
  statement: ESTree.Program["body"][number],
): statement is ESTree.ExportDefaultDeclaration & {
  declaration: ESTree.ArrowFunctionExpression;
} =>
  statement.type === "ExportDefaultDeclaration" &&
  isArrow(statement.declaration);

export const isArrow = (
  node: ESTree.Node | null | undefined,
): node is ESTree.ArrowFunctionExpression =>
  node?.type === "ArrowFunctionExpression";

/** A layer's named runtime declarations, written as `export const`. */
export const readDeclarations = (statement: ESTree.Program["body"][number]) =>
  statement.type === "ExportNamedDeclaration" &&
  statement.exportKind !== "type" &&
  statement.declaration?.type === "VariableDeclaration" &&
  statement.declaration.kind === "const"
    ? statement.declaration.declarations
    : [];

export const initialize = (declaration: ESTree.VariableDeclarator) =>
  declaration.init;

export const readDefault = (statement: ESTree.Program["body"][number]) =>
  isDefaultExport(statement) ? [statement.declaration] : [];

/** The arrows the framework calls: the default and the named constant initializers. */
export const read = (statement: ESTree.Program["body"][number]) => [
  ...readDefault(statement),
  ...readDeclarations(statement).map(initialize).filter(isArrow),
];

export const bind = (
  declaration: ESTree.VariableDeclarator,
): [string, string][] =>
  declaration.init && declaration.id.type === "Identifier"
    ? [[declaration.id.name, declaration.id.name]]
    : [];

/** A layer's named runtime exports, each with its local binding. */
export const runtimeExports = (code: string, file: string) =>
  parseAst(code, { lang: "ts" }, file)
    .body.flatMap(readDeclarations)
    .flatMap(bind);

/** Whether a file has a default arrow export. */
export const hasDefaultExport = (code: string, file: string) =>
  parseAst(code, { lang: "ts", preserveParens: true }, file).body.some(
    isDefaultExport,
  );

export const reserve = (names: readonly string[], name: string): string =>
  names.includes(name) ? reserve(names, `${name}_`) : name;
