// Generates Storybook stories for each component folder and its props examples.

import { Match, Schema } from "effect";
import MagicString from "magic-string";
import { msw } from "msw/vite";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { Script } from "node:vm";
import { storyNameFromExport, toId } from "storybook/internal/csf";
import type { ESTree, Plugin, ViteDevServer } from "vite";
import { parseAst } from "vite";

import folders from "#framework/shared/folders.cjs";
import {
  readEntries,
  read as readMock,
  name as readName,
  readNamed,
} from "#framework/shared/mocks.ts";
import { scanRoutes } from "#framework/shared/routes.ts";
import type { ScannedRoute } from "#framework/shared/types.ts";
import type { Entry } from "#framework/shared/types.ts";

import { HEADER } from "./constants.ts";
import { folderGroup, hasChildComponents, titleOf } from "./titles.ts";
import type {
  OverviewFolder,
  StoriesOptions,
  StoriesOptionsInput,
  StoryFile,
  StoryProperty,
} from "./types.ts";

export { titleOf };

export const {
  CODE,
  componentPath,
  findLayer,
  isComponentFolder,
  isDirectory,
  listComponentFolders,
  listRenderSkins,
  listSkins,
  listTranslations,
  posix,
  readsOf,
} = folders;

export const storiesOptionsSchema = Schema.Struct({
  brand: Schema.optional(Schema.String),
  cwd: Schema.optional(Schema.String),
  designSystem: Schema.optional(
    Schema.Struct({
      name: Schema.String,
      sourceName: Schema.String,
      sourceUrl: Schema.String,
      url: Schema.String,
    }),
  ),
  localeCount: Schema.optional(Schema.Number),
  palette: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  skinCount: Schema.optional(Schema.Number),
  network: Schema.optional(Schema.String),
  out: Schema.optional(Schema.String),
  root: Schema.String,
  skip: Schema.optional(Schema.Array(Schema.String)),
});

/** `skip`: component paths with no story file, such as a page that only works inside the app's own shell. */

export function resolveStoriesOptions({
  brand,
  cwd = process.cwd(),
  designSystem,
  localeCount,
  palette,
  skinCount,
  network = path.resolve(import.meta.dirname, "network.ts"),
  out = ".cache/framework/stories",
  root,
  skip = [],
}: StoriesOptionsInput): StoriesOptions {
  return {
    brand,
    cwd,
    designSystem,
    localeCount,
    palette,
    skinCount,
    docs: path.resolve(import.meta.dirname, "docs.tsx"),
    network: path.resolve(cwd, network),
    out: path.resolve(cwd, out),
    overview: path.resolve(import.meta.dirname, "overview.tsx"),
    root: path.resolve(cwd, root),
    skip,
  };
}

/** An expression with its TypeScript wrappers taken off: `x as T`, `x satisfies T`, `(x)`. */
export const bare = (node: ESTree.Node | null | undefined) => {
  let current = node;

  while (
    current &&
    (current.type === "ParenthesizedExpression" ||
      current.type === "TSAsExpression" ||
      current.type === "TSNonNullExpression" ||
      current.type === "TSSatisfiesExpression")
  )
    current = current.expression;

  return current;
};

export const keyName = (property: StoryProperty) =>
  property.key.type === "Identifier"
    ? property.key.name
    : "value" in property.key &&
        String(property.key.value) === property.key.value
      ? property.key.value
      : null;

/** The object literals an expression may evaluate to: itself, either side of `a && {…}`, either branch of `c ? {…} : {…}`. */
export const objectsOf = (
  node: ESTree.Node | null | undefined,
): ESTree.ObjectExpression[] => {
  const value = bare(node);

  if (!value) return [];

  if (value.type === "ObjectExpression") return [value];

  if (value.type === "LogicalExpression")
    return [...objectsOf(value.left), ...objectsOf(value.right)];

  if (value.type === "ConditionalExpression")
    return [...objectsOf(value.consequent), ...objectsOf(value.alternate)];

  return [];
};

/** What a spread adds: the properties of each object literal it may spread. */
export const spreadPropertiesOf = (
  spread: ESTree.SpreadElement,
): StoryProperty[] => objectsOf(spread.argument).flatMap(propertiesOf);

/** A property, as a list of one. */
export const listProperty = (property: StoryProperty): StoryProperty[] => [
  property,
];

/** What one member of an object literal adds: itself, or what its spread adds. */
export const memberPropertiesOf = (
  member: ESTree.ObjectExpression["properties"][number],
) =>
  Match.value(member).pipe(
    Match.when({ type: "SpreadElement" }, spreadPropertiesOf),
    Match.when({ type: "Property" }, listProperty),
    Match.exhaustive,
  );

/** The properties of an object literal, the ones a spread of a literal may add included. */
export const propertiesOf = (
  object: ESTree.ObjectExpression,
): StoryProperty[] => object.properties.flatMap(memberPropertiesOf);

export const parse = (file: string) =>
  parseAst(
    readFileSync(file, "utf8"),
    { lang: file.endsWith(".tsx") ? "tsx" : "ts" },
    file,
  );

/** The object literals returned by a chart's default export. */
export const readDefault = (file: string): ESTree.ObjectExpression[] => {
  for (const statement of parse(file).body) {
    if (statement.type !== "ExportDefaultDeclaration") continue;

    const declaration = bare(statement.declaration);

    if (!declaration) return [];

    if (
      declaration.type !== "ArrowFunctionExpression" &&
      declaration.type !== "FunctionExpression"
    )
      return objectsOf(declaration);

    const body = declaration.body;

    if (!body) return [];

    if (body.type !== "BlockStatement") return objectsOf(body);

    return body.body.flatMap(returnObjects);
  }

  return [];
};

export const returnObjects = (
  statement: ESTree.Directive | ESTree.Statement,
) =>
  statement.type === "ReturnStatement" ? objectsOf(statement.argument) : [];

/** The dotted paths of all states, including states inside literal spreads and branches. */
export const readStates = (file: string) => [
  ...new Set(readDefault(file).flatMap(listStates.bind(undefined, ""))),
];

export const listStates = (
  prefix: string,
  object: ESTree.ObjectExpression,
): string[] => propertiesOf(object).flatMap(listState.bind(undefined, prefix));

export const listState = (
  prefix: string,
  property: StoryProperty,
): string[] => {
  const name = keyName(property);

  if (!name) return [];

  const state = prefix ? `${prefix}.${name}` : name;

  return [
    state,
    ...objectsOf(property.value).flatMap(listChildren.bind(undefined, state)),
  ];
};

export const listChildren = (prefix: string, object: ESTree.ObjectExpression) =>
  propertiesOf(object).flatMap(listNested.bind(undefined, prefix));

export const listNested = (prefix: string, property: StoryProperty) =>
  keyName(property) === "states"
    ? objectsOf(property.value).flatMap(listStates.bind(undefined, prefix))
    : [];

export const isOtherVariation = (canonical: string, name: string) =>
  name !== canonical;

export const prioritizeCanonical = (variations: string[], canonical: string) =>
  variations.includes(canonical)
    ? [
        canonical,
        ...variations.filter(isOtherVariation.bind(undefined, canonical)),
      ]
    : variations;

export const GROUP_RANK = new Map(
  Object.entries({ Compositions: 1, Pages: 2, Primitives: 0 }),
);

export const compareOverview = (left: OverviewFolder, right: OverviewFolder) =>
  (GROUP_RANK.get(left.group) ?? 9) - (GROUP_RANK.get(right.group) ?? 9) ||
  left.title.localeCompare(right.title);

export const readVariations = (file: null | string) =>
  file
    ? prioritizeCanonical(
        readEntries(readMock(file).value).map(readVariation).filter(isName),
        "typical",
      )
    : [];

export const readVariation = (entry: Entry) => readName(entry.name) ?? null;

/** A module's `export const examples = …`, if it has one. */
function examplesOf(file: null | string) {
  if (!file) return undefined;

  for (const node of parse(file).body) {
    if (
      node.type !== "ExportNamedDeclaration" ||
      node.declaration?.type !== "VariableDeclaration"
    )
      continue;

    for (const declarator of node.declaration.declarations) {
      if (
        declarator.id.type === "Identifier" &&
        declarator.id.name === "examples"
      )
        return declarator;
    }
  }

  return undefined;
}

/** The names of a module's examples that pass their component props (`{ props: { … } }`). */
export function examplesWithProps(file: null | string, field = "props") {
  const declarator = examplesOf(file);
  const object = declarator && objectsOf(declarator.init)[0];

  return new Set(
    (object ? propertiesOf(object) : []).flatMap(
      selectExample.bind(undefined, field),
    ),
  );
}

/**
 * Whether a module can declare the name, as V8 compiles it: strict code in an async function
 * refuses every reserved word, `await`, `eval` and `arguments`. It is compiled, not run.
 */
export const isDeclarable = (identifier: string) => {
  try {
    return Boolean(
      new Script(`"use strict"; async () => { const ${identifier} = 0; };`),
    );
  } catch {
    return false;
  }
};

/** The layer files a folder's docs list first: the framework's layers, then the style and the shared files. */
export const LAYERS = [
  ...folders.LAYER_NAMES,
  "mocks",
  "style",
  "types",
  "constants",
];

export const capitalize = (_match: string, next: string | undefined) =>
  next ? next.toUpperCase() : "";

export const identify = (identifier: string) =>
  toId("story", storyNameFromExport(identifier));

export const matches = (identifier: string, candidate: string) =>
  identify(identifier) === identify(candidate);

export const reserve = (
  name: string,
  taken: Set<string>,
  suffix = 0,
): string => {
  const identifier = suffix ? `${name}_${suffix}` : name;

  if (
    taken.has(identifier) ||
    [...taken].some(matches.bind(undefined, identifier))
  )
    return reserve(name, taken, suffix + 1);

  taken.add(identifier);

  return identifier;
};

/** An export name that is declarable and has a unique Storybook ID. */
export const exportName = (name: string, taken: Set<string>) => {
  const cleaned = name.replaceAll(/[^A-Za-z0-9_$]+(.)?/g, capitalize);

  const identifier =
    !cleaned || /^[0-9]/.test(cleaned) ? `_${cleaned}` : cleaned;

  return reserve(
    isDeclarable(identifier) ? identifier : `${identifier}_`,
    taken,
  );
};

/** A folder's own files: its layer files first, then the rest (helpers, tests), then skins and translations. Not its child components. */
function filesOf(dir: string) {
  const files: StoryFile[] = [];
  const seen = new Set<string>();

  const add = (file: null | string, layer: string) => {
    if (!file || seen.has(file)) return;
    seen.add(file);
    files.push({ file, layer, name: posix(path.relative(dir, file)) });
  };

  for (const layer of LAYERS) add(findLayer(dir, layer), layer);

  const addModules = (folder: string) => {
    for (const entry of readdirSync(folder).sort()) {
      const file = path.join(folder, entry);

      if (isDirectory(file)) {
        if (
          !entry.startsWith(".") &&
          (folder !== dir || entry === "helpers") &&
          !isComponentFolder(dir, file)
        )
          addModules(file);

        continue;
      }

      if (!CODE.test(entry)) continue;

      const name = entry.replace(CODE, "");

      const layer = name.endsWith(".test")
        ? "test"
        : name === "types" || name === "constants"
          ? name
          : "module";

      add(file, layer);
    }
  };

  addModules(dir);

  for (const skin of listSkins(dir)) add(skin.file, "skin");

  for (const skin of listRenderSkins(dir)) add(skin.file, "skin");

  for (const translation of listTranslations(dir))
    add(translation.file, "translation");

  return files;
}

export const relative = (from: string, to: string) => {
  const value = posix(path.relative(path.dirname(from), to));

  return value.startsWith(".") ? value : `./${value}`;
};

/** A module to import, as TypeScript wants it: with no `.ts` or `.tsx` at the end. */
export const module_ = (from: string, to: string) =>
  relative(from, to).replace(/\.tsx?$/, "");

export const isOwned = (owner: string, route: ScannedRoute) =>
  route.owner === owner;

export const isIndex = (folder: string, route: ScannedRoute) =>
  route.folder === folder && route.name === "index";

export const isParent = (owner: string, route: ScannedRoute) =>
  route.folder === owner;

export const isTop = (routes: ScannedRoute[], route: ScannedRoute) =>
  !routes.some(isParent.bind(undefined, route.owner));

export const findMocks = ({ index }: { index: string }) => {
  const file = findLayer(path.dirname(index), "mocks");

  return file ? [file] : [];
};

export const nameMocks = (_file: string, index: number) => `handlers${index}`;

export const spread = (name: string) => `...${name}`;

export const importMocks = (target: string, file: string, index: number) =>
  `import ${nameMocks(file, index)} from ${JSON.stringify(module_(target, file))}`;

export const importRoute = (
  root: string,
  target: string,
  routes: ScannedRoute[],
  route: ScannedRoute,
) =>
  `export const loadRoute${routes.indexOf(route)} = async () => ({ Component: (await import(${JSON.stringify(relative(target, path.join(root, route.folder)))})).default })`;

export const isRelevant = (roots: ScannedRoute[], route: ScannedRoute) =>
  roots.some(contains.bind(undefined, route.folder));

export const printRoute = (
  routes: ScannedRoute[],
  omitted: ScannedRoute | undefined,
  pattern: string | undefined,
  route: ScannedRoute,
): string => {
  const children = routes
    .filter(isOwned.bind(undefined, route.folder))
    .filter(isKept.bind(undefined, omitted));

  const load = nameRoute(route, routes.indexOf(route));

  const lazy = pattern
    ? `loadWithParameters.bind(undefined, ${JSON.stringify(pattern)}, ${load})`
    : load;

  return `{ ${route.name === "index" ? "index: true" : `path: ${JSON.stringify(route.name)}`}, lazy: ${lazy}${children.length ? `, children: [${children.map(printRoute.bind(undefined, routes, omitted, pattern)).join(", ")}]` : ""} }`;
};

export const isKept = (
  omitted: ScannedRoute | undefined,
  route: ScannedRoute,
) => route !== omitted;

/** The app's index route at a story's own address: under its ancestor route, or at the top. */
export const isIndexAt = (
  routes: ScannedRoute[],
  ancestor: ScannedRoute | undefined,
  route: ScannedRoute,
) =>
  route.name === "index" &&
  (route === ancestor ||
    (ancestor ? isOwned(ancestor.folder, route) : isTop(routes, route)));

export const printChild = (
  routes: ScannedRoute[],
  folder: string,
  render: string,
  pattern: string | undefined,
  route: ScannedRoute,
) =>
  route.folder === folder
    ? `{ index: true, element: ${render} }`
    : printRoute(routes, undefined, pattern, route);

export const describeRoute = (taken: Set<string>, route: ScannedRoute) => ({
  address: route.name === "index" ? "/" : substitute(`/${route.name}`),
  identifier: exportName(route.name, taken),
  name: route.name,
});

// shortcut: Dynamic stories use fixture key 1, add example addresses when routes need other keys.
export const substitute = (address: string) =>
  address.replaceAll(/:[A-Za-z_]\w*/g, "1");

export const contains = (folder: string, route: ScannedRoute) =>
  folder === route.folder || folder.startsWith(`${route.folder}/`);

export const locate = (routes: ScannedRoute[], route: ScannedRoute): string => {
  const parent = routes.find(isParent.bind(undefined, route.owner));

  return `${parent ? locate(routes, parent) : ""}/${route.name === "index" ? "" : route.name}`;
};

export const isDefault = (route: ScannedRoute) => route.name === "index";

export const tag = (canonical: boolean, hoistSingle = false) =>
  `tags: ${JSON.stringify(hoistSingle ? [canonical ? "canonical" : "variant", "!dev"] : [canonical ? "canonical" : "variant"])}`;

export const describeExample = (taken: Set<string>, name: string) => ({
  address: "/",
  identifier: exportName(name, taken),
  name,
});

export const readRender = ({ identifier }: { identifier: string }) =>
  `render${identifier}`;

export const OVERLAY_PATTERN =
  /components\/modal|helpers\/portal|\bModalOverlay\b/;

/** Detects folders whose render or stage mounts a fixed overlay/portal so Docs isolates each preview in an iframe. */
export const usesOverlay = (dir: string) => {
  for (const layer of ["render", "stage"]) {
    const file = findLayer(dir, layer);

    if (file && OVERLAY_PATTERN.test(readFileSync(file, "utf8"))) return true;
  }

  return false;
};

export const printTopKeptRoute = (
  routes: ScannedRoute[],
  omitted: ScannedRoute | undefined,
  route: ScannedRoute,
) =>
  isTop(routes, route) && isKept(omitted, route)
    ? [printRoute(routes, omitted, undefined, route)]
    : [];

/** One folder's story file. */
function storyFile(
  options: StoriesOptions,
  dir: string,
  target: string,
  allFolders: readonly string[] = [],
  routes: ScannedRoute[] = scanRoutes(options.root),
  mocks: readonly string[] = folders
    .listClients(options.root)
    .flatMap(findMocks),
) {
  const id = componentPath(options.root, dir);
  const files = filesOf(dir);
  const stateFile = findLayer(dir, "state");
  const states = stateFile ? readStates(stateFile) : [];
  const stateExamples = examplesWithProps(stateFile, "context");
  const mocksFile = findLayer(dir, "mocks");
  const propVariations = readVariations(mocksFile);
  const routeExamples = mocksFile && readNamed(mocksFile, "routes");
  const addressExamples = mocksFile && readNamed(mocksFile, "addresses");

  const addresses = addressExamples
    ? readEntries(addressExamples).map(readVariation).filter(isName)
    : [];

  const withRoutes = new Set(
    routeExamples
      ? readEntries(routeExamples).map(readVariation).filter(isName)
      : [],
  );

  const canonical = "typical";

  const reads = readsOf(options.root, dir);
  const root = path.join(options.root, "components/root");
  const isRoot = dir === root;
  const isApp = id === "components/app";
  const hasChildren = hasChildComponents(id, allFolders);
  const group = folderGroup(id, hasChildren);
  const title = titleOf(id, hasChildren);
  const isolatedDocs = isRoot || usesOverlay(dir);
  const owned = routes.filter(isOwned.bind(undefined, id));
  const index = routes.find(isIndex.bind(undefined, id));
  const routed = isRoot ? routes.filter(isTop.bind(undefined, routes)) : owned;
  const router = Boolean(routed.length || index);

  const children = routes.filter(
    isOwned.bind(undefined, index?.owner ?? routed[0]?.owner ?? ""),
  );

  const imported = routes;
  const ancestor = routes.filter(contains.bind(undefined, id)).at(-1);
  const pattern = ancestor ? locate(routes, ancestor) : "*";

  const segment = pattern.split("/")[1];

  const topRoute =
    segment && segment !== "*" && !segment.startsWith(":")
      ? `route: ${JSON.stringify(`/${segment}`)}, `
      : "";

  const base = ancestor ? pattern : "";
  const matched = ancestor ? pattern : "/";
  const address = substitute(matched);
  const parameterPattern = matched === address ? undefined : matched;

  const parameterChildren =
    router && parameterPattern && children.some(isKept.bind(undefined, index));

  const hasAddresses = !router && addresses.length > 0;

  const namedMocks = [
    ...(withRoutes.size ? ["routes as routeExamples"] : []),
    ...(hasAddresses ? ["addresses as addressExamples"] : []),
  ];

  const storyAddress = hasAddresses ? "storyAddress" : JSON.stringify(address);

  const parameters = hasAddresses
    ? `, { parameters: { storyAddress = ${JSON.stringify(address)} } }: { parameters: { storyAddress?: string } }`
    : "";

  const render = parameterPattern
    ? `<Render pattern=${JSON.stringify(parameterPattern)} />`
    : "<Render />";

  // Root has no parent, so it has no stage, and its story renders its own providers.
  const stageFile = isRoot ? null : findLayer(dir, "stage");

  const decorators = [
    ...(stageFile ? ["stage"] : []),
    ...(isRoot && router ? [] : ["provide"]),
  ];

  // React Router ranks an index route above the story's own route at the same address, and the
  // story then shows the app's page. That index route stays out; the others remain for navigation.
  const omitted = routes.find(isIndexAt.bind(undefined, routes, ancestor));

  const application = routes.length
    ? `{ element: <Application />, children: [${routes
        .flatMap(printTopKeptRoute.bind(undefined, routes, omitted))
        .join(", ")}] }`
    : "";

  const fallback = application ? `, ${application}` : "";

  // A data router, as the app has: React Router's `Form`, `useSubmit` and `useFetcher` need one.
  const content = router
    ? "<Story />"
    : `<WithRoutes initialEntries={[${storyAddress}]} routes={[{ path: ${storyAddress}, element: ${render} }${fallback}]}><Story /></WithRoutes>`;

  // The story file's own names, which no story's export may take.
  const taken = new Set([
    "RouteData",
    "ComponentProps",
    "Example",
    "FolderDocs",
    "Component",
    "Application",
    "propVariations",
    "routeExamples",
    ...(hasAddresses ? ["addressExamples"] : []),
    "stateExamples",
    "Hold",
    "folder",
    "sources",
    "shown",
    "FrameworkProviders",
    "createAt",
    "OpenFeatureProvider",
    "WithLocale",
    "provide",
    "synchronize",
    "Stage",
    "stage",
    "ComponentType",
    "ready",
    "WithRoutes",
    "Render",
    ...(parameterChildren ? ["loadWithParameters"] : []),
    "mswLoader",
    "start",
    ...mocks.map(nameMocks),
    ...routes.map(nameRoute),
    ...files.map(referenceSource),
  ]);

  const routeStories = !router
    ? []
    : propVariations.length
      ? propVariations.map(describeExample.bind(undefined, taken))
      : (index ? [index] : routed.filter(isDefault)).map(
          describeRoute.bind(undefined, taken),
        );

  if (router && !routeStories.length)
    routeStories.push(describeExample(taken, propVariations[0] ?? "Live"));

  const excluded = [
    ...decorators,
    ...routeStories.map(readRender),
    ...routes.map(nameRoute),
    ...files.map(referenceSource),
  ];

  const isSingle =
    states.length +
      (router ? routeStories.length : Math.max(1, propVariations.length)) ===
    1;

  const lines = [
    HEADER,
    `// From ${posix(path.relative(options.cwd, dir))}: its files, what the framework knows of them, and a story per example.`,
    "import type { ComponentProps } from 'react'",
    `import { FolderDocs } from ${JSON.stringify(module_(target, options.docs))}`,
    `import { synchronize } from ${JSON.stringify(module_(target, path.resolve(import.meta.dirname, "session.ts")))}`,
    `import { ready } from ${JSON.stringify(module_(target, path.resolve(import.meta.dirname, "ready.ts")))}`,
    "import { mswLoader } from 'msw-storybook-addon/csf3'",
    `import { start } from ${JSON.stringify(module_(target, options.network))}`,
    ...mocks.map(importMocks.bind(undefined, target)),
    ...(!isRoot
      ? ['import { OpenFeatureProvider } from "@openfeature/react-sdk"']
      : []),
    `import { ${isRoot && router ? "createAt" : `Render, WithRoutes${parameterChildren ? ", loadWithParameters" : ""}`} } from ${JSON.stringify(module_(target, path.resolve(import.meta.dirname, "router.tsx")))}`,
    ...(!isRoot
      ? imported.map(importRoute.bind(undefined, options.root, target, routes))
      : []),
    ...(!isRoot && application
      ? [
          `import Application from ${JSON.stringify(relative(target, path.join(options.root, "components/app")))}`,
        ]
      : []),
    isRoot
      ? `import { ${router ? "FrameworkRouter" : "FrameworkLayout"} as Component } from ${JSON.stringify(relative(target, root))}`
      : `import Component from ${JSON.stringify(relative(target, dir))}`,
    ...(decorators.length
      ? ["import type { ComponentType } from 'react'"]
      : []),
    ...(stageFile
      ? [
          `import Stage from ${JSON.stringify(module_(target, stageFile))}`,
          "export const stage = (Story: ComponentType) => <Stage><Story /></Stage>",
        ]
      : []),
    ...(!isRoot
      ? [
          `import { FrameworkProviders } from ${JSON.stringify(relative(target, root))}`,
          `import { WithLocale } from ${JSON.stringify(module_(target, path.resolve(import.meta.dirname, "locale.tsx")))}`,
        ]
      : []),
    ...(isRoot && router
      ? []
      : [
          `export const provide = (Story: ComponentType${parameters}) => ${isRoot ? content : `<FrameworkProviders><OpenFeatureProvider><WithLocale>${content}</WithLocale></OpenFeatureProvider></FrameworkProviders>`}`,
        ]),
    ...(withRoutes.size
      ? [
          `import { RouteData } from ${JSON.stringify(module_(target, path.resolve(import.meta.dirname, "../runtime/route.ts")))}`,
        ]
      : []),
    ...(mocksFile && propVariations.length
      ? [
          `import propVariations${namedMocks.length ? `, { ${namedMocks.join(", ")} }` : ""} from ${JSON.stringify(module_(target, mocksFile))}`,
        ]
      : []),
    ...(states.length
      ? [
          `import { Hold } from ${JSON.stringify(module_(target, path.resolve(import.meta.dirname, "statechart.ts")))}`,
        ]
      : []),
    ...(stateFile && stateExamples.size
      ? [
          `import { examples as stateExamples } from ${JSON.stringify(module_(target, stateFile))}`,
        ]
      : []),
    ...files.map(importSource.bind(undefined, target)),
    "",
    `const folder = { ...${JSON.stringify({ files: files.map(describeFile), path: id, reads, title }, null, 2)}, group: ${JSON.stringify(group)} as const }`,
    `const sources = [${files.map(referenceSource).join(", ")}]`,
    "",
    "export default {",
    `  title: ${JSON.stringify(title)},`,
    "  beforeEach: synchronize,",
    "  component: Component,",
    ...(propVariations.includes("typical")
      ? ['  args: propVariations["typical"],']
      : []),
    '  argTypes: { className: { control: "text" } },',
    `  tags: ${JSON.stringify(isSingle ? ["autodocs", "single"] : ["autodocs"])},`,
    ...(!router
      ? [
          "  render: (args: ComponentProps<typeof Component>) => <Component {...args} />,",
        ]
      : []),
    "  loaders: [mswLoader(start)],",
    "  play: ready,",
    ...(decorators.length ? [`  decorators: [${decorators.join(", ")}],`] : []),
    ...(excluded.length
      ? [`  excludeStories: ${JSON.stringify(excluded)},`]
      : []),
    `  parameters: { fullBleed: ${JSON.stringify(isRoot || isApp)}, isRoot: ${JSON.stringify(isRoot)}, ${topRoute}msw: [${mocks.map(nameMocks).map(spread).join(", ")}], docs: { page: () => <FolderDocs key={folder.path} folder={{ ...folder, sources }} />${isolatedDocs ? ", story: { iframeHeight: 540, inline: false }" : ""} } },`,
    "}",
    "",
  ];

  // The component as it runs: with each example of what a parent passes, or with nothing.
  // Each variation checks its args against the component props.
  const variationSet = new Set(propVariations);
  const addressSet = new Set(addresses);

  if (router) {
    const tree = children
      .map(printChild.bind(undefined, routes, id, render, parameterPattern))
      .join(", ");

    const element = index
      ? ""
      : `${base ? `path: ${JSON.stringify(substitute(base))}, ` : ""}element: ${render}, `;

    for (const { address, identifier, name } of routeStories) {
      lines.push(
        isRoot
          ? `export const render${identifier} = (args: ComponentProps<typeof Component>["root"]) => <Component createRouter={createAt.bind(undefined, [${JSON.stringify(address)}])} root={args} />`
          : `export const render${identifier} = (Story: ComponentType) => <WithRoutes initialEntries={[${JSON.stringify(substitute(base + (address === "/" && base ? "" : address)))}]} routes={[{ ${index && base ? `path: ${JSON.stringify(substitute(base))}, ` : ""}${element}children: [${tree}] }${fallback}]}><Story /></WithRoutes>`,
        `export const ${identifier} = { name: ${JSON.stringify(name)}, ${variationSet.has(name) ? `args: propVariations[${JSON.stringify(name)}] satisfies ComponentProps<typeof Component>, ` : ""}${isRoot ? `render: render${identifier}` : `render: (args: ComponentProps<typeof Component>) => <Component {...args} />, decorators: [render${identifier}]`}, ${tag(propVariations.length ? name === "typical" : identifier === routeStories[0]?.identifier, isSingle)} }`,
      );
    }
  } else if (propVariations.length) {
    for (const name of propVariations) {
      const component = "<Component {...args} />";

      const provided = withRoutes.has(name)
        ? `<RouteData value={routeExamples[${JSON.stringify(name)}].data}>${component}</RouteData>`
        : component;

      const location = addressSet.has(name)
        ? `parameters: { storyAddress: addressExamples[${JSON.stringify(name)}] satisfies string }, `
        : "";

      lines.push(
        `export const ${exportName(name, taken)} = { name: ${JSON.stringify(name)}, args: propVariations[${JSON.stringify(name)}] satisfies ComponentProps<typeof Component>, ${location}render: (args: ComponentProps<typeof Component>) => ${provided}, ${tag(name === canonical, isSingle)} }`,
      );
    }
  } else {
    lines.push(
      `export const ${exportName("Live", taken)} = { name: 'Live', ${tag(true, isSingle)} }`,
    );
  }

  for (const state of states) {
    const example = stateExamples.has(state)
      ? ` context={stateExamples[${JSON.stringify(state)}].context}`
      : "";

    lines.push(
      `export const ${exportName(state, taken)} = { name: ${JSON.stringify(state)}, render: (args: ComponentProps<typeof Component>) => <Hold id=${JSON.stringify(id)} state=${JSON.stringify(state)}${example}><Component {...args} /></Hold>, ${tag(false)} }`,
    );
  }

  lines.push("");

  const code = lines.join("\n");

  return lines.filter(isUsedImport.bind(undefined, code)).join("\n");
}

/** A route import stays only when the story renders that route: a route at the story's own address can stay out. */
export const isUsedImport = (code: string, line: string) => {
  const name = /^export const (loadRoute\d+) = /.exec(line)?.[1];

  return (
    !name ||
    code.includes(`lazy: ${name},`) ||
    code.includes(`lazy: ${name} }`) ||
    code.includes(`, ${name})`)
  );
};

export const isSkinFile = ({ layer }: StoryFile) => layer === "skin";

export const readLayer = ({ layer }: StoryFile) => layer;

export const isNotTestLayer = (layer: string) => layer !== "test";

export const summarizeFolder = (
  options: StoriesOptions,
  dir: string,
  allFolders: readonly string[] = [],
  routes: ScannedRoute[] = scanRoutes(options.root),
): OverviewFolder => {
  const id = componentPath(options.root, dir);
  const files = filesOf(dir);
  const stateFile = findLayer(dir, "state");
  const states = stateFile ? readStates(stateFile) : [];
  const mocksFile = findLayer(dir, "mocks");
  const propVariations = readVariations(mocksFile);
  const reads = readsOf(options.root, dir);
  const root = path.join(options.root, "components/root");
  const isRoot = dir === root;
  const owned = routes.filter(isOwned.bind(undefined, id));
  const index = routes.find(isIndex.bind(undefined, id));
  const routed = isRoot ? routes.filter(isTop.bind(undefined, routes)) : owned;
  const router = Boolean(routed.length || index);
  const hasChildren = hasChildComponents(id, allFolders);
  const group = folderGroup(id, hasChildren);
  const title = titleOf(id, hasChildren);

  const canonicalName = router
    ? propVariations.length
      ? propVariations.includes("typical")
        ? "typical"
        : (propVariations[0] ?? "Live")
      : ((index ? [index] : routed.filter(isDefault))[0]?.name ?? "Live")
    : propVariations.length
      ? propVariations.includes("typical")
        ? "typical"
        : (propVariations[0] ?? "Live")
      : "Live";

  const stories =
    states.length +
    (router
      ? propVariations.length ||
        Math.max(1, (index ? [index] : routed.filter(isDefault)).length)
      : Math.max(1, propVariations.length));

  return {
    docsId: toId(title, "docs"),
    files: files.length,
    group,
    layers: [...new Set(files.map(readLayer).filter(isNotTestLayer))],
    path: id,
    reads: reads.all,
    skins: files.filter(isSkinFile).length,
    stories,
    storyId: toId(
      title,
      storyNameFromExport(exportName(canonicalName, new Set())),
    ),
    title,
  };
};

export const overviewFile = (
  options: StoriesOptions,
  target: string,
  folders: OverviewFolder[],
) =>
  [
    'import { Meta } from "@storybook/addon-docs/blocks";',
    `import { OverviewCatalog } from ${JSON.stringify(module_(target, options.overview))};`,
    "",
    '<Meta title="Workshop/Overview" />',
    "",
    `<OverviewCatalog folders={${JSON.stringify(folders)}} {...${JSON.stringify({ brand: options.brand, designSystem: options.designSystem, localeCount: options.localeCount, palette: options.palette, skinCount: options.skinCount })}} />`,
    "",
  ].join("\n");

/**
 * A story file's path segment: a `:name` route folder becomes `param-name`, and `*` becomes
 * `splat`. Vite's file access check refuses a path with a colon, and `*` breaks glob matching.
 * Literal `param-`, `splat` and `literal-` names receive a `literal-` prefix so they cannot
 * collide with route syntax folders.
 */
export const nameSegment = (segment: string) =>
  segment === "*"
    ? "splat"
    : segment.startsWith(":")
      ? `param-${segment.slice(1)}`
      : segment === "splat" ||
          segment.startsWith("param-") ||
          segment.startsWith("literal-")
        ? `literal-${segment}`
        : segment;

/**
 * Writes `<out>/<path>.stories.tsx` for every component folder, and removes those of folders that
 * went. Unchanged files are not rewritten, and each file is renamed into place whole.
 */
export function writeStories(options: StoriesOptions) {
  const expected = new Map<string, string>();
  const skipped = new Set(options.skip);
  const overviewFolders: OverviewFolder[] = [];
  const directories = listComponentFolders(options.root);

  const allFolders = directories.map(
    componentPath.bind(undefined, options.root),
  );

  const routes = scanRoutes(options.root);
  const mocks = folders.listClients(options.root).flatMap(findMocks);

  for (const dir of directories) {
    if (skipped.has(componentPath(options.root, dir))) continue;

    const target = path.join(
      options.out,
      `${componentPath(options.root, dir).split("/").map(nameSegment).join("/")}.stories.tsx`,
    );

    expected.set(
      target,
      storyFile(options, dir, target, allFolders, routes, mocks),
    );
    overviewFolders.push(summarizeFolder(options, dir, allFolders, routes));
  }

  const storyCount = expected.size;

  if (overviewFolders.length) {
    overviewFolders.sort(compareOverview);
    const overviewTarget = path.join(options.out, "overview.mdx");
    expected.set(
      overviewTarget,
      overviewFile(options, overviewTarget, overviewFolders),
    );
  }

  const existing: string[] = [];

  const collect = (dir: string) => {
    if (!isDirectory(dir)) return;

    for (const entry of readdirSync(dir)) {
      const file = path.join(dir, entry);

      if (isDirectory(file)) collect(file);
      else existing.push(file);
    }
  };

  collect(options.out);

  for (const file of existing)
    if (!expected.has(file)) rmSync(file, { force: true });

  for (const [file, source] of expected) {
    if (existsSync(file) && readFileSync(file, "utf8") === source) continue;
    mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, source);
    renameSync(temporary, file);
  }

  return storyCount;
}

export const regenerate = (options: StoriesOptions, file: string) => {
  if (
    path.relative(options.root, file).startsWith("..") ||
    path.basename(file).startsWith(".")
  )
    return;

  writeStories(options);
};

export const refresh = (options: StoriesOptions, file: string) => {
  if (CODE.test(file)) regenerate(options, file);
};

export const watch = (options: StoriesOptions, server: ViteDevServer) => {
  server.watcher.add(options.root);

  for (const event of ["add", "unlink", "addDir", "unlinkDir"])
    server.watcher.on(event, regenerate.bind(undefined, options));

  server.watcher.on("change", refresh.bind(undefined, options));
};

/** A Vite plugin for Storybook's server: the story files follow the folders while it runs. */
export function storiesPlugin(options: StoriesOptions): Plugin[] {
  return [
    msw({ mode: "worker-only" }),
    {
      config: configure.bind(undefined, options),
      configureServer: watch.bind(undefined, options),
      name: "framework:stories",
      transform: {
        handler: markFallbacks.bind(undefined, options),
        order: "post",
      },
    },
  ];
}

export const importsSuspense = (
  specifier: ESTree.ImportDeclaration["specifiers"][number],
) =>
  specifier.type === "ImportSpecifier" &&
  specifier.imported.type === "Identifier" &&
  specifier.imported.name === "Suspense";

export const markFallbacks = (
  options: StoriesOptions,
  code: string,
  file: string,
) => {
  const starts = path.resolve(options.cwd, ".framework-types/routes");

  if (
    (!file.startsWith(`${options.root}/components/`) &&
      !file.startsWith(`${starts}/`)) ||
    file.includes("?")
  )
    return null;

  const output = new MagicString(code);

  for (const statement of parseAst(code, { lang: "tsx" }).body)
    if (
      statement.type === "ImportDeclaration" &&
      statement.source.value === "react" &&
      statement.specifiers.some(importsSuspense)
    )
      markImport(output, statement);
    else if (
      statement.type === "ImportDeclaration" &&
      statement.source.value.endsWith("/runtime/statechart.ts")
    )
      output.overwrite(
        statement.source.start,
        statement.source.end,
        JSON.stringify(path.resolve(import.meta.dirname, "statechart.ts")),
      );

  return output.hasChanged()
    ? { code: output.toString(), map: output.generateMap({ hires: true }) }
    : null;
};

export const nameRoute = (_route: ScannedRoute, index: number) =>
  `loadRoute${index}`;

export const markImport = (
  output: MagicString,
  statement: ESTree.ImportDeclaration,
) => {
  const index = statement.specifiers.findIndex(importsSuspense);
  const specifier = statement.specifiers[index];

  if (!specifier) return;

  const previous = statement.specifiers[index - 1];
  const next = statement.specifiers[index + 1];
  const replacement = `import { Suspense as ${specifier.local.name} } from ${JSON.stringify(path.resolve(import.meta.dirname, "react.ts"))};\n`;

  if (statement.specifiers.length === 1)
    output.overwrite(statement.start, statement.end, replacement);
  else {
    output.prependLeft(statement.start, replacement);
    output.remove(
      previous ? previous.end : specifier.start,
      next && !previous ? next.start : specifier.end,
    );
  }
};

export const readIndex = ({ index }: { index: string }) => index;

/** Storybook shares the app's origin on Pages; its session must use a separate storage area. */
export const configure = (options: StoriesOptions) => ({
  define: { "import.meta.env.VITE_STORYBOOK_SESSION": "true" },
  optimizeDeps: {
    entries: [
      posix(path.join(options.out, "**/*.stories.tsx")),
      ...folders.listClients(options.root).map(readIndex),
    ],
    // Vite's source scan cannot see the imports that framework transforms add.
    include: [
      "@everything-dies/paso-inferior",
      "@formatjs/icu-messageformat-parser",
      "@hookform/resolvers/effect-ts",
      "@tanstack/query-core",
      "@tanstack/react-query",
      "@xstate/react",
      "effect/Predicate",
      "react-error-boundary",
      "react-hook-form",
      "react-intl",
      "react-router/dom",
      "rxjs",
      "xstate",
    ],
  },
  resolve: {
    alias: [
      {
        find: "redux-persist/lib/storage/index.js",
        replacement: "redux-persist/lib/storage/session.js",
      },
    ],
  },
});

export { examplesOf, filesOf, storyFile };

export function isName(name: null | string): name is string {
  return name !== null && name !== "";
}

export function selectExample(field: string, example: ESTree.ObjectProperty) {
  const name = keyName(example);

  const passes = objectsOf(example.value).some(hasField.bind(undefined, field));

  return name && passes ? [name] : [];
}

export function hasField(field: string, value: ESTree.ObjectExpression) {
  return propertiesOf(value).some(matchesField.bind(undefined, field));
}

export function matchesField(field: string, property: ESTree.ObjectProperty) {
  return keyName(property) === field;
}

export function importSource(target: string, file: StoryFile, index: number) {
  return `export const loadSource${index} = () => import(${JSON.stringify(`${relative(target, file.file)}?raw`)})`;
}

export function describeFile({ layer, name }: StoryFile) {
  return { layer, name };
}

export function referenceSource(_entry: StoryFile, index: number) {
  return `loadSource${index}`;
}
