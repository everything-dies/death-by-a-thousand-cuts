const { existsSync } = require("node:fs");
const path = require("node:path");

const { typescriptFor } = require("./folders.cjs");

/** @type {typeof import("typescript")} */
const typescript = typescriptFor(__dirname);

const exportsOf = require("./exports.cjs");

/** Ask TypeScript for the same mapped type that layers receive, once when this module loads. */
const read = () => {
  const sourceFile = path.join(__dirname, "route-hooks.ts");
  const file = existsSync(sourceFile)
    ? sourceFile
    : path.join(__dirname, "route-hooks.d.ts");

  const program = typescript.createProgram([file], {
    module: typescript.ModuleKind.ESNext,
    moduleResolution: typescript.ModuleResolutionKind.Bundler,
    strict: true,
    target: typescript.ScriptTarget.ES2023,
    types: [],
  });

  const source = program.getSourceFile(file);
  const declaration = source?.statements.find(isContract);

  if (!declaration) throw new Error(`${file}: expected the RouteHooks type`);
  const checker = program.getTypeChecker();

  const keys = checker
    .getTypeAtLocation(declaration)
    .getProperties()
    .map(readName);

  if (!keys.includes("navigate"))
    throw new Error(`${file}: could not read React Router hook declarations`);

  return keys;
};

const isContract = (node) =>
  typescript.isTypeAliasDeclaration(node) && node.name.text === "RouteHooks";

const readName = (symbol) => symbol.name;

const keys = read();

const readKey = exportsOf.readKey.bind(undefined, typescript);

const isNamed = exportsOf.matchesKey.bind(undefined, typescript);

/** @param {import("typescript").SourceFile} source
 * @param {string} root
 * @param {import("./types.ts").CreateDiagnostic} create
 * @param {import("./types.ts").Diagnostic[]} issues
 */
const check = (source, root, create, issues) => {
  const file = path.relative(root, source.fileName).split(path.sep).join("/");

  if (
    !file.startsWith("components/") ||
    !/(?:^|\/)(?:render(?:\/skins\/[^/]+)?|props|handlers|state|placeholder|error)(?:\/index)?\.[cm]?[jt]sx?$/.test(
      file,
    )
  )
    return;

  const named = /(?:^|\/)handlers(?:\/index)?\.[cm]?[jt]sx?$/.test(file);

  for (const callable of exportsOf.read(typescript, source, named))
    inspect(source, callable, create, issues);
};

/** @param {import("typescript").SourceFile} source
 * @param {import("typescript").ArrowFunction} callable
 * @param {import("./types.ts").CreateDiagnostic} create
 * @param {import("./types.ts").Diagnostic[]} issues
 */
const inspect = (source, callable, create, issues) => {
  const pattern = callable.parameters[0]?.name;

  if (!pattern || !typescript.isObjectBindingPattern(pattern)) return;

  const marker = pattern.elements.find(
    isNamed.bind(undefined, source, "routes"),
  );

  if (!marker || !typescript.isObjectBindingPattern(marker.name)) return;

  for (const element of marker.name.elements) {
    if (element.dotDotDotToken) continue;
    const key = element.propertyName ?? element.name;
    const name = readKey(source, key);

    if (!["data", "outlet"].includes(name) && !keys.includes(name))
      issues.push(
        create(
          source,
          key,
          "framework/routes-key",
          `routes.${name} names no React Router hook callable without arguments.`,
          "Use a hook key callable without arguments, such as navigate. Ask for a framework layer or marker for hooks with required arguments.",
        ),
      );
  }
};

module.exports = {
  check,
  inspect,
  isContract,
  isNamed,
  keys,
  read,
  readKey,
  readName,
  typescript,
};
