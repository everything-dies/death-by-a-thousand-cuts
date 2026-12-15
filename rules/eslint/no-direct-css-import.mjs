const CSS = /^[^?#]*\.css(?:[?#]|$)/i;

export default {
  create(context) {
    const check = (source, glob = false) => {
      const literal =
        source?.type === "Literal" && !source.regex ? String(source.value) : "";

      const specifier =
        source?.type === "TemplateLiteral"
          ? source.quasis.map(({ value }) => value.cooked).join("*")
          : literal;

      if (CSS.test(specifier) && !(glob && specifier.startsWith("!")))
        context.report({ messageId: "directCss", node: source });
    };

    const checkSource = ({ source }) => check(source);

    return {
      "CallExpression[callee.name='require']": ({ arguments: [source] }) =>
        check(source),
      "CallExpression[callee.object.type='MetaProperty'][callee.object.meta.name='import'][callee.property.name='glob']":
        ({ arguments: [source] }) => {
          if (source?.type === "ArrayExpression")
            source.elements.forEach((pattern) => check(pattern, true));
          else check(source, true);
        },
      ExportAllDeclaration: checkSource,
      ExportNamedDeclaration: checkSource,
      ImportDeclaration: checkSource,
      ImportExpression: checkSource,
      TSExternalModuleReference: ({ expression }) => check(expression),
    };
  },
  meta: {
    messages: { directCss: "Declare CSS in a component's style layer." },
    schema: [],
    type: "problem",
  },
};
