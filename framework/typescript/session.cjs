const exportsOf = require("#framework/shared/exports.cjs");
const { CODE, posix, readOptions } = require("#framework/shared/folders.cjs");
const {
  slicesOf,
  stateType,
  storeOf,
} = require("#framework/shared/session.cjs");

/** @param {import("#framework/shared/session.cjs").Slice} slice @returns {string} */
const describeChild = (slice) =>
  `${JSON.stringify(slice.name)}: ${describeState(slice)}`;

/** @param {import("#framework/shared/session.cjs").Slice} slice @returns {string} */
const describeState = (slice) =>
  slice.children.length
    ? `{ ${slice.children.map(describeChild).join("; ")} }`
    : describeValue(slice);

/** @param {import("#framework/shared/session.cjs").Slice} slice */
const describeValue = (slice) => {
  const options = readOptions(slice.dir);

  return options
    ? `(typeof import(${JSON.stringify(posix(options.file.replace(CODE, "")))}).default)[number]`
    : stateType(slice);
};

const matches = (file, slice) => slice.reducers === file;

const find = (root, file) => {
  try {
    const tree = storeOf(root);

    return tree
      ? slicesOf(tree).find(matches.bind(undefined, file))
      : undefined;
  } catch {
    // Convention diagnostics report malformed slice trees before reducer types are available.
    return undefined;
  }
};

// never permits every declared payload type while the return must match the slice.
const describe = (source, state, operation) => [
  { at: operation.getStart(source), inserted: "(" },
  {
    at: operation.end,
    inserted: `) satisfies (injections: object) => (current: ${state}) => (next: never) => ${state}`,
  },
];

const check = (typescript, text, file, slice) => {
  const source = typescript.createSourceFile(
    file,
    text,
    typescript.ScriptTarget.Latest,
    true,
  );

  return exportsOf
    .read(typescript, source, true)
    .flatMap(describe.bind(undefined, source, describeState(slice)));
};

module.exports = {
  check,
  describe,
  describeChild,
  describeState,
  describeValue,
  find,
  matches,
};
