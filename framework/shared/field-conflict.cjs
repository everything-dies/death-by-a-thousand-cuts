const exportsOf = require("./exports.cjs");
const { typescriptFor } = require("./folders.cjs");

/** @type {typeof import("typescript")} */
const typescript = typescriptFor(__dirname);

/** @param {import("typescript").SourceFile} source @param {import("typescript").Node} name */
const conflicts = (source, name) =>
  ["name", "onBlur", "onChange", "ref"].includes(
    exportsOf.readKey(typescript, source, name),
  );

/** @param {import("typescript").Expression} expression @returns {import("typescript").Expression} */
const unwrap = (expression) =>
  typescript.isParenthesizedExpression(expression) ||
  typescript.isAsExpression(expression) ||
  typescript.isSatisfiesExpression(expression) ||
  typescript.isNonNullExpression(expression)
    ? unwrap(expression.expression)
    : expression;

/** @param {import("typescript").Expression} expression @returns {import("typescript").Node[]} */
const readExpression = (expression) => {
  const value = unwrap(expression);

  return typescript.isObjectLiteralExpression(value)
    ? value.properties.flatMap(readProperty)
    : [];
};

/** @param {import("typescript").JsxAttributeLike} attribute @returns {import("typescript").Node[]} */
const read = (attribute) => {
  if (typescript.isJsxAttribute(attribute)) return [attribute.name];

  return readExpression(attribute.expression);
};

/** @param {import("typescript").ObjectLiteralElementLike} property @returns {import("typescript").Node[]} */
const readProperty = (property) => {
  if (typescript.isSpreadAssignment(property))
    return readExpression(property.expression);

  if (
    typescript.isComputedPropertyName(property.name) &&
    !typescript.isStringLiteralLike(property.name.expression)
  )
    return [];

  return [
    typescript.isComputedPropertyName(property.name)
      ? property.name.expression
      : property.name,
  ];
};

/** @param {import("typescript").SourceFile} source @param {import("typescript").Node} name */
const repeats = (source, name) =>
  exportsOf.readKey(typescript, source, name) === "field";

/** @param {import("typescript").SourceFile} source
 * @param {import("typescript").JsxOpeningElement | import("typescript").JsxSelfClosingElement} node
 * @param {import("typescript").JsxAttribute} _marker
 * @param {import("./types.ts").CreateDiagnostic} create
 * @param {import("./types.ts").Diagnostic[]} issues
 */
const check = (source, node, _marker, create, issues) => {
  const conflict = node.attributes.properties
    .flatMap(read)
    .find(conflicts.bind(undefined, source));

  if (conflict)
    issues.push(
      create(
        source,
        conflict,
        "framework/field-conflict",
        `A field control cannot set ${exportsOf.readKey(typescript, source, conflict)}.`,
        `Remove ${exportsOf.readKey(typescript, source, conflict)}. The field binding supplies it.`,
      ),
    );

  const repeated = node.attributes.properties
    .filter(typescript.isJsxSpreadAttribute)
    .flatMap(read)
    .find(repeats.bind(undefined, source));

  if (repeated)
    issues.push(
      create(
        source,
        repeated,
        "framework/field-binding",
        "A field control cannot repeat field.",
        "Keep one field attribute on this control.",
      ),
    );
};

module.exports = {
  check,
  conflicts,
  read,
  readExpression,
  readProperty,
  repeats,
  typescript,
  unwrap,
};
