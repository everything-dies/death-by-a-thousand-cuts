import MagicString from "magic-string";
import path from "node:path";
import type { Plugin } from "vite";

import flags from "#framework/shared/flags.cjs";

import { DEFAULT_RUNTIME } from "./constants.ts";
import {
  isDefaultExport,
  read,
  readDefault,
  readNames,
  reserve,
  topLevelNames,
} from "./exports.ts";
import {
  hasKey,
  isProperty,
  keep,
  keyOf,
  parse,
  patternOf,
} from "./markers.ts";
import { locate } from "./paths.ts";
import { expose } from "./route-data.ts";
import type {
  Callable,
  FlagOptions as Options,
  Property,
} from "./types.ts";

export type { FlagOptions as Options } from "./types.ts";

export const find = (callable: Callable): Property | undefined =>
  patternOf(callable)
    ?.properties.filter(isProperty)
    .find(hasKey.bind(undefined, "flags"));

export const readCallableNames = (callable: Callable) =>
  readNames(patternOf(callable) ?? null);

export const describeAll = (
  root: string,
  code: string,
  file: string,
  callables: readonly Callable[],
  scope = "",
  runtime = DEFAULT_RUNTIME,
) => {
  const names = [
    ...topLevelNames(code, file),
    ...callables.flatMap(readCallableNames),
  ];

  const selected = selectAll(root, callables);

  return {
    imports: [
      ...(selected.length
        ? [
            `import ${JSON.stringify(path.join(root, "clients/flags/index.ts"))};`,
          ]
        : []),
      ...new Set(
        selected.map(importHook.bind(undefined, names, scope, runtime)),
      ),
    ],
    keys: selected.map(readName),
    selected,
    value: `{ ${selected.map(invoke.bind(undefined, names, scope)).join(", ")} }`,
  };
};

export const describe = (
  root: string,
  code: string,
  file: string,
  callable: Callable,
  scope = "",
  runtime = DEFAULT_RUNTIME,
) => describeAll(root, code, file, [callable], scope, runtime);

/** The flag keys destructured by one callable's authored marker. */
export const readKeys = (callable: Callable) => {
  const marker = find(callable);

  return marker?.value.type === "ObjectPattern"
    ? marker.value.properties.map(keyOf)
    : [];
};

/** The flag definitions selected by any callable in a layer. */
export const selectAll = (root: string, callables: readonly Callable[]) => {
  const keys = callables.flatMap(readKeys);

  return flags.read(root).filter(matches.bind(undefined, keys));
};

/** The flag definitions selected by this callable's authored marker. */
export const select = (root: string, callable: Callable) =>
  selectAll(root, [callable]);

export const matches = (
  keys: readonly (string | undefined)[],
  { name }: ReturnType<typeof flags.read>[number],
) => keys.includes(name);

export const readName = ({ name }: ReturnType<typeof flags.read>[number]) =>
  name;

export const resolve = ({ type }: ReturnType<typeof flags.read>[number]) =>
  `use${type}FlagValue`;

export const importHook = (
  names: readonly string[],
  scope: string,
  runtime: string,
  definition: ReturnType<typeof flags.read>[number],
) =>
  `import { ${resolve(definition)} as ${reserve(names, resolve(definition) + scope)} } from ${JSON.stringify(definition.type === "Object" ? "@openfeature/react-sdk" : path.join(path.dirname(runtime), "flags.ts"))};`;

export const invoke = (
  names: readonly string[],
  scope: string,
  definition: ReturnType<typeof flags.read>[number],
) =>
  `${JSON.stringify(definition.name)}: ${reserve(names, resolve(definition) + scope)}(${JSON.stringify(definition.name)}, ${definition.fallback})`;

export const evaluate = (
  client: string,
  definition: ReturnType<typeof flags.read>[number],
) =>
  `${JSON.stringify(definition.name)}: ${client}.get${definition.type}Value(${JSON.stringify(definition.name)}, ${definition.fallback})`;

export const rewrite = (
  root: string,
  code: string,
  file: string,
  edits: MagicString,
  runtime: string,
  callable: Callable,
) => {
  const marker = find(callable);
  const pattern = patternOf(callable);

  if (!marker || !pattern) return [];
  const result = describe(root, code, file, callable, "", runtime);
  const declaration = `const ${code.slice(marker.value.start, marker.value.end)} = ${result.value};`;
  keep(code, edits, pattern, [marker]);

  if (callable.body.type === "BlockStatement")
    edits.appendLeft(callable.body.start + 1, `\n${declaration}\n`);
  else {
    edits.appendLeft(callable.body.start, `{\n${declaration}\nreturn (`);
    edits.appendRight(callable.body.end, `);\n}`);
  }

  return result.imports;
};

export const transform = (options: Options, code: string, id: string) => {
  const [file = id, query] = id.split("?");
  const { layer } = locate(file);

  if (
    query ||
    !file.startsWith(options.root + path.sep) ||
    ![
      "error",
      "handlers",
      "placeholder",
      "props",
      "render",
      "shortcuts",
    ].includes(layer) ||
    !code.includes("flags")
  )
    return null;
  const program = parse(code, file);

  const callables = program.body.flatMap(
    ["handlers", "props"].includes(layer) ? read : readDefault,
  );

  const edits = new MagicString(code);

  const imports = callables.flatMap(
    rewrite.bind(
      undefined,
      options.root,
      code,
      file,
      edits,
      options.runtime ?? DEFAULT_RUNTIME,
    ),
  );

  if (!imports.length) return null;
  edits.prepend([...new Set(imports)].join("\n") + "\n");

  if (["props", "shortcuts"].includes(layer)) {
    const statement = program.body.find(isDefaultExport);

    const hook = reserve(
      topLevelNames(code, file),
      layer === "props" ? "useFlagProps" : "useFlagShortcuts",
    );

    if (statement) {
      edits.overwrite(
        statement.start,
        statement.declaration.start,
        `export const ${hook} = `,
      );
      edits.append(`\nexport default ${hook};\n`);
    }
  }

  if (layer === "handlers")
    program.body.forEach(
      expose.bind(undefined, edits, topLevelNames(code, file), false),
    );

  return {
    code: edits.toString(),
    map: edits.generateMap({ hires: true, source: file }),
  };
};

export default (options: Options): Plugin => ({
  enforce: "pre",
  name: "framework:flags",
  transform: transform.bind(undefined, {
    ...options,
    root: path.resolve(options.root),
    runtime: path.resolve(options.runtime ?? DEFAULT_RUNTIME),
  }),
});
