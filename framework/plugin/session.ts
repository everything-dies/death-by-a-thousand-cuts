// Slice files carry their Redux Toolkit slices. Markers import their selectors and actions.

import MagicString from "magic-string";
import path from "node:path";
import type { EnvironmentModuleNode, Plugin } from "vite";
import { parseAst } from "vite";

import folders from "#framework/shared/folders.cjs";
import { slicesOf, storeOf } from "#framework/shared/session.cjs";

import { DEFAULT_RUNTIME } from "./constants.ts";
import { isDefaultExport, reserve, topLevelNames } from "./exports.ts";
import { printTree } from "./trees.ts";
import type { Change, SessionOptions as Options, Slice } from "./types.ts";

export type { Change, SessionOptions as Options, Slice } from "./types.ts";

export const EMPTY: Slice = {
  children: [],
  dir: "",
  index: null,
  name: "",
  operations: [],
  reducers: null,
};

export const unreadable = (message: string) => new Error(message);

export const isNamed = (name: string, slice: Slice) => slice.name === name;

export const childOf = (slice: Slice | undefined, name: string) =>
  slice?.children.find(isNamed.bind(undefined, name));

export const locate = (tree: Slice, segments: readonly string[]) =>
  segments.reduce<Slice | undefined>(childOf, tree);

export const check = (tree: Slice, read: { path: readonly string[] }) => {
  if (!locate(tree, read.path))
    throw unreadable(
      `session.${read.path.join(".")} is not in src/store/slices`,
    );
};

export const capitalize = (segment: string) =>
  segment.charAt(0).toUpperCase() + segment.slice(1);

export const selectorOf = (
  segments: readonly string[],
  names: readonly string[] = [],
) =>
  reserve(
    names,
    `select${segments.map(folders.camelCase).map(capitalize).join("")}`,
  );

export const sliceOf = (
  segments: readonly string[],
  names: readonly string[] = [],
) =>
  reserve(
    names,
    `slice${segments.map(folders.camelCase).map(capitalize).join("")}`,
  );

export const isSlice = (root: string, file: string) =>
  file.startsWith(path.join(root, "store", "slices") + path.sep);

export const treeOf = (root: string): Slice => storeOf(root) ?? EMPTY;

export const isLeaf = (slice: Slice) => Boolean(slice.index);

export const keyOf = (root: string, slice: Slice) =>
  folders.posix(path.relative(path.join(root, "store", "slices"), slice.dir));

export const importSlice = (
  root: string,
  slice: Slice,
  name = sliceOf(keyOf(root, slice).split("/")),
) =>
  `import { "frameworkSlice" as ${name} } from ${JSON.stringify(folders.posix(slice.index ?? slice.reducers ?? ""))};`;

export const allocate = (
  root: string,
  names: readonly string[],
  bindings: string[],
  slice: Slice,
) => [
  ...bindings,
  sliceOf(keyOf(root, slice).split("/"), [...names, ...bindings]),
];

export const importReserved = (
  root: string,
  bindings: readonly string[],
  slice: Slice,
  index: number,
) => importSlice(root, slice, bindings[index]);

export const selectLeaf = (
  bindings: readonly string[],
  _slice: Slice,
  index: number,
) => `${bindings[index]}.selectors.read`;

export const declareValue = (_slice: Slice, index: number) => `value${index}`;

export const importOf = (
  root: string,
  tree: Slice,
  segments: readonly string[],
  names: readonly string[] = [],
) => {
  const slice = locate(tree, segments);

  if (!slice)
    throw unreadable(
      `session.${segments.join(".")} is not in src/store/slices`,
    );
  const leaves = slicesOf(slice).filter(isLeaf);
  const bindings = leaves.reduce(allocate.bind(undefined, root, names), []);
  const imports = leaves.map(importReserved.bind(undefined, root, bindings));

  if (slice.index)
    return [
      ...imports,
      `const ${selectorOf(segments, names)} = ${selectLeaf(bindings, slice, 0)};`,
    ].join("\n");
  const placed = leaves.map(placeValue.bind(undefined, root, segments));

  const assemble = reserve(
    [...names, ...bindings],
    `assemble${segments.map(folders.camelCase).map(capitalize).join("")}`,
  );

  return [
    ...imports,
    `const ${assemble} = (${leaves.map(declareValue).join(", ")}) => (${printTree(placed)});`,
    `const ${selectorOf(segments, names)} = ${reserve(names, "createSessionSelector")}([${leaves.map(selectLeaf.bind(undefined, bindings)).join(", ")}], ${assemble});`,
  ].join("\n");
};

export const placeValue = (
  root: string,
  segments: readonly string[],
  slice: Slice,
  index: number,
) => ({
  segments: keyOf(root, slice).split("/").slice(segments.length),
  value: `value${index}`,
});

export const printOperation = (
  names: readonly string[],
  _operation: Slice["operations"][number],
  index: number,
) =>
  `export const ${reserve(names, `reduceSession${index}`)} = (state, action) => ${reserve(names, `operationSession${index}`)}({})(state)(action.payload);`;

export const importOperation = (
  names: readonly string[],
  { file, name }: Slice["operations"][number],
  index: number,
) =>
  `import { ${name} as ${reserve(names, `operationSession${index}`)} } from ${JSON.stringify(folders.posix(file))};`;

export const assignOperation = (
  names: readonly string[],
  { name }: Slice["operations"][number],
  index: number,
) => `${JSON.stringify(name)}: ${reserve(names, `reduceSession${index}`)}`;

export const hasSet = (operation: Slice["operations"][number]) =>
  operation.name === "set";

export const printSet = (names: readonly string[], slice: Slice) =>
  slice.operations.some(hasSet)
    ? []
    : [
        `export const ${reserve(names, "replaceSession")} = (_state, action) => action.payload;`,
      ];

export const assignSet = (names: readonly string[], slice: Slice) =>
  slice.operations.some(hasSet)
    ? []
    : [`"set": ${reserve(names, "replaceSession")}`];

export const enhance = (root: string, code: string, file: string) => {
  if (!isSlice(root, file) || !folders.CODE.test(file)) return null;
  const tree = treeOf(root);
  const slice = slicesOf(tree).find(hasFile.bind(undefined, file));

  if (!slice) return null;

  if (!slice.index) return enhanceLevel(root, tree, slice, code, file);

  const names = topLevelNames(code, file);
  const initialize = reserve(names, "initializeSession");
  const create = reserve(names, "createSessionSlice");
  const read = reserve(names, "readSession");

  if (names.includes("frameworkSlice"))
    throw unreadable(
      `${file}: frameworkSlice is reserved for the enhanced Redux Toolkit slice.`,
    );

  const statement = parseAst(code, { lang: "ts" }, file).body.find(
    isDefaultExport,
  );

  if (!statement)
    throw unreadable(`${file}: export a synchronous initial-state factory.`);
  const edits = new MagicString(code);
  edits.overwrite(
    statement.start,
    statement.declaration.start,
    `const ${initialize} = `,
  );
  edits.appendLeft(
    statement.end,
    `${code[statement.end - 1] === ";" ? "" : ";"}\nexport default ${initialize};`,
  );
  const key = JSON.stringify(keyOf(root, slice));
  edits.prepend(
    [
      `import { createSlice as ${create} } from "@reduxjs/toolkit";`,
      ...slice.operations.map(importOperation.bind(undefined, names)),
      "",
    ].join("\n"),
  );
  edits.append(
    [
      "",
      ...slice.operations.map(printOperation.bind(undefined, names)),
      ...printSet(names, slice),
      `export const ${read} = (state) => state;`,
      `export const frameworkSlice = ${create}({ name: ${key}, reducerPath: ${key}, initialState: ${initialize}({}), reducers: { ${[...assignSet(names, slice), ...slice.operations.map(assignOperation.bind(undefined, names))].join(", ")} }, selectors: { read: ${read} } });`,
      "",
    ].join("\n"),
  );

  return {
    code: edits.toString(),
    map: edits.generateMap({ hires: true, source: file }),
  };
};

export const hasFile = (file: string, slice: Slice) =>
  slice.index === file || (!slice.index && slice.reducers === file);

export const transform = (options: Options, code: string, id: string) => {
  const file = id.split("?", 1)[0] ?? id;
  const root = path.resolve(options.root);
  const runtime = options.runtime ?? DEFAULT_RUNTIME;

  return file === path.resolve(path.dirname(runtime), "reducers.ts")
    ? discover(root, code, file)
    : enhance(root, code, file);
};

/** Vite discovers slices before the store module evaluates and accepts reducer updates. */
export const discover = (root: string, code: string, file: string) => {
  const directory = folders.posix(
    path.relative(path.dirname(file), path.join(root, "store/slices")),
  );

  const extensions = "{ts,tsx,js,jsx,mts,mjs,cts,cjs}";

  const slices = JSON.stringify([
    `${directory}/**/index.${extensions}`,
    `!${directory}/**/{helpers,reducers,selectors}/**`,
  ]);

  const parents = JSON.stringify([
    `${directory}/**/reducers.${extensions}`,
    `${directory}/**/reducers/index.${extensions}`,
    `!${directory}/**/{helpers,selectors}/**`,
  ]);

  const edits = new MagicString(code);
  edits.replace(
    "export const reducer = combineSlices();",
    [
      `const slices = import.meta.glob(${slices}, { eager: true, import: "frameworkSlice" });`,
      `const parents = import.meta.glob(${parents}, { eager: true });`,
      "export const reducer = combine(combineSlices(...Object.values(slices)), parents);",
    ].join("\n"),
  );

  return {
    code: edits.toString(),
    map: edits.generateMap({ hires: true, source: file }),
  };
};

export default (options: Options): Plugin => ({
  enforce: "pre",
  hotUpdate: refresh.bind(undefined, path.resolve(options.root)),
  name: "framework:session",
  transform: transform.bind(undefined, options),
});

export const bindOperation = (
  names: readonly string[],
  { name }: Slice["operations"][number],
  index: number,
) => `const ${reserve(names, `operationSession${index}`)} = ${name};`;

export const initializeLeaf = (
  root: string,
  bindings: readonly string[],
  segments: readonly string[],
  slice: Slice,
  index: number,
) => ({
  segments: keyOf(root, slice).split("/").slice(segments.length),
  value: `${bindings[index]}.getInitialState()`,
});

export const assignLeaf = (
  root: string,
  bindings: readonly string[],
  segments: readonly string[],
  slice: Slice,
  index: number,
) => {
  const key = keyOf(root, slice);

  const access = key
    .split("/")
    .slice(segments.length)
    .map(accessProperty)
    .join("");

  return `  const value${index} = next${access};\n  state[${JSON.stringify(key)}] = value${index} === undefined ? ${bindings[index]}.getInitialState() : value${index};`;
};

export const accessProperty = (segment: string) =>
  `?.[${JSON.stringify(segment)}]`;

export const enhanceLevel = (
  root: string,
  tree: Slice,
  slice: Slice,
  code: string,
  file: string,
) => {
  const segments = keyOf(root, slice).split("/");
  const leaves = slicesOf(slice).filter(isLeaf);
  const names = topLevelNames(code, file);
  const bindings = leaves.reduce(allocate.bind(undefined, root, names), []);
  const create = reserve(names, "createSessionSlice");
  const read = reserve(names, "readSession");
  const match = reserve(names, "matchSessionActions");
  const reduce = reserve(names, "reduceSessionLevel");

  if (names.includes("frameworkSlice") || names.includes("frameworkParent"))
    throw unreadable(
      `${file}: frameworkSlice and frameworkParent are reserved for the enhanced Redux Toolkit slice.`,
    );

  for (const operation of slice.operations)
    if (slice.children.some(isNamed.bind(undefined, operation.name)))
      throw unreadable(
        `${file}: action "${operation.name}" shares a child slice's name.`,
      );

  const initial = printTree(
    leaves.map(initializeLeaf.bind(undefined, root, bindings, segments)),
  );

  return {
    code: [
      `import { createSlice as ${create}, createSelector as ${reserve(names, "createSessionSelector")}, isAnyOf as ${match} } from "@reduxjs/toolkit";`,
      importOf(root, tree, segments, names),
      code,
      ...slice.operations.map(bindOperation.bind(undefined, names)),
      ...slice.operations.map(printOperation.bind(undefined, names)),
      ...printSet(names, slice),
      `export const ${read} = (state) => state;`,
      `export const frameworkSlice = ${create}({ name: ${JSON.stringify(segments.join("/"))}, initialState: ${initial}, reducers: { ${[...assignSet(names, slice), ...slice.operations.map(assignOperation.bind(undefined, names))].join(", ")} }, selectors: { read: ${read} } });`,
      `export const ${reduce} = (state, action) => {`,
      `  const next = frameworkSlice.reducer(${selectorOf(segments, names)}(state), action);`,
      ...leaves.map(assignLeaf.bind(undefined, root, bindings, segments)),
      "};",
      `export const frameworkParent = { match: ${match}(...Object.values(frameworkSlice.actions)), reduce: ${reduce} };`,
      "",
    ].join("\n"),
    map: null,
  };
};

export const readsSession = (root: string, module: EnvironmentModuleNode) =>
  Boolean(
    module.file?.startsWith(root + path.sep) &&
    /useSessionSelector|useSessionDispatch|configureFrameworkSession/.test(
      module.transformResult?.code ?? "",
    ),
  );

/** Structural edits change generated level selectors and the actions available to markers. */
export const refresh = (
  root: string,
  { file, modules, server, type }: Change,
) => {
  if (!isSlice(root, file)) return;
  const graph = server.environments.client.moduleGraph;
  const directory = path.dirname(file);

  const owner =
    path.basename(directory) === "reducers"
      ? path.dirname(directory)
      : directory;

  const index = folders.findLayer(owner, "index");
  const owned = index ? [...(graph.getModulesByFile(index) ?? [])] : [];

  const structural =
    type !== "update" || /[/]reducers(?:[.][^/]+|[/]index[.][^/]+)$/.test(file)
      ? [...graph.idToModuleMap.values()].filter(
          readsSession.bind(undefined, root),
        )
      : [];

  const affected = [...new Set([...modules, ...owned, ...structural])];

  for (const module of affected) graph.invalidateModule(module);

  return affected;
};
