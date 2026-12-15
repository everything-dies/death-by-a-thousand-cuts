import MagicString from "magic-string";
import path from "node:path";

import diagnostics from "#framework/shared/diagnostics.cjs";

import { reserve, topLevelNames } from "./exports.ts";
import {
  branchesOf,
  callOf,
  defaultExportOf,
  hookLocalOf,
  importOf,
  localOf,
  servicesNamed,
  treeOf,
} from "./services.ts";
import type { Service } from "./types.ts";

/** Keep the activity listener pure and attach it for its component folder's mount lifetime. */
export const enhance = (
  code: string,
  file: string,
  folder: string,
  runtime: string,
  services: readonly Service[],
) => {
  const exported = diagnostics.requireCallable(
    code,
    file,
    "activity",
    defaultExportOf(code, file),
  );

  const named = servicesNamed(code, file, services);
  const declared = topLevelNames(code, file);
  const hasMatch = declared.includes("match");

  const serviceNames = new Set([
    ...named.map(localOf),
    ...named.map(hookLocalOf),
  ]);

  for (const name of declared)
    if (serviceNames.has(name))
      throw new Error(
        `${file}: ${name} is the framework's name in an activity file; give yours another name`,
      );

  const names = [...declared, ...serviceNames];
  const source = reserve(names, "sourceActivity");
  const listener = reserve(names, "FrameworkActivityListener");
  const memoized = reserve(names, "MemoActivityListener");
  const memo = reserve(names, "memoActivity");
  const useMemo = reserve(names, "useActivityMemo");
  const useListener = reserve(names, "useFrameworkActivityListener");
  const servicesValue = reserve(names, "frameworkActivityServices");
  const handler = reserve(names, "frameworkActivityHandler");

  const lines = [
    `export default ${source};`,
    `import { memo as ${memo}, useMemo as ${useMemo} } from "react";`,
    `import { useActivityListener as ${useListener} } from ${JSON.stringify(path.join(path.dirname(runtime), "activity-listener.ts"))};`,
    ...named.map(importOf.bind(undefined, services, file)),
    `export function ${listener}() {`,
    ...named.map(callOf),
    ...branchesOf(named),
    `  const ${servicesValue} = ${useMemo}(() => (${treeOf(named)}), [${named.map(localOf).join(", ")}]);`,
    `  const ${handler} = ${useMemo}(() => ${source}({ services: ${servicesValue} }), [${servicesValue}]);`,
    `  ${useListener}(${JSON.stringify(folder)}, ${handler}${hasMatch ? ", match" : ""});`,
    "  return null;",
    "}",
    `const ${memoized} = ${memo}(${listener});`,
    `export { ${memoized} as "framework:activity" };`,
  ];

  const edits = new MagicString(code);
  edits.overwrite(
    exported.start,
    exported.declaration.start,
    `const ${source} = `,
  );
  edits.appendLeft(exported.end, code[exported.end - 1] === ";" ? "" : ";");
  edits.append(`\n${lines.join("\n")}\n`);

  return {
    code: edits.toString(),
    map: edits.generateMap({ hires: true, source: file }),
  };
};
