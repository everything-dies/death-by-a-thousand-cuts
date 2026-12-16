// Wires automatic, zero-rerender loading placeholders onto <img> elements authored below `root`.
// Cached images paint immediately with no flash; uncached images display the active skin's calm
// interim sheen inside the image's own box until decoded, then reveal whole without React state.

import MagicString from "magic-string";
import path from "node:path";
import ts from "typescript";
import type { Plugin } from "vite";

import { DEFAULT_RUNTIME } from "./constants.ts";
import type { CoreOptions as Options } from "./types.ts";

export const CODE = /\.[cm]?[jt]sx?$/u;
export const IGNORED = /\.(?:test|spec|stories)\.[cm]?[jt]sx?$|\.d\.ts$/u;
export const TRACKER = "__fwTrackImage";

export const hasRefAttribute = (attribute: ts.JsxAttributeLike) =>
  ts.isJsxAttribute(attribute) &&
  ts.isIdentifier(attribute.name) &&
  attribute.name.text === "ref";

export const hasRefProperty = (property: ts.ObjectLiteralElementLike) =>
  ts.isPropertyAssignment(property) &&
  ((ts.isIdentifier(property.name) && property.name.text === "ref") ||
    (ts.isStringLiteral(property.name) && property.name.text === "ref"));

export const isCreateElementCall = (node: ts.CallExpression) =>
  (ts.isIdentifier(node.expression) &&
    node.expression.text === "createElement") ||
  (ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === "createElement");

export const isImageString = (argument: ts.Expression | undefined) =>
  Boolean(argument && ts.isStringLiteral(argument) && argument.text === "img");

export const transformImages = (
  root: string,
  runtime: string,
  code: string,
  id: string,
) => {
  const file = id.split("?")[0] ?? id;

  if (
    !file.startsWith(root + path.sep) ||
    !CODE.test(file) ||
    IGNORED.test(file)
  )
    return null;

  if (
    !code.includes("<img") &&
    !code.includes('"img"') &&
    !code.includes("'img'")
  )
    return null;

  const kind =
    file.endsWith(".tsx") || file.endsWith(".jsx")
      ? ts.ScriptKind.TSX
      : ts.ScriptKind.TS;

  const source = ts.createSourceFile(
    file,
    code,
    ts.ScriptTarget.Latest,
    true,
    kind,
  );

  const edits = new MagicString(code);
  let matched = false;

  const visit = (node: ts.Node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      ts.isIdentifier(node.tagName) &&
      node.tagName.text === "img" &&
      !node.attributes.properties.some(hasRefAttribute)
    ) {
      edits.appendRight(node.tagName.end, ` ref={${TRACKER}}`);
      matched = true;
    } else if (
      ts.isCallExpression(node) &&
      isCreateElementCall(node) &&
      isImageString(node.arguments[0]) &&
      node.arguments[1] &&
      ts.isObjectLiteralExpression(node.arguments[1]) &&
      !node.arguments[1].properties.some(hasRefProperty)
    ) {
      edits.appendRight(
        node.arguments[1].getStart(source) + 1,
        ` ref: ${TRACKER},`,
      );
      matched = true;
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  if (!matched) return null;

  const target = path.join(path.dirname(runtime), "image.ts");
  edits.prepend(
    `import { trackImage as ${TRACKER} } from ${JSON.stringify(target)};\n`,
  );

  return {
    code: edits.toString(),
    map: edits.generateMap({ hires: true, source: id }),
  };
};

export default ({
  root,
  runtime = DEFAULT_RUNTIME,
}: Options & { root: string }): Plugin => ({
  enforce: "pre",
  name: "framework:images",
  transform: transformImages.bind(
    undefined,
    path.resolve(root),
    path.resolve(runtime),
  ),
});
