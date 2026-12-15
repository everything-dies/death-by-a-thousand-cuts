export default {
  create(context) {
    const report = (node) => context.report({ messageId: "namedOnly", node });

    const check = (node) => {
      if ((node.exported?.name ?? node.exported?.value) === "default")
        report(node);
    };

    return {
      ExportAllDeclaration: check,
      ExportDefaultDeclaration: report,
      ExportSpecifier: check,
      TSExportAssignment: report,
    };
  },
  meta: {
    messages: { namedOnly: "Use named exports in this layer." },
    schema: [],
    type: "problem",
  },
};
