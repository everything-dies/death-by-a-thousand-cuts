// The convention checks that a component folder has one render component and puts its handlers in handlers.ts.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const exportsOf = require("./exports.cjs");
const {
  exportProblems,
  fileProblems,
  FUNCTION_LAYERS,
  problems,
  problemsIn,
  typescriptFor,
} = require("./folders.cjs");
const { about, root, write } = require("./folders.test.helpers.mjs");
const session = require("./session.cjs");

const refused = [
  [
    "export default function read() {}",
    "export default function read",
    "export default (...) => …",
  ],
  [
    "export default async function read() {}",
    "export default async function read",
    "export default (...) => …",
  ],
  [
    "const read = () => 1;\nexport default read;",
    "export default read",
    "export default (...) => …",
  ],
  [
    "const read = () => 1;\nexport { read as default };",
    "export { read as default }",
    "export default (...) => …",
  ],
  [
    "export default (() => 1);",
    "export default (() => 1)",
    "export default (...) => …",
  ],
  [
    "export default function () {};",
    "export default function",
    "export default (...) => …",
  ],
  ["export default {};", "export default {}", "export default (...) => …"],
  [
    "export default create();",
    "export default create()",
    "export default (...) => …",
  ],
  ["export default 1;", "export default 1", "export default (...) => …"],
  [
    "export default (() => 1) satisfies Read;",
    "satisfies Read",
    "export default (...) => …",
  ],
  ["export default (() => 1) as Read;", "as Read", "export default (...) => …"],
  [
    "export function read() {}",
    "export function read",
    "export const name = …",
  ],
  [
    "export async function read() {}",
    "export async function read",
    "export const name = …",
  ],
  [
    "const read = () => 1;\nexport { read };",
    "export { read }",
    "export const name = …",
  ],
  [
    'export { read } from "./other";',
    'export { read } from "./other"',
    "export const name = …",
  ],
  [
    'export { read as default } from "./other";',
    "read as default",
    "export default (...) => …",
  ],
  ["export let read = () => 1;", "export let read", "export const name = …"],
  ["export var read = () => 1;", "export var read", "export const name = …"],
  ['export * from "./other";', "export *", "export const name = …"],
  [
    'export * as reads from "./other";',
    "export * as reads",
    "export const name = …",
  ],
  ["export class Read {}", "export class Read", "export const name = …"],
  [
    "export enum Status { Ready }",
    "export enum Status",
    "export const name = …",
  ],
];

const checkRefused = () => {
  const file = "components/export-forms/async.ts";

  write("components/export-forms/render.tsx", "export default () => null;");

  for (const [source, form, replacement] of refused) {
    write(file, source);
    const found = about(file);

    assert.equal(found.length, 1, source);
    assert.ok(found[0].message.includes(form), source);
    assert.ok(found[0].message.includes(`write \`${replacement}\``), source);
    assert.equal(found[0].file, `${file}:${source.split("\n").length}`);
    const parsed = session.parse(path.join(root, file));

    assert.deepEqual(
      exportsOf.read(typescriptFor(root), parsed, true),
      [],
      source,
    );
    assert.equal(session.defaultFunction(parsed), undefined, source);
    assert.deepEqual(session.reducerFunctions(parsed), [], source);
  }
};

test(
  "each refused runtime export is named with the form to write, including the listed async read",
  checkRefused,
);

const checkAllowed = () => {
  const file = "components/allowed-exports/async.ts";

  write("components/allowed-exports/render.tsx", "export default () => null;");
  write(
    file,
    [
      "export default async ({ services }) => services.read();",
      "export const read = ({ services }) => services.read();",
      "export const limit = 3, timeout = 100;",
      "export type Props = { label: string };",
      "export interface Read { label: string }",
      "export type { Other } from './other';",
      "export { type Another } from './another';",
      "export type * from './types';",
      "export const { value } = { value: 1 };",
    ].join("\n"),
  );
  assert.deepEqual(about("components/allowed-exports"), []);
  const parsed = session.parse(path.join(root, file));

  assert.equal(exportsOf.read(typescriptFor(root), parsed, true).length, 2);
  assert.ok(session.defaultFunction(parsed));
  assert.deepEqual(session.reducerFunctions(parsed), [{ name: "read" }]);
};

test(
  "default async arrows, named constants and type exports remain allowed",
  checkAllowed,
);

const checkScope = () => {
  const component = "components/export-scope";

  write(`${component}/render.tsx`, "export default () => null;");

  const files = [
    ...FUNCTION_LAYERS.flatMap(layerFiles),
    "clients/export-scope/index.ts",
    "clients/export-scope-group/nested/index.ts",
    "services/export-scope/index.ts",
    "services/export-scope/nested/index.ts",
    "store/slices/index.ts",
    "store/slices/reducers.ts",
    "store/slices/settings/index.ts",
    "store/slices/settings/reducers.ts",
    "store/slices/settings/locale/index/index.ts",
    "store/slices/settings/locale/reducers/index.ts",
  ];

  for (const file of files) {
    if (file.startsWith("components/")) prepareLayer(file);
    write(file, "export function read() {}");
    const found = exportProblems(root, path.join(root, file));

    assert.equal(found.length, 1, file);
    assert.ok(
      fileProblems(root, path.join(root, file)).some(namesReplacement),
      file,
    );
    assert.ok(problems(root).some(namesFile.bind(undefined, file)), file);
    assert.ok(
      problemsIn(root, [path.join(root, path.dirname(file))]).some(
        namesFile.bind(undefined, file),
      ),
      file,
    );
    write(file, "export default async () => null;");
    assert.deepEqual(exportProblems(root, path.join(root, file)), []);
  }

  const ignored = [
    `${component}/i18n.ts`,
    `${component}/style.ts`,
    `${component}/style/skins/default/index.ts`,
    `${component}/helpers/index.ts`,
    `${component}/other.ts`,
    "environment/types.ts",
    "helpers/index.ts",
    "clients/export-scope/helpers/index.ts",
    "services/export-scope/helpers/index.ts",
    "store/slices/settings/helpers/index.ts",
    "store/slices/settings/selectors/index.ts",
  ];

  for (const file of ignored) {
    write(file, "export function read() {}");
    assert.deepEqual(fileProblems(root, path.join(root, file)), [], file);
  }
};

const layerFiles = (layer) => [
  `components/export-scope-${layer}-file/${layer}.ts`,
  `components/export-scope-${layer}-folder/${layer}/index.ts`,
];

const prepareLayer = (file) => {
  const directory = file.endsWith("/index.ts")
    ? path.dirname(path.dirname(file))
    : path.dirname(file);

  write(`${directory}/render.tsx`, "export default () => null;");
};

const namesReplacement = (problem) =>
  problem.message.includes("write `export const");

const namesFile = (file, problem) =>
  problem.file === `${file}:1` && namesReplacement(problem);

test(
  "the convention covers file and folder layers, nested services and clients, and session slices only",
  checkScope,
);

module.exports = {
  about,
  checkAllowed,
  checkRefused,
  checkScope,
  layerFiles,
  namesFile,
  namesReplacement,
  prepareLayer,
  refused,
  root,
  write,
};
