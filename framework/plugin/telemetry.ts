import MagicString from "magic-string";
import path from "node:path";
import ts from "typescript";

import callable from "#framework/shared/callable-export.cjs";

import { reserve, topLevelNames } from "./exports.ts";
import {
  branchesOf,
  callOf,
  hookLocalOf,
  importOf,
  localOf,
  servicesNamed,
  treeOf,
} from "./services.ts";
import type { Service } from "./types.ts";

export const enhance = (
  code: string,
  file: string,
  folder: string,
  runtime: string,
  services: readonly Service[],
) => {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const defaults = source.statements.some(callable.isDefault);
  const roles = source.statements.flatMap(readRoles.bind(undefined, ts));
  const describe = roles.find(namedRole.bind(undefined, "describe"));
  const listen = roles.find(namedRole.bind(undefined, "listen"));

  if (defaults)
    throw new Error(
      `${file}: telemetry.ts uses named exports (describe, match, listen), not a default export`,
    );

  if (
    (!describe && !listen) ||
    [describe, listen].some(invalidRole.bind(undefined, ts))
  )
    throw new Error(
      `${file}: telemetry.ts requires a callable describe or listen export`,
    );

  const edits = new MagicString(code);

  if (describe)
    edits.append('\nexport { describe as "framework:telemetry-describe" };\n');

  if (!listen)
    return {
      code: edits.toString(),
      map: edits.generateMap({ hires: true, source: file }),
    };

  const named = servicesNamed(code, file, services, { name: "listen" });

  const names = [
    ...topLevelNames(code, file),
    ...named.map(localOf),
    ...named.map(hookLocalOf),
  ];

  const listener = reserve(names, "FrameworkTelemetryListener");
  const memoized = reserve(names, "MemoTelemetryListener");
  const memo = reserve(names, "memoTelemetry");
  const useMemo = reserve(names, "useTelemetryMemo");
  const useListener = reserve(names, "useFrameworkTelemetryListener");
  const serviceValues = reserve(names, "frameworkTelemetryServices");
  const handler = reserve(names, "frameworkTelemetryHandler");

  const lines = [
    `import { memo as ${memo}, useMemo as ${useMemo} } from "react";`,
    `import { useTelemetryListener as ${useListener} } from ${JSON.stringify(path.join(path.dirname(runtime), "telemetry-scope.tsx"))};`,
    ...named.map(importOf.bind(undefined, services, file)),
    `export function ${listener}() {`,
    ...named.map(callOf),
    ...branchesOf(named),
    `  const ${serviceValues} = ${useMemo}(() => (${treeOf(named)}), [${named.map(localOf).join(", ")}]);`,
    `  const ${handler} = ${useMemo}(() => listen({ services: ${serviceValues} }), [${serviceValues}]);`,
    `  ${useListener}(${JSON.stringify(folder)}, ${handler}${roles.some(namedRole.bind(undefined, "match")) ? ", match" : ""});`,
    "  return null;",
    "}",
    `const ${memoized} = ${memo}(${listener});`,
    `export { ${memoized} as "framework:telemetry-listener" };`,
  ];

  edits.append(`\n${lines.join("\n")}\n`);

  return {
    code: edits.toString(),
    map: edits.generateMap({ hires: true, source: file }),
  };
};

export const readRoles = (compiler: typeof ts, statement: ts.Statement) =>
  compiler.isVariableStatement(statement) &&
  statement.modifiers?.some(exportModifier)
    ? [...statement.declarationList.declarations]
    : [];

export const exportModifier = (modifier: ts.ModifierLike) =>
  modifier.kind === ts.SyntaxKind.ExportKeyword;

export const namedRole = (name: string, declaration: ts.VariableDeclaration) =>
  declaration.name.getText() === name;

export const invalidRole = (
  compiler: typeof ts,
  declaration: ts.VariableDeclaration | undefined,
) =>
  Boolean(
    declaration &&
    (!declaration.initializer ||
      !compiler.isArrowFunction(declaration.initializer)),
  );
