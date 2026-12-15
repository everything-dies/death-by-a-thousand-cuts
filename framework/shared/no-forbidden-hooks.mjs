// The owner's rule: no effect or ref hook unless he approves one by name. A maintained library may
// use them inside; the app and the framework reach state through React, Redux or the framework.
// Reports a forbidden hook however it is reached from "react": imported by name, read from the
// namespace or default import, destructured from it, or required.
export const FORBIDDEN_HOOKS = new Set([
  "createRef",
  "useEffect",
  "useImperativeHandle",
  "useInsertionEffect",
  "useLayoutEffect",
  "useRef",
]);

/** The name a property or specifier stands for, written as an identifier or a string. */
export const nameOf = (node) =>
  node?.type === "Identifier" ? node.name : String(node?.value ?? "");

/** Whether an expression is `require("react")`. */
export const isReactRequire = (node) =>
  node?.type === "CallExpression" &&
  node.callee.type === "Identifier" &&
  node.callee.name === "require" &&
  node.arguments[0]?.value === "react";

/** @type {import("eslint").Rule.RuleModule} */
export default {
  create,
  meta: {
    messages: {
      forbiddenHook:
        "{{name}} needs the owner's approval: reach state through React, a maintained library or the framework.",
    },
    schema: [{ items: { type: "string" }, type: "array" }],
    type: "problem",
  },
};

export function create(context) {
  const namespaces = new Set();

  const report = reportHook.bind(undefined, context);
  const checkPattern = inspectPattern.bind(undefined, report);

  return {
    ExportNamedDeclaration: inspectExport.bind(undefined, report),
    ImportDeclaration: inspectImport.bind(undefined, report, namespaces),
    MemberExpression: inspectMember.bind(undefined, namespaces, report),
    VariableDeclarator: inspectVariable.bind(
      undefined,
      namespaces,
      checkPattern,
    ),
  };
}

export function inspectExport(report, node) {
  if (node.source?.value !== "react") return;

  for (const specifier of node.specifiers)
    report(specifier, nameOf(specifier.local));
}

export function inspectImport(report, namespaces, node) {
  if (node.source.value !== "react") return;

  for (const specifier of node.specifiers)
    if (specifier.type === "ImportSpecifier")
      report(specifier, nameOf(specifier.imported));
    else namespaces.add(specifier.local.name);
}

export function inspectMember(namespaces, report, node) {
  const isReact =
    (node.object.type === "Identifier" && namespaces.has(node.object.name)) ||
    isReactRequire(node.object);

  if (isReact) report(node, nameOf(node.property));
}

export function inspectVariable(namespaces, checkPattern, node) {
  if (
    isReactRequire(node.init) ||
    (node.init?.type === "Identifier" && namespaces.has(node.init.name))
  )
    checkPattern(node.id);
}

export function reportHook(context, node, name) {
  if (
    context.options[0]?.includes(
      node.local?.type === "Identifier" ? `${name}:${node.local.name}` : name,
    )
  )
    return;

  if (FORBIDDEN_HOOKS.has(name))
    context.report({ data: { name }, messageId: "forbiddenHook", node });
}

export function inspectPattern(report, pattern) {
  if (pattern?.type !== "ObjectPattern") return;

  for (const property of pattern.properties)
    if (property.type === "Property")
      report(property, property.computed ? "" : nameOf(property.key));
}
