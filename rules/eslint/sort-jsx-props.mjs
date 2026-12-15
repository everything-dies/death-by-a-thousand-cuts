const canReorder = (expression) => {
  switch (expression.type) {
    case "ArrayExpression":
      return expression.elements.every(
        (item) => item === null || canReorder(item),
      );
    case "ArrowFunctionExpression":
    case "FunctionExpression":
    case "Identifier":
    case "Literal":
      return true;
    case "ObjectExpression":
      return expression.properties.every(
        (property) =>
          property.type === "Property" &&
          !property.computed &&
          canReorder(property.value),
      );
    case "TSAsExpression":
    case "TSNonNullExpression":
    case "TSSatisfiesExpression":
      return canReorder(expression.expression);
    case "UnaryExpression":
      return (
        (expression.operator === "+" || expression.operator === "-") &&
        expression.argument.type === "Literal" &&
        Number.isFinite(expression.argument.value)
      );
    default:
      return false;
  }
};

const canSortAttribute = (attribute) => {
  if (attribute.type !== "JSXAttribute") return false;

  const { value } = attribute;

  return (
    value === null ||
    value.type === "Literal" ||
    (value.type === "JSXExpressionContainer" && canReorder(value.expression))
  );
};

const isMatchingBinding = ({ name, value }) =>
  name.type === "JSXIdentifier" &&
  value?.type === "JSXExpressionContainer" &&
  value.expression.type === "Identifier" &&
  name.name === value.expression.name;

const orderOf = (attribute) => {
  if (isMatchingBinding(attribute)) return 0;

  return attribute.value === null ? 2 : 1;
};

export default {
  create(context) {
    const { sourceCode } = context;

    const sort = (attributes) => {
      if (attributes.length < 2) return;

      const props = attributes.map((attribute) => ({
        attribute,
        name: sourceCode.getText(attribute.name),
        order: orderOf(attribute),
      }));

      if (new Set(props.map(({ name }) => name)).size !== props.length) return;

      const ordered = props.toSorted(
        (left, right) =>
          left.order - right.order ||
          left.name.localeCompare(right.name, "en-US", {
            sensitivity: "accent",
          }),
      );

      const first = props.find((prop, index) => prop !== ordered[index]);

      if (!first) return;

      context.report({
        fix: (fixer) =>
          props.flatMap((prop, index) =>
            prop === ordered[index]
              ? []
              : [
                  fixer.replaceText(
                    prop.attribute,
                    sourceCode.getText(ordered[index].attribute),
                  ),
                ],
          ),
        messageId: "order",
        node: first.attribute,
      });
    };

    return {
      JSXOpeningElement(node) {
        const { attributes, name } = node;

        if (
          attributes.some((attribute, index) =>
            sourceCode.commentsExistBetween(
              attributes[index - 1] ?? name,
              attribute,
            ),
          ) ||
          sourceCode.commentsExistBetween(
            attributes.at(-1) ?? name,
            sourceCode.getLastToken(node),
          )
        )
          return;

        let group = [];

        for (const attribute of attributes) {
          // Preserve override order across spreads and evaluation order across expressions with effects.
          if (!canSortAttribute(attribute)) {
            sort(group);
            group = [];
          } else {
            group.push(attribute);
          }
        }

        sort(group);
      },
    };
  },
  meta: {
    fixable: "code",
    messages: {
      order:
        "Sort JSX props alphabetically within matching bindings, other valued props, and bare flags, in that order.",
    },
    schema: [],
    type: "layout",
  },
};
