const exportsOf = require("./exports.cjs");
const { typescriptFor } = require("./folders.cjs");

/** @type {typeof import("typescript")} */
const typescript = typescriptFor(__dirname);

/** @param {import("typescript").SourceFile} source @param {string} layer
 * @param {import("./types.ts").CreateDiagnostic} create
 */
const describe = (source, layer, create) => {
  const statement = source.statements.find(isDefault);

  const node =
    statement && typescript.isExportAssignment(statement)
      ? statement.expression
      : (statement ?? source.statements[0] ?? source);

  const name = { async: "read", state: "statechart" }[layer] ?? layer;

  return create(
    source,
    node,
    "framework/callable-export",
    layer === "render"
      ? "render is a reserved layer file and requires a callable default export."
      : `${name} requires a callable default export.`,
    "Default-export an arrow function, or rename this file if it is a helper.",
  );
};

/** @param {import("typescript").SourceFile} source @param {string} layer
 * @param {import("./types.ts").CreateDiagnostic} create
 * @param {import("./types.ts").Diagnostic[]} issues
 */
const check = (source, layer, create, issues) => {
  if (layer === "telemetry") {
    const roles = source.statements.flatMap(readTelemetryRoles);

    if (source.statements.some(isDefault))
      issues.push(
        create(
          source,
          source,
          "framework/callable-export",
          "telemetry.ts uses named exports (describe, match, listen), not a default export.",
          "Remove the default export.",
        ),
      );

    if (!roles.length || roles.some(invalidTelemetryRole))
      issues.push(
        create(
          source,
          source,
          "framework/callable-export",
          "telemetry.ts requires callable describe or listen exports.",
          "Export a callable describe or listen.",
        ),
      );

    return;
  }

  if (["async", "state"].includes(layer) && !source.statements.some(isDefault))
    return;

  if (
    ["acl", "activity", "async", "failure", "render", "state"].includes(
      layer,
    ) &&
    !exportsOf.readDefault(typescript, source)
  )
    issues.push(describe(source, layer, create));
};

/** @param {import("typescript").Statement} statement */
const readTelemetryRoles = (statement) =>
  exportsOf.hasValues(typescript, statement)
    ? [...statement.declarationList.declarations].filter(isTelemetryRole)
    : [];

/** @param {import("typescript").VariableDeclaration} declaration */
const isTelemetryRole = (declaration) =>
  typescript.isIdentifier(declaration.name) &&
  ["describe", "listen"].includes(declaration.name.text);

/** @param {import("typescript").VariableDeclaration} declaration */
const invalidTelemetryRole = (declaration) =>
  !declaration.initializer ||
  !typescript.isArrowFunction(declaration.initializer);

/** @param {import("typescript").Statement} statement */
const isDefault = (statement) =>
  typescript.isExportAssignment(statement) ||
  exportsOf.hasModifier(
    typescript,
    statement,
    typescript.SyntaxKind.DefaultKeyword,
  ) ||
  (typescript.isExportDeclaration(statement) &&
    statement.exportClause &&
    typescript.isNamedExports(statement.exportClause) &&
    statement.exportClause.elements.some(isDefaultSpecifier));

const isDefaultSpecifier = (specifier) => specifier.name.text === "default";

module.exports = {
  check,
  describe,
  invalidTelemetryRole,
  isDefault,
  isDefaultSpecifier,
  isTelemetryRole,
  readTelemetryRoles,
  typescript,
};
