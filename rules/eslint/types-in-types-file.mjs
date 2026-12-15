import path from "node:path";

export const report = (context, node) =>
  context.report({ messageId: "typesFile", node });

export const create = (context) => {
  const filename = context.filename.replaceAll("\\", "/");

  if (path.basename(filename) === "types.ts" || filename.endsWith(".d.ts"))
    return {};

  const check = report.bind(undefined, context);

  return {
    TSEnumDeclaration: check,
    TSInterfaceDeclaration: check,
    TSTypeAliasDeclaration: check,
  };
};

export default {
  create,
  meta: {
    messages: {
      typesFile: "Declare this type in the owning folder's types.ts.",
    },
    schema: [],
    type: "problem",
  },
};
