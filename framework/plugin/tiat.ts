import { parseSync, traverse, types as t } from "@babel/core";
import MagicString from "magic-string";
import { createHash } from "node:crypto";

export type TiatMarkers = {
  code: string;
  targets: Record<string, { folder: string; kind: "field" | "action"; form?: string; field?: string; handler?: string }>;
  lists: Record<string, { folder: string; hasEmpty: boolean }>;
};

/** Adds recorder coordinates without introducing runtime expressions. */
export function stampTiatMarkers(
  code: string,
  { folder, handlers, forms }: { folder: string; handlers: readonly string[]; forms: readonly string[] },
): TiatMarkers {
  const ast = parseSync(code, { filename: "render.tsx", parserOpts: { plugins: ["typescript", "jsx"] }, configFile: false, babelrc: false });
  if (!ast) throw new Error("Unable to parse render.tsx");
  const edits = new MagicString(code);
  const targets: TiatMarkers["targets"] = {};
  const lists: TiatMarkers["lists"] = {};
  const slots = new Map<string, number>();
  const expression = (node: t.Node | null | undefined): string | undefined => {
    if (t.isIdentifier(node)) return node.name;
    if (t.isMemberExpression(node) && !node.computed && t.isIdentifier(node.property)) {
      const object = expression(node.object);
      return object ? `${object}.${node.property.name}` : undefined;
    }
    return undefined;
  };
  const add = (node: t.JSXElement, name: string, value: string) => {
    const opening = node.openingElement;
    if (!t.isJSXIdentifier(opening.name) || !/^[a-z]/.test(opening.name.name) || opening.attributes.some(a => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name }))) return false;
    edits.appendLeft(opening.name.end!, ` ${name}=${JSON.stringify(value)}`);
    return true;
  };
  const root = (node: t.Node | null | undefined): t.JSXElement | undefined => {
    if (t.isJSXElement(node)) return node;
    if (t.isParenthesizedExpression(node)) return root(node.expression);
    return undefined;
  };
  const emptyList = (node: t.Node): string | undefined => {
    let length: t.Node | undefined;
    if (t.isUnaryExpression(node, { operator: "!" })) length = node.argument;
    if (t.isBinaryExpression(node, { operator: "===" }) && t.isNumericLiteral(node.right, { value: 0 })) length = node.left;
    if (!t.isMemberExpression(length) || length.computed || !t.isIdentifier(length.property, { name: "length" })) return undefined;
    return expression(length.object);
  };
  const list = (name: string, node: t.JSXElement | undefined, empty: boolean) => {
    const id = `${folder}:${name}`;
    if (!node || !add(node, empty ? "data-tiat-empty" : "data-tiat-item", id)) return;
    lists[id] = { folder, hasEmpty: empty || lists[id]?.hasEmpty === true };
  };
  traverse(ast, {
    CallExpression(p) {
      const { callee, arguments: args } = p.node;
      if (!t.isMemberExpression(callee) || callee.computed || !t.isIdentifier(callee.property, { name: "map" })) return;
      const name = expression(callee.object);
      const callback = args[0];
      if (!name || !(t.isArrowFunctionExpression(callback) || t.isFunctionExpression(callback))) return;
      if (t.isBlockStatement(callback.body)) {
        for (const statement of callback.body.body) if (t.isReturnStatement(statement)) list(name, root(statement.argument), false);
      } else list(name, root(callback.body), false);
    },
    ConditionalExpression(p) { const name = emptyList(p.node.test); if (name) list(name, root(p.node.consequent), true); },
    LogicalExpression(p) { if (p.node.operator === "&&") { const name = emptyList(p.node.left); if (name) list(name, root(p.node.right), true); } },
    JSXElement(p) {
      for (const attribute of p.node.openingElement.attributes) {
        if (!t.isJSXAttribute(attribute) || !t.isJSXIdentifier(attribute.name) || !t.isJSXExpressionContainer(attribute.value)) continue;
        const name = expression(attribute.value.expression);
        if (!name) continue;
        const binding = /^(bind|field)$/.test(attribute.name.name) && forms.includes(name.split(".")[0] ?? "") && name.includes(".");
        const handler = /^(onClick|onSubmit|onChange)$/.test(attribute.name.name) && handlers.includes(name);
        if (!binding && !handler) continue;
        const base = `${folder}:${name}`;
        const count = (slots.get(base) ?? 0) + 1;
        const id = count === 1 ? base : `${base}:${count}`;
        if (add(p.node, "data-flow-id", id)) { slots.set(base, count); targets[id] = binding ? { folder, kind: "field", form: name.split(".")[0], field: name.slice(name.indexOf(".") + 1) } : { folder, kind: "action", handler: name }; }
        break;
      }
    },
  });
  return { code: edits.toString(), targets, lists };
}

export function buildTiatManifest(buildId: string, app: string | undefined, routePatterns: Readonly<Record<string, string>>, markers: Iterable<TiatMarkers>) {
  const all = [...markers];
  const targets = Object.fromEntries(all.flatMap(value => Object.entries(value.targets)).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([id, value]) => [id, { ...value, fingerprint: createHash("sha256").update(id).digest("hex") }]));
  const lists = Object.fromEntries(all.flatMap(value => Object.entries(value.lists)).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  const routes = Object.fromEntries(Object.entries(routePatterns).map(([folder, pattern]) => [pattern, { folder }]));
  return { schema: "tiat-manifest@1", buildId, app: app || "app", routes, targets, lists };
}
