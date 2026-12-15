const member = (node, name) =>
  node?.type === "MemberExpression" &&
  (node.computed ? node.property.value : node.property.name) === name;

function sameReference(left, right) {
  if (left.type !== right.type) return false;

  if (left.type === "Identifier") return left.name === right.name;

  if (left.type === "ThisExpression") return true;

  if (left.type !== "MemberExpression" || left.computed !== right.computed)
    return false;

  const sameProperty = left.computed
    ? left.property.type === "Literal" &&
      right.property.type === "Literal" &&
      left.property.value === right.property.value
    : left.property.name === right.property.name;

  return sameProperty && sameReference(left.object, right.object);
}

const lengthOf = (node, array) =>
  member(node, "length") && sameReference(node.object, array);

const negation = (node) =>
  node.type === "UnaryExpression" && node.operator === "!";

function ensuresLength(test, array, sourceCode, ternary = false) {
  if (ternary && lengthOf(test, array)) return true;

  if (negation(test) && negation(test.argument))
    return lengthOf(test.argument.argument, array);

  if (
    test.type === "CallExpression" &&
    test.callee.type === "Identifier" &&
    test.callee.name === "Boolean" &&
    sourceCode.isGlobalReference(test.callee)
  )
    return lengthOf(test.arguments[0], array);

  if (test.type !== "BinaryExpression") return false;

  return (
    (lengthOf(test.left, array) &&
      ((test.right.value === 0 && ["!=", "!==", ">"].includes(test.operator)) ||
        (test.right.value === 1 && test.operator === ">="))) ||
    (lengthOf(test.right, array) &&
      ((test.left.value === 0 && test.operator === "<") ||
        (test.left.value === 1 && test.operator === "<=")))
  );
}

function containingTag(node) {
  for (let child = node; child.parent; child = child.parent) {
    const parent = child.parent;

    switch (parent.type) {
      case "ArrayExpression":
      case "ChainExpression":
      case "JSXExpressionContainer":
      case "JSXFragment":
      case "TSAsExpression":
      case "TSNonNullExpression":
      case "TSSatisfiesExpression":
        break;
      case "ConditionalExpression":
        if (parent.test === child) return;
        break;
      case "JSXElement":
        return parent;
      case "LogicalExpression":
        if (parent.operator === "&&" && parent.left === child) return;
        break;
      default:
        return;
    }
  }
}

function isGuarded(tag, array, sourceCode) {
  // shortcut: follows enclosing JSX conditions, extend if statement-level guards become a convention.
  for (let child = tag; child.parent; child = child.parent) {
    const parent = child.parent;

    if (
      [
        "ArrowFunctionExpression",
        "FunctionDeclaration",
        "FunctionExpression",
      ].includes(parent.type)
    )
      return false;

    if (
      parent.type === "LogicalExpression" &&
      parent.operator === "&&" &&
      parent.right === child &&
      ensuresLength(parent.left, array, sourceCode)
    )
      return true;

    if (
      parent.type === "ConditionalExpression" &&
      ((parent.consequent === child &&
        ensuresLength(parent.test, array, sourceCode, true)) ||
        (parent.alternate === child &&
          negation(parent.test) &&
          lengthOf(parent.test.argument, array)))
    )
      return true;
  }

  return false;
}

export default {
  create(context) {
    return {
      CallExpression(node) {
        if (!member(node.callee, "map")) return;
        const tag = containingTag(node);

        if (!tag) return;

        const array = node.callee.object;

        if (
          array.type === "ArrayExpression" &&
          array.elements.some(
            (element) => element && element.type !== "SpreadElement",
          )
        )
          return;

        if (!isGuarded(tag, array, context.sourceCode))
          context.report({ messageId: "missingGuard", node });
      },
    };
  },
  meta: {
    messages: {
      missingGuard:
        "Check the mapped array's length outside the JSX tag, for example: {!!items.length && <ul>{items.map(...)}</ul>}.",
    },
    schema: [],
    type: "problem",
  },
};
