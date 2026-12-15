const typeWrappers = new Set([
  "TSAsExpression",
  "TSInstantiationExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
]);

const moduleExports = (node) =>
  node.type === "MemberExpression" &&
  node.object.name === "module" &&
  (node.computed ? node.property.value : node.property.name) === "exports";

function commonJsExports(statement) {
  const assignment = statement.expression;

  if (
    assignment?.type !== "AssignmentExpression" ||
    assignment.operator !== "=" ||
    assignment.left.type !== "MemberExpression"
  )
    return [];

  const { object } = assignment.left;
  const direct = moduleExports(assignment.left);
  const member = object.name === "exports" || moduleExports(object);

  if (direct && assignment.right.type === "ObjectExpression")
    return assignment.right.properties
      .filter((entry) => entry.type === "Property")
      .map(({ value }) => value);

  return direct || member ? [assignment.right] : [];
}

export default {
  create({ languageOptions, report, sourceCode }) {
    const { scopeManager } = sourceCode;

    return {
      "Program:exit"(program) {
        const scope = scopeManager.acquire(program, true);
        const commonJs = languageOptions.sourceType === "commonjs";

        if (!scope || (scope.type !== "module" && !commonJs)) return;

        const exported = new Set();
        const exportedTypes = new Set();

        for (const statement of program.body) {
          if (commonJs)
            for (const value of commonJsExports(statement))
              if (value.type === "Identifier") exported.add(value.name);

          if (
            statement.type !== "ExportDefaultDeclaration" &&
            statement.type !== "TSExportAssignment" &&
            (statement.type !== "ExportNamedDeclaration" || statement.source)
          )
            continue;

          const names =
            statement.exportKind === "type" ? exportedTypes : exported;

          let declaration = statement.declaration ?? statement.expression;

          if (declaration) {
            while (typeWrappers.has(declaration.type))
              declaration = declaration.expression;

            if (declaration.type === "Identifier") names.add(declaration.name);

            for (const { name } of scopeManager.getDeclaredVariables(
              declaration,
            ))
              names.add(name);
          }

          for (const specifier of statement.specifiers ?? []) {
            const target =
              specifier.exportKind === "type" ? exportedTypes : names;

            target.add(specifier.local.name);
          }
        }

        for (const { defs, name } of scope.variables) {
          if (exported.has(name)) continue;

          const missing = defs.find(
            (definition) =>
              definition.type !== "ImportBinding" &&
              !(
                commonJs &&
                definition.node.init?.type === "CallExpression" &&
                definition.node.init.callee.name === "require"
              ) &&
              (!exportedTypes.has(name) ||
                (definition.isVariableDefinition && !definition.node.declare)),
          );

          if (missing)
            report({
              data: { name },
              messageId: "missingExport",
              node: missing.name,
            });
        }
      },
    };
  },
  meta: {
    messages: {
      missingExport:
        "Export '{{ name }}' or declare it in the scope that uses it.",
    },
    schema: [],
    type: "suggestion",
  },
};
