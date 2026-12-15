// The convention checks that a component folder has one render component and puts its handlers in handlers.ts.
const assert = require("node:assert/strict");
const {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const {
  declaredEvents,
  declaredProps,
  fileProblems,
  findRenderSkinOwner,
  listForms,
  listRenderSkins,
  problems,
  problemsIn,
  readsOf,
} = require("./folders.cjs");
const diagnostics = require("./diagnostics.cjs");
const { about, root, write } = require("./folders.test.helpers.mjs");

const checkEvents = () => {
  const directory = "components/event-types";
  const folder = path.join(root, directory);

  write(`${directory}/state.ts`, "export type Events = { obsolete: object };");
  write(`${directory}/props.ts`, "export type Events = { ignored: object };");
  assert.equal(declaredEvents(folder), null);

  for (const declaration of [
    "export type Events = { open: { id: string } };",
    "export interface Events { open: { id: string } }",
    "type Events = { open: object }; export type { Events };",
  ]) {
    write(`${directory}/types.ts`, declaration);
    assert.equal(declaredEvents(folder), path.join(folder, "types.ts"));
  }

  for (const declaration of [
    "export type Props = { label: string };",
    "type Events = { open: object };",
    '// export type Events = { open: object };\nexport const text = "export interface Events {}";',
  ]) {
    write(`${directory}/types.ts`, declaration);
    assert.equal(declaredEvents(folder), null);
  }
};

test("flow event declarations come only from the types layer", checkEvents);

module.exports.checkEvents = checkEvents;

test("a component folder whose rendering files each hold one component passes", () => {
  assert.deepEqual(about("components/clean"), []);
  assert.match(
    about("components/named")[0].message,
    /export default View.*write `export default/,
  );
  assert.deepEqual(about("components/alias"), []);
});

test("a folder can render a component imported from a sibling folder", () => {
  write(
    "components/composed/render.tsx",
    ["import Row from '../clean';", "export default () => <Row />;", ""].join(
      "\n",
    ),
  );
  assert.deepEqual(about("components/composed"), []);
});

test("a second component beside the default export is named, with its line", () => {
  const found = about("components/second");
  assert.deepEqual(
    found.map((problem) => problem.file),
    ["components/second/render.tsx:1", "components/second/render.tsx:4"],
  );
  assert.match(found[0].message, /JSX outside the default export \(Row\)/);
  assert.match(found[1].message, /<Row>, a component declared in this file/);
});

test("a component declared inside the render, and rendered, is a second component", () => {
  assert.deepEqual(
    about("components/nested").map((problem) => problem.file),
    ["components/nested/render.tsx:3"],
  );
});

test("JSX in a helper outside the default export is named too", () => {
  assert.deepEqual(
    about("components/helper").map((problem) => problem.file),
    ["components/helper/render.tsx:1"],
  );
});

test("JSX outside a component folder is named, and a render grown into a folder passes", () => {
  assert.deepEqual(about("components/cells.tsx").length, 1);
  assert.match(
    about("components/cells.tsx")[0].message,
    /outside a component folder's render/,
  );
  assert.deepEqual(about("components/folder/render"), []);
  assert.deepEqual(
    about("services/demo").map((problem) => problem.file),
    ["services/demo/index.tsx"],
  );
});

test("types.ts or props.ts can declare what a parent passes", () => {
  write(
    "components/typed/render.tsx",
    "export default ({ label }) => <p>{label}</p>;\n",
  );
  write(
    "components/typed/props.ts",
    "export type Props = { label: string }\nexport default ({ label }) => ({ label });\n",
  );
  write(
    "components/untyped/render.tsx",
    "export default ({ label }) => <p>{label}</p>;\n",
  );
  write(
    "components/untyped/props.ts",
    "type Props = { label: string }\nexport default ({ label }: Props) => ({ label });\n",
  );
  write(
    "components/sibling-types/render.tsx",
    "export default ({ label }) => <p>{label}</p>;\n",
  );
  write(
    "components/sibling-types/types.ts",
    "export type Props = { label: string };\n",
  );
  assert.equal(
    declaredProps(path.join(root, "components/sibling-types")),
    path.join(root, "components/sibling-types/types.ts"),
  );
  assert.equal(
    declaredProps(path.join(root, "components/typed")),
    path.join(root, "components/typed/props.ts"),
  );
  assert.equal(declaredProps(path.join(root, "components/untyped")), null);
  assert.equal(declaredProps(path.join(root, "components/clean")), null);
});

test("an inline event function in any render is a mistake: it belongs in handlers.ts", () => {
  write(
    "components/with-handlers/handlers.ts",
    "export const press = () => () => {};\n",
  );
  write(
    "components/with-handlers/render.tsx",
    'export default () => <><Button onPress={() => {}} onClick={function () {}} className={() => "x"} /></>;\n',
  );
  write(
    "components/without-handlers/render.tsx",
    "export default () => <Button onPress={() => {}} />;\n",
  );
  const found = about("components/with-handlers");
  assert.equal(found.length, 2);
  assert.deepEqual(
    found.map((problem) => problem.file),
    [
      "components/with-handlers/render.tsx:1",
      "components/with-handlers/render.tsx:1",
    ],
  );
  assert.ok(found.every((problem) => problem.message.includes("handlers.ts")));
  const without = about("components/without-handlers");
  assert.equal(without.length, 1);
  assert.ok(without[0].message.includes("handlers.ts"));
});

test("named handlers count as reads even when props.ts shapes the render", () => {
  write(
    "components/handler-reads/render.tsx",
    "export default ({ press }) => <Button onPress={press} />;\n",
  );
  write(
    "components/handler-reads/props.ts",
    'export default () => ({ label: "Press" });\n',
  );
  write(
    "components/handler-reads/handlers.ts",
    "export const press = ({ locale }) => () => locale;\n",
  );
  const reads = readsOf(root, path.join(root, "components/handler-reads"));
  assert.deepEqual(reads.byLayer.handlers, ["locale"]);
  assert.deepEqual(reads.names.handlers, ["locale"]);
});

test("handler exports name the action, not the event", () => {
  write("components/handler-names/render.tsx", "export default () => <p />;\n");
  write(
    "components/handler-names/handlers.ts",
    "export const onPress = () => () => {};\nexport const handleClick = () => () => {};\nconst move = () => () => {};\nexport const onChange = () => () => {};\nexport const goTo = () => () => {};\n",
  );
  const found = about("components/handler-names");
  assert.deepEqual(
    found.map((problem) => problem.file),
    [
      "components/handler-names/handlers.ts:1",
      "components/handler-names/handlers.ts:2",
      "components/handler-names/handlers.ts:4",
    ],
  );
  assert.ok(
    found.every((problem) =>
      problem.message.includes("name it for what it does"),
    ),
  );
});

test("a handler whose dependencies cannot be read is named, with what to write", () => {
  write(
    "components/handler-reads-all/render.tsx",
    "export default () => <p />;\n",
  );
  write(
    "components/handler-reads-all/handlers.ts",
    [
      'export const passOn = (given) => () => given.state.send({ type: "go" });',
      "export const rest = ({ state, ...others }) => () => others;",
      'export const made = make("next");',
      'export const fine = ({ state: { send } }) => () => send({ type: "go" });',
      "export const none = () => () => {};",
      "",
    ].join("\n"),
  );
  const found = about("components/handler-reads-all");
  assert.deepEqual(
    found.map((problem) => problem.file),
    [1, 2, 3].map((line) => `components/handler-reads-all/handlers.ts:${line}`),
  );
  assert.match(
    found[0].message,
    /handler passOn takes a parameter that is not destructured/,
  );
  assert.match(
    found[1].message,
    /handler rest takes the rest of what it is given/,
  );
  assert.match(
    found[2].message,
    /handler made is not a function written in this file/,
  );
  assert.ok(
    found.every((problem) =>
      problem.message.includes("destructuring what it uses"),
    ),
  );
});

test("a render can pass props to a component imported from a child folder", () => {
  write(
    "components/page/components/row/render.tsx",
    "export default () => <li />;\n",
  );
  write(
    "components/page/render.tsx",
    [
      "import Row from './components/row';",
      'export default () => <Row id="row" />;',
      "",
    ].join("\n"),
  );
  assert.deepEqual(about("components/page"), []);
});

test("problemsIn finds what problems finds, folder by folder, and nothing in a folder that is gone", () => {
  const every = (dir) => [
    dir,
    ...require("node:fs")
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .flatMap((entry) => every(path.join(dir, entry.name))),
  ];

  const sorted = (found) =>
    found.map((problem) => JSON.stringify(problem)).sort();

  assert.deepEqual(
    sorted(problemsIn(root, every(root))),
    sorted(problems(root)),
  );
  assert.deepEqual(
    problemsIn(root, [path.join(root, "components/second")]),
    about("components/second"),
  );
  assert.deepEqual(
    problemsIn(root, [path.join(root, "components/missing")]),
    [],
  );
});

test("sibling services or clients that would share one name in the injection are named", () => {
  const isolated = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "framework-names-")),
  );

  const put = (relative, text) => {
    const file = path.join(isolated, relative);

    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  };

  try {
    put("services/one-two/index.ts", "export const read = () => () => 1;\n");
    put("services/one_two/index.ts", "export const read = () => () => 2;\n");
    put(
      "services/one-two/deeper/index.ts",
      "export const read = () => () => 3;\n",
    );
    put("clients/rest-api/index.ts", "export default () => ({});\n");
    put("clients/rest_api/index.ts", "export default () => ({});\n");
    const found = problems(isolated).map((problem) => problem.message);

    assert.ok(
      found.some(
        (message) => /oneTwo/.test(message) && /one-two, one_two/.test(message),
      ),
    );
    assert.ok(
      found.some(
        (message) =>
          /"restApi"/.test(message) && /rest-api, rest_api/.test(message),
      ),
    );
    assert.deepEqual(
      problemsIn(isolated, [path.join(isolated, "services")]).map(
        (problem) => problem.file,
      ),
      ["services"],
    );
  } finally {
    rmSync(isolated, { force: true, recursive: true });
  }
});

test("Props is read from the code, not from text that looks like it", () => {
  const isolated = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "framework-props-")),
  );

  const folder = (name, text) => {
    const dir = path.join(isolated, name);

    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "types.ts"), text);

    return dir;
  };

  try {
    const commented = folder(
      "commented",
      "export /* public */ type Props = { label: string };\n",
    );

    const listed = folder(
      "listed",
      "type Props = { label: string };\nexport type { Props };\n",
    );

    const fake = folder(
      "fake",
      "/*\nexport type Props = { fake: string };\n*/\nexport type Other = string;\n",
    );

    const generic = folder(
      "generic",
      "export interface Props<Value> { value: Value }\n",
    );

    assert.equal(declaredProps(commented), path.join(commented, "types.ts"));
    assert.equal(declaredProps(listed), path.join(listed, "types.ts"));
    assert.equal(declaredProps(fake), null);
    assert.equal(declaredProps(generic), path.join(generic, "types.ts"));
  } finally {
    rmSync(isolated, { force: true, recursive: true });
  }
});

const checkBoundaries = () => {
  const directory = "components/async-boundary";
  const file = `${directory}/async.ts`;

  write(`${directory}/render.tsx`, "export default () => null;");

  for (const source of [
    "export default () => ({ feed: [] });",
    "export default () => [];",
    "export default () => { if (true) return []; return Promise.resolve([]); };",
    "export default () => { Promise.resolve([]); };",
    "export default (): Promise<string> | string => Math.random() ? Promise.resolve('ready') : 'ready';",
  ]) {
    write(file, source);
    const found = fileProblems(root, path.join(root, file));

    assert.equal(found.length, 1, source);
    assert.match(
      found[0].message,
      /a read must return a promise.*export default async/,
    );
  }

  for (const source of [
    "export default async ({ services: { read } }) => read();",
    "export default () => Promise.resolve([]);",
    "export default () => { return Promise.all([]); };",
    "const read = () => Promise.resolve([]); export default () => read();",
    "export default () => Promise.resolve([]).then(Array.from);",
    "export default () => new Promise(resolve => resolve([]));",
    "export const save = ({ services: { save } }) => save;",
  ]) {
    write(file, source);
    assert.deepEqual(fileProblems(root, path.join(root, file)), [], source);
  }

  for (const layer of [
    "handlers",
    "props",
    "render",
    "state",
    "error",
    "placeholder",
    "i18n",
    "style",
  ]) {
    const source =
      layer === "handlers"
        ? "export const save = ({ services: { products } }) => () => products.save();"
        : "export default ({ services: { products } }) => products;";

    const layerFile = `${directory}/${layer}.ts`;

    write(layerFile, source);
    const found = fileProblems(root, path.join(root, layerFile));

    assert.equal(found.length, 1, layer);
    assert.match(
      found[0].message,
      /only async\.ts reads services.*async: \{ name \}.*routes.data/,
    );
    write(layerFile, "export default () => null;");
  }

  write(
    `${directory}/props/index.ts`,
    "export default (input) => input.services.products;",
  );
  assert.match(
    fileProblems(root, path.join(root, directory, "props/index.ts"))[0].message,
    /only async\.ts reads services/,
  );
  write(
    `${directory}/props/index.ts`,
    "export default () => ({ services: 'a plain property' });",
  );
  assert.deepEqual(
    fileProblems(root, path.join(root, directory, "props/index.ts")),
    [],
  );
};

test(
  "folder checks require promise reads and keep service access in async.ts",
  checkBoundaries,
);

module.exports.checkBoundaries = checkBoundaries;

const checkTypes = () => {
  const directory = "components/typed-boundary";
  const read = `${directory}/async.ts`;
  const layer = `${directory}/state.ts`;

  write(`${directory}/render.tsx`, "export default () => null;");
  write(
    "services/accounts/index.ts",
    "export const current = () => () => Promise.resolve('ready');",
  );
  write("services/accounts/constants.ts", "export const TIMEOUT = 100;");
  write("services/accounts/types.ts", "export type Account = string;");
  write(
    read,
    "export default ({ services: { accounts: { current } } }) => current();",
  );
  assert.deepEqual(fileProblems(root, path.join(root, read)), []);

  write(
    "helpers/accounts.ts",
    'export { current as load } from "../services/accounts";',
  );
  write("helpers/re-export.ts", 'export * from "./accounts";');
  write(
    "helpers/namespace.ts",
    'export * as accounts from "../services/accounts";',
  );
  write(
    "helpers/default.ts",
    'export { current as default } from "../services/accounts";',
  );
  write(
    "services/accounts/helpers/format.ts",
    "export const format = (value: string) => value;",
  );

  for (const imported of [
    'import { current } from "@/services/accounts";',
    'import { current as load } from "../../services/accounts";',
    'import * as accounts from "@/services/accounts";',
    'import { load } from "@/helpers/accounts";',
    'import { load as read } from "../../helpers/re-export";',
    'import * as accounts from "@/helpers/re-export";',
    'import load from "@/helpers/default";',
    'import { accounts } from "@/helpers/namespace";',
    'import * as facade from "@/helpers/namespace";',
  ]) {
    write(layer, `${imported} export default () => ({});`);
    assert.match(
      fileProblems(root, path.join(root, layer))[0]?.message ?? "",
      /only async\.ts reads services/,
      imported,
    );
  }

  for (const imported of [
    'import type { Account } from "@/services/accounts/types";',
    'import { TIMEOUT } from "@/services/accounts/constants";',
    'import { type current } from "@/services/accounts";',
    'import type { load } from "@/helpers/accounts";',
    'import { format } from "@/services/accounts/helpers/format";',
  ]) {
    write(layer, `${imported} export default () => ({});`);
    assert.deepEqual(fileProblems(root, path.join(root, layer)), [], imported);
  }

  for (const source of [
    "export default (input) => { const read = (input) => input.services; return read({ services: 'local' }); };",
    "export default (input) => [1].map((input) => input.services);",
  ]) {
    write(layer, source);
    assert.deepEqual(fileProblems(root, path.join(root, layer)), [], source);
  }

  for (const source of [
    "export default (input) => input.services.accounts;",
    "export default (input) => input['services'].accounts;",
    "export default (input) => { const read = () => input.services.accounts; return read(); };",
  ]) {
    write(layer, source);
    assert.match(
      fileProblems(root, path.join(root, layer))[0]?.message ?? "",
      /only async\.ts reads services/,
      source,
    );
  }
};

test(
  "return types accept delegated service promises and layer imports exclude service operations",
  checkTypes,
);

module.exports.checkTypes = checkTypes;

const checkDynamicImports = () => {
  const directory = "components/dynamic-boundary";
  const handler = `${directory}/handlers.ts`;
  const read = `${directory}/async.ts`;

  write(`${directory}/render.tsx`, "export default () => null;");
  write(
    "services/dynamic/index.ts",
    "export const current = () => () => Promise.resolve('ready');",
  );
  write("services/dynamic/constants.ts", "export const TIMEOUT = 100;");
  write(
    "services/dynamic/helpers/format.ts",
    "export const format = (value: string) => value;",
  );
  write("helpers/dynamic.ts", 'export { current } from "../services/dynamic";');

  for (const specifier of [
    '"@/services/dynamic"',
    '"../../services/dynamic"',
    '"@/helpers/dynamic"',
    "`@/services/dynamic`",
    "`../../services/dynamic`",
    "`@/helpers/dynamic`",
  ]) {
    write(
      handler,
      `export const load = () => async () => { const operations = await import(${specifier}); return operations.current(); };`,
    );
    const found = fileProblems(root, path.join(root, handler));

    assert.equal(found.length, 1, specifier);
    assert.match(found[0].message, /only async\.ts reads services/, specifier);
  }

  write(
    read,
    'export default async () => { const { current } = await import("@/services/dynamic"); return current(); };',
  );
  assert.deepEqual(fileProblems(root, path.join(root, read)), []);

  for (const specifier of [
    '"@/services/dynamic/constants"',
    '"@/services/dynamic/helpers/format"',
    '"@/missing"',
    "specifier",
    "`@/services/${name}`",
  ]) {
    write(
      handler,
      `const specifier = "@/services/dynamic", name = "dynamic"; export const load = () => async () => import(${specifier});`,
    );
    assert.deepEqual(
      fileProblems(root, path.join(root, handler)),
      [],
      specifier,
    );
  }
};

test(
  "literal dynamic imports keep service operations in the async layer",
  checkDynamicImports,
);

module.exports.checkDynamicImports = checkDynamicImports;

const checkShared = () => {
  const {
    CHECKED_LAYERS,
    checkFile,
    inspectFiles,
    readFiles,
  } = require("./folders.cjs");

  write("components/shared-valid/render.tsx", "export default () => null;");
  write(
    "components/shared-valid/async.ts",
    "export default ({ services: { accounts: { current } } }) => current();",
  );
  write("components/shared-invalid/render.tsx", "export default () => null;");
  write(
    "components/shared-invalid/async.ts",
    "export default (): Promise<string> | string => Math.random() ? Promise.resolve('ready') : 'ready';",
  );
  write(
    "components/shared-invalid/props.ts",
    "export default (input) => input.services.accounts;",
  );
  write(
    "components/shared-invalid/handlers.ts",
    'import { load } from "@/helpers/re-export"; export const read = () => load();',
  );
  write("components/shared-dynamic/render.tsx", "export default () => null;");
  write(
    "components/shared-dynamic/handlers.ts",
    'export const read = () => import("@/services/accounts");',
  );

  const files = CHECKED_LAYERS.flatMap(readFiles.bind(undefined, root));
  const individual = files.flatMap(checkFile.bind(undefined, root, undefined));
  const shared = inspectFiles(root, files);

  assert.ok(shared.some(namesPromise));
  assert.ok(shared.some(namesService));
  assert.deepEqual(shared, individual);
  assert.deepEqual(inspectFiles(root, files), individual);

  write(
    "components/shared-invalid/async.ts",
    "export default async () => 'ready';",
  );
  write("components/shared-invalid/props.ts", "export default () => ({});");

  assert.deepEqual(
    inspectFiles(root, files),
    files.flatMap(checkFile.bind(undefined, root, undefined)),
  );
};

const namesPromise = ({ message }) =>
  message.includes("a read must return a promise");

const namesService = ({ message }) =>
  message.includes("only async.ts reads services");

test(
  "one compiler program preserves every per-file diagnostic and read changed sources",
  checkShared,
);

module.exports.checkShared = checkShared;

module.exports.namesPromise = namesPromise;

module.exports.namesService = namesService;

const putOption = (directory, relative, text) => {
  const file = path.join(directory, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};

const createOptions = (context) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "framework-options-"));
  context.after(
    rmSync.bind(undefined, directory, { force: true, recursive: true }),
  );

  putOption(
    directory,
    "store/slices/settings/i18n/locale/options.ts",
    'export default ["en-US", "pt-BR"] as const;',
  );
  putOption(
    directory,
    "store/slices/settings/style/skin/options.ts",
    'export default ["default", "paper"] as const;',
  );

  return directory;
};

const verifyUnknownLocale = (context) => {
  const directory = createOptions(context);
  putOption(directory, "components/probe/i18n/fr-fr.json", "{}");
  const found = require("./folders.cjs").checkNames(directory);

  assert.equal(found.length, 1);
  assert.equal(found[0].file, "components/probe/i18n/fr-fr.json");
  assert.match(
    found[0].message,
    /fr-FR.*store\/slices\/settings\/i18n\/locale\/options.ts/,
  );
  assert.ok(problems(directory).some(matchesProblem.bind(undefined, found[0])));
  assert.ok(
    problemsIn(directory, []).some(matchesProblem.bind(undefined, found[0])),
  );
};

const matchesProblem = (expected, actual) =>
  expected.file === actual.file && expected.message === actual.message;

test(
  "an unlisted language diagnostic names its file and the canonical list",
  verifyUnknownLocale,
);

const verifyUnknownSkin = (context) => {
  const directory = createOptions(context);
  mkdirSync(path.join(directory, "components/probe/style/skins/misspelled"), {
    recursive: true,
  });
  const found = require("./folders.cjs").checkNames(directory);

  assert.equal(found.length, 1);
  assert.equal(found[0].file, "components/probe/style/skins/misspelled");
  assert.match(
    found[0].message,
    /misspelled.*store\/slices\/settings\/style\/skin\/options.ts/,
  );
  assert.ok(problems(directory).some(matchesProblem.bind(undefined, found[0])));
};

test(
  "an unlisted skin folder is rejected even without an index",
  verifyUnknownSkin,
);

const verifyListedOptions = (context) => {
  const directory = createOptions(context);

  const locales = ["en-US", "pt-BR"];
  const skins = ["default", "paper"];

  for (const locale of locales)
    putOption(
      directory,
      `components/probe/i18n/${locale.toLowerCase()}.json`,
      "{}",
    );

  for (const skin of skins)
    putOption(
      directory,
      `components/probe/style/skins/${skin}/index.ts`,
      'export default "";',
    );

  assert.deepEqual(require("./folders.cjs").checkNames(directory), []);
  putOption(directory, "components/probe/i18n/not_a_locale.json", "{}");
  assert.match(
    require("./folders.cjs").checkNames(directory)[0].message,
    /not_a_locale/,
  );
};

test(
  "listed names pass and a malformed locale receives the same diagnostic",
  verifyListedOptions,
);

module.exports.createOptions = createOptions;

module.exports.matchesProblem = matchesProblem;

module.exports.putOption = putOption;

module.exports.verifyListedOptions = verifyListedOptions;

module.exports.verifyUnknownLocale = verifyUnknownLocale;

module.exports.verifyUnknownSkin = verifyUnknownSkin;

const verifyFormCollision = () => {
  const directory = "components/form-collision";

  for (const name of ["first-name", "first--name"]) {
    write(
      `${directory}/forms/${name}/index.ts`,
      'export default { name: "" };',
    );
    write(`${directory}/forms/${name}/schema.ts`, "export default schema;");
  }

  assert.throws(listForms.bind(undefined, path.join(root, directory)), {
    message: /forms\/first--name.*forms\/first-name.*firstName/,
  });
};

module.exports.verifyFormCollision = verifyFormCollision;

test(
  "form discovery rejects both folders with the same identifier",
  verifyFormCollision,
);

const verifyTelemetryRecognition = () => {
  const directory = "components/telemetry-recognition";
  write(`${directory}/render.tsx`, "export default () => null;");
  write(
    `${directory}/telemetry.ts`,
    "export const describe = ({ locale }) => ({ kind: 'widget', name: locale }); export const listen = () => () => {};",
  );
  const folder = path.join(root, directory);
  const features = require("./folders.cjs").featuresOf(root, folder);
  assert.equal(features.telemetry.hasDescribe, true);
  assert.equal(features.telemetry.hasListen, true);
  assert.deepEqual(readsOf(root, folder).names.telemetry, ["locale"]);
};

module.exports.verifyTelemetryRecognition = verifyTelemetryRecognition;

test(
  "recognizes telemetry roles and describe inputs",
  verifyTelemetryRecognition,
);

const verifyRenderSkinDiscoveryAndConventions = (context) => {
  const directory = createOptions(context);
  const component = path.join(directory, "components/card");
  const altFile = path.join(component, "render/skins/alt.tsx");
  const fancyFile = path.join(component, "render/skins/fancy/index.tsx");
  const helperFile = path.join(component, "render/skins/fancy/helper.ts");

  mkdirSync(path.dirname(altFile), { recursive: true });
  mkdirSync(path.dirname(fancyFile), { recursive: true });
  writeFileSync(
    path.join(component, "render.tsx"),
    "export default ({ props }) => <p>{props.label}</p>;\n",
  );
  writeFileSync(
    path.join(component, "i18n.ts"),
    'export default { title: "Card" };\n',
  );
  writeFileSync(
    altFile,
    "export default ({ i18n }) => <span>{i18n.title}</span>;\n",
  );
  writeFileSync(
    fancyFile,
    "export default ({ handlers }) => <button onClick={handlers.save} />;\n",
  );
  writeFileSync(helperFile, 'export const helper = () => "helper";\n');

  const { checkNames, featuresOf } = require("./folders.cjs");

  assert.deepEqual(listRenderSkins(component), [
    { file: altFile, name: "alt" },
    { file: fancyFile, name: "fancy" },
  ]);
  assert.equal(findRenderSkinOwner(directory, altFile), component);
  assert.equal(findRenderSkinOwner(directory, fancyFile), component);
  assert.equal(findRenderSkinOwner(directory, helperFile), null);
  assert.equal(
    findRenderSkinOwner(
      directory,
      path.join(directory, "components/missing/render/skins/alt.tsx"),
    ),
    null,
  );

  const features = featuresOf(directory, component);
  assert.equal(features.renderSkins.length, 2);
  assert.deepEqual(features.renderSkins[0].reads, ["i18n"]);
  assert.deepEqual(features.renderSkins[0].sources, ["i18n"]);
  assert.equal(features.renderSkins[0].callable, true);

  const reads = readsOf(directory, component, true, features);
  assert.deepEqual(reads.all, ["i18n"]);
  assert.deepEqual(reads.byLayer.render, ["i18n"]);
  assert.deepEqual(reads.names.render, ["handlers", "i18n", "props"]);

  // Valid skin names against options.ts (update options.ts to include alt and fancy).
  writeFileSync(
    path.join(directory, "store/slices/settings/style/skin/options.ts"),
    'export default ["default", "paper", "alt", "fancy"] as const;\n',
  );
  assert.deepEqual(checkNames(directory), []);

  // Unlisted render skin folder or file is caught by checkNames.
  const unlistedFile = path.join(component, "render/skins/unknown.tsx");
  writeFileSync(unlistedFile, "export default () => <div />;\n");
  const unlisted = checkNames(directory);
  assert.equal(unlisted.length, 1);
  assert.equal(unlisted[0].file, "components/card/render/skins/unknown.tsx");
  rmSync(unlistedFile);

  // Orphaned component folder check never flags render/skins or render/skins/<name>.
  assert.deepEqual(
    problems(directory).filter((problem) =>
      problem.file.startsWith("components/card/render/skins"),
    ),
    [],
  );

  // fileProblems allows JSX in render/skins/<name>.tsx and enforces render conventions.
  assert.deepEqual(fileProblems(directory, altFile), []);
  assert.deepEqual(fileProblems(directory, fancyFile), []);

  const badSkin = path.join(component, "render/skins/bad.tsx");
  writeFileSync(
    badSkin,
    "import { useState } from 'react';\nconst Extra = () => <span />;\nconst View = () => { const [n] = useState(0); return <div onClick={() => n}><Extra /></div>; };\nexport default View;\n",
  );
  const badProblems = fileProblems(directory, badSkin);
  assert.ok(badProblems.some((p) => /export default \(\.\.\.\) =>/.test(p.message)));
  assert.ok(badProblems.some((p) => /second component/i.test(p.message)));
  assert.ok(badProblems.some((p) => /inline on/i.test(p.message)));

  const ts = require("typescript");
  const source = ts.createSourceFile(
    badSkin,
    readFileSync(badSkin, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const hookIssues = diagnostics.collect(source, directory);
  assert.ok(hookIssues.some((issue) => /useState/.test(issue.explanation)));
};

test(
  "discovers render skins, validates options, unions reads, and enforces render rules without flagging skin folders",
  verifyRenderSkinDiscoveryAndConventions,
);
