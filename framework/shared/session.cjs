// Reads the slice tree for the live store and its declarations.
const { readdirSync, readFileSync } = require("node:fs");
const path = require("node:path");

const exportsOf = require("#framework/shared/exports.cjs");
const {
  findLayer,
  isDirectory,
  posix,
  stripExtension,
  typescriptFor,
} = require("#framework/shared/folders.cjs");

/** @type {typeof import("typescript")} */
const ts = typescriptFor(__dirname);

/**
 * @typedef {{ children: Slice[], dir: string, index: string | null, name: string,
 *   operations: Operation[], reducers: string | null }} Slice
 * @typedef {{ file: string, name: string }} Operation
 */

/** @param {string} file */
const parse = (file) =>
  ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );

/** @param {import("typescript").SourceFile} file */
const defaultFunction = (file) => exportsOf.readDefault(ts, file);

/** @param {import("typescript").SourceFile} file */
function reducerFunctions(file) {
  /** @type {{ name: string }[]} */
  const found = [];

  for (const statement of file.statements)
    if (exportsOf.isNamed(ts, statement))
      for (const declaration of statement.declarationList.declarations)
        if (
          ts.isIdentifier(declaration.name) &&
          declaration.initializer &&
          ts.isArrowFunction(declaration.initializer)
        )
          found.push({ name: declaration.name.text });

  return found;
}

/** @param {string} root */
function storeOf(root) {
  /** @param {string} dir @param {string} name @returns {Slice | null} */
  const visit = (dir, name) => {
    const index = findLayer(dir, "index");
    const reducers = findLayer(dir, "reducers");

    const children = readdirSync(dir, { withFileTypes: true })
      .filter(isSlice)
      .sort(compareNames)
      .flatMap(visitChild.bind(undefined, visit, dir));

    if (index) {
      const initialize = defaultFunction(parse(index));

      if (
        !initialize ||
        exportsOf.hasModifier(ts, initialize, ts.SyntaxKind.AsyncKeyword)
      )
        throw new Error(
          `${index}: export a synchronous initial-state factory.`,
        );
    }

    if (!index && !children.length) {
      if (reducers)
        throw new Error(`${reducers}: declare the slice value in index.ts.`);

      return null;
    }

    if (index && children.length)
      throw new Error(
        `${index}: a slice with an initial value cannot have child slices.`,
      );

    if (name === "__proto__")
      throw new Error(`${dir}: unsupported slice name.`);

    const operations = reducers
      ? reducerFunctions(parse(reducers)).map(
          describeOperation.bind(undefined, reducers),
        )
      : [];

    return { children, dir, index, name, operations, reducers };
  };

  const dir = path.join(root, "store", "slices");

  return isDirectory(dir) ? visit(dir, "") : null;
}

/** @param {Slice} slice @returns {string} */
function stateType(slice) {
  return slice.index
    ? `ReturnType<typeof import(${JSON.stringify(posix(stripExtension(slice.index)))}).default>`
    : childrenType(slice);
}

/** @param {Slice} slice @returns {string} */
function childrenType(slice) {
  return `{ ${slice.children.map(describeChild).join("; ")} }`;
}

/** @param {Slice} slice @returns {Slice[]} */
const slicesOf = (slice) => [slice, ...slice.children.flatMap(slicesOf)];

module.exports = {
  childrenType,
  compareNames,
  defaultFunction,
  describeChild,
  describeOperation,
  isSlice,
  parse,
  reducerFunctions,
  slicesOf,
  stateType,
  storeOf,
  ts,
  visitChild,
};

function isSlice(entry) {
  return (
    entry.isDirectory() &&
    !entry.name.startsWith(".") &&
    !["helpers", "index", "reducers", "selectors"].includes(entry.name)
  );
}

function compareNames(first, second) {
  return first.name.localeCompare(second.name, "en");
}

function visitChild(visit, directory, entry) {
  return visit(path.join(directory, entry.name), entry.name) ?? [];
}

/** @param {string} reducers @param {{ name: string }} operation */
function describeOperation(reducers, { name }) {
  return {
    file: reducers,
    name,
  };
}

function describeChild(child) {
  return `${JSON.stringify(child.name)}: ${stateType(child)}`;
}
