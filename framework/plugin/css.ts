import { Features, transform } from "lightningcss";
import type MagicString from "magic-string";
import type { ESTree } from "vite";
import { Visitor } from "vite";

export const KEYFRAMES = /@keyframes\s+[^{]+\{(?:[^{}]|\{[^{}]*\})*\}/gu;
export const ROOT = ".__fw_root__";

export const EXCLUDED =
  Features.Nesting |
  Features.Colors |
  Features.MediaQueries |
  Features.Selectors |
  Features.LogicalProperties |
  Features.VendorPrefixes;

export const tokenFor = (
  quasis: readonly string[],
  globalScope: boolean,
  index: number,
): string => {
  const before = (quasis[index] ?? "").trimEnd();
  const after = (quasis[index + 1] ?? "").trimStart();
  const prefix = globalScope ? "" : "&";

  if (
    (before === "" ||
      before.endsWith("}") ||
      before.endsWith(";") ||
      before.endsWith("{")) &&
    (after === "" || /^[&.@:>[\]*a-zA-Z}]/u.test(after))
  )
    return `${prefix}.__fw_h_${index}__{--fw-h:${index}}`;

  if (/^[&.@:>[\]*a-zA-Z]/u.test(after) || after.startsWith("{"))
    return `${prefix}.__fw_h_${index}__`;

  return `var(--fw-h-${index})`;
};

export const collect = (keyframes: string[], match: string): string => {
  keyframes.push(match);

  return "";
};

export const runLightning = (css: string, filename: string) =>
  transform({
    code: Buffer.from(css),
    errorRecovery: false,
    exclude: EXCLUDED,
    filename,
    minify: true,
  }).code.toString();

export const unwrap = (output: string) =>
  output.startsWith(`${ROOT}{`) && output.endsWith("}")
    ? output.slice(ROOT.length + 1, -1)
    : null;

export const minifySource = (
  source: string,
  filename: string,
  globalScope: boolean,
): null | string => {
  try {
    if (globalScope) return runLightning(source, filename);

    const keyframes: string[] = [];

    const body = source.replaceAll(
      KEYFRAMES,
      collect.bind(undefined, keyframes),
    );

    const minifiedBody = body.trim()
      ? unwrap(runLightning(`${ROOT}{${body}}`, filename))
      : "";

    if (minifiedBody === null) return null;

    const minifiedKeyframes = keyframes.length
      ? runLightning(keyframes.join(""), filename)
      : "";

    return `${minifiedBody}${minifiedKeyframes}`;
  } catch {
    return null;
  }
};

export const buildToken = (
  quasis: readonly string[],
  globalScope: boolean,
  _value: undefined,
  index: number,
) => tokenFor(quasis, globalScope, index);

export const reduceToken = (
  parts: string[],
  rest: null | string,
  token: string,
) => {
  if (rest === null) return null;

  const first = rest.indexOf(token);

  if (first < 0 || rest.indexOf(token, first + token.length) >= 0) return null;

  parts.push(rest.slice(0, first));

  return rest.slice(first + token.length);
};

export const splitTokens = (
  minified: string,
  tokens: readonly string[],
): null | string[] => {
  const parts: string[] = [];

  const tail = tokens.reduce<null | string>(
    reduceToken.bind(undefined, parts),
    minified,
  );

  if (tail === null) return null;

  parts.push(tail);

  return parts;
};

export const readRaw = (quasi: ESTree.TemplateElement) => quasi.value.raw;

export const escapeRaw = (value: string) =>
  value.replaceAll("`", "\\`").replaceAll("${", "\\${");

export const joinWithTokens = (
  tokens: readonly string[],
  quasi: string,
  index: number,
) => (index < tokens.length ? `${quasi}${tokens[index]}` : quasi);

export const minifyTemplate = (
  quasis: readonly string[],
  filename: string,
  globalScope: boolean,
): null | string[] => {
  const tokens = Array.from(
    { length: Math.max(0, quasis.length - 1) },
    buildToken.bind(undefined, quasis, globalScope),
  );

  const combined = quasis.map(joinWithTokens.bind(undefined, tokens)).join("");

  const minified = minifySource(combined, filename, globalScope);

  if (minified === null) return null;

  return splitTokens(minified, tokens);
};

export const isGlobalScope = (program: ESTree.Program) =>
  program.body.some(declaresGlobalScope);

export const declaresGlobalScope = (node: ESTree.Program["body"][number]) =>
  node.type === "ExportNamedDeclaration" &&
  node.declaration?.type === "VariableDeclaration" &&
  node.declaration.declarations.some(assignsGlobalScope);

export const assignsGlobalScope = (declaration: ESTree.VariableDeclarator) =>
  declaration.id.type === "Identifier" &&
  declaration.id.name === "scope" &&
  declaration.init?.type === "Literal" &&
  declaration.init.value === "global";

export const renderPart = (
  original: string,
  expressions: readonly ESTree.Expression[],
  part: string,
  index: number,
) => {
  const expression = expressions[index];

  return expression
    ? `${escapeRaw(part)}\${${original.slice(expression.start, expression.end)}}`
    : escapeRaw(part);
};

export const rewriteTemplate = (
  edits: MagicString,
  filename: string,
  globalScope: boolean,
  node: ESTree.TaggedTemplateExpression,
) => {
  if (node.tag.type !== "Identifier" || node.tag.name !== "css") return;

  const { expressions, quasis } = node.quasi;
  const minified = minifyTemplate(quasis.map(readRaw), filename, globalScope);

  if (!minified || minified.length !== quasis.length) return;

  const rendered = `\`${minified
    .map(renderPart.bind(undefined, edits.original, expressions))
    .join("")}\``;

  if (rendered !== edits.original.slice(node.quasi.start, node.quasi.end))
    edits.overwrite(node.quasi.start, node.quasi.end, rendered);
};

/** Minifies `css` tagged templates with Vite's Lightning CSS during production builds. */
export const minifyCssTemplates = (
  edits: MagicString,
  program: ESTree.Program,
  filename: string,
) => {
  const globalScope = isGlobalScope(program);

  new Visitor({
    TaggedTemplateExpression: rewriteTemplate.bind(
      undefined,
      edits,
      filename,
      globalScope,
    ),
  }).visit(program);
};
