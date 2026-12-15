// Markers and their replacement, the fabric of the framework.
//
// A layer says what it uses by destructuring it in its first parameter, and the plugin replaces
// each marker with what gives it, at the top of the function's body:
//
//   export default ({ environment: { POSTS_URL }, session: { settings: { i18n: { locale } } } }) =>
//     axios.create({ baseURL: POSTS_URL, headers: { "Accept-Language": locale } });
//
//   export default ({}) => {
//     const { POSTS_URL } = useEnvironment();
//     const locale = useSessionSelector(selectSettingsI18nLocale);
//     return useFrameworkMemo(() => (axios.create({ … })), [POSTS_URL, locale]);
//   };
//
// - `environment` becomes `useEnvironment()`, which reads the values the framework keeps in
//   context, keeping the layer's own destructuring.
// - `session` becomes one `useSelector` per name it reaches, from that path's selector;
//   the selection stops at the deepest name the layer gives.
// - A client's default export returns its instance through `useMemo`, with the names its markers
//   bring as dependencies, so the provider that evaluates it keeps one instance.
// Nothing called `environment` or `session` exists at runtime.

import MagicString from "magic-string";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { ESTree, Plugin } from "vite";
import { parseAst } from "vite";

import { toError } from "#framework/runtime/errors";
import { Effect, runSync } from "#framework/shared/effect.ts";
import folders from "#framework/shared/folders.cjs";

import { DEFAULT_RUNTIME } from "./constants.ts";
import {
  readDefault as defaultOf,
  read as exported,
  hasDefaultExport,
  isDefaultExport as isDefault,
  readDeclarations,
  reserve,
  topLevelNames,
} from "./exports.ts";
import {
  collect as collectInputs,
  keyOf as readKey,
  readLocal,
} from "./inputs.ts";
import {
  check,
  EMPTY,
  importOf,
  importSlice,
  isSlice,
  locate,
  selectorOf,
  sliceOf,
  treeOf,
} from "./session.ts";
import type {
  MarkerBinding as Binding,
  Callable,
  Marked,
  MarkerMember as Member,
  MarkerOptions as Options,
  Pattern,
  Property,
  MarkerRead as Read,
  Slice,
  Statement,
} from "./types.ts";

export type {
  MarkerBinding as Binding,
  Callable,
  Marked,
  MarkerMember as Member,
  MarkerOptions as Options,
  Pattern,
  Property,
  MarkerRead as Read,
  Statement,
} from "./types.ts";

export const operationOf = (tree: Slice, read: Read) =>
  locate(tree, read.path.slice(0, -1))?.operations.find(
    matchesOperation.bind(undefined, read.path.at(-1)),
  );

export const matchesOperation = (
  name: string | undefined,
  operation: Slice["operations"][number],
) => operation.name === name;

export const isWrite = (tree: Slice, read: Read) =>
  Boolean(operationOf(tree, read)) ||
  (read.path.at(-1) === "set" &&
    !locate(tree, read.path) &&
    Boolean(
      locate(tree, read.path.slice(0, -1))?.index ??
      locate(tree, read.path.slice(0, -1))?.reducers,
    ));

export const readOptions = (tree: Slice, read: Read) => {
  const slice = locate(tree, read.path.slice(0, -1));

  return read.path.at(-1) === "options" && !locate(tree, read.path) && slice
    ? folders.readOptions(slice.dir)
    : null;
};

export const isRead = (tree: Slice, read: Read) =>
  !isWrite(tree, read) && !readOptions(tree, read);

export const checkRead = (tree: Slice, read: Read) => {
  if (isRead(tree, read)) check(tree, read);
};

export const declareWrite = (read: Read) =>
  `const applySession${read.local} = (...arguments_) => dispatchSession(${sliceOf(read.path.slice(0, -1))}.actions[${JSON.stringify(read.path.at(-1))}](...arguments_));\nconst ${read.local} = useSessionCallback(applySession${read.local}, [dispatchSession]);`;

export const declareBinding = (tree: Slice, read: Read) =>
  isWrite(tree, read)
    ? declareWrite(read)
    : readOptions(tree, read)
      ? `const ${read.local} = ${selectorOf(read.path)};`
      : declareRead(read);

export const ENVIRONMENT = path.resolve(
  import.meta.dirname,
  "../runtime/environment.ts",
);

export const SELECT = "useSessionSelector";

export const MEMO = "useFrameworkMemo";

/** A marker the plugin cannot read: the build stops, naming it. */
export const unreadable = (message: string) => new Error(message);

/** A property's key, when it is a plain name. */
export const keyOf = readKey;

export const prefix = (segment: string) => `.${segment}`;

/** Every name a `session` pattern reaches, with its path below the session. */
export const collect = (above: readonly string[], pattern: Pattern): Read[] =>
  pattern.properties.flatMap(collectProperty.bind(undefined, above));

export const collectProperty = (
  above: readonly string[],
  member: Member,
): Read[] => {
  const key = keyOf(member);

  if (member.type !== "Property" || key === undefined)
    throw unreadable(
      `session${above.map(prefix).join("")}: read a path by name, as in session: { settings: { i18n: { locale } } }`,
    );

  const below = [...above, key];
  const { value } = member;

  if (value.type === "ObjectPattern") return collect(below, value);

  if (value.type === "Identifier") return [{ local: value.name, path: below }];

  throw unreadable(
    `session.${below.join(".")}: name it or destructure it further; a default value is not read`,
  );
};

/** Every name a pattern binds: what a client's instance depends on. */
export const bindings = (node: Binding | Member | null): string[] =>
  collectInputs(node).map(readLocal);

/** The object pattern of a function's first parameter, with or without a default. */
export const patternOf = (fn: Callable): Pattern | undefined => {
  const [parameter] = fn.params;

  const pattern =
    parameter?.type === "AssignmentPattern" ? parameter.left : parameter;

  return pattern?.type === "ObjectPattern" ? pattern : undefined;
};

export const isProperty = (member: Member): member is Property =>
  member.type === "Property";

export const hasKey = (name: string, member: Property) =>
  keyOf(member) === name;

/** The markers in a function's first parameter. */
export const markersOf = (fn: Callable) => {
  const pattern = patternOf(fn);
  const properties = pattern?.properties.filter(isProperty) ?? [];

  return {
    environment: properties.find(hasKey.bind(undefined, "environment")),
    pattern,
    session: properties.find(hasKey.bind(undefined, "session")),
  };
};

export const isKept = (removed: ReadonlyArray<Member>, member: Member) =>
  !removed.includes(member);

export const textOf = (code: string, member: Member) =>
  code.slice(member.start, member.end);

/** Where the pattern's braces close: before its type annotation, when it has one. */
export const closingOf = (code: string, pattern: Pattern) =>
  pattern.typeAnnotation
    ? code.lastIndexOf("}", pattern.typeAnnotation.start) + 1
    : pattern.end;

/** The parameter's pattern without its markers: the members it keeps, as written. */
export const keep = (
  code: string,
  edits: MagicString,
  pattern: Pattern,
  removed: ReadonlyArray<Member>,
) => {
  const kept = pattern.properties
    .filter(isKept.bind(undefined, removed))
    .map(textOf.bind(undefined, code));

  edits.overwrite(
    pattern.start,
    closingOf(code, pattern),
    kept.length ? `{ ${kept.join(", ")} }` : "{}",
  );
};

export const declareEnvironment = (code: string, member: Property) => {
  if (member.value.type === "AssignmentPattern")
    throw unreadable("environment: a default value is not read");

  return `const ${code.slice(member.value.start, member.value.end)} = useEnvironment();`;
};

export const declareRead = (read: Read) =>
  `const ${read.local} = ${SELECT}(${selectorOf(read.path)});`;

export const readsOf = (tree: Slice, member: Property) => {
  if (member.value.type !== "ObjectPattern")
    throw unreadable(
      "session: destructure the paths a layer reads, as in session: { settings: { i18n: { locale } } }",
    );

  const reads = collect([], member.value);

  reads.forEach(checkRead.bind(undefined, tree));

  return reads;
};

export const isPresent = (member: Property | undefined): member is Property =>
  member !== undefined;

export const NONE: Marked = { environment: false, memoized: false, reads: [] };

/** Replaces one function's markers; a client's default export also memoizes what it returns. */
export const rewrite = (
  code: string,
  edits: MagicString,
  tree: Slice,
  memoize: boolean,
  fn: Callable,
): Marked => {
  const { environment, pattern, session: marker } = markersOf(fn);
  const markers = [environment, marker].filter(isPresent);

  if (!pattern || !markers.length || !fn.body) return NONE;

  const reads = marker ? readsOf(tree, marker) : [];

  const declarations = [
    ...(environment ? [declareEnvironment(code, environment)] : []),
    ...(reads.some(isWrite.bind(undefined, tree))
      ? ["const dispatchSession = useSessionDispatch();"]
      : []),
    ...reads.map(declareBinding.bind(undefined, tree)),
  ].join("\n");

  const dependencies = [
    ...(environment ? bindings(environment.value) : []),
    ...reads.map(localOf),
  ].join(", ");

  keep(code, edits, pattern, markers);

  if (fn.body.type === "BlockStatement" && memoize) {
    edits.appendLeft(
      fn.body.start + 1,
      `\n${declarations}\nreturn ${MEMO}(() => {`,
    );
    edits.appendRight(fn.body.end - 1, `}, [${dependencies}]);\n`);
  } else if (fn.body.type === "BlockStatement")
    edits.appendLeft(fn.body.start + 1, `\n${declarations}\n`);
  else if (memoize) {
    edits.appendLeft(
      fn.body.start,
      `{\n${declarations}\nreturn ${MEMO}(() => (`,
    );
    edits.appendRight(fn.body.end, `), [${dependencies}]);\n}`);
  } else {
    edits.appendLeft(fn.body.start, `{\n${declarations}\nreturn (`);
    edits.appendRight(fn.body.end, `);\n}`);
  }

  return { environment: Boolean(environment), memoized: memoize, reads };
};

export const isLevel = (tree: Slice, segments: string[]) => {
  const slice = locate(tree, segments);

  return Boolean(slice && !slice.index);
};

export const importBinding = (
  root: string,
  tree: Slice,
  segments: string[],
) => {
  const read = { local: "", path: segments };
  const parent = locate(tree, segments.slice(0, -1));
  const options = readOptions(tree, read);

  if (options)
    return [
      `import ${selectorOf(segments)} from ${JSON.stringify(folders.posix(options.file))};`,
    ];

  return (
    isWrite(tree, read) && parent
      ? importSlice(root, parent)
      : importOf(root, tree, segments)
  ).split("\n");
};

export const localOf = (read: Read) => read.local;

export const join = (read: Read) => read.path.join("/");

export const split = (joined: string) => joined.split("/");

/** Parentheses kept as nodes, so an arrow body's range covers them and a block replaces it whole. */
export const parse = (code: string, id: string) =>
  parseAst(
    code,
    { lang: /[jt]sx$/.test(id) ? "tsx" : "ts", preserveParens: true },
    id,
  );

/** A client's index file, whose default export makes the client. */
export const isClient = (root: string, file: string) =>
  file.startsWith(path.join(root, "clients") + path.sep) &&
  folders.stripExtension(path.basename(file)) === "index";

/** Whether a client's default export holds a marker, so that, replaced, it is a hook. */
export const isHook = (code: string, id: string) =>
  parse(code, id).body.flatMap(defaultOf).some(hasMarkers);

export const hasOwnRead = (file: string) => {
  const dir =
    folders.stripExtension(path.basename(file)) === "index"
      ? path.dirname(path.dirname(file))
      : path.dirname(file);

  const asyncFile = folders.findLayer(dir, "async");

  return Boolean(
    asyncFile && hasDefaultExport(readFileSync(asyncFile, "utf8"), asyncFile),
  );
};

export const followsAddress = (fn: Callable) =>
  patternOf(fn)?.properties.some(isAddress) ?? false;

export const isAddress = (member: Member) =>
  ["params", "routes", "search"].includes(keyOf(member) ?? "");

export const isOwnData = (member: Member) => keyOf(member) === "data";

export const followsData = (fn: Callable) =>
  patternOf(fn)?.properties.some(isOwnData) ?? false;

export const followsHooks = (ownsData: boolean, fn: Callable) =>
  followsAddress(fn) ||
  hasMarkers(fn) ||
  (ownsData && followsData(fn)) ||
  (patternOf(fn)?.properties.some(hasFlag) ?? false);

export const hasFlag = (member: Member) => keyOf(member) === "flags";

export const isRouteHook = (code: string, file: string) =>
  parse(code, file)
    .body.flatMap(defaultOf)
    .some(followsHooks.bind(undefined, hasOwnRead(file)));

export const hasMarkers = (fn: Callable) => {
  const { environment, session: marker } = markersOf(fn);

  return Boolean(environment ?? marker);
};

/** A client's hook, named after its path underneath: `rest/axios` is `useRestAxiosClient`. */
export const hookOf = (root: string, file: string) =>
  `use${path
    .relative(path.join(root, "clients"), path.dirname(file))
    .split(path.sep)
    .map(folders.camelCase)
    .map(capitalize)
    .join("")}Client`;

export const capitalize = (segment: string) =>
  segment.charAt(0).toUpperCase() + segment.slice(1);

/** Gives a client's default export its hook's name, so React's hook rules and React Compiler see a hook. */
export const name = (
  edits: MagicString,
  program: ESTree.Program,
  hook: string,
) => {
  const statement = program.body.find(isDefault);

  if (statement?.type !== "ExportDefaultDeclaration") return;

  edits.overwrite(
    statement.start,
    statement.declaration.start,
    `const ${hook} = `,
  );
  edits.appendLeft(statement.end, `\nexport default ${hook};`);
};

export const readsMarkers = (declaration: ESTree.VariableDeclarator) =>
  declaration.init?.type === "ArrowFunctionExpression" &&
  hasMarkers(declaration.init);

export const readsAddress = (
  ownsData: boolean,
  declaration: ESTree.VariableDeclarator,
) =>
  declaration.init?.type === "ArrowFunctionExpression" &&
  (followsAddress(declaration.init) ||
    (ownsData && followsData(declaration.init)));

/** Name injected factories as hooks while retaining their public operation names. */
export const expose = (
  edits: MagicString,
  names: readonly string[],
  ownsData: boolean,
  statement: Statement,
) => {
  const declarations = readDeclarations(statement);

  if (
    !declarations.some(readsMarkers) ||
    declarations.some(readsAddress.bind(undefined, ownsData)) ||
    statement.type !== "ExportNamedDeclaration" ||
    !statement.declaration
  )
    return;
  edits.remove(statement.start, statement.declaration.start);
  const aliases: string[] = [];

  for (const declaration of declarations) {
    if (declaration.id.type !== "Identifier") continue;
    const name = declaration.id.name;
    const hook = reserve(names, `useSession_${name}`);

    edits.overwrite(declaration.id.start, declaration.id.end, hook);
    aliases.push(`export const ${name} = ${hook};`);
  }

  edits.appendRight(statement.end, `\n${aliases.join("\n")}\n`);
};

export const isHandler = (file: string) =>
  folders.stripExtension(path.basename(file)) === "handlers" ||
  (folders.stripExtension(path.basename(file)) === "index" &&
    path.basename(path.dirname(file)) === "handlers");

export const mark = (
  root: string,
  code: string,
  id: string,
  tree: Slice,
  program = parse(code, id),
  runtime = ENVIRONMENT,
) => {
  const edits = new MagicString(code);
  const [main] = program.body.flatMap(defaultOf);
  const client = isClient(root, id);

  const marked = program.body
    .flatMap(exported)
    .map(markOne.bind(undefined, code, edits, tree, client, main));

  const reads = marked.flatMap(readsFrom);

  if (!marked.some(isMarked)) return null;

  if (marked.some(isMemoized)) name(edits, program, hookOf(root, id));

  if (isHandler(id))
    program.body.forEach(
      expose.bind(undefined, edits, topLevelNames(code, id), hasOwnRead(id)),
    );

  const paths = [...new Set(reads.map(join))].map(split);

  edits.prepend(
    [
      ...(marked.some(usesEnvironment)
        ? [`import { useEnvironment } from ${JSON.stringify(runtime)};`]
        : []),
      ...(reads.some(isRead.bind(undefined, tree))
        ? [`import { useSelector as ${SELECT} } from "react-redux";`]
        : []),
      ...(reads.some(isWrite.bind(undefined, tree))
        ? [
            'import { useDispatch as useSessionDispatch } from "react-redux";',
            'import { useCallback as useSessionCallback } from "react";',
          ]
        : []),
      ...(paths.some(isLevel.bind(undefined, tree))
        ? [
            'import { createSelector as createSessionSelector } from "@reduxjs/toolkit";',
          ]
        : []),
      ...new Set(paths.flatMap(importBinding.bind(undefined, root, tree))),
      ...(marked.some(isMemoized)
        ? [`import { useMemo as ${MEMO} } from "react";`]
        : []),
      "",
    ].join("\n"),
  );

  return {
    code: edits.toString(),
    map: edits.generateMap({ hires: true, source: id }),
  };
};

export const markOne = (
  code: string,
  edits: MagicString,
  tree: Slice,
  client: boolean,
  main: Callable | undefined,
  fn: Callable,
) => rewrite(code, edits, tree, client && fn === main, fn);

export const readsFrom = (marked: Marked) => marked.reads;

export const isMarked = (marked: Marked) =>
  marked.environment || marked.reads.length > 0;

export const usesEnvironment = (marked: Marked) => marked.environment;

export const isMemoized = (marked: Marked) => marked.memoized;

export const mayMark = (root: string, file: string, code: string) =>
  file.startsWith(root + path.sep) &&
  folders.CODE.test(file) &&
  !isSlice(root, file) &&
  (code.includes("session") || code.includes("environment"));

/** Whether a function destructures `session`: only then is the store's tree read. */
export const readsSession = (fn: Callable) =>
  markersOf(fn).session !== undefined;

/**
 * Parses the file first, reads the store's tree only when a function destructures `session`, then
 * checks those paths as it rewrites them. A file that reads no session, such as one that reads only
 * `environment`, never walks the store, so an unrelated slice cannot break it; the whole store is
 * checked where the build starts.
 */
export const transform = Effect.fn("markers.transform")(replace);

export const runTransform = (root: string, code: string, id: string) =>
  runSync(transform(root, code, id));

export const runWithRuntime = (options: Options, code: string, id: string) => {
  const runtime = path.resolve(options.runtime ?? DEFAULT_RUNTIME);

  return runSync(
    transform(
      path.resolve(options.root),
      code,
      id,
      path.join(path.dirname(runtime), "environment.ts"),
    ),
  );
};

export default (options: Options): Plugin => ({
  enforce: "pre",
  name: "framework:markers",
  transform: runWithRuntime.bind(undefined, options),
});

export { defaultOf, exported, isDefault };

export function* replace(
  root: string,
  code: string,
  id: string,
  runtime: string = ENVIRONMENT,
) {
  const [file = id] = id.split("?");

  if (!mayMark(root, file, code)) return null;

  const program = yield* Effect.try({
    catch: toError,
    try: parse.bind(undefined, code, file),
  });

  const tree = program.body.flatMap(exported).some(readsSession)
    ? yield* Effect.try({ catch: toError, try: treeOf.bind(undefined, root) })
    : EMPTY;

  return yield* Effect.try({
    catch: toError,
    try: mark.bind(undefined, root, code, file, tree, program, runtime),
  });
}
