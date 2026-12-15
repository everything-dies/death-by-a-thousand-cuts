import { readOperationNames } from "../../framework/plugin/services.ts";

export const checkDeclaration = (context, names, declaration) => {
  if (
    declaration.type !== "VariableDeclarator" ||
    declaration.id.type !== "Identifier" ||
    !names.includes(declaration.id.name)
  )
    context.report({ messageId: "operationOnly", node: declaration });
};

export const checkExport = (context, names, statement) => {
  const declaration = statement.declaration;

  if (
    statement.type === "ExportNamedDeclaration" &&
    declaration?.type === "VariableDeclaration" &&
    declaration.kind === "const" &&
    !declaration.declare
  ) {
    declaration.declarations.forEach(
      checkDeclaration.bind(undefined, context, names),
    );

    return;
  }

  if (
    statement.type === "ExportDefaultDeclaration" &&
    names.includes("default")
  )
    return;

  context.report({ messageId: "operationOnly", node: statement });
};

export const create = (context) => {
  const names = readOperationNames(context.sourceCode.text, context.filename);
  const check = checkExport.bind(undefined, context, names);

  return {
    ExportAllDeclaration: check,
    ExportDefaultDeclaration: check,
    ExportNamedDeclaration: check,
    TSExportAssignment: check,
  };
};

export default {
  create,
  meta: {
    messages: {
      operationOnly:
        "A service file exports only operation factories: (...) => (...) => …. Move helpers to helpers/, constants to constants.ts, and types to types.ts.",
    },
    schema: [],
    type: "problem",
  },
};
