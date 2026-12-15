import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import ts from "typescript";
import { DevEnvironment, resolveConfig } from "vite";

import { runPromise } from "#framework/shared/effect.ts";
import {
  augmentationFile,
  declarationFile,
  decode,
  typesFile,
  write,
} from "#framework/shared/environment/environment.ts";

import { configure, react, start } from "./environment.ts";
import { compileRender, fail, ignore, put } from "./fixture.ts";
import framework, {
  resolveOptions,
  writeSessionDeclaration,
  writeTypes,
} from "./index.ts";

export const projectOf = (
  context: TestContext,
  files: Record<string, string>,
) => {
  const root = realpathSync(
    mkdtempSync(path.join(tmpdir(), "framework-environment-")),
  );

  Object.entries(files).forEach(put.bind(undefined, root));
  context.after(rmSync.bind(undefined, root, { force: true, recursive: true }));

  return root;
};

export const verifyValues = (context: TestContext) => {
  const root = projectOf(context, {
    ".env":
      "FRAMEWORK_ENVIRONMENT_TEST_POSTS_URL=https://jsonplaceholder.typicode.com/\nFRAMEWORK_ENVIRONMENT_TEST_PORT=42\nFRAMEWORK_ENVIRONMENT_TEST_ENABLED=true\n",
    "src/components/root/render.tsx": "export default () => null;",
    "src/environment/types.ts":
      "export default class { declare FRAMEWORK_ENVIRONMENT_TEST_PORT: number; declare FRAMEWORK_ENVIRONMENT_TEST_ENABLED: boolean; }",
  });

  const watched = context.mock.fn<(file: string) => void>();
  const plugin = framework({ cwd: root, root: "src", runtime: "runtime.ts" });

  const code = compileRender(plugin, path.join(root, "src/components/root"), {
    addWatchFile: watched,
    environment: { config: { mode: "development" } },
    error: fail,
  });

  assert.match(
    code ?? "",
    /const frameworkEnvironment = Object\.freeze\(\{\s*"mode": "development",\s*"FRAMEWORK_ENVIRONMENT_TEST_POSTS_URL": "https:\/\/jsonplaceholder.typicode.com\/",\s*"FRAMEWORK_ENVIRONMENT_TEST_PORT": 42,\s*"FRAMEWORK_ENVIRONMENT_TEST_ENABLED": true\s*\}\)/,
  );
  // Only the inputs that exist: Vite resolves a watched file as an import, and the dev server's
  // watcher updates Root when a new .env file appears.
  assert.deepEqual(watched.mock.calls.map(readArgument), [
    path.join(root, ".env"),
    typesFile(root),
  ]);
  assert.doesNotMatch(code ?? "", /virtual:@\/framework\/runtime\/hooks/);
};

export const readArgument = ({
  arguments: argumentsOfCall,
}: {
  arguments: [string];
}) => argumentsOfCall[0];

await test(
  "Root embeds decoded values and watches the inputs that exist through Vite",
  verifyValues,
);

export const verifyDeclaration = async (context: TestContext) => {
  const root = projectOf(context, {
    ".env":
      "FRAMEWORK_ENVIRONMENT_TEST_POSTS_URL=https://jsonplaceholder.typicode.com/\n",
  });

  writeTypes(resolveOptions({ cwd: root, root: "src", runtime: "runtime.ts" }));
  await runPromise(write(root));

  const declaration = readFileSync(declarationFile(root), "utf8");
  const augmentation = readFileSync(augmentationFile(root), "utf8");

  assert.match(declaration, /type Handmade = \{\};/);
  assert.match(declaration, /"FRAMEWORK_ENVIRONMENT_TEST_POSTS_URL": string;/);
  assert.match(declaration, /export type Environment =/);
  assert.doesNotMatch(
    declaration,
    /declare module|useEnvironment|export const values/,
  );
  assert.doesNotMatch(augmentation, /store\/state|Session/);
  assert.match(
    augmentation,
    /import type \{ Environment as Values \} from "\.\/environment";/,
  );
};

await test(
  "the declaration exports inferred types through its file path",
  verifyDeclaration,
);

export const verifyReadFailure = async (context: TestContext) => {
  const root = projectOf(context, {});

  mkdirSync(path.join(root, ".env"));

  const expected = { message: /EISDIR/, name: "Error" };

  await assert.rejects(runPromise(decode(root, "development", {})), expected);
  await assert.rejects(runPromise(write(root)), expected);
};

await test(
  "an unreadable .env reports the file system error",
  verifyReadFailure,
);

export const verifyBuildFailure = async (context: TestContext) => {
  const root = projectOf(context, {
    ".env": "FRAMEWORK_ENVIRONMENT_TEST_PORT=invalid\n",
    "src/environment/types.ts":
      "export default class { declare FRAMEWORK_ENVIRONMENT_TEST_PORT: number; }",
  });

  await assert.rejects(
    start({ command: "build", mode: "production", root }),
    /FRAMEWORK_ENVIRONMENT_TEST_PORT=invalid, which is not number/,
  );
};

await test(
  "a build rejects a misfit even when Root does not read it",
  verifyBuildFailure,
);

export const verifyUpdate = async (context: TestContext) => {
  const root = projectOf(context, {
    ".env": "FRAMEWORK_ENVIRONMENT_TEST_PORT=42\n",
    "src/components/root/render.tsx": "export default () => null;",
    "src/environment/types.ts":
      "export default class { declare FRAMEWORK_ENVIRONMENT_TEST_PORT: number; }",
  });

  const source = path.join(root, "src");
  const directory = path.join(source, "components/root");
  const file = path.join(directory, "render.tsx");

  const config = await resolveConfig(
    { configFile: false, root, ...configure() },
    "serve",
  );

  const environment = new DevEnvironment("client", config, { hot: false });
  const module = environment.moduleGraph.createFileOnlyEntry(file);
  const plugin = framework({ cwd: root, root: source, runtime: "runtime.ts" });

  const reloadModule = context.mock.method(environment, "reloadModule");
  const sent = context.mock.method(environment.hot, "send", ignore);
  const server = { config, environments: { client: environment } };

  environment.moduleGraph.idToModuleMap.set(file, module);
  module.type = "js";
  module.isSelfAccepting = true;

  assert.equal(config.envDir, false);
  assert.match(
    compileRender(plugin, directory) ?? "",
    /"FRAMEWORK_ENVIRONMENT_TEST_PORT": 42/,
  );

  writeFileSync(
    path.join(root, ".env"),
    "FRAMEWORK_ENVIRONMENT_TEST_PORT=43\nFRAMEWORK_ENVIRONMENT_TEST_NEW_VALUE=ready\n",
  );
  await react(source, server, "change", path.join(root, ".env"));
  assert.equal(reloadModule.mock.calls[0]?.arguments[0], module);
  assert.match(
    compileRender(plugin, directory) ?? "",
    /"FRAMEWORK_ENVIRONMENT_TEST_PORT": 43/,
  );
  assert.match(
    readFileSync(declarationFile(root), "utf8"),
    /"FRAMEWORK_ENVIRONMENT_TEST_NEW_VALUE": string/,
  );

  writeFileSync(
    typesFile(root),
    "export default class { declare FRAMEWORK_ENVIRONMENT_TEST_PORT: string; }",
  );
  await react(source, server, "change", typesFile(root));
  assert.equal(reloadModule.mock.calls[1]?.arguments[0], module);
  assert.match(
    compileRender(plugin, directory) ?? "",
    /"FRAMEWORK_ENVIRONMENT_TEST_PORT": "43"/,
  );
  assert.equal(
    await react(source, server, "change", path.join(root, "unrelated.ts")),
    undefined,
  );
  assert.equal(reloadModule.mock.callCount(), 2);
  assert.equal(sent.mock.callCount(), 2);
  assert.partialDeepStrictEqual(sent.mock.calls[0]?.arguments, [
    { type: "update", updates: [{ path: module.url, type: "js-update" }] },
  ]);
  assert.partialDeepStrictEqual(sent.mock.calls[1]?.arguments, [
    { type: "update", updates: [{ path: module.url, type: "js-update" }] },
  ]);
};

await test(
  ".env values and environment types hot-update Root without a server restart",
  verifyUpdate,
);

export const readDiagnostic = (diagnostic: ts.Diagnostic) =>
  ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");

export const verifySourceRoot = async (context: TestContext) => {
  const root = projectOf(context, {
    "application/store/slices/settings/i18n/locale/index.ts":
      'export default () => "en-US";',
    "main.ts":
      'import type { Session, FlatSession } from "framework"; export const read = (session: Session): string => session.settings.i18n.locale; export const readFlat = (session: FlatSession): string | undefined => session["settings/i18n/locale"];',
    "runtime.d.ts":
      "export declare class Session {}\nexport declare class FlatSession {}\nexport declare class Environment {}",
  });

  symlinkSync(
    path.resolve("node_modules"),
    path.join(root, "node_modules"),
    "junction",
  );

  const options = resolveOptions({
    cwd: root,
    root: "application",
    runtime: "runtime.d.ts",
  });

  writeTypes(options);
  await runPromise(write(root));
  assert.match(
    readFileSync(augmentationFile(root), "utf8"),
    /".\/application\/store\/state"/,
  );

  const program = ts.createProgram(
    [path.join(root, "main.ts"), augmentationFile(root)],
    {
      allowImportingTsExtensions: true,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      noEmit: true,
      paths: { framework: [path.join(root, "runtime.d.ts")] },
      strict: true,
      target: ts.ScriptTarget.ES2023,
      types: [],
    },
  );

  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(readDiagnostic), []);
  writeSessionDeclaration(options);
  await runPromise(write(root));
  assert.match(
    readFileSync(augmentationFile(root), "utf8"),
    /".\/application\/store\/state"/,
  );
};

await test(
  "a source root named application augments Session and FlatSession with checked types",
  verifySourceRoot,
);

export const execute = promisify(execFile);

export const verifyConcurrentDeclarations = async (context: TestContext) => {
  const root = projectOf(context, {
    "src/components/notice/render.tsx": "export default () => null;",
  });

  const file = declarationFile(root);

  const options = resolveOptions({
    cwd: root,
    root: "src",
    runtime: "runtime.ts",
  });

  await runPromise(write(root));
  const text = readFileSync(file, "utf8");
  const temporary = `${file}.pending.tmp`;
  writeFileSync(temporary, "pending declaration");
  writeTypes(options);
  assert.equal(readFileSync(file, "utf8"), text);
  assert.equal(readFileSync(temporary, "utf8"), "pending declaration");

  const declarations = `
    import { writeTypes, resolveOptions } from ${JSON.stringify(new URL("./index.ts", import.meta.url).href)};
    const options = resolveOptions(${JSON.stringify({ cwd: root, root: "src", runtime: "runtime.ts" })});
    for (const attempt of Array(100).keys()) writeTypes(options);
  `;

  const environment = `
    import { replace } from ${JSON.stringify(new URL("../shared/environment/environment.ts", import.meta.url).href)};
    for (const attempt of Array(1000).keys()) replace(${JSON.stringify(file)}, String(attempt));
  `;

  await Promise.all([
    execute(process.execPath, ["--input-type=module", "-e", declarations]),
    execute(process.execPath, ["--input-type=module", "-e", environment]),
    execute(process.execPath, ["--input-type=module", "-e", environment]),
  ]);
  assert.equal(readFileSync(file, "utf8"), "999");
};

await test(
  "folder and environment declaration writers preserve each other's files",
  verifyConcurrentDeclarations,
);
