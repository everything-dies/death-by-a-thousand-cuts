import { Predicate, Schema } from "effect";
import type { Selector, SelectorComponent } from "lightningcss";
import { transform } from "lightningcss";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import type { Rule } from "postcss";
import postcss from "postcss";
import ts from "typescript";
import { createServer } from "vite";

import folders from "../shared/folders.cjs";

import type { Folder, Markup, Violation } from "./types.ts";

export type { Folder, Markup, Violation } from "./types.ts";

const { findLayer, listComponentFolders, listRenderSkins, listSkins } = folders;
const defaultRuntime = path.resolve(import.meta.dirname, "../runtime/index.ts");

// shortcut: Computed class values stay unknown, extend the JSX inventory when selectors depend on those values.
export const readText = (node: ts.Node | undefined): string => {
  if (!node) return "";

  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    return node.text;

  if (ts.isTemplateExpression(node))
    return [node.head.text, ...node.templateSpans.map(readSpan)].join(" ");

  return "";
};

export const readSpan = ({ literal }: ts.TemplateSpan) => literal.text;

export const readAttribute = (
  attribute: ts.JsxAttributeLike,
): [string, string][] => {
  if (!ts.isJsxAttribute(attribute)) return [];

  const value = attribute.initializer;
  const literal = value && ts.isJsxExpression(value) ? value.expression : value;

  return literal && readText(literal)
    ? [
        [
          attribute.name.getText().replace("className", "class").toLowerCase(),
          readText(literal),
        ],
      ]
    : [];
};

export const visitMarkup = (markup: Markup[], node: ts.Node): void => {
  if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))
    markup.push({
      attributes: Object.fromEntries(
        node.attributes.properties.flatMap(readAttribute),
      ),
      tag: node.tagName.getText(),
    });

  ts.forEachChild(node, visitMarkup.bind(undefined, markup));
};

export const visitReturns = (markup: Markup[], node: ts.Node): void => {
  if (ts.isReturnStatement(node) && node.expression) {
    visitMarkup(markup, node.expression);

    return;
  }

  if (ts.isFunctionLike(node)) return;

  ts.forEachChild(node, visitReturns.bind(undefined, markup));
};

export const visitRender = (
  source: ts.SourceFile,
  markup: Markup[],
  expression: ts.Expression,
): void => {
  if (
    ts.isParenthesizedExpression(expression) ||
    ts.isAsExpression(expression) ||
    ts.isSatisfiesExpression(expression)
  ) {
    visitRender(source, markup, expression.expression);

    return;
  }

  if (ts.isIdentifier(expression)) {
    for (const statement of source.statements) {
      if (!ts.isVariableStatement(statement)) continue;

      for (const declaration of statement.declarationList.declarations)
        if (
          ts.isIdentifier(declaration.name) &&
          declaration.name.text === expression.text &&
          declaration.initializer
        )
          visitRender(source, markup, declaration.initializer);
    }

    return;
  }

  if (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression)) {
    if (ts.isBlock(expression.body)) visitReturns(markup, expression.body);
    else visitMarkup(markup, expression.body);

    return;
  }

  visitMarkup(markup, expression);
};

export const readMarkup = (file: string): Markup[] => {
  const markup: Markup[] = [];

  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );

  for (const statement of source.statements)
    if (ts.isExportAssignment(statement))
      visitRender(source, markup, statement.expression);

  return markup;
};

export const readType = (component: SelectorComponent) => component.type;

export const hasSelectorIdentity = (selector: Selector): boolean =>
  selector
    .slice(selector.map(readType).lastIndexOf("combinator") + 1)
    .some(hasIdentity);

export const hasIdentity = (component: SelectorComponent): boolean =>
  ["attribute", "class", "id", "type"].includes(component.type) ||
  (component.type === "pseudo-class" &&
    (component.kind === "is" ||
      component.kind === "where" ||
      component.kind === "not") &&
    component.selectors.some(hasSelectorIdentity));

export const collectSubject = (
  subjects: Selector[],
  selector: Selector,
): void => {
  const subject = selector.slice(
    selector.map(readType).lastIndexOf("combinator") + 1,
  );

  if (subject.some(hasIdentity)) subjects.push(subject);
};

export const readSubjects = (selector: string) => {
  const subjects: Selector[] = [];
  transform({
    code: Buffer.from(`& { ${selector} { --ownership: 0; } }`),
    filename: "ownership.css",
    visitor: { Selector: collectSubject.bind(undefined, subjects) },
  });

  return subjects;
};

export const matchesPart = (
  markup: Markup,
  component: SelectorComponent,
): boolean => {
  if (component.type === "type") return markup.tag === component.name;

  if (component.type === "class")
    return (markup.attributes.class ?? "")
      .split(/\s+/)
      .includes(component.name);

  if (component.type === "id") return markup.attributes.id === component.name;

  if (component.type === "attribute") {
    const value = markup.attributes[component.name.toLowerCase()];

    if (value === undefined) return false;

    if (!component.operation) return true;

    const expected = component.operation.value;

    switch (component.operation.operator) {
      case "dash-match":
        return value === expected || value.startsWith(`${expected}-`);
      case "equal":
        return value === expected;
      case "includes":
        return value.split(/\s+/).includes(expected);
      case "prefix":
        return value.startsWith(expected);
      case "substring":
        return value.includes(expected);
      case "suffix":
        return value.endsWith(expected);
    }
  }

  if (
    component.type === "pseudo-class" &&
    (component.kind === "is" ||
      component.kind === "where" ||
      component.kind === "not")
  ) {
    const found = component.selectors.some(
      matchesSelector.bind(undefined, markup),
    );

    return component.kind === "not" ? !found : found;
  }

  return true;
};

export const matchesSelector = (markup: Markup, selector: Selector) =>
  matches(
    selector.slice(selector.map(readType).lastIndexOf("combinator") + 1),
    markup,
  );

export const matches = (subject: Selector, markup: Markup) =>
  subject.every(matchesPart.bind(undefined, markup));

export const owns = (subject: Selector, { markup }: Folder) =>
  markup.some(matches.bind(undefined, subject));

export const isDescendant = (folder: string, candidate: Folder) =>
  candidate.folder.startsWith(`${folder}${path.sep}`);

export const describeRule = (rule: Rule): string =>
  rule.parent?.type === "rule"
    ? `${describeRule(rule.parent)} { ${rule.selector} }`
    : rule.selector;

export const inspectRule = (
  folders: Folder[],
  owner: Folder,
  file: string,
  violations: Violation[],
  rule: Rule,
): void => {
  if (rule.parent?.type === "atrule" && rule.parent.name.endsWith("keyframes"))
    return;

  for (const selector of rule.selectors)
    for (const subject of readSubjects(selector)) {
      if (owns(subject, owner)) continue;

      if (
        describeRule(rule).includes('[aria-busy="true"]') &&
        owner.fallback.some(matches.bind(undefined, subject))
      )
        continue;

      for (const descendant of folders
        .filter(isDescendant.bind(undefined, owner.folder))
        .filter(owns.bind(undefined, subject)))
        violations.push({
          descendant: descendant.folder,
          file,
          folder: owner.folder,
          rule: describeRule(rule),
        });
    }
};

export const readView = (folder: string, layer: string) => {
  const file = findLayer(folder, layer);

  return file ? readMarkup(file) : [];
};

export const readSkinMarkup = ({ file }: { file: null | string }) =>
  file ? readMarkup(file) : [];

export const readFolder = (folder: string): Folder => ({
  fallback: ["placeholder", "error"].flatMap(readView.bind(undefined, folder)),
  folder,
  markup: [
    ...readView(folder, "render"),
    ...listRenderSkins(folder).flatMap(readSkinMarkup),
  ],
});

export const readSkin = ({ file }: { file: null | string }) =>
  file ? [file] : [];

export const isStyle = (value: unknown): value is () => string =>
  Predicate.isFunction(value);

export const parseStyle = Schema.decodeUnknownSync(Schema.declare(isStyle));

export const parseCss = Schema.decodeUnknownSync(Schema.String);

export const inspect = async (
  root: string,
  runtime = defaultRuntime,
): Promise<Violation[]> => {
  const folders = listComponentFolders(root).map(readFolder);
  const violations: Violation[] = [];

  const server = await createServer({
    configFile: false,
    optimizeDeps: { include: [], noDiscovery: true },
    resolve: {
      alias: {
        "@": path.resolve(root),
        framework: runtime,
      },
    },
    server: { hmr: false, middlewareMode: true, watch: null, ws: false },
  });

  try {
    for (const owner of folders) {
      const style = findLayer(owner.folder, "style");

      const files = [
        ...(style ? [style] : []),
        ...listSkins(owner.folder).flatMap(readSkin),
      ];

      for (const file of files) {
        const module = await server.ssrLoadModule(file);
        const rules = parseCss(parseStyle(module.default)());

        postcss
          .parse(rules, { from: file })
          .walkRules(
            inspectRule.bind(undefined, folders, owner, file, violations),
          );
      }
    }
  } finally {
    await server.close();
  }

  return violations;
};

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      root: { default: "src", type: "string" },
      runtime: { default: defaultRuntime, type: "string" },
    },
  });
  const violations = await inspect(
    path.resolve(values.root),
    path.resolve(values.runtime),
  );

  for (const { descendant, file, folder, rule } of violations)
    process.stderr.write(
      `${path.relative(process.cwd(), folder)}: ${path.relative(folder, file)}: ${rule} -> ${path.relative(process.cwd(), descendant)}\n`,
    );

  if (violations.length) process.exitCode = 1;
}
