const { typescriptFor } = require("./folders.cjs");

/** @type {typeof import("typescript")} */
const typescript = typescriptFor(__dirname);

/** @param {import("typescript").SourceFile} source
 * @param {import("typescript").JsxOpeningElement | import("typescript").JsxSelfClosingElement} node
 * @param {import("typescript").JsxAttribute} marker
 * @param {import("./types.ts").CreateDiagnostic} create
 * @param {import("./types.ts").Diagnostic[]} issues
 */
const check = (source, node, marker, create, issues) => {
  if (!read(marker))
    issues.push(
      create(
        source,
        marker.name,
        "framework/field-binding",
        "field needs a binding identifier.",
        "Use field={binding}, where binding is a destructured form field.",
      ),
    );

  const repeated = node.attributes.properties.find(
    repeats.bind(undefined, marker),
  );

  if (repeated && typescript.isJsxAttribute(repeated))
    issues.push(
      create(
        source,
        repeated.name,
        "framework/field-binding",
        "A field control cannot repeat field.",
        "Keep one field attribute on this control.",
      ),
    );
};

/** @param {import("typescript").JsxAttribute} marker @param {import("typescript").JsxAttributeLike} attribute */
const repeats = (marker, attribute) =>
  attribute !== marker &&
  typescript.isJsxAttribute(attribute) &&
  attribute.name.getText() === "field";

/** @param {import("typescript").JsxAttribute} marker */
const read = (marker) => {
  const binding = marker.initializer;

  return binding &&
    typescript.isJsxExpression(binding) &&
    binding.expression &&
    typescript.isIdentifier(binding.expression)
    ? binding.expression
    : undefined;
};

module.exports = { check, read, repeats, typescript };
