import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import typescript from "typescript";

import diagnostics from "#framework/shared/diagnostics.cjs";

export const require = createRequire(import.meta.url);

const createDiagnosticFixture = (
  context,
  code,
  relative = "components/probe/render.tsx",
) => {
  const directory = realpathSync(
    mkdtempSync(path.join(tmpdir(), "framework-diagnostics-")),
  );

  const root = path.join(directory, "src");
  const file = path.join(root, relative);
  context.after(
    rmSync.bind(undefined, directory, { force: true, recursive: true }),
  );
  symlinkSync(
    path.resolve("node_modules"),
    path.join(directory, "node_modules"),
    "dir",
  );
  writeDiagnosticFile(root, [
    "components/probe/render.tsx",
    "export default () => null;",
  ]);
  writeDiagnosticFile(root, [relative, code]);
  writeDiagnosticFile(root, [
    "store/slices/settings/i18n/locale/index.ts",
    'export default () => "en-US";',
  ]);
  writeDiagnosticFile(root, [
    "store/slices/settings/style/skin/index.ts",
    'export default () => "default";',
  ]);
  writeFileSync(
    path.join(directory, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        allowImportingTsExtensions: true,
        jsx: "react-jsx",
        lib: ["ES2023", "DOM"],
        module: "esnext",
        moduleResolution: "bundler",
        noEmit: true,
        paths: {
          "@/*": [path.join(root, "*")],
          framework: [path.resolve("framework/runtime/index.ts")],
        },
        plugins: [{ name: "framework-typescript-plugin", root: "src" }],
        strict: true,
        target: "ES2023",
        types: [],
      },
      include: ["src"],
    }),
  );

  return { code, directory, file, root };
};

const writeDiagnosticFile = (root, [relative, code]) => {
  const file = path.join(root, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, code);
};

const createDiagnosticEditor = (context, fixture) => {
  const configuration = typescript.readConfigFile(
    path.join(fixture.directory, "tsconfig.json"),
    typescript.sys.readFile.bind(typescript.sys),
  );

  const parsed = typescript.parseJsonConfigFileContent(
    configuration.config,
    typescript.sys,
    fixture.directory,
  );

  const host = {
    ...typescript.sys,
    getCompilationSettings: readValue.bind(undefined, parsed.options),
    getCurrentDirectory: readValue.bind(undefined, fixture.directory),
    getDefaultLibFileName: typescript.getDefaultLibFilePath.bind(typescript),
    getScriptFileNames: readValue.bind(undefined, parsed.fileNames),
    getScriptSnapshot: readSnapshotOf.bind(undefined, fixture),
    getScriptVersion: readValue.bind(undefined, "1"),
    // A language service host asks for case sensitivity through a function. The system object
    // holds a boolean, which a case-sensitive file system (Linux) would call.
    useCaseSensitiveFileNames: readValue.bind(
      undefined,
      typescript.sys.useCaseSensitiveFileNames,
    ),
  };

  const service = typescript.createLanguageService(host);
  context.after(service.dispose.bind(service));

  return require("./index.cjs")({ typescript }).create({
    config: { root: "src" },
    languageService: service,
    languageServiceHost: host,
    project: {
      getProjectName: readValue.bind(
        undefined,
        path.join(fixture.directory, "tsconfig.json"),
      ),
      projectService: { logger: { info: ignoreDiagnosticLog } },
    },
  });
};

const readSnapshotOf = (fixture, file) =>
  file === fixture.file
    ? typescript.ScriptSnapshot.fromString(fixture.code)
    : readSnapshot(file);

const readValue = (value) => value;

const ignoreDiagnosticLog = () => undefined;

const readSnapshot = (file) => {
  const code = typescript.sys.readFile(file);

  return code === undefined
    ? undefined
    : typescript.ScriptSnapshot.fromString(code);
};

const buildDiagnosticFixture = async (fixture) => {
  const { build } = await import("vite");
  const { default: core } = await import("#framework/plugin/core.ts");
  const { default: framework } = await import("#framework/plugin/index.ts");
  const runtime = path.resolve("framework/runtime/index.ts");

  return build({
    build: { rolldownOptions: { input: fixture.file }, write: false },
    configFile: false,
    logLevel: "silent",
    plugins: [
      core({ root: fixture.root, runtime }),
      framework({ cwd: fixture.directory, root: "src", runtime }),
    ],
    root: fixture.directory,
  });
};

const isFrameworkDiagnostic = (diagnostic) =>
  diagnostic.source?.startsWith("framework/");

const matchesDiagnostic = (issue, error) => {
  assert.ok(error.message.includes(diagnostics.describe(issue)), error.message);
  // Vite retains the plugin error in its cause when the bundler wraps a transform failure.
  const detail = error.errors?.[0] ?? error;
  assert.equal(detail?.id?.split("?")[0], issue.file);
  assert.equal(detail?.loc?.line, issue.line);
  assert.equal(detail?.loc?.column, issue.column - 1);

  return true;
};

export {
  buildDiagnosticFixture,
  createDiagnosticEditor,
  createDiagnosticFixture,
  ignoreDiagnosticLog,
  isFrameworkDiagnostic,
  matchesDiagnostic,
  readSnapshot,
  readSnapshotOf,
  readValue,
  writeDiagnosticFile,
};
