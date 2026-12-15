const path = require("node:path");

// The function exports the framework calls, read with TypeScript's parser.
/** @param {typeof import("typescript")} typescript @param {import("typescript").Node} node @param {import("typescript").SyntaxKind} kind */
const hasModifier = (typescript, node, kind) =>
  typescript.canHaveModifiers(node) &&
  Boolean(typescript.getModifiers(node)?.some(matches.bind(undefined, kind)));

/** @param {import("typescript").SyntaxKind} kind @param {import("typescript").Modifier} modifier */
const matches = (kind, modifier) => modifier.kind === kind;

/** @param {typeof import("typescript")} typescript @param {import("typescript").Node} node @returns {node is import("typescript").ExportAssignment & { expression: import("typescript").ArrowFunction }} */
const isDefault = (typescript, node) =>
  typescript.isExportAssignment(node) &&
  !node.isExportEquals &&
  typescript.isArrowFunction(node.expression);

/** @param {typeof import("typescript")} typescript @param {import("typescript").Node} node @returns {node is import("typescript").VariableStatement} */
const isNamed = (typescript, node) =>
  typescript.isVariableStatement(node) &&
  Boolean(node.declarationList.flags & typescript.NodeFlags.Const) &&
  hasModifier(typescript, node, typescript.SyntaxKind.ExportKeyword);

/** @param {typeof import("typescript")} typescript @param {import("typescript").Node} node @returns {node is import("typescript").VariableStatement} */
const hasValues = (typescript, node) =>
  isNamed(typescript, node) &&
  !hasModifier(typescript, node, typescript.SyntaxKind.DeclareKeyword);

/** @param {typeof import("typescript")} typescript @param {import("typescript").SourceFile} source */
const readDefault = (typescript, source) =>
  source.statements.flatMap(
    readStatement.bind(undefined, typescript, false),
  )[0];

/** @param {typeof import("typescript")} typescript @param {import("typescript").SourceFile} source @param {string} name */
const readNamed = (typescript, source, name) =>
  source.statements
    .flatMap(readVariables.bind(undefined, typescript))
    .filter(matchesName.bind(undefined, typescript, name))
    .flatMap(readInitializer.bind(undefined, typescript))[0];

/** @param {typeof import("typescript")} typescript @param {import("typescript").Statement} statement */
const readVariables = (typescript, statement) =>
  isNamed(typescript, statement)
    ? [...statement.declarationList.declarations]
    : [];

/** @param {typeof import("typescript")} typescript @param {string} name @param {import("typescript").VariableDeclaration} declaration */
const matchesName = (typescript, name, declaration) =>
  typescript.isIdentifier(declaration.name) && declaration.name.text === name;

/** @param {typeof import("typescript")} typescript @param {boolean} named @param {import("typescript").Statement} statement @returns {import("typescript").ArrowFunction[]} */
const readStatement = (typescript, named, statement) =>
  isDefault(typescript, statement)
    ? [statement.expression]
    : named && isNamed(typescript, statement)
      ? statement.declarationList.declarations.flatMap(
          readInitializer.bind(undefined, typescript),
        )
      : [];

/** @param {typeof import("typescript")} typescript @param {import("typescript").VariableDeclaration} declaration */
const readInitializer = (typescript, declaration) =>
  declaration.initializer && typescript.isArrowFunction(declaration.initializer)
    ? [declaration.initializer]
    : [];

/** @param {typeof import("typescript")} typescript @param {import("typescript").SourceFile} source @param {boolean} [named] */
const read = (typescript, source, named = false) =>
  source.statements.flatMap(readStatement.bind(undefined, typescript, named));

/** Runtime statements keep the authored module reachable; the bundler decides which are pure. */
/** @param {typeof import("typescript")} typescript @param {import("typescript").Statement} statement */
const isRuntime = (typescript, statement) =>
  !hasModifier(typescript, statement, typescript.SyntaxKind.DeclareKeyword) &&
  !typescript.isTypeAliasDeclaration(statement) &&
  !typescript.isInterfaceDeclaration(statement) &&
  !typescript.isEmptyStatement(statement) &&
  !(
    typescript.isImportDeclaration(statement) &&
    statement.importClause?.isTypeOnly
  ) &&
  !(typescript.isExportDeclaration(statement) && statement.isTypeOnly);

/** @param {typeof import("typescript")} typescript @param {import("typescript").SourceFile} source @param {import("typescript").Node} node */
const readKey = (typescript, source, node) =>
  typescript.isIdentifier(node) || typescript.isStringLiteralLike(node)
    ? node.text
    : node.getText(source);

const matchesKey = (typescript, source, name, element) =>
  !element.dotDotDotToken &&
  readKey(typescript, source, element.propertyName ?? element.name) === name;

/** Identify reserved component layer paths without reading sibling files. */
const locate = (root, file) => {
  const relative = path.relative(root, file).split(path.sep).join("/");

  if (
    !relative.startsWith("components/") ||
    /(?:^|\/)(?:__stories__|__tests__|stories|tests)\//.test(relative)
  )
    return undefined;

  if (/(?:^|\/)render\/skins\/[^/]+(?:\/index)?\.[cm]?[jt]sx?$/.test(relative))
    return "render";

  return relative.match(
    /(?:^|\/)(render|async|state|acl|activity|failure|telemetry|props|handlers|placeholder|error)(?:\/index)?\.[cm]?[jt]sx?$/,
  )?.[1];
};

module.exports = {
  hasModifier,
  hasValues,
  isDefault,
  isNamed,
  isRuntime,
  locate,
  matches,
  matchesKey,
  matchesName,
  read,
  readDefault,
  readInitializer,
  readKey,
  readNamed,
  readStatement,
  readVariables,
};
