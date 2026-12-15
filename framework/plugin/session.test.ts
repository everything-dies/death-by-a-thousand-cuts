import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";
import { DevEnvironment, parseAst, resolveConfig } from "vite";
import type { ESTree } from "vite";

import { topLevelNames } from "./exports.ts";
import { put, rootOf } from "./fixture.ts";
import { runTransform } from "./markers.ts";
import { transform as transformRoutes } from "./route-data.ts";
import { discover, enhance, importOf, refresh, treeOf } from "./session.ts";
import { declareState } from "./store.ts";
import { lint } from "./transformed.ts";

export const verifySlice = (context: TestContext) => {
  const root = rootOf(context);
  put(root, [
    "store/slices/settings/i18n/locale/reducers.ts",
    "export const set = () => (current) => (next) => next;",
  ]);

  const output = enhance(
    root,
    'export default () => "en-US";',
    path.join(root, "store/slices/settings/i18n/locale/index.ts"),
  );

  assert.ok(output);
  assert.match(
    output.code,
    /createSessionSlice\(\{ name: "settings\/i18n\/locale", reducerPath: "settings\/i18n\/locale"/,
  );
  assert.match(output.code, /reducers: \{ "set": reduceSession0 \}/);
  assert.doesNotMatch(output.code, /replaceSession/);
  assert.match(
    output.code,
    /operationSession0\(\{\}\)\(state\)\(action.payload\)/,
  );
  assert.match(output.code, /selectors: \{ read: readSession \}/);
  assert.match(output.code, /export const frameworkSlice = createSessionSlice/);
};

await test(
  "each slice file exports a Redux Toolkit slice keyed by its folder path",
  verifySlice,
);

export const verifyLevel = (context: TestContext) => {
  const root = rootOf(context);
  const code = importOf(root, treeOf(root), ["settings"]);
  assert.match(
    code,
    /createSessionSelector\(\[sliceSettingsI18nLocale.selectors.read, sliceSettingsStyleSkin.selectors.read\]/,
  );
  assert.match(code, /"i18n": \{ "locale": value0 \}/);
  assert.match(code, /"style": \{ "skin": value1 \}/);

  const provided = discover(
    root,
    "export const reducer = combineSlices();",
    path.join(root, "runtime/reducers.ts"),
  ).code;

  assert.ok(provided.includes("../store/slices/**/index."));
  assert.match(provided, /combineSlices\(\.\.\.Object.values\(slices\)\)/);
  assert.match(provided, /combine\(combineSlices[\s\S]*parents\)/);
};

await test(
  "level reads compose slice selectors once and the runtime discovers the configured source root",
  verifyLevel,
);

export const verifyWrite = async (context: TestContext) => {
  const root = rootOf(context, {
    "store/slices/settings/i18n/locale/reducers.ts":
      "export const set = () => (current) => (next) => next;",
  });

  const output = runTransform(
    root,
    "export default ({ session: { settings: { i18n: { locale: { set } }, style: { skin } } } }) => set(skin);",
    path.join(root, "components/probe/render.tsx"),
  );

  assert.ok(output);
  assert.match(output.code, /const dispatchSession = useSessionDispatch\(\)/);
  assert.match(
    output.code,
    /dispatchSession\(sliceSettingsI18nLocale.actions\["set"\]\(/,
  );
  assert.match(output.code, /useSessionSelector\(selectSettingsStyleSkin\)/);
  assert.deepEqual(
    await lint(process.cwd(), [
      { code: output.code, name: "src/components/probe/render.tsx" },
    ]),
    [],
  );

  const write = runTransform(
    root,
    "export default ({ session: { settings: { i18n: { locale: { set } } } } }) => set;",
    path.join(root, "components/probe/render.tsx"),
  );

  assert.ok(write);
  assert.doesNotMatch(write.code, /useSelector as useSessionSelector/);
  assert.deepEqual(
    await lint(process.cwd(), [
      { code: write.code, name: "src/components/probe/render.tsx" },
    ]),
    [],
  );
};

await test(
  "a layer reads through a slice selector and writes through its own action",
  verifyWrite,
);

export const verifyHot = async (context: TestContext) => {
  const root = rootOf(context);

  const configuration = await resolveConfig(
    { configFile: false, root },
    "serve",
  );

  const { moduleGraph } = new DevEnvironment("client", configuration, {
    hot: false,
  });

  const consumer = moduleGraph.createFileOnlyEntry(
    path.join(root, "components/probe/render.tsx"),
  );

  consumer.transformResult = {
    code: "const settings = useSessionSelector(selectSettings);",
    map: null,
  };
  moduleGraph.idToModuleMap.set(consumer.file ?? "", consumer);

  const index = moduleGraph.createFileOnlyEntry(
    path.join(root, "store/slices/settings/i18n/locale/index.ts"),
  );

  index.transformResult = { code: "original", map: null };
  const server = { environments: { client: { moduleGraph } } };

  const updated = refresh(root, {
    file: path.join(root, "store/slices/settings/i18n/locale/reducers.ts"),
    modules: [],
    server,
    type: "create",
  });

  assert.ok(updated?.includes(index));
  assert.ok(updated?.includes(consumer));
  assert.equal(consumer.transformResult, null);
  assert.equal(index.transformResult, null);
};

await test(
  "a structural slice edit invalidates its enhanced file and the consumers of level selectors without a page reload",
  verifyHot,
);

export const verifyLeaf = (context: TestContext) => {
  const root = rootOf(context, {
    "store/slices/settings/index.ts": "export default () => ({});",
  });

  assert.throws(treeOf.bind(undefined, root), /cannot have child slices/);
};

await test("an initial-value slice remains a leaf", verifyLeaf);

export const verifyExports = (context: TestContext) => {
  const root = rootOf(context);

  const output = runTransform(
    root,
    "export default ({ session: { settings } }) => settings.i18n.locale;",
    path.join(root, "components/probe/render.tsx"),
  );

  assert.ok(output);
  assert.match(output.code, /const assembleSettings/);
  assert.doesNotMatch(output.code, /export const assemble/);
  const program = parseAst(output.code, { lang: "tsx" });
  assert.deepEqual(program.body.filter(isExport).map(readExport), [
    "ExportDefaultDeclaration",
  ]);
};

export const isExport = (statement: ESTree.Program["body"][number]) =>
  statement.type.startsWith("Export");

export const readExport = (statement: ESTree.Program["body"][number]) =>
  statement.type;

await test(
  "a render that reads session.settings exports only its component",
  verifyExports,
);

export const verifySliceBindings = (context: TestContext) => {
  const root = rootOf(context);
  const file = path.join(root, "store/slices/settings/i18n/locale/index.ts");

  const output = enhance(
    root,
    "const { initializeSession, readSession, createSessionSlice } = values; export default () => initializeSession;",
    file,
  );

  assert.ok(output);
  const names = topLevelNames(output.code, file);
  assert.equal(names.length, new Set(names).size);
  assert.match(output.code, /const initializeSession_ =/);
  assert.match(output.code, /createSlice as createSessionSlice_/);
  assert.match(output.code, /read: readSession_/);
};

await test("slice helpers avoid destructured bindings", verifySliceBindings);

export const verifyCollisions = (context: TestContext) => {
  const root = rootOf(context, {
    "store/slices/settings/a-b/index.ts": "export default () => 1;",
    "store/slices/settings/a/b/index.ts": "export default () => 2;",
  });

  const file = path.join(root, "components/probe/render.tsx");

  const output = runTransform(
    root,
    "export default ({ session: { settings } }) => settings;",
    file,
  );

  assert.ok(output);
  verifySyntax(output.code);
  assert.match(
    output.code,
    /frameworkSlice" as sliceSettingsAB } from ".*settings\/a\/b\/index.ts"/,
  );
  assert.match(
    output.code,
    /frameworkSlice" as sliceSettingsAB_ } from ".*settings\/a-b\/index.ts"/,
  );
  assert.match(
    output.code,
    /\[sliceSettingsAB\.selectors\.read, sliceSettingsAB_\.selectors\.read,/,
  );

  const authored =
    "const sliceSettingsAB = 0, sliceSettingsAB_ = 1, assembleSettings = 2, assembleSettings_ = 3;";

  const code = `${authored}\n${importOf(root, treeOf(root), ["settings"], topLevelNames(authored, file))}`;

  verifySyntax(code);
  assert.match(code, /frameworkSlice" as sliceSettingsAB__ }/);
  assert.match(code, /frameworkSlice" as sliceSettingsAB___ }/);
  assert.match(code, /const assembleSettings__ =/);
  assert.match(code, /\], assembleSettings__\)/);

  put(root, [
    "store/slices/settings/reducers.ts",
    "export const replace = () => () => (next) => next;",
  ]);

  const enhanced = enhance(
    root,
    authored + " export const replace = () => () => (next) => next;",
    path.join(root, "store/slices/settings/reducers.ts"),
  );

  assert.ok(enhanced);
  verifySyntax(enhanced.code);
  assert.match(
    enhanced.code,
    /"a": \{ "b": sliceSettingsAB__\.getInitialState\(\) \}, "a-b": sliceSettingsAB___\.getInitialState\(\)/,
  );
  assert.match(
    enhanced.code,
    /state\["settings\/a\/b"\] = value0 === undefined \? sliceSettingsAB__\.getInitialState\(\)/,
  );
  assert.match(
    enhanced.code,
    /state\["settings\/a-b"\] = value1 === undefined \? sliceSettingsAB___\.getInitialState\(\)/,
  );
};

export const verifySyntax = (code: string) => {
  const parsed = spawnSync(
    process.execPath,
    ["--check", "--input-type=module"],
    {
      encoding: "utf8",
      input: code,
    },
  );

  assert.equal(parsed.status, 0, parsed.stderr);
};

await test(
  "colliding slice paths reserve distinct imports and reuse each allocated binding",
  verifyCollisions,
);

export const verifyDefault = async (context: TestContext) => {
  const root = rootOf(context);
  const file = path.join(root, "store/slices/settings/i18n/locale/index.ts");
  const enhanced = enhance(root, 'export default () => "en-US";', file);

  assert.ok(enhanced);
  assert.match(
    enhanced.code,
    /replaceSession = \(_state, action\) => action.payload/,
  );
  assert.match(enhanced.code, /reducers: \{ "set": replaceSession \}/);
  assert.doesNotMatch(enhanced.code, /operationSession/);

  const output = runTransform(
    root,
    "export default ({ session: { settings: { i18n: { locale, locale: { set } } } } }) => [set, locale];",
    path.join(root, "components/probe/render.tsx"),
  );

  assert.ok(output);
  assert.match(output.code, /actions\["set"\]/);
  assert.match(
    output.code,
    /const locale = useSessionSelector\(selectSettingsI18nLocale\)/,
  );
  assert.deepEqual(
    await lint(process.cwd(), [
      { code: output.code, name: "src/components/probe/render.tsx" },
    ]),
    [],
  );
  assert.match(declareState(treeOf(root)), /set: \(payload: ReturnType/);
};

await test(
  "a slice without reducers receives a typed set beside its plain value",
  verifyDefault,
);

export const refuseValue = (context: TestContext) => {
  const root = rootOf(context);

  assert.throws(
    runTransform.bind(
      undefined,
      root,
      "export default ({ session: { settings: { i18n: { locale: { value } } } } }) => value;",
      path.join(root, "components/probe/render.tsx"),
    ),
    /session\.settings\.i18n\.locale\.value is not in src\/store\/slices/,
  );
};

await test(
  "a slice is its plain value: the marker has no value key",
  refuseValue,
);

export const verifyOptions = async (context: TestContext) => {
  const root = rootOf(context);
  put(root, [
    "store/slices/settings/i18n/locale/options.ts",
    'export default ["en-US", "pt-BR"] as const;',
  ]);

  const output = runTransform(
    root,
    "export default ({ session: { settings: { i18n: { locale: { options } } } } }) => options;",
    path.join(root, "components/probe/render.tsx"),
  );

  assert.ok(output);
  assert.match(
    output.code,
    /import selectSettingsI18nLocaleOptions from .*locale\/options.ts/,
  );
  assert.doesNotMatch(output.code, /useSessionSelector|useSessionDispatch/);
  const types = declareState(treeOf(root));

  assert.match(types, /options: typeof import\(.*locale\/options"\).default/);
  assert.match(
    types,
    /payload: \(typeof import\(.*locale\/options"\).default\)\[number\]/,
  );
  assert.deepEqual(
    await lint(process.cwd(), [
      { code: output.code, name: "src/components/probe/render.tsx" },
    ]),
    [],
  );
};

await test(
  "options import the slice's sole list without a hook and constrain its session type",
  verifyOptions,
);

export const verifyLevelValue = async (context: TestContext) => {
  const root = rootOf(context);
  put(root, [
    "store/slices/settings/reducers.ts",
    "export const merge = () => (current) => (next) => ({ ...current, ...next });",
  ]);

  const output = runTransform(
    root,
    "export default ({ session: { settings, settings: { set } } }) => [set, settings];",
    path.join(root, "components/probe/render.tsx"),
  );

  assert.ok(output);
  assert.match(output.code, /createSelector as createSessionSelector/);
  assert.match(output.code, /useSessionSelector\(selectSettings\)/);
  assert.match(output.code, /sliceSettings.actions\["set"\]/);
  assert.deepEqual(
    await lint(process.cwd(), [
      { code: output.code, name: "src/components/probe/render.tsx" },
    ]),
    [],
  );
};

await test(
  "a level's default set and its plain value use its composed selector",
  verifyLevelValue,
);

export const verifyHandler = async (context: TestContext) => {
  const root = rootOf(context);

  const output = runTransform(
    root,
    "export const select = ({ session: { settings: { style: { skin: { set } } } } }) => set.bind(undefined, 'dark');",
    path.join(root, "components/probe/handlers.ts"),
  );

  assert.ok(output);
  assert.match(output.code, /const useSession_select =/);
  assert.match(output.code, /export const select = useSession_select/);
  assert.deepEqual(
    await lint(process.cwd(), [
      { code: output.code, name: "src/components/probe/handlers.ts" },
    ]),
    [],
  );
};

await test(
  "a handler's session write keeps its public name and calls hooks in a named factory",
  verifyHandler,
);

export const verifyMixedHandler = async (context: TestContext) => {
  const root = rootOf(context);
  put(root, ["components/probe/render.tsx", "export default () => null;"]);
  const file = path.join(root, "components/probe/handlers.ts");

  const output = runTransform(
    root,
    "export const select = ({ session: { settings: { style: { skin: { set } } } }, routes: { navigate } }) => [set, navigate];",
    file,
  );

  assert.ok(output);

  const routed = transformRoutes(
    { root, runtime: path.resolve("framework/runtime/index.ts") },
    output.code,
    file,
  );

  assert.ok(routed);
  assert.match(routed.code, /export const select = useRoute_select/);
  assert.match(routed.code, /useSessionDispatch/);
  assert.match(routed.code, /useNavigate/);
  assert.deepEqual(
    await lint(process.cwd(), [
      { code: routed.code, name: "src/components/probe/handlers.ts" },
    ]),
    [],
  );
};

await test(
  "session and address markers share a handler without hiding either transformation",
  verifyMixedHandler,
);
