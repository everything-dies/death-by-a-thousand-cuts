#!/usr/bin/env node
// `tsc --noEmit` for a project whose injected arguments the framework types:
// a compiler host hands TypeScript each layer file as the tsserver
// plugin shows it to editors. It reads the plugin's options from the project's tsconfig.json.
//   node framework/typescript/check.cjs -p .

const {
  TSESLint: { Linter },
} = require("@typescript-eslint/utils");
const path = require("node:path");
const ts = require(require.resolve("typescript", { paths: [process.cwd()] }));
const { parser, plugin } = require("typescript-eslint");

const frameworkDiagnostics = require("#framework/shared/diagnostics.cjs");
const folders = require("#framework/shared/folders.cjs");

const noUnnecessaryOptionalChain = require("./no-unnecessary-optional-chain.cjs");
const { createMapping, createTransformer } = require("./transform.cjs");

function main() {
  const args = process.argv.slice(2);
  const flag = args.findIndex(isProjectFlag);

  const given =
    flag === -1 ? process.cwd() : path.resolve(args[flag + 1] ?? ".");

  const configPath = ts.sys.directoryExists(given)
    ? path.join(given, "tsconfig.json")
    : given;

  const format = {
    getCanonicalFileName: identify,
    getCurrentDirectory: ts.sys.getCurrentDirectory,
    getNewLine: readNewLine,
  };

  const fail = (diagnostics) => {
    console.error(ts.formatDiagnosticsWithColorAndContext(diagnostics, format));
    process.exit(1);
  };

  const read = ts.readConfigFile(configPath, ts.sys.readFile);

  if (read.error) fail([read.error]);

  const parsed = ts.parseJsonConfigFileContent(
    read.config,
    ts.sys,
    path.dirname(configPath),
    undefined,
    configPath,
  );

  if (parsed.errors.length) fail(parsed.errors);

  const entry = (parsed.options.plugins ?? []).find(isFrameworkPlugin);

  if (!entry) {
    console.error(
      `${configPath} lists no "framework-typescript-plugin" in compilerOptions.plugins`,
    );
    process.exit(2);
  }

  const root = path.resolve(path.dirname(configPath), entry.root ?? ".");

  const transformer = createTransformer(ts, {
    cache: true,
    root,
    runtime: entry.runtime ?? "framework",
  });

  // Each layer file as TypeScript sees it, and its original, to report errors where they are.
  const originals = new Map();

  const host = parsed.options.incremental
    ? ts.createIncrementalCompilerHost(parsed.options)
    : ts.createCompilerHost(parsed.options, true);

  const getSourceFile = host.getSourceFile.bind(host);

  host.getSourceFile = readSource.bind(
    undefined,
    getSourceFile,
    transformer,
    originals,
    host.createHash?.bind(host),
  );

  const builder = parsed.options.incremental
    ? ts.createIncrementalProgram({
        host,
        options: parsed.options,
        projectReferences: parsed.projectReferences,
        rootNames: parsed.fileNames,
      })
    : undefined;

  const program = builder
    ? builder.getProgram()
    : ts.createProgram({
        host,
        options: parsed.options,
        projectReferences: parsed.projectReferences,
        rootNames: parsed.fileNames,
      });

  // Convention mistakes first, reusing this program instead of building a second one.
  const mistakes = folders.problems(root, program);

  for (const problem of mistakes)
    console.error(
      `${path.relative(process.cwd(), path.join(root, problem.file))}: ${problem.message}`,
    );

  const original = (diagnostic) => {
    const found = diagnostic.file && originals.get(diagnostic.file.fileName);

    if (!found || diagnostic.start === undefined) return diagnostic;
    const start = found.mapping.toOriginal(diagnostic.start);

    const end = found.mapping.toOriginal(
      diagnostic.start + (diagnostic.length ?? 0),
    );

    return {
      ...diagnostic,
      file: found.source,
      length: end - start,
      relatedInformation: diagnostic.relatedInformation?.map(original),
      start,
    };
  };

  const sources = program
    .getSourceFiles()
    .filter(isAuthored.bind(undefined, root))
    .map(readAuthored.bind(undefined, originals));

  const conventions = frameworkDiagnostics
    .collect(
      sources,
      root,
      frameworkDiagnostics.bind(
        program,
        root,
        readPosition.bind(undefined, originals),
      ),
    )
    .flatMap(convert.bind(undefined, originals, program));

  const preEmit = builder
    ? [
        ...builder.getConfigFileParsingDiagnostics(),
        ...builder.getOptionsDiagnostics(),
        ...builder.getSyntacticDiagnostics(),
        ...builder.getGlobalDiagnostics(),
        ...builder.getSemanticDiagnostics(),
      ]
    : ts.getPreEmitDiagnostics(program);

  const diagnostics = [...conventions, ...preEmit.map(original)];

  if (diagnostics.length) fail(diagnostics);

  const linter = new Linter({ cwd: path.dirname(root) });

  /** @type {import("@typescript-eslint/utils").TSESLint.FlatConfig.Config} */
  const config = {
    files: ["**/*.{js,jsx,cjs,mjs,ts,tsx,cts,mts}"],
    languageOptions: { parser, parserOptions: { programs: [program] } },
    linterOptions: { noInlineConfig: true },
    plugins: {
      "@typescript-eslint": plugin,
      framework: {
        rules: { "no-unnecessary-optional-chain": noUnnecessaryOptionalChain },
      },
    },
    rules: {
      "@typescript-eslint/no-unsafe-argument": "error",
      "@typescript-eslint/no-unsafe-assignment": "error",
      "@typescript-eslint/no-unsafe-call": "error",
      "@typescript-eslint/no-unsafe-member-access": "error",
      "@typescript-eslint/no-unsafe-return": "error",
    },
  };

  /** @type {import("@typescript-eslint/utils").TSESLint.FlatConfig.Config} */
  const optionalChains = {
    files: [
      "**/components/**/{render,props,handlers,shortcuts,state,placeholder,error,async}.{js,jsx,ts,tsx,mjs,mts,cjs,cts}",
      "**/components/**/{render,props,handlers,shortcuts,state,placeholder,error,async}/index.{js,jsx,ts,tsx,mjs,mts,cjs,cts}",
      "**/components/**/render/skins/*.{js,jsx,ts,tsx,mjs,mts,cjs,cts}",
      "**/components/**/render/skins/*/index.{js,jsx,ts,tsx,mjs,mts,cjs,cts}",
      "**/{services,clients}/**/index.{js,jsx,ts,tsx,mjs,mts,cjs,cts}",
    ],
    rules: { "framework/no-unnecessary-optional-chain": "error" },
  };

  let errors = 0;

  for (const file of program.getSourceFiles()) {
    if (
      file.isDeclarationFile ||
      !file.fileName.startsWith(root + path.sep) ||
      program.isSourceFileFromExternalLibrary(file)
    )
      continue;

    for (const issue of linter.verify(file.text, [config, optionalChains], {
      filename: file.fileName,
    })) {
      const start = file.getPositionOfLineAndCharacter(
        (issue.line ?? 1) - 1,
        (issue.column ?? 1) - 1,
      );

      const location = original({ file, start });

      const { character, line } = location.file.getLineAndCharacterOfPosition(
        location.start,
      );

      const source = path.relative(process.cwd(), file.fileName);
      const rule = issue.ruleId ? ` (${issue.ruleId})` : "";

      console.error(
        `${source}:${line + 1}:${character + 1}: ${issue.message}${rule}`,
      );
      errors++;
    }
  }

  if (errors || mistakes.length) process.exitCode = 1;
  else builder?.emit();
}

module.exports = main;

module.exports.convert = convert;

module.exports.identify = identify;

module.exports.isAuthored = isAuthored;

module.exports.readAuthored = readAuthored;

module.exports.isFrameworkPlugin = isFrameworkPlugin;

module.exports.isProjectFlag = isProjectFlag;

module.exports.readNewLine = readNewLine;

module.exports.readPosition = readPosition;

module.exports.readSource = readSource;

main();

function isProjectFlag(arg) {
  return arg === "-p" || arg === "--project";
}

function identify(file) {
  return file;
}

function readNewLine() {
  return ts.sys.newLine;
}

function readPosition(originals, file, position) {
  return originals.get(file)?.mapping.toSeen(position) ?? position;
}

function isFrameworkPlugin(plugin) {
  return plugin.name === "framework-typescript-plugin";
}

function readSource(
  getSourceFile,
  transformer,
  originals,
  createHash,
  fileName,
  languageVersion,
  onError,
  shouldCreate,
) {
  const source = getSourceFile(
    fileName,
    languageVersion,
    onError,
    shouldCreate,
  );

  if (!source || !transformer.isLayer(fileName)) return source;
  const { insertions, text } = transformer.transform(fileName, source.text);

  if (!insertions.length) return source;
  originals.set(fileName, { mapping: createMapping(insertions), source });

  const transformed = ts.createSourceFile(
    fileName,
    text,
    languageVersion,
    true,
  );

  if (createHash) transformed.version = createHash(text);

  return transformed;
}

function isAuthored(root, file) {
  return !file.isDeclarationFile && file.fileName.startsWith(root + path.sep);
}

function readAuthored(originals, file) {
  return originals.get(file.fileName)?.source ?? file;
}

function convert(originals, program, issue) {
  const source =
    originals.get(issue.file)?.source ?? program.getSourceFile(issue.file);

  return source ? [frameworkDiagnostics.toTypescript(source, issue)] : [];
}
