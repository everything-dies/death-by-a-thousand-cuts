// How the framework reads folders. Shared by the Vite plugin (plugin/index.ts) and the
// TypeScript plugin (typescript/), so both agree on what is a component, a client or a service.
// CommonJS, because tsserver loads its plugins with `require`.
const { readdirSync, readFileSync, statSync } = require("node:fs");
const { createRequire } = require("node:module");
const path = require("node:path");

const exportsOf = require("./exports.cjs");

const CODE = /\.(?:[cm]?[jt]sx?)$/;
const TEST = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

/** @param {string} file */
const posix = (file) => file.split(path.sep).join("/");
/** @param {string} file */

const isDirectory = (file) => {
  try {
    return statSync(file, { throwIfNoEntry: false })?.isDirectory() === true;
  } catch {
    return false;
  }
};

/** @param {import("node:fs").Dirent} left @param {import("node:fs").Dirent} right */
const compareEntry = (left, right) =>
  left.name < right.name ? -1 : left.name > right.name ? 1 : 0;

/** A listing is trusted for a folder that has been quiet this long: a later change cannot share its timestamp. */
const SETTLED_MS = 2000;

/** @type {Map<string, { change: number; entries: import("node:fs").Dirent[]; modified: number }>} */
const listings = new Map();

/** The sorted entries of a folder, kept while the folder's own timestamps stay as they were. @param {string} dir */
const readEntries = (dir) => {
  const status = statSync(dir, { throwIfNoEntry: false });
  const known = status && listings.get(dir);

  if (
    known &&
    known.modified === status.mtimeMs &&
    known.change === status.ctimeMs
  )
    return known.entries;

  const entries = readdirSync(dir, { withFileTypes: true }).sort(compareEntry);

  if (status && Date.now() - status.mtimeMs > SETTLED_MS)
    listings.set(dir, {
      change: status.ctimeMs,
      entries,
      modified: status.mtimeMs,
    });
  else listings.delete(dir);

  return entries;
};

/** @param {string} dir @param {import("node:fs").Dirent} entry */
const isEntryDirectory = (dir, entry) =>
  entry.isDirectory() ||
  (entry.isSymbolicLink() && isDirectory(path.join(dir, entry.name)));

const isCode = (entry) =>
  CODE.test(entry) && !TEST.test(entry) && !entry.endsWith(".d.ts");

const stripExtension = (file) => file.replace(CODE, "");

/** The file that holds a layer: `<name>.<ext>`, or `<name>/index.<ext>` once the layer is a folder. */
/** @param {string} dir @param {string} name */
function findLayer(dir, name) {
  if (!isDirectory(dir)) return null;

  for (const entry of readEntries(dir)) {
    const file = path.join(dir, entry.name);

    if (entry.name === name && isEntryDirectory(dir, entry)) {
      const index = readdirSync(file).find(isIndex);

      if (index) return path.join(file, index);
    }

    if (isCode(entry.name) && stripExtension(entry.name) === name) return file;
  }

  return null;
}

/** The nearest route read for a folder without its own, walking through grouping directories. */
/** @param {string} root @param {string} directory @returns {string | null} */
const findRead = (root, directory) => {
  if (!directory.startsWith(root + path.sep)) return null;

  const file =
    path.basename(path.dirname(directory)) === "routes"
      ? findLayer(directory, "async")
      : null;

  const typescript = typescriptFor(root);

  if (
    file &&
    exportsOf.readDefault(
      typescript,
      typescript.createSourceFile(
        file,
        readFileSync(file, "utf8"),
        typescript.ScriptTarget.Latest,
        true,
      ),
    )
  )
    return file;

  return findRead(root, path.dirname(directory));
};

/** A folder below `root`, with a `render` layer and no `index`, is a component. */
/** @param {string} root @param {string} dir */
const isComponentFolder = (root, dir) =>
  dir.startsWith(root + path.sep) &&
  !isFormFolder(root, dir) &&
  isDirectory(dir) &&
  !findLayer(dir, "index") &&
  Boolean(findLayer(dir, "render"));

/** @param {string} root */
function listComponentFolders(root) {
  /** @type {string[]} */
  const folders = [];

  /** @param {string} dir */
  const visit = (dir) => {
    for (const entry of readEntries(dir)) {
      if (entry.name.startsWith(".") || entry.name === "forms") continue;

      if (!isEntryDirectory(dir, entry)) continue;

      const child = path.join(dir, entry.name);

      if (isComponentFolder(root, child)) folders.push(child);
      visit(child);
    }
  };

  const components = path.join(root, "components");

  if (isDirectory(components)) visit(components);

  return folders;
}

/** Form folders are presentational data, never component layers. @param {string} root @param {string} dir */
const isFormFolder = (root, dir) =>
  path.relative(root, dir).split(path.sep).includes("forms");

/** @param {string} directory */
function listForms(directory) {
  const parent = path.join(directory, "forms");

  if (!isDirectory(parent)) return [];

  const names = readdirSync(parent)
    .sort()
    .filter(isFormDirectory.bind(undefined, parent));

  for (const name of names) {
    const duplicate = names.find(collidesForm.bind(undefined, name));

    if (duplicate)
      throw new Error(
        `${path.join(parent, name)} and ${path.join(parent, duplicate)}: duplicate form identifier ${camelCase(name)}`,
      );
  }

  return names.map(describeForm.bind(undefined, parent));
}

/** @param {string} first @param {string} second */
const collidesForm = (first, second) =>
  first !== second && camelCase(first) === camelCase(second);

/** @param {string} parent @param {string} name */
const isFormDirectory = (parent, name) => isDirectory(path.join(parent, name));

/** @param {string} parent @param {string} name */
function describeForm(parent, name) {
  const directory = path.join(parent, name);
  const defaults = findLayer(directory, "index");
  const schema = findLayer(directory, "schema");

  if (!defaults || !schema)
    throw new Error(
      `${directory}: a form needs index.ts defaults and schema.ts validation`,
    );

  return {
    defaults,
    name: camelCase(name),
    options: findLayer(directory, "options"),
    schema,
  };
}

/**
 * The exported `Props` in a component's `types` or `props` layer states what a parent passes.
 * The generated declaration and the injected types both read this declaration.
 */
/** @param {string} dir */
function declaredProps(dir) {
  for (const name of ["types", "props"]) {
    const file = findLayer(dir, name);

    if (file && exportsProps(dir, file)) return file;
  }

  return null;
}

/**
 * The exported `Events` in a component's `types.ts` states what each flow event carries.
 * The injected types read this declaration.
 */
/** @param {string} dir */
function declaredEvents(dir) {
  const file = findLayer(dir, "types");

  return file && exportsType(dir, file, "Events") ? file : null;
}

/** Whether a file exports a type named `Props`. @param {string} dir @param {string} file */
const exportsProps = (dir, file) => exportsType(dir, file, "Props");

/**
 * Whether a file exports a type of this name, read from its code: `export type Name`,
 * `export interface Name`, or the name in an `export { … }` list. A comment or a string that looks
 * like one is not code.
 * @param {string} dir @param {string} file @param {string} name
 */
function exportsType(dir, file, name) {
  const ts = typescriptFor(dir);

  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    false,
  );

  return declaresType(ts, source, name);
}

/**
 * Whether parsed code exports a type of this name.
 * @param {typeof import("typescript")} ts @param {import("typescript").SourceFile} source @param {string} name
 */
function declaresType(ts, source, name) {
  return source.statements.some(exportsDeclaration.bind(undefined, ts, name));
}

/** A component's identity: its folder's path from the root, such as `components/app`. */
/** @param {string} root @param {string} dir */
const componentPath = (root, dir) => posix(path.relative(root, dir));

/** Named route segments at or above a folder, excluding ordinary component names. */
/** @param {string} folder */
const readParameters = (folder) =>
  readRoute(folder).filter(isParameter).map(readParameter);

/** @param {string} folder */
const readRoute = (folder) =>
  [...posix(folder).matchAll(/(?:^|\/)routes\/([^/]+)/g)].map(
    readRouteSegment.bind(undefined, posix(folder)),
  );

/** @param {string} folder @param {RegExpMatchArray} match */
const readRouteSegment = (folder, match) => ({
  folder: folder.slice(0, (match.index ?? 0) + match[0].length),
  name: match[1] ?? "",
});

/** @param {{ name: string }} segment */
const isParameter = (segment) => /^:[A-Za-z_]\w*$/.test(segment.name);

/** @param {{ name: string }} segment */
const readParameter = (segment) => segment.name.slice(1);

/** A folder name as a property name: `socket.io` → `socketIo`, `single-file` → `singleFile`. */
/** @param {string} segment */
const camelCase = (segment) =>
  segment
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map(capitalize)
    .join("");

/** CSS.escape, for the characters a folder path holds. */
/** @param {string} value */
const escapeIdentifier = (value) => Array.from(value, escapeCharacter).join("");

/** @param {string} value */
const selector = (value) => `.${escapeIdentifier(value)}`;

/**
 * `clients/<folder>/index.ts`. A folder with no index groups
 * the clients below it, which services reach by path: `clients/rest/axios` is `clients.rest.axios`.
 * `folder` is the client's path below `clients/`, segments joined by `/`.
 */
/** @param {string} root */
function listClients(root) {
  const dir = path.join(root, "clients");

  if (!isDirectory(dir)) return [];

  /** @param {string} relative @returns {{ folder: string; index: string }[]} */
  const visit = (relative) =>
    readdirSync(path.join(dir, relative))
      .sort()
      .flatMap(visitClient.bind(undefined, relative, dir, visit));

  return visit("");
}

/** The name services see a client under: its path, each folder in camel case. */
function clientName(client) {
  return client.folder.split("/").map(camelCase).join(".");
}

/** Services in the root and in each folder's services directory. */
const listServices = (root) => {
  /** @type {{ index: string; segments: string[] }[]} */
  const services = [];

  const directories = [
    path.join(root, "services"),
    ...directoriesBelow(path.join(root, "components")),
  ].filter(isServicesDirectory.bind(undefined, root));

  for (const directory of directories) visitServices(services, directory, []);

  return services;
};

/** @param {string} root @param {string} directory */
const isServicesDirectory = (root, directory) =>
  path.basename(directory) === "services" &&
  isDirectory(directory) &&
  findServiceRoot(root, path.join(directory, "index.ts")) === directory;

/** @param {string} root @param {string} file */
const findServiceRoot = (root, file) => {
  const parts = relativeTo(root, file).split("/");
  const index = parts.indexOf("services");

  return index >= 0 &&
    (parts[0] === "services" || parts[0] === "components") &&
    !parts.slice(0, index).some(isServiceHelper)
    ? path.join(root, ...parts.slice(0, index + 1))
    : undefined;
};

const isServiceHelper = (name) => ["forms", "helpers", "style"].includes(name);

/** @param {{ index: string; segments: string[] }[]} services @param {string} directory @param {string[]} segments */
const visitServices = (services, directory, segments) => {
  const index = segments.length ? findLayer(directory, "index") : null;

  if (index) services.push({ index, segments });

  for (const entry of readEntries(directory)) {
    if (entry.name.startsWith(".") || !isEntryDirectory(directory, entry))
      continue;

    visitServices(services, path.join(directory, entry.name), [
      ...segments,
      entry.name,
    ]);
  }
};

/** @param {{ index: string; segments: readonly string[] }} service */
const serviceOwner = (service) =>
  path.resolve(
    path.dirname(service.index),
    ...service.segments.map(parentDirectory),
    "..",
  );

const parentDirectory = () => "..";

/** @param {string} file @param {{ index: string; segments: readonly string[] }} service */
const seesService = (file, service) =>
  file.startsWith(serviceOwner(service) + path.sep);

/** @param {readonly { index: string; segments: string[] }[]} services @param {string} file */
const visibleServices = (services, file) =>
  services.filter(seesService.bind(undefined, file));

/** Named exports cannot hide a child service folder. The source can include unsaved edits.
 * @param {string} root @param {import("typescript").SourceFile} source
 */
const serviceConflicts = (root, source) => {
  const serviceRoot = findServiceRoot(root, source.fileName);

  if (
    !serviceRoot ||
    stripExtension(path.basename(source.fileName)) !== "index"
  )
    return [];

  const typescript = typescriptFor(root);
  const options = { allowJs: true, noLib: true, noResolve: true };
  const host = typescript.createCompilerHost(options);

  const program = typescript.createProgram([source.fileName], options, {
    ...host,
    getSourceFile: readServiceSource.bind(undefined, source),
  });

  const checker = program.getTypeChecker();
  const symbol = checker.getSymbolAtLocation(source);
  const directory = path.dirname(source.fileName);

  const service = {
    index: source.fileName,
    segments: path.relative(serviceRoot, directory).split(path.sep),
  };

  const services = listServices(root);

  return symbol
    ? checker
        .getExportsOfModule(symbol)
        .flatMap(
          findServiceConflict.bind(undefined, directory, service, services),
        )
    : [];
};

/** @param {import("typescript").SourceFile} source @param {string} file */
const readServiceSource = (source, file) =>
  file === source.fileName ? source : undefined;

/** @param {string} directory @param {{ index: string; segments: string[] }} service
 * @param {{ index: string; segments: string[] }[]} services @param {import("typescript").Symbol} symbol
 */
const findServiceConflict = (directory, service, services, symbol) => {
  if (symbol.name === "default") return [];

  const child = readdirSync(directory).find(
    matchesServiceExport.bind(undefined, directory, symbol.name),
  );

  const node = symbol.declarations?.[0];

  const children = services
    .filter(conflictsWithExport.bind(undefined, service, symbol.name))
    .map(readServiceIndex);

  const targets = children.length
    ? children
    : child
      ? [path.join(directory, child)]
      : [];

  return node
    ? targets.map(describeServiceConflict.bind(undefined, symbol.name, node))
    : [];
};

const readServiceIndex = (service) => service.index;

const describeServiceConflict = (name, node, child) => ({ child, name, node });

/** @param {{ index: string; segments: string[] }} service @param {string} name
 * @param {{ index: string; segments: string[] }} child
 */
const conflictsWithExport = (service, name, child) =>
  child.segments.length > service.segments.length &&
  service.segments.every(matchesServiceSegment.bind(undefined, child)) &&
  camelCase(child.segments[service.segments.length] ?? "") === name &&
  (seesService(child.index, service) || seesService(service.index, child));

const matchesServiceSegment = (service, segment, index) =>
  camelCase(service.segments[index] ?? "") === camelCase(segment);

/** @param {string} directory @param {string} name @param {string} child */
const matchesServiceExport = (directory, name, child) =>
  !child.startsWith(".") &&
  camelCase(child) === name &&
  isDirectory(path.join(directory, child));

/** @param {string} skins */
function listSkinsIn(skins) {
  if (!isDirectory(skins)) return [];

  /** @type {Set<string>} */
  const names = new Set(
    readdirSync(skins)
      .filter(isSkinLayer.bind(undefined, skins))
      .map(stripExtension),
  );

  return [...names]
    .sort()
    .map(describeSkinLayer.bind(undefined, skins))
    .filter(hasFile);
}

/** `style/skins/<name>/index.ts` (or `style/skins/<name>.ts`), each loaded on demand. */
/** @param {string} dir */
function listSkins(dir) {
  return listSkinsIn(path.join(dir, "style", "skins"));
}

/** `render/skins/<name>/index.tsx` (or `render/skins/<name>.tsx`), each loaded on demand. */
/** @param {string} dir */
function listRenderSkins(dir) {
  return listSkinsIn(path.join(dir, "render", "skins"));
}

/** Resolves the owning component folder from `<componentDir>/render/skins/<name>.<ext>` or `<componentDir>/render/skins/<name>/index.<ext>`. */
/** @param {string} root @param {string} file */
function findRenderSkinOwner(root, file) {
  const base = path.basename(file);

  if (!isCode(base)) return null;

  const parent = path.dirname(file);

  const skins =
    path.basename(parent) === "skins"
      ? parent
      : isIndex(base) && path.basename(path.dirname(parent)) === "skins"
        ? path.dirname(parent)
        : null;

  if (!skins) return null;

  const render = path.dirname(skins);

  if (path.basename(render) !== "render") return null;

  const componentDir = path.dirname(render);

  return isComponentFolder(root, componentDir) ? componentDir : null;
}

/** @param {import("typescript")} typescript @param {import("typescript").Expression} expression */
const unwrapOptions = (typescript, expression) =>
  typescript.isAsExpression(expression) ||
  typescript.isParenthesizedExpression(expression)
    ? unwrapOptions(typescript, expression.expression)
    : expression;

/** @param {import("typescript")} typescript @param {import("typescript").Node} node */
const isDefaultOptions = (typescript, node) =>
  typescript.isExportAssignment(node);

/** @param {import("typescript")} typescript @param {string} file @param {import("typescript").Expression} node */
const readOption = (typescript, file, node) => {
  if (!typescript.isStringLiteral(node) || !node.text)
    throw new Error(`${file}: each option must be a nonempty string name.`);

  return node.text;
};

/** A slice can declare its complete list as `export default ["name", …] as const`. @param {string} directory */
function readOptions(directory) {
  const file = findLayer(directory, "options");

  if (!file) return null;
  const typescript = typescriptFor(directory);

  const source = typescript.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    typescript.ScriptTarget.Latest,
    true,
  );

  const statement = source.statements.find(
    isDefaultOptions.bind(undefined, typescript),
  );

  const expression =
    statement && typescript.isExportAssignment(statement)
      ? unwrapOptions(typescript, statement.expression)
      : null;

  if (
    !expression ||
    !typescript.isArrayLiteralExpression(expression) ||
    !expression.elements.length
  )
    throw new Error(
      `${file}: default-export a nonempty array of string names, with as const.`,
    );

  const names = expression.elements.map(
    readOption.bind(undefined, typescript, file),
  );

  if (new Set(names).size !== names.length)
    throw new Error(`${file}: each option name must occur once.`);

  return { file, names };
}

/** @param {string} name */
function normalizeLocale(name) {
  try {
    return new Intl.Locale(name).toString();
  } catch {
    return name;
  }
}

/** @param {string} directory @param {string} entry */
const isSkinEntry = (directory, entry) =>
  !entry.startsWith(".") &&
  (isDirectory(path.join(directory, entry)) || isCode(entry));

/** @param {string} root @param {{ file: string, names: string[] }} options @param {{ file: string, name: string }} entry */
const checkOption = (root, options, { file, name }) =>
  options.names.includes(name)
    ? []
    : [
        {
          file: relativeTo(root, file),
          message: `name "${name}" is not in the list ${relativeTo(root, options.file)} (${options.names.join(", ")})`,
        },
      ];

/** @param {string} skins */
const readSkinEntries = (skins) =>
  isDirectory(skins)
    ? readdirSync(skins)
        .filter(isSkinEntry.bind(undefined, skins))
        .map(describeSkin.bind(undefined, skins))
    : [];

/** @param {string} root @param {{ file: string, names: string[] }} options @param {"locale" | "skin"} kind @param {string} directory */
function checkOptions(root, options, kind, directory) {
  const translations = path.join(directory, "i18n");

  return kind === "locale"
    ? (isDirectory(translations)
        ? readdirSync(translations)
            .filter(isTranslation)
            .map(describeTranslation.bind(undefined, translations))
        : []
      ).flatMap(checkOption.bind(undefined, root, options))
    : [
        path.join(directory, "style", "skins"),
        path.join(directory, "render", "skins"),
      ]
        .flatMap(readSkinEntries)
        .flatMap(checkOption.bind(undefined, root, options));
}

/** @param {string} entry */
const isTranslation = (entry) => entry.endsWith(".json");

/** @param {string} directory @param {string} entry */
const describeTranslation = (directory, entry) => ({
  file: path.join(directory, entry),
  name: normalizeLocale(entry.slice(0, -5)),
});

/** @param {string} directory @param {string} entry */
const describeSkin = (directory, entry) => ({
  file: path.join(directory, entry),
  name: stripExtension(entry),
});

/** @param {string} root */
function checkNames(root) {
  const directories = directoriesBelow(path.join(root, "components"));

  const locales = readOptions(
    path.join(root, "store/slices/settings/i18n/locale"),
  );

  const skins = readOptions(
    path.join(root, "store/slices/settings/style/skin"),
  );

  return [
    ...(locales
      ? directories.flatMap(
          checkOptions.bind(undefined, root, locales, "locale"),
        )
      : []),
    ...(skins
      ? directories.flatMap(checkOptions.bind(undefined, root, skins, "skin"))
      : []),
  ];
}

const LAYER_NAMES = [
  "acl",
  "activity",
  "telemetry",
  "render",
  "stage",
  "props",
  "async",
  "failure",
  "handlers",
  "shortcuts",
  "state",
  "i18n",
  "placeholder",
  "error",
];

const JSX_FILE = /\.[jt]sx$/;

/** TypeScript, the project's own if it has one, for the checks that read source. Loaded on first use. */
let typescript;

const typescriptFor = (root) => {
  if (!typescript) {
    let resolved;

    try {
      resolved = require.resolve("typescript", { paths: [root] });
    } catch {
      resolved = require.resolve("typescript");
    }

    typescript = require(resolved);
  }

  return typescript;
};

/**
 * What makes a rendering layer file hold more than one component: JSX outside its default
 * export, or an element whose tag is a component declared in the file itself. Each as
 * `{ line, what }`.
 */
function secondComponents(root, file) {
  const ts = typescriptFor(root);

  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );

  const line = (node) =>
    source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

  const isJsx = (node) =>
    ts.isJsxElement(node) ||
    ts.isJsxSelfClosingElement(node) ||
    ts.isJsxFragment(node);

  const hasJsx = (node) =>
    isJsx(node) ||
    Boolean(ts.forEachChild(node, visitJsx.bind(undefined, hasJsx)));

  const nameOf = (statement) =>
    statement.name?.text ??
    statement.declarationList?.declarations
      .map(readDeclaration.bind(undefined, source))
      .join(", ");

  const found = [];

  for (const statement of source.statements)
    if (!exportsOf.isDefault(ts, statement) && hasJsx(statement))
      found.push({
        line: line(statement),
        what: `JSX outside the default export (${nameOf(statement) ?? "a statement"})`,
      });

  // A declaration that defines a component: a function or class, or a call that wraps one
  // (`memo(() => …)`). An alias (`const Icon = open ? Up : Down`) renders an imported component.
  const functionLike = (node) =>
    node &&
    (ts.isArrowFunction(node) ||
      ts.isFunctionExpression(node) ||
      ts.isClassExpression(node));

  const definesComponent = (node) =>
    ts.isFunctionDeclaration(node) ||
    ts.isClassDeclaration(node) ||
    (ts.isVariableDeclaration(node) &&
      (functionLike(node.initializer) ||
        (node.initializer &&
          ts.isCallExpression(node.initializer) &&
          node.initializer.arguments.some(functionLike))));

  const declared = new Set();

  const collect = (node) => {
    if (
      definesComponent(node) &&
      node.name &&
      ts.isIdentifier(node.name) &&
      /^[A-Z]/.test(node.name.text)
    )
      declared.add(node.name.text);
    ts.forEachChild(node, collect);
  };

  collect(source);

  const tags = (node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      ts.isIdentifier(node.tagName)
    )
      if (declared.has(node.tagName.text))
        found.push({
          line: line(node),
          what: `<${node.tagName.text}>, a component declared in this file`,
        });
    ts.forEachChild(node, tags);
  };

  tags(source);

  return found;
}

/** Inline event handlers in a render: every event a render wires is a handler of its folder's handlers.ts. */
function inlineHandlers(root, file) {
  const ts = typescriptFor(root);

  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );

  const found = [];

  const visit = (node) => {
    if (
      ts.isJsxAttribute(node) &&
      /^on[A-Z]/.test(node.name.text) &&
      node.initializer &&
      ts.isJsxExpression(node.initializer)
    ) {
      let expression = node.initializer.expression;

      while (
        expression &&
        (ts.isParenthesizedExpression(expression) ||
          ts.isAsExpression(expression) ||
          ts.isSatisfiesExpression(expression))
      )
        expression = expression.expression;

      if (
        expression &&
        (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression))
      )
        found.push(
          source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
        );
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
}

/** Named handler exports should say what happens, not which event calls them. */
function eventNamedHandlers(root, file) {
  /** @type {typeof import("typescript")} */
  const ts = typescriptFor(root);

  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );

  const found = [];

  const check = (name, node) => {
    if (/^(?:on|handle)[A-Z]/.test(name))
      found.push({
        line:
          source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
        name,
      });
  };

  for (const statement of source.statements) {
    if (exportsOf.hasValues(ts, statement))
      for (const declaration of statement.declarationList.declarations)
        if (ts.isIdentifier(declaration.name))
          check(declaration.name.text, declaration.name);
  }

  return found;
}

/**
 * Handler exports whose dependencies cannot be read from their source, so the handler depends on
 * everything it is given and is a new function at every render: one whose parameter is not
 * destructured or has a rest element, and one that is not a function written in the file.
 */
function unreadableHandlers(root, file) {
  /** @type {typeof import("typescript")} */
  const ts = typescriptFor(root);

  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );

  const found = [];

  const line = (node) =>
    source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

  const check = (name, fn, node) => {
    if (!fn || !ts.isArrowFunction(fn))
      return void found.push({
        line: line(node),
        name,
        why: "is not a function written in this file",
      });
    const parameter = fn.parameters[0];

    if (!parameter) return;

    if (!ts.isObjectBindingPattern(parameter.name))
      found.push({
        line: line(node),
        name,
        why: "takes a parameter that is not destructured",
      });
    else if (parameter.name.elements.some(hasRest))
      found.push({
        line: line(node),
        name,
        why: "takes the rest of what it is given (`...`)",
      });
  };

  for (const statement of source.statements)
    if (exportsOf.hasValues(ts, statement))
      for (const declaration of statement.declarationList.declarations)
        if (ts.isIdentifier(declaration.name))
          check(
            declaration.name.text,
            declaration.initializer,
            declaration.name,
          );

  return found;
}

/**
 * Locale inputs a component can subscribe to when one of its layers reads them.
 */
const SOURCES = ["intl", "locale", "i18n"];

/** The layers shown in a component's place: while it loads, and when it fails. Read only on request. */
const FALLBACK_LAYERS = ["placeholder", "error"];

/** One JSON value describes the declarations and reads that authorize a folder's generated work. */
/** @param {string} root @param {string} directory */
function featuresOf(root, directory) {
  const read = layerOf(root, directory, "async");

  return {
    acl: layerOf(root, directory, "acl"),
    activity: layerOf(root, directory, "activity"),
    async: read,
    error: layerOf(root, directory, "error"),
    failure: layerOf(root, directory, "failure"),
    forms: listForms(directory),
    handlers: layerOf(root, directory, "handlers"),
    i18n: layerOf(root, directory, "i18n"),
    placeholder: layerOf(root, directory, "placeholder"),
    props: layerOf(root, directory, "props"),
    render: layerOf(root, directory, "render"),
    renderSkins: listRenderSkins(directory).map(
      describeRenderSkin.bind(undefined, root),
    ),
    route: {
      outlet: isDirectory(path.join(directory, "routes")),
      read: read.callable ? read.file : findRead(root, path.dirname(directory)),
      split: isSplitRoute(root, directory),
    },
    shortcuts: layerOf(root, directory, "shortcuts"),
    skins: listSkins(directory),
    state: layerOf(root, directory, "state"),
    style: layerOf(root, directory, "style"),
    telemetry: layerOf(root, directory, "telemetry"),
    translations: listTranslations(directory),
  };
}

/** @param {string} root @param {{ file: string | null, name: string }} entry */
const describeRenderSkin = (root, { file, name }) => ({
  ...inspectLayer(root, "render", file),
  name,
});

/** @param {string} root @param {string} directory @param {string} layer */
const layerOf = (root, directory, layer) =>
  inspectLayer(root, layer, findLayer(directory, layer));

/** @param {string} root @param {string} layer @param {string | null} file */
const inspectLayer = (root, layer, file) => {
  const typescript = typescriptFor(root);
  /** @type {Set<string>} */
  const read = new Set();
  /** @type {Set<string>} */
  const named = new Set();

  const source = file
    ? typescript.createSourceFile(
        file,
        readFileSync(file, "utf8"),
        typescript.ScriptTarget.Latest,
        true,
        JSX_FILE.test(file)
          ? typescript.ScriptKind.TSX
          : typescript.ScriptKind.TS,
      )
    : undefined;

  const roles =
    source && layer === "telemetry"
      ? source.statements.flatMap(
          telemetryDeclarations.bind(undefined, typescript),
        )
      : [];

  let callable = false;

  if (source && layer === "telemetry")
    callable = roles.some(isTelemetryCallable.bind(undefined, typescript));
  else if (source && layer === "handlers")
    callable = source.statements.some(
      exportsOf.hasValues.bind(undefined, typescript),
    );
  else if (source)
    callable = Boolean(exportsOf.readDefault(typescript, source));

  const declared = Boolean(
    source?.statements.some(typescript.isExportAssignment),
  );

  if (source && layer === "telemetry")
    for (const role of roles)
      if (
        role.name.text === "describe" &&
        role.initializer &&
        typescript.isArrowFunction(role.initializer) &&
        role.initializer.parameters[0]
      )
        collect(
          typescript,
          read,
          named,
          true,
          false,
          role.initializer.parameters[0].name,
        );

  if (source && layer !== "telemetry" && (layer !== "state" || callable))
    for (const called of exportsOf.read(
      typescript,
      source,
      layer === "handlers" || layer === "state",
    ))
      if (called.parameters[0])
        collect(
          typescript,
          read,
          named,
          layer !== "async",
          layer === "state",
          called.parameters[0].name,
        );

  return {
    callable,
    declared,
    effect: Boolean(
      source &&
      !(callable || (["i18n", "style"].includes(layer) && declared)) &&
      source.statements.some(exportsOf.isRuntime.bind(undefined, typescript)),
    ),
    file,
    hasDefault: Boolean(
      source &&
      source.statements.some(require("./callable-export.cjs").isDefault),
    ),
    hasDescribe: roles.some(isTelemetryRole.bind(undefined, "describe")),
    hasListen: roles.some(isTelemetryRole.bind(undefined, "listen")),
    hasMatch: roles.some(isTelemetryRole.bind(undefined, "match")),
    reads: [...named].sort(),
    sources: SOURCES.filter(read.has.bind(read)),
  };
};

/** @param {typeof import("typescript")} ts @param {import("typescript").Statement} statement */
const telemetryDeclarations = (ts, statement) =>
  exportsOf.hasValues(ts, statement)
    ? [...statement.declarationList.declarations].filter(
        telemetryIdentifier.bind(undefined, ts),
      )
    : [];

/** @param {typeof import("typescript")} ts @param {import("typescript").VariableDeclaration} declaration */
const telemetryIdentifier = (ts, declaration) =>
  ts.isIdentifier(declaration.name);

/** @param {string} name @param {import("typescript").VariableDeclaration} declaration */
const isTelemetryRole = (name, declaration) =>
  declaration.name.getText() === name;

/** @param {typeof import("typescript")} ts @param {import("typescript").VariableDeclaration} declaration */
const isTelemetryCallable = (ts, declaration) =>
  ["describe", "listen"].includes(declaration.name.getText()) &&
  Boolean(
    declaration.initializer && ts.isArrowFunction(declaration.initializer),
  );

/** @param {string} root @param {string} directory */
const isSplitRoute = (root, directory) =>
  path.basename(directory) !== "index" &&
  path.basename(path.dirname(directory)) === "routes" &&
  isComponentFolder(root, path.dirname(path.dirname(directory)));

/**
 * The top-level names the first parameter of each function the framework calls in a component's
 * files destructures: `({ async, intl }) => …` reads `async` and `intl`. The framework calls the
 * default export of each file and the named exports of `handlers.ts` and `state.ts`. State functions
 * read prepared values below `props`. The async read receives
 * only the application injection. A helper that a file exports for itself or its tests is
 * not passed the injection. A parameter that is not destructured may read every available source.
 * When props.ts shapes the inputs, the render reads the folder's messages directly.
 * Callable declarations (`calls`) include zero-argument exports. Inactive runtime modules (`effects`)
 * keep their authored effects through ordinary imports.
 * Returns the sources each file reads and all of them, each in SOURCES order, and every name
 * each file destructures (`*` for a parameter that is not destructured):
 * `{ all: ['intl'], byLayer: { props: ['intl'], async: [] }, names: { props: ['intl', 'async'] } }`.
 */
/** @param {string} root @param {string} directory @param {boolean} [fallbacks] @param {ReturnType<typeof featuresOf>} [features] */
function readsOf(
  root,
  directory,
  fallbacks = false,
  features = featuresOf(root, directory),
) {
  const layers = [
    "props",
    "async",
    "handlers",
    "shortcuts",
    "state",
    "render",
    "telemetry",
    ...(fallbacks ? FALLBACK_LAYERS : []),
  ];

  /** @type {Record<string, string[]>} */
  const byLayer = {};
  /** @type {Record<string, string[]>} */
  const names = {};
  /** @type {Record<string, boolean>} */
  const calls = {};

  for (const layer of layers) {
    const feature = features[layer];

    if (!feature.file) continue;

    const entries =
      layer === "render" ? [feature, ...features.renderSkins] : [feature];

    const readSources = new Set();
    const readNames = new Set();

    for (const entry of entries) {
      // A layer that names nothing (`(props) => …`) is given what its folder's files provide, and no
      // more: the language comes from the folder's own i18n file.
      const provided = entry.reads.includes("*")
        ? entry.sources.filter(isProvided.bind(undefined, features))
        : entry.sources;

      for (const source of provided.filter(acceptSource.bind(undefined, layer)))
        readSources.add(source);

      for (const name of entry.reads) readNames.add(name);
    }

    byLayer[layer] = SOURCES.filter(readSources.has.bind(readSources));
    names[layer] = [...readNames].sort();
    calls[layer] = feature.callable;
  }

  return {
    all: SOURCES.filter(isRead.bind(undefined, byLayer)),
    byLayer,
    calls,
    effects: [...layers, "i18n", "style"].flatMap(
      readEffect.bind(undefined, features),
    ),
    names,
  };
}

/** @param {ReturnType<typeof featuresOf>} features @param {string} layer */
const readEffect = (features, layer) =>
  features[layer].effect && features[layer].file ? [features[layer].file] : [];

/** @param {Record<string, string[]>} layers @param {string} source */
const isRead = (layers, source) =>
  Object.entries(layers).some(readsSource.bind(undefined, source));

/** @param {string} source @param {[string, string[]]} entry */
const readsSource = (source, [layer, reads]) =>
  !FALLBACK_LAYERS.includes(layer) && reads.includes(source);

/**
 * Whether a layer is given a source it names: `props.ts` never takes `i18n` (the render reads the
 * folder's messages itself); every other layer gets what it names, a render beside a
 * `props.ts` included.
 * @param {string} layer @param {string} source
 */
const acceptSource = (layer, source) =>
  !(layer === "props" && source === "i18n");

/** A binding's authored key, including literal computed keys; unknown keys keep every input. */
/** @param {typeof import("typescript")} typescript @param {import("typescript").Node} node */
const readKey = (typescript, node) => {
  const key = typescript.isComputedPropertyName(node) ? node.expression : node;

  return typescript.isStringLiteralLike(key) ||
    typescript.isNumericLiteral(key) ||
    (!typescript.isComputedPropertyName(node) && typescript.isIdentifier(key))
    ? key.text
    : undefined;
};

/**
 * Whether a folder's own files provide a language source to a layer that names nothing: its i18n
 * file, whose provider holds the folder's messages and react-intl's `intl`.
 * @param {ReturnType<typeof featuresOf>} features @param {string} source
 */
const isProvided = (features, source) =>
  SOURCES.includes(source) && features.i18n.declared;

/** @param {Set<string>} read @param {Set<string> | undefined} named @param {boolean} followsLocale */
const includeAll = (read, named, followsLocale) => {
  if (followsLocale) for (const source of SOURCES) read.add(source);
  named?.add("*");
};

/**
 * State functions receive prepared values below `props`.
 * An opaque binding may read every input; an alias keeps the authored property's key.
 * @param {typeof import("typescript")} typescript
 * @param {Set<string>} read @param {Set<string> | undefined} named
 * @param {boolean} followsLocale @param {boolean} nested
 * @param {import("typescript").BindingName} binding
 */
const collect = (typescript, read, named, followsLocale, nested, binding) => {
  if (!typescript.isObjectBindingPattern(binding)) {
    includeAll(read, named, followsLocale);

    return;
  }

  for (const element of binding.elements) {
    const key = readKey(typescript, element.propertyName ?? element.name);

    if (element.dotDotDotToken || key === undefined) {
      includeAll(read, named, followsLocale);
      continue;
    }

    named?.add(key);

    if (nested) {
      if (key === "props")
        collect(typescript, read, named, followsLocale, false, element.name);
    } else if (followsLocale) read.add(key);
  }
};

/**
 * The messages of a component's `i18n.ts`, read without running it: its default export must be
 * an object literal whose leaves are strings (ICU messages) or functions, nested in objects as
 * deep as the author likes. Returns each leaf's path (`empty/actions/clear`) with its text or
 * `null` for a function, validation issues by line, and source ranges for the string literals.
 */
/** @param {string} root @param {string} file @param {string} code */
function messagesOf(root, file, code = readFileSync(file, "utf8")) {
  const ts = typescriptFor(root);
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);

  const line = (node) =>
    source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

  const leaves = new Map();
  /** @type {{ line: number; message: string }[]} */
  const issues = [];
  /** @type {{ end: number; start: number; text: string }[]} */
  const literals = [];

  const unwrap = (node) => {
    while (
      node &&
      (ts.isParenthesizedExpression(node) ||
        ts.isAsExpression(node) ||
        ts.isSatisfiesExpression(node))
    )
      node = node.expression;

    return node;
  };

  const walk = (object, at) => {
    for (const property of object.properties) {
      if (
        !ts.isPropertyAssignment(property) ||
        !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
      ) {
        issues.push({
          line: line(property),
          message:
            "a message is written as `name: value`, so its path can be read without running the file",
        });
        continue;
      }

      const path = [...at, property.name.text];
      const value = unwrap(property.initializer);

      if (
        ts.isStringLiteral(value) ||
        ts.isNoSubstitutionTemplateLiteral(value)
      ) {
        leaves.set(path.join("/"), value.text);
        literals.push({
          end: value.end,
          start: value.getStart(source),
          text: value.text,
        });
      } else if (ts.isArrowFunction(value) || ts.isFunctionExpression(value))
        leaves.set(path.join("/"), null);
      else if (ts.isObjectLiteralExpression(value)) walk(value, path);
      else
        issues.push({
          line: line(property),
          message: `\`${path.join(".")}\` is neither a string, a function nor an object of them`,
        });
    }
  };

  const exported = source.statements.find(
    isDefaultAssignment.bind(undefined, ts),
  );

  const object = exported && unwrap(exported.expression);

  if (!object || !ts.isObjectLiteralExpression(object))
    issues.push({
      line: exported ? line(exported) : 1,
      message: "default-exports no object literal of messages",
    });
  else walk(object, []);

  return { issues, leaves, literals };
}

/** @type {{ parse: ((message: string) => unknown) | undefined }} */
const icuParser = { parse: undefined };

function parseMessage(message) {
  // An ES module, which Node loads with `require` from 20.19 on. Required from this file's own
  // path: Vite bundles its config, this file with it, and a bare `require` there resolves wrongly.
  const parse =
    icuParser.parse ??
    (icuParser.parse = createRequire(__filename)(
      "@formatjs/icu-messageformat-parser",
    ).parse);

  return parse(message);
}

/** A message's ICU arguments and tags, as sorted names; `null` with the reason when it does not parse. */
function icuNames(message) {
  /** @type {Set<string>} */
  const names = new Set();

  const visit = (elements) => {
    for (const element of elements) {
      if (element.type === 0 || element.type === 7) continue;
      names.add(
        element.type === 8 ? `<${element.value}>` : `{${element.value}}`,
      );

      if (element.options)
        for (const option of Object.values(element.options))
          visit(option.value);

      if (element.children) visit(element.children);
    }
  };

  try {
    visit(parseMessage(message));

    return { names: [...names].sort() };
  } catch (error) {
    return { error: error.message };
  }
}

/**
 * The translation files of a component folder: `i18n/<lowercase locale>.json`, each a flat object whose
 * keys are the folder's path and the message's path (`components/catalogue/empty/title`).
 */
/** @param {string} dir */
function listTranslations(dir) {
  const folder = path.join(dir, "i18n");

  if (!isDirectory(folder)) return [];

  return readdirSync(folder)
    .sort()
    .filter(isMessages)
    .map(describeMessages.bind(undefined, folder));
}

/**
 * What is wrong with a component's messages and their translations: `i18n.ts` that cannot be read
 * as data, and translation files that miss a message, name one `i18n.ts` lacks, or change its
 * ICU arguments or tags. Each as `{ file, message }`.
 */
function i18nProblems(root, dir) {
  const file = findLayer(dir, "i18n");

  if (!file)
    return listTranslations(dir).length
      ? [
          {
            file: posix(path.relative(root, path.join(dir, "i18n"))),
            message: "holds translations, but the folder has no i18n.ts",
          },
        ]
      : [];
  const found = [];
  const relative = (target) => posix(path.relative(root, target));
  const { issues, leaves } = messagesOf(root, file);

  for (const issue of issues)
    found.push({
      file: `${relative(file)}:${issue.line}`,
      message: issue.message,
    });
  const base = componentPath(root, dir);

  for (const [key, text] of leaves) {
    if (text === null) continue;
    const icu = icuNames(text);

    if (icu.error)
      found.push({
        file: relative(file),
        message: `\`${key}\` is not an ICU message: ${icu.error}`,
      });
  }

  for (const { file: translations, locale } of listTranslations(dir)) {
    let entries;

    try {
      entries = JSON.parse(readFileSync(translations, "utf8"));
    } catch (error) {
      found.push({
        file: relative(translations),
        message: `is not JSON: ${error.message}`,
      });
      continue;
    }

    if (!entries || Object(entries) !== entries || Array.isArray(entries)) {
      found.push({
        file: relative(translations),
        message: "is not an object of messages",
      });
      continue;
    }

    for (const [key, value] of Object.entries(entries)) {
      const own = key.startsWith(`${base}/`)
        ? key.slice(base.length + 1)
        : null;

      if (own === null)
        found.push({
          file: relative(translations),
          message: `"${key}" is not a message of ${base}: its keys start with "${base}/"`,
        });
      else if (!leaves.has(own))
        found.push({
          file: relative(translations),
          message: `"${key}" names a message i18n.ts does not have`,
        });
      else if (leaves.get(own) === null)
        found.push({
          file: relative(translations),
          message: `"${key}" translates a function, which is not translated`,
        });
      else if (Object.prototype.toString.call(value) !== "[object String]")
        found.push({
          file: relative(translations),
          message: `"${key}" is not a string`,
        });
      else {
        const source = icuNames(leaves.get(own));
        const translated = icuNames(value);

        if (translated.error)
          found.push({
            file: relative(translations),
            message: `"${key}" is not an ICU message: ${translated.error}`,
          });
        else if (!source.error) {
          const lost = (source.names ?? []).filter(
            isMissingName.bind(undefined, translated),
          );

          const added = (translated.names ?? []).filter(
            isMissingSource.bind(undefined, source),
          );

          if (lost.length)
            found.push({
              file: relative(translations),
              message: `"${key}" loses ${lost.join(", ")}`,
            });

          if (added.length)
            found.push({
              file: relative(translations),
              message: `"${key}" adds ${added.join(", ")}, which i18n.ts does not pass`,
            });
        }
      }
    }

    for (const [key, text] of leaves) {
      if (text !== null && !Object.hasOwn(entries, `${base}/${key}`))
        found.push({
          file: relative(translations),
          message: `misses "${base}/${key}" (${locale})`,
        });
    }
  }

  return found;
}

/**
 * The convention mistakes that would otherwise fail silently or far from their cause:
 * each names the file and the rule. The Vite plugin shows them as warnings; `npm run typecheck`
 * (typescript/check.cjs) fails on them, since agents run the type check.
 */
/** @param {string} root */
/** @param {string} root @param {string} file */
const relativeTo = (root, file) => posix(path.relative(root, file));

/** Whether a folder is a stylesheet's, or inside one: its files are styles, not layers. @param {string} dir */
const isStyleFolder = (dir) =>
  path.basename(dir) === "style" || dir.includes(`${path.sep}style${path.sep}`);

/** Whether a folder is `render/skins` or inside one: its files are render skins, not component folders. @param {string} dir */
const isSkinSubfolder = (dir) =>
  /(?:^|\/)render\/skins(?:\/|$)/.test(posix(dir));

/**
 * Every folder below `dir`, depth first in name order, without hidden ones.
 * @param {string} dir
 * @returns {string[]}
 */
function directoriesBelow(dir) {
  if (!isDirectory(dir)) return [];

  /** @type {string[]} */
  const found = [];

  for (const entry of readEntries(dir)) {
    if (entry.name.startsWith(".") || !isEntryDirectory(dir, entry)) continue;

    const child = path.join(dir, entry.name);
    found.push(child, ...directoriesBelow(child));
  }

  return found;
}

/**
 * Every code file below `dir`, depth first in name order, without hidden entries.
 * @param {string} dir
 * @returns {string[]}
 */
function codeFilesBelow(dir) {
  if (!isDirectory(dir)) return [];

  /** @type {string[]} */
  const found = [];

  for (const entry of readEntries(dir)) {
    if (entry.name.startsWith(".")) continue;

    const child = path.join(dir, entry.name);

    if (isEntryDirectory(dir, entry)) found.push(...codeFilesBelow(child));
    else if (isCode(entry.name)) found.push(child);
  }

  return found;
}

/**
 * The code files directly in `dir`, in name order, without hidden ones.
 * @param {string} dir
 * @returns {string[]}
 */
function codeFilesIn(dir) {
  if (!isDirectory(dir)) return [];

  /** @type {string[]} */
  const found = [];

  for (const entry of readEntries(dir)) {
    if (entry.name.startsWith(".") || !isCode(entry.name)) continue;

    if (!isEntryDirectory(dir, entry)) found.push(path.join(dir, entry.name));
  }

  return found;
}

/** The client folders: the folders directly in `clients`. @param {string} root */
const clientFolders = (root) => {
  const clients = path.join(root, "clients");

  if (!isDirectory(clients)) return [];

  return readdirSync(clients)
    .sort()
    .map(joinClient.bind(undefined, clients))
    .filter(isDirectory);
};

/**
 * What is wrong with one folder below `components`, from its own files: layer names, a render
 * beside an index, layers without a render, handlers, and messages.
 * @param {string} root @param {string} dir
 * @returns {{ file: string; message: string }[]}
 */
function componentProblems(root, dir) {
  if (isFormFolder(root, dir) || isSkinSubfolder(dir)) return [];
  /** @type {{ file: string; message: string }[]} */
  const found = [];
  const relative = (file) => relativeTo(root, file);
  const entries = readdirSync(dir).filter(isCode);

  for (const entry of entries) {
    const base = stripExtension(entry);
    const layer = LAYER_NAMES.find(matchesLayer.bind(undefined, base));

    if (layer && base !== layer)
      found.push({
        file: relative(path.join(dir, entry)),
        message: `rename to ${layer}${entry.slice(base.length)}: layer files are lower case`,
      });
  }

  const render = findLayer(dir, "render");
  const index = findLayer(dir, "index");

  if (render && index)
    found.push({
      file: relative(dir),
      message:
        "has both render and index: a folder with an index is left alone, so its render is not used",
    });

  const layers = LAYER_NAMES.filter(isPresentLayer.bind(undefined, dir));

  if (!render && !index && layers.length)
    found.push({
      file: relative(dir),
      message: `has ${layers.map(describeLayer).join(", ")} but no render.tsx, so it is not a component`,
    });
  const handlers = findLayer(dir, "handlers");

  if (handlers)
    for (const { line, name } of eventNamedHandlers(root, handlers))
      found.push({
        file: `${relative(handlers)}:${line}`,
        message: `handler ${name} names an event: name it for what it does`,
      });

  if (handlers)
    for (const { line, name, why } of unreadableHandlers(root, handlers))
      found.push({
        file: `${relative(handlers)}:${line}`,
        message: `handler ${name} ${why}, so what it reads cannot be told and it is a new function at every render: write it as \`({ services }) => (event) => …\`, destructuring what it uses`,
      });

  if (isComponentFolder(root, dir)) found.push(...i18nProblems(root, dir));

  return found;
}

/** What is wrong with one client folder. @param {string} root @param {string} dir */
/** Whether a folder is a client, or groups one somewhere below it. @param {string} dir @returns {boolean} */
const holdsClients = (dir) =>
  Boolean(findLayer(dir, "index")) ||
  readdirSync(dir).some(holdsChildClients.bind(undefined, dir));

function clientProblems(root, dir) {
  return holdsClients(dir)
    ? []
    : [
        {
          file: relativeTo(root, dir),
          message: "is not a client: it has no index",
        },
      ];
}

/** The component layers whose functions the framework calls. */
const FUNCTION_LAYERS = [
  "acl",
  "activity",
  "telemetry",
  "props",
  "async",
  "failure",
  "handlers",
  "shortcuts",
  "render",
  "placeholder",
  "error",
  "state",
];

/** @param {string} dir @param {string} file @param {string} name */
const isLayer = (dir, file, name) => findLayer(dir, name) === file;

/** @param {string} root @param {string} file @param {string} dir */
const isCalledFile = (root, file, dir) => {
  const parts = relativeTo(root, dir).split("/");

  if (findServiceRoot(root, file) && !parts.includes("helpers"))
    return isLayer(dir, file, "index");

  if (parts[0] === "components")
    return (
      !isStyleFolder(dir) &&
      isComponentFolder(root, dir) &&
      (FUNCTION_LAYERS.some(isLayer.bind(undefined, dir, file)) ||
        findRenderSkinOwner(root, file) === dir)
    );

  if (parts.includes("helpers")) return false;

  if ((parts[0] === "clients" || parts[0] === "services") && parts.length >= 2)
    return isLayer(dir, file, "index");

  return (
    parts[0] === "store" &&
    parts[1] === "slices" &&
    !parts.slice(2).some(isSliceHelper) &&
    ["index", "reducers"].some(isLayer.bind(undefined, dir, file))
  );
};

/** @param {string} name */
const isSliceHelper = (name) =>
  ["index", "reducers", "selectors"].includes(name);

/** @param {string} root @param {string} file */
const isFunctionLayer = (root, file) => {
  const skinOwner = findRenderSkinOwner(root, file);

  return (
    (skinOwner !== null && isCalledFile(root, file, skinOwner)) ||
    [path.dirname(file), path.dirname(path.dirname(file))].some(
      isCalledFile.bind(undefined, root, file),
    )
  );
};

/** @param {import("typescript").SourceFile} source @param {string} file @param {import("typescript").Node} node @param {boolean} defaultExport */
const reportExport = (source, file, node, defaultExport) => ({
  file: `${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`,
  message: `uses \`${node.getText(source).split("\n")[0]}\`: write ${defaultExport ? "`export default (...) => …`" : "`export const name = …`"}`,
});

/** @param {import("typescript").SourceFile} source @param {string} file @param {import("typescript").ExportDeclaration} statement @param {import("typescript").ExportSpecifier} element */
const reportSpecifier = (source, file, statement, element) =>
  element.isTypeOnly
    ? []
    : [reportExport(source, file, statement, element.name.text === "default")];

/** @param {typeof import("typescript")} typescript @param {import("typescript").SourceFile} source @param {string} file @param {import("typescript").Statement} statement */
const checkExport = (typescript, source, file, statement) => {
  if (typescript.isExportAssignment(statement))
    return exportsOf.isDefault(typescript, statement)
      ? []
      : [reportExport(source, file, statement, true)];

  if (typescript.isExportDeclaration(statement)) {
    if (statement.isTypeOnly) return [];

    return statement.exportClause &&
      typescript.isNamedExports(statement.exportClause)
      ? statement.exportClause.elements.flatMap(
          reportSpecifier.bind(undefined, source, file, statement),
        )
      : [reportExport(source, file, statement, false)];
  }

  if (
    !exportsOf.hasModifier(
      typescript,
      statement,
      typescript.SyntaxKind.ExportKeyword,
    ) ||
    typescript.isTypeAliasDeclaration(statement) ||
    typescript.isInterfaceDeclaration(statement) ||
    exportsOf.isNamed(typescript, statement)
  )
    return [];

  return [
    reportExport(
      source,
      file,
      statement,
      exportsOf.hasModifier(
        typescript,
        statement,
        typescript.SyntaxKind.DefaultKeyword,
      ),
    ),
  ];
};

/** Noncanonical runtime exports in a layer, named with their replacement. @param {string} root @param {string} file */
const exportProblems = (root, file) => {
  const typescript = typescriptFor(root);

  const source = typescript.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    typescript.ScriptTarget.Latest,
    true,
    JSX_FILE.test(file) ? typescript.ScriptKind.TSX : typescript.ScriptKind.TS,
  );

  return source.statements.flatMap(
    checkExport.bind(undefined, typescript, source, relativeTo(root, file)),
  );
};

/** Use injected types for promise reads, and authored declarations for boundary checks. */
const createProgram = (typescript, root, files, injected = true) => {
  const config = typescript.findConfigFile(root, typescript.sys.fileExists);

  const parsed = config
    ? typescript.parseJsonConfigFileContent(
        typescript.readConfigFile(config, typescript.sys.readFile).config,
        typescript.sys,
        path.dirname(config),
      )
    : undefined;

  const options = {
    ...parsed?.options,
    allowJs: true,
    module: typescript.ModuleKind.ESNext,
    moduleResolution: typescript.ModuleResolutionKind.Bundler,
    noLib: !injected || parsed?.options.noLib,
    paths: {
      ...parsed?.options.paths,
      "@/*": [path.join(root, "*")],
      framework: [path.join(__dirname, "../runtime/index.ts")],
    },
    strictNullChecks: true,
    target: typescript.ScriptTarget.ESNext,
    types: injected ? parsed?.options.types : [],
  };

  const { createTransformer } = require("#framework/typescript/transform.cjs");

  const transformer = createTransformer(typescript, {
    cache: true,
    root,
    runtime: path.join(__dirname, "../runtime/index.ts"),
  });

  const host = typescript.createCompilerHost(options);
  const read = host.getSourceFile.bind(host);

  return typescript.createProgram({
    host: {
      ...host,
      getSourceFile: injected
        ? readTyped.bind(undefined, typescript, transformer, read)
        : read,
    },
    options,
    rootNames: files,
  });
};

const inspectTypes = (
  typescript,
  root,
  file,
  injected = true,
  program = createProgram(typescript, root, [file], injected),
) => ({
  checker: program.getTypeChecker(),
  source: program.getSourceFile(file),
});

/**
 * One compiler program owns the source files and types for the whole convention check.
 * @param {string} root @param {string[]} files @param {import("typescript").Program} [existing]
 * @returns {{ file: string; message: string }[]}
 */
const inspectFiles = (root, files, existing) => {
  const program = existing ?? createProgram(typescriptFor(root), root, files);

  return files.flatMap(checkFile.bind(undefined, root, program));
};

const readTyped = (
  typescript,
  transformer,
  read,
  file,
  version,
  ...parameters
) => {
  if (!transformer.isLayer(file)) return read(file, version, ...parameters);

  // A layer is parsed once, as the transformer rewrites it, never as it was written.
  const text = typescript.sys.readFile(file);

  return text === undefined
    ? undefined
    : typescript.createSourceFile(
        file,
        transformer.transform(file, text).text,
        version,
        true,
      );
};

const promisesOnly = (typescript, checker, type) => {
  if (type.isUnion())
    return type.types.every(promisesOnly.bind(undefined, typescript, checker));

  const awaited = checker.getAwaitedType(type);

  return (
    !(type.flags & (typescript.TypeFlags.Any | typescript.TypeFlags.Unknown)) &&
    awaited !== undefined &&
    awaited !== type
  );
};

const returnsPromise = (typescript, root, file, program) => {
  const { checker, source } = inspectTypes(
    typescript,
    root,
    file,
    true,
    program,
  );

  const callable = source && exportsOf.readDefault(typescript, source);
  const signature = callable && checker.getSignatureFromDeclaration(callable);

  return Boolean(
    signature &&
    promisesOnly(
      typescript,
      checker,
      checker.getReturnTypeOfSignature(signature),
    ),
  );
};

/** Import aliases retain the declaration of their operation, including through re-exports. */
const isOperation = (typescript, checker, root, symbol) => {
  const target =
    symbol.flags & typescript.SymbolFlags.Alias
      ? checker.getAliasedSymbol(symbol)
      : symbol;

  const declaration = target.valueDeclaration;
  const file = declaration?.getSourceFile().fileName;

  return Boolean(
    file &&
    findServiceRoot(root, file) &&
    !relativeTo(root, file).split("/").includes("helpers") &&
    stripExtension(path.basename(file)) === "index",
  );
};

const importsOperation = (typescript, checker, root, binding) => {
  const symbol =
    !binding.isTypeOnly && checker.getSymbolAtLocation(binding.name);

  return Boolean(symbol && isOperation(typescript, checker, root, symbol));
};

const readsOperations = (typescript, root, file, source, program) => {
  if (!hasImport(typescript, source)) return false;

  const typed = inspectTypes(typescript, root, file, false, program);

  return readsImport(typescript, typed.checker, root, typed.source);
};

const isLiteralImport = (typescript, node) =>
  typescript.isCallExpression(node) &&
  node.expression.kind === typescript.SyntaxKind.ImportKeyword &&
  node.arguments[0] &&
  typescript.isStringLiteralLike(node.arguments[0]);

const hasImport = (typescript, node) =>
  typescript.isImportDeclaration(node) ||
  isLiteralImport(typescript, node) ||
  Boolean(typescript.forEachChild(node, hasImport.bind(undefined, typescript)));

const readsImport = (typescript, checker, root, node) => {
  if (isLiteralImport(typescript, node)) {
    const symbol = checker.getSymbolAtLocation(node.arguments[0]);

    return Boolean(
      symbol &&
      checker
        .getExportsOfModule(symbol)
        .some(isOperation.bind(undefined, typescript, checker, root)),
    );
  }

  if (!typescript.isImportDeclaration(node))
    return Boolean(
      typescript.forEachChild(
        node,
        readsImport.bind(undefined, typescript, checker, root),
      ),
    );

  const clause = node.importClause;

  if (!clause || clause.isTypeOnly) return false;

  const bindings = clause.namedBindings;

  return Boolean(
    (clause.name && importsOperation(typescript, checker, root, clause)) ||
    (bindings &&
      (typescript.isNamespaceImport(bindings)
        ? checker
            .getTypeAtLocation(bindings.name)
            .getProperties()
            .some(isOperation.bind(undefined, typescript, checker, root))
        : bindings.elements.some(
            importsOperation.bind(undefined, typescript, checker, root),
          ))),
  );
};

/** A services marker is a read of the injection, not an unrelated object property. */
const readsServices = (typescript, checker, callable) => {
  const parameter = callable.parameters[0];

  if (!parameter) return false;

  if (typescript.isObjectBindingPattern(parameter.name))
    return parameter.name.elements.some(namesServices);

  return (
    typescript.isIdentifier(parameter.name) &&
    accessesServices(
      typescript,
      checker,
      checker.getSymbolAtLocation(parameter.name),
      callable.body,
    )
  );
};

const namesServices = (element) =>
  (element.propertyName ?? element.name).text === "services";

const accessesServices = (typescript, checker, parameter, node) => {
  if (
    (typescript.isPropertyAccessExpression(node) ||
      typescript.isElementAccessExpression(node)) &&
    typescript.isIdentifier(node.expression) &&
    checker.getSymbolAtLocation(node.expression) === parameter &&
    (typescript.isPropertyAccessExpression(node)
      ? node.name.text
      : node.argumentExpression?.text) === "services"
  )
    return true;

  return Boolean(
    typescript.forEachChild(
      node,
      accessesServices.bind(undefined, typescript, checker, parameter),
    ),
  );
};

const readsServicesIn = (typescript, root, file, source, program) => {
  if (readsOperations(typescript, root, file, source, program)) return true;

  const callables = exportsOf.read(typescript, source, true);

  if (callables.some(destructuresServices.bind(undefined, typescript)))
    return true;

  if (!callables.some(takesIdentifier.bind(undefined, typescript)))
    return false;

  const typed = inspectTypes(typescript, root, file, false, program);

  return exportsOf
    .read(typescript, typed.source, true)
    .some(readsServices.bind(undefined, typescript, typed.checker));
};

const destructuresServices = (typescript, callable) =>
  callable.parameters[0] &&
  typescript.isObjectBindingPattern(callable.parameters[0].name) &&
  callable.parameters[0].name.elements.some(namesServices);

const takesIdentifier = (typescript, callable) =>
  callable.parameters[0] &&
  typescript.isIdentifier(callable.parameters[0].name);

/** The async boundary conventions share the existing folder check and its parsed source. */
const injectionProblems = (root, file, program) => {
  const directory =
    findRenderSkinOwner(root, file) ??
    (stripExtension(path.basename(file)) === "index"
      ? path.dirname(path.dirname(file))
      : path.dirname(file));

  if (!isComponentFolder(root, directory)) return [];

  const typescript = typescriptFor(root);

  const source = typescript.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    typescript.ScriptTarget.Latest,
    true,
  );

  const asynchronous = findLayer(directory, "async") === file;
  const activity = findLayer(directory, "activity") === file;
  const failure = findLayer(directory, "failure") === file;
  const telemetry = findLayer(directory, "telemetry") === file;
  const read = exportsOf.readDefault(typescript, source);
  const found = [];

  if (asynchronous && read && !returnsPromise(typescript, root, file, program))
    found.push({
      file: relativeTo(root, file),
      message:
        "a read must return a promise: give the read a Promise return type, for example `export default async (...) => …`",
    });

  if (
    !asynchronous &&
    !activity &&
    !failure &&
    !telemetry &&
    readsServicesIn(typescript, root, file, source, program)
  )
    found.push({
      file: relativeTo(root, file),
      message:
        "only async.ts reads services: move the operation into async.ts, then read `async: { name }` in state.ts or handlers.ts, or the read's answer as `routes.data`",
    });

  return found;
};

const checkFile = (root, program, file) => fileProblems(root, file, program);

/**
 * What is wrong with one code file: every component is a component folder's render, which holds
 * one component and no inline handler.
 * @param {string} root @param {string} file
 * @returns {{ file: string; message: string }[]}
 */
function fileProblems(root, file, program) {
  const found = [
    ...(isFunctionLayer(root, file) ? exportProblems(root, file) : []),
    ...injectionProblems(root, file, program),
  ];

  if (!JSX_FILE.test(file)) return found;
  const skinOwner = findRenderSkinOwner(root, file);
  const base = stripExtension(path.basename(file));

  const directory =
    skinOwner ??
    (base === "index" ? path.dirname(path.dirname(file)) : path.dirname(file));

  const layer = skinOwner
    ? "render"
    : base === "index"
      ? path.basename(path.dirname(file))
      : base;

  if (
    ["error", "placeholder", "stage"].includes(layer) &&
    isComponentFolder(root, directory)
  )
    return found;

  if (layer !== "render" || !isComponentFolder(root, directory))
    return [
      ...found,
      {
        file: relativeTo(root, file),
        message:
          "holds JSX outside a component folder's render: give each component its own folder with a render.tsx",
      },
    ];

  return [
    ...found,
    ...secondComponents(root, file).map(
      describeSecondComponent.bind(undefined, root, file),
    ),
    ...inlineHandlers(root, file).map(
      describeInlineHandler.bind(undefined, root, file),
    ),
  ];
}

/**
 * Names that more than one entry would take, each with the entries that take it, in order.
 * @template Entry
 * @param {readonly Entry[]} entries @param {(entry: Entry) => string} nameOf
 * @returns {{ name: string; owners: Entry[] }[]}
 */
function sharedNames(entries, nameOf) {
  return [...new Set(entries.map(nameOf))].flatMap(
    describeDuplicate.bind(undefined, entries, nameOf),
  );
}

/**
 * What is wrong with the folders directly in a services folder: two that become one property of
 * the services, such as `one-two` and `one_two`, both `oneTwo`.
 * @param {string} root @param {string} dir
 */
function serviceNameProblems(root, dir) {
  const children = isDirectory(dir)
    ? readdirSync(dir).sort().filter(isVisibleDirectory.bind(undefined, dir))
    : [];

  return sharedNames(children, camelCase).map(
    describeFolderCollision.bind(undefined, root, dir),
  );
}

/**
 * What is wrong with the clients together: two that services would see under one name.
 * @param {string} root
 */
function clientNameProblems(root) {
  return sharedNames(listClients(root), clientName).map(
    describeClientCollision,
  );
}

/** The folders whose code files are checked, including the session slices. */
const CHECKED_LAYERS = ["components", "services", "clients", "store/slices"];

/**
 * Everything the conventions find wrong below `root`, each as `{ file, message }`: folders first
 * (components, services, clients), then code files.
 * @param {string} root
 */
const readFiles = (root, layer) => codeFilesBelow(path.join(root, layer));

function problems(root, program) {
  return [
    ...checkNames(root),
    ...directoriesBelow(path.join(root, "components"))
      .filter(isNotStyle)
      .flatMap(componentProblems.bind(undefined, root)),
    ...clientFolders(root).flatMap(clientProblems.bind(undefined, root)),
    ...[
      path.join(root, "services"),
      ...directoriesBelow(path.join(root, "services")),
    ].flatMap(serviceNameProblems.bind(undefined, root)),
    ...clientNameProblems(root),
    ...inspectFiles(
      root,
      CHECKED_LAYERS.flatMap(readFiles.bind(undefined, root)),
      program,
    ),
  ];
}

/**
 * What the conventions find wrong in the given folders' own files, as `problems` would list them
 * for those folders: what a change inside them can alter. A folder that no longer exists, or a
 * hidden one, has none.
 * @param {string} root @param {readonly string[]} dirs
 */
function problemsIn(root, dirs) {
  const present = [...new Set(dirs)]
    .filter(isCheckedDirectory.bind(undefined, root))
    .sort();

  const below = (layer) =>
    present.filter(isBelowLayer.bind(undefined, root, layer));

  const checked = present.filter(isCheckedLayer.bind(undefined, root));

  return [
    ...checkNames(root),
    ...below("components")
      .filter(isNotStyle)
      .flatMap(componentProblems.bind(undefined, root)),
    ...present
      .filter(isClientDirectory.bind(undefined, root))
      .flatMap(clientProblems.bind(undefined, root)),
    ...present
      .filter(isServiceDirectory.bind(undefined, root))
      .flatMap(serviceNameProblems.bind(undefined, root)),
    ...(present.some(isClientsDirectory.bind(undefined, root))
      ? clientNameProblems(root)
      : []),
    ...inspectFiles(root, checked.flatMap(codeFilesIn)),
  ];
}

module.exports = {
  acceptSource,
  accessesServices,
  camelCase,
  capitalize,
  CHECKED_LAYERS,
  checkExport,
  checkFile,
  checkNames,
  checkOption,
  checkOptions,
  clientFolders,
  clientName,
  clientNameProblems,
  clientProblems,
  CODE,
  codeFilesBelow,
  codeFilesIn,
  collect,
  collidesForm,
  compareEntry,
  componentPath,
  componentProblems,
  conflictsWithExport,
  createProgram,
  declaredEvents,
  declaredProps,
  declaresType,
  describeClientCollision,
  describeDuplicate,
  describeFolderCollision,
  describeForm,
  describeInlineHandler,
  describeLayer,
  describeMessages,
  describeRenderSkin,
  describeSecondComponent,
  describeServiceConflict,
  describeSkin,
  describeSkinLayer,
  describeTranslation,
  destructuresServices,
  directoriesBelow,
  escapeCharacter,
  escapeIdentifier,
  eventNamedHandlers,
  expandCode,
  expandDirectory,
  exportProblems,
  exportsDeclaration,
  exportsProps,
  exportsType,
  FALLBACK_LAYERS,
  featuresOf,
  fileProblems,
  findLayer,
  findRead,
  findRenderSkinOwner,
  findServiceConflict,
  findServiceRoot,
  FUNCTION_LAYERS,
  hasFile,
  hasImport,
  hasRest,
  holdsChildClients,
  holdsClients,
  i18nProblems,
  icuNames,
  icuParser,
  importsOperation,
  includeAll,
  injectionProblems,
  inlineHandlers,
  inspectFiles,
  inspectLayer,
  inspectTypes,
  isBelowLayer,
  isCalledFile,
  isCheckedDirectory,
  isCheckedLayer,
  isClientDirectory,
  isClientsDirectory,
  isCode,
  isComponentFolder,
  isDefaultAssignment,
  isDefaultOptions,
  isDirectory,
  isEntryDirectory,
  isFormDirectory,
  isFormFolder,
  isFunctionLayer,
  isHiddenSegment,
  isIndex,
  isLayer,
  isLayerDirectory,
  isLiteralImport,
  isMessages,
  isMissingName,
  isMissingSource,
  isNotStyle,
  isOperation,
  isParameter,
  isPresentLayer,
  isProvided,
  isRead,
  isRegularFile,
  isServiceDirectory,
  isServiceHelper,
  isServicesDirectory,
  isSkinEntry,
  isSkinLayer,
  isSkinSubfolder,
  isSliceHelper,
  isSplitRoute,
  isStyleFolder,
  isTelemetryCallable,
  isTelemetryRole,
  isTranslation,
  isVisible,
  isVisibleCode,
  isVisibleDirectory,
  joinClient,
  joinDirectory,
  JSX_FILE,
  LAYER_NAMES,
  layerOf,
  listClients,
  listComponentFolders,
  listForms,
  listRenderSkins,
  listServices,
  listSkins,
  listSkinsIn,
  listTranslations,
  matchesElement,
  matchesLayer,
  matchesName,
  matchesServiceExport,
  matchesServiceSegment,
  messagesOf,
  namesServices,
  normalizeLocale,
  parentDirectory,
  parseMessage,
  posix,
  problems,
  problemsIn,
  promisesOnly,
  readClientFolder,
  readDeclaration,
  readEffect,
  readEntries,
  readFiles,
  readKey,
  readOption,
  readOptions,
  readParameter,
  readParameters,
  readRoute,
  readRouteSegment,
  readServiceIndex,
  readServiceSource,
  readSkinEntries,
  readsImport,
  readsOf,
  readsOperations,
  readsServices,
  readsServicesIn,
  readsSource,
  readTyped,
  relativeTo,
  reportExport,
  reportSpecifier,
  returnsPromise,
  secondComponents,
  seesService,
  selector,
  serviceConflicts,
  serviceNameProblems,
  serviceOwner,
  sharedNames,
  SOURCES,
  stripExtension,
  takesIdentifier,
  telemetryDeclarations,
  telemetryIdentifier,
  TEST,
  typescript,
  typescriptFor,
  unreadableHandlers,
  unwrapOptions,
  visibleServices,
  visitClient,
  visitJsx,
  visitServices,
};

function isIndex(child) {
  return isCode(child) && stripExtension(child) === "index";
}

function exportsDeclaration(typescript, name, statement) {
  return (
    ((typescript.isTypeAliasDeclaration(statement) ||
      typescript.isInterfaceDeclaration(statement)) &&
      statement.name.text === name &&
      exportsOf.hasModifier(
        typescript,
        statement,
        typescript.SyntaxKind.ExportKeyword,
      )) ||
    (typescript.isExportDeclaration(statement) &&
      statement.exportClause !== undefined &&
      typescript.isNamedExports(statement.exportClause) &&
      statement.exportClause.elements.some(
        matchesElement.bind(undefined, name),
      ))
  );
}

function matchesElement(name, element) {
  return element.name.text === name;
}

function capitalize(word, index) {
  return (
    (index === 0
      ? word.charAt(0).toLowerCase()
      : word.charAt(0).toUpperCase()) + word.slice(1)
  );
}

function escapeCharacter(character, index) {
  if (/[A-Za-z_\u0080-￿-]/.test(character)) return character;

  if (/[0-9]/.test(character))
    return index === 0 ? `\\3${character} ` : character;

  return `\\${character}`;
}

function visitClient(relative, directory, visit, entry) {
  const folder = relative ? `${relative}/${entry}` : entry;
  const client = path.join(directory, folder);

  if (!isDirectory(client)) return [];

  const index = findLayer(client, "index");

  return index ? [{ folder, index }] : visit(folder);
}

function isSkinLayer(skins, entry) {
  return isDirectory(path.join(skins, entry)) || isCode(entry);
}

/** @param {string} skins @param {string} name */
function describeSkinLayer(skins, name) {
  return { file: findLayer(skins, name), name };
}

function hasFile(skin) {
  return skin.file;
}

function visitJsx(hasJsx, child) {
  return hasJsx(child) || undefined;
}

function readDeclaration(source, declaration) {
  return declaration.name.getText(source);
}

function hasRest(element) {
  return element.dotDotDotToken;
}

function isDefaultAssignment(typescript, statement) {
  return typescript.isExportAssignment(statement) && !statement.isExportEquals;
}

function isMessages(entry) {
  return entry.endsWith(".json");
}

function describeMessages(folder, entry) {
  return {
    file: path.join(folder, entry),
    locale: normalizeLocale(entry.slice(0, -".json".length)),
  };
}

function isMissingName(translated, name) {
  return !(translated.names ?? []).includes(name);
}

function isMissingSource(source, name) {
  return !(source.names ?? []).includes(name);
}

function isVisible(entry) {
  return !entry.startsWith(".");
}

function joinDirectory(directory, entry) {
  return path.join(directory, entry);
}

function expandDirectory(child) {
  return [child, ...directoriesBelow(child)];
}

function expandCode(directory, entry) {
  const child = path.join(directory, entry);

  if (isDirectory(child)) return codeFilesBelow(child);

  return isCode(entry) ? [child] : [];
}

function isVisibleCode(entry) {
  return !entry.startsWith(".") && isCode(entry);
}

function isRegularFile(file) {
  return !isDirectory(file);
}

function joinClient(clients, entry) {
  return path.join(clients, entry);
}

function matchesLayer(base, name) {
  return name === base.toLowerCase();
}

function isPresentLayer(directory, name) {
  return name !== "render" && findLayer(directory, name);
}

function describeLayer(name) {
  return `${name}.*`;
}

function holdsChildClients(directory, entry) {
  return (
    isDirectory(path.join(directory, entry)) &&
    holdsClients(path.join(directory, entry))
  );
}

/** @param {string} root @param {string} file @param {{ line: number, what: string }} component */
function describeSecondComponent(root, file, { line, what }) {
  return {
    file: `${relativeTo(root, file)}:${line}`,
    message: `holds a second component, ${what}: one component per file, so give it a folder of its own, with a render.tsx`,
  };
}

function describeInlineHandler(root, file, line) {
  return {
    file: `${relativeTo(root, file)}:${line}`,
    message: "has an inline on… function: put the handler in handlers.ts",
  };
}

function describeDuplicate(entries, nameOf, name) {
  const owners = entries.filter(matchesName.bind(undefined, nameOf, name));

  return owners.length > 1 ? [{ name, owners }] : [];
}

function matchesName(nameOf, name, entry) {
  return nameOf(entry) === name;
}

function isVisibleDirectory(directory, entry) {
  return !entry.startsWith(".") && isDirectory(path.join(directory, entry));
}

/** @param {string} root @param {string} directory @param {{ name: string, owners: string[] }} collision */
function describeFolderCollision(root, directory, { name, owners }) {
  return {
    file: relativeTo(root, directory),
    message: `holds folders that are one service name, ${name}: ${owners.join(", ")}; rename one of them`,
  };
}

function describeClientCollision({ name, owners }) {
  return {
    file: "clients",
    message: `holds clients that services see under one name, "${name}": ${owners.map(readClientFolder).join(", ")}; rename one`,
  };
}

function readClientFolder(client) {
  return client.folder;
}

function isNotStyle(directory) {
  return !isStyleFolder(directory) && !isSkinSubfolder(directory);
}

function isCheckedDirectory(root, directory) {
  return (
    isDirectory(directory) &&
    !relativeTo(root, directory).split("/").some(isHiddenSegment)
  );
}

function isHiddenSegment(segment) {
  return segment.startsWith(".");
}

function isBelowLayer(root, layer, directory) {
  return directory.startsWith(path.join(root, layer) + path.sep);
}

function isCheckedLayer(root, directory) {
  return CHECKED_LAYERS.some(isLayerDirectory.bind(undefined, directory, root));
}

function isLayerDirectory(directory, root, layer) {
  return (
    directory === path.join(root, layer) ||
    directory.startsWith(path.join(root, layer) + path.sep)
  );
}

function isClientDirectory(root, directory) {
  return path.dirname(directory) === path.join(root, "clients");
}

function isServiceDirectory(root, directory) {
  return (
    directory === path.join(root, "services") ||
    directory.startsWith(path.join(root, "services") + path.sep)
  );
}

function isClientsDirectory(root, directory) {
  return (
    directory === path.join(root, "clients") ||
    directory.startsWith(path.join(root, "clients") + path.sep)
  );
}
