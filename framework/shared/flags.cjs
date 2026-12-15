const path = require("node:path");

const exportsOf = require("./exports.cjs");
const folders = require("./folders.cjs");

/** @type {typeof import("typescript")} */
const typescript = folders.typescriptFor(__dirname);

const locate = (root) => {
  const file = path.join(root, "clients", "flags", "definitions.ts");

  return typescript.sys.fileExists(file) ? file : null;
};

const unwrap = (node) =>
  typescript.isSatisfiesExpression(node) || typescript.isAsExpression(node)
    ? unwrap(node.expression)
    : node;

const readKey = exportsOf.readKey.bind(undefined, typescript);

const isNamed = exportsOf.matchesKey.bind(undefined, typescript);

const read = (root) => {
  const file = locate(root);
  const text = file ? typescript.sys.readFile(file) : undefined;

  if (!file || text === undefined) return [];

  const source = typescript.createSourceFile(
    file,
    text,
    typescript.ScriptTarget.Latest,
    true,
  );

  return source.statements.flatMap(readStatement.bind(undefined, source));
};

const readStatement = (source, statement) =>
  typescript.isVariableStatement(statement)
    ? statement.declarationList.declarations.flatMap(
        readDeclaration.bind(undefined, source),
      )
    : [];

const readDeclaration = (source, declaration) => {
  if (
    declaration.name.getText(source) !== "fallbacks" ||
    !declaration.initializer
  )
    return [];
  const value = unwrap(declaration.initializer);

  return typescript.isObjectLiteralExpression(value)
    ? value.properties.flatMap(readFallback.bind(undefined, source))
    : [];
};

const readFallback = (source, property) => {
  if (!typescript.isPropertyAssignment(property)) return [];
  const value = property.initializer;

  const type =
    value.kind === typescript.SyntaxKind.TrueKeyword ||
    value.kind === typescript.SyntaxKind.FalseKeyword
      ? "Boolean"
      : typescript.isNumericLiteral(value) ||
          typescript.isPrefixUnaryExpression(value)
        ? "Number"
        : typescript.isStringLiteralLike(value)
          ? "String"
          : "Object";

  return [
    {
      fallback: value.getText(source),
      name: readKey(source, property.name),
      type,
    },
  ];
};

/** @param {import("typescript").SourceFile} source @param {string} root
 * @param {import("./types.ts").CreateDiagnostic} create @param {import("./types.ts").Diagnostic[]} issues
 */
const check = (source, root, create, issues) => {
  if (!source.text.includes("flags")) return;

  const layer = exportsOf.locate(root, source.fileName);

  if (
    !layer ||
    ![
      "acl",
      "async",
      "error",
      "handlers",
      "placeholder",
      "props",
      "render",
      "shortcuts",
      "state",
    ].includes(layer)
  )
    return;
  const names = new Set(read(root).map(readName));

  for (const callable of exportsOf.read(
    typescript,
    source,
    ["async", "handlers", "state"].includes(layer),
  )) {
    const pattern = callable.parameters[0]?.name;

    if (!pattern || !typescript.isObjectBindingPattern(pattern)) continue;

    const marker = pattern.elements.find(
      isNamed.bind(undefined, source, "flags"),
    );

    if (!marker || !typescript.isObjectBindingPattern(marker.name)) continue;

    for (const element of marker.name.elements) {
      if (element.dotDotDotToken) continue;
      const key = element.propertyName ?? element.name;
      const name = readKey(source, key);

      if (!names.has(name))
        issues.push(
          create(
            source,
            key,
            "framework/flags-key",
            `flags.${name} names no flag in clients/flags/definitions.`,
            "Use a flag declared in clients/flags/definitions.ts.",
          ),
        );
    }
  }
};

const readName = ({ name }) => name;

module.exports = {
  check,
  isNamed,
  locate,
  read,
  readDeclaration,
  readFallback,
  readKey,
  readName,
  readStatement,
  typescript,
  unwrap,
};
