const CATALOG = /(?:^|\/)i18n(?:$|[./?#])/;

const nameOf = (node, computed = true) => {
  if (node?.type === "Literal" && !node.regex) return String(node.value);

  if (!computed && node?.type === "Identifier") return node.name;

  if (node?.type === "TemplateLiteral" && !node.expressions.length)
    return node.quasis[0].value.cooked;

  return null;
};

// The session's settings have a slice named i18n: the locale, not messages. A props layer may read
// it as `session: { settings: { i18n } }` or `session.settings.i18n`.
const keyOf = (node) =>
  node?.type === "Property" ? nameOf(node.key, node.computed) : null;

const isSessionSettings = (pattern) => {
  const settings = pattern?.parent;
  const session = settings?.parent?.parent;

  return keyOf(settings) === "settings" && keyOf(session) === "session";
};

const isSessionSettingsMember = (object) =>
  object?.type === "MemberExpression" &&
  nameOf(object.property, object.computed) === "settings" &&
  object.object?.type === "MemberExpression" &&
  nameOf(object.object.property, object.object.computed) === "session";

export default {
  create(context) {
    const report = (node) =>
      context.report({ messageId: "renderMessages", node });

    const checkKey = (node, computed) => {
      if (nameOf(node, computed) === "i18n") report(node);
    };

    const checkCatalog = (source) => {
      if (CATALOG.test(nameOf(source) ?? "")) report(source);
    };

    const checkSource = ({ exportKind, importKind, source }) => {
      if (exportKind !== "type" && importKind !== "type") checkCatalog(source);
    };

    return {
      "CallExpression[callee.name='require']": ({ arguments: [source] }) =>
        checkCatalog(source),
      ExportAllDeclaration: checkSource,
      ExportNamedDeclaration: checkSource,
      ImportDeclaration: checkSource,
      ImportExpression: checkSource,
      MemberExpression: ({ computed, object, property }) => {
        if (!isSessionSettingsMember(object)) checkKey(property, computed);
      },
      Property: ({ computed, key, parent }) => {
        if (!isSessionSettings(parent)) checkKey(key, computed);
      },
    };
  },
  meta: {
    messages: {
      renderMessages:
        "Read i18n in the render layer. Pass message values directly where they are used.",
    },
    schema: [],
    type: "problem",
  },
};
