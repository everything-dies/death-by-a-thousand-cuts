import {
  copyFileSync,
  globSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import ts from "typescript";

import { readTemplate } from "../framework/cli/init.ts";

const root = path.resolve(import.meta.dirname, "..");
const packages = path.join(root, "packages");
const output = path.join(packages, "death-by-a-thousand-cuts/src/dist");
const files = globSync(
  [
    "framework/{cli,microdata,plugin,runtime,shared,storybook,typescript}/**/*",
    "rules/eslint/*.mjs",
    "rules/oxlint/anti-slop/**/*",
  ],
  { cwd: root },
).filter(
  (file) =>
    /(?:^|\/)license$|\.(?:ts|tsx|cjs|mjs|json|css)$/.test(file) &&
    !/(?:^|\/)(?:__tests__|config|fixtures)(?:\/|$)|\.(?:test|spec|stories)\.|\/parity\.config\.ts$/.test(
      file,
    ),
);

const declarations = /\.d\.[cm]?ts$/;
const source = /\.[cm]?[jt]sx?$/;
const rewrite = (text: string) =>
  text.replaceAll("#framework/", "#framework-js/");
const staged = new Set(files);
const resolveImports = (file: string, text: string) =>
  rewrite(text).replace(
    /(\bfrom\s+|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\.meta\.hot\.accept\s*\(\s*|\bimport\s+)(["'])(\.\.?\/[^"'\n]+)\2/g,
    (literal, prefix: string, quote: string, specifier: string) => {
      const base = path.join(
        path.dirname(file),
        specifier.replace(/(?<!\.d)\.tsx?$/, ""),
      );
      if (!staged.has(base + ".ts") && !staged.has(base + ".tsx"))
        return literal;
      return `${prefix}${quote}${specifier.replace(/\.tsx?$/, "")}.js${quote}`;
    },
  );

const config = ts.readConfigFile(
  path.join(root, "tsconfig.json"),
  ts.sys.readFile,
);
const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
const compilerOptions: ts.CompilerOptions = {
  ...options,
  noEmit: false,
  noCheck: true,
  declaration: true,
  skipLibCheck: true,
  emitDeclarationOnly: true,
  rootDir: root,
  outDir: output,
};

rmSync(output, { force: true, recursive: true });

const program = ts.createProgram(
  files
    .filter((file) => source.test(file))
    .map((file) => path.join(root, file)),
  compilerOptions,
);
const emitted = program.emit(undefined, (file, contents) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, resolveImports(path.relative(output, file), contents));
});

if (emitted.emitSkipped || emitted.diagnostics.length)
  throw new Error(
    ts.formatDiagnosticsWithColorAndContext(emitted.diagnostics, {
      getCanonicalFileName: (file) => file,
      getCurrentDirectory: () => root,
      getNewLine: () => "\n",
    }),
  );

const runtimeNames = new Set(
  files
    .filter((file) => file.startsWith("framework/runtime/"))
    .map((file) => path.basename(file)),
);

// Generated imports and Vite transform IDs refer to the installed runtime and workshop files.
const installedReferences = (file: string, text: string) => {
  let result = text.replace(
    /(["'])(\.\.\/runtime\/[^"'\n]+)\.tsx?\1/g,
    "$1$2.js$1",
  );
  if (file.startsWith("framework/plugin/")) {
    result = result.replace(
      /(path\.(?:join|resolve)\(\s*(?:path\.dirname\((?:path\.resolve\()?(?:[\w.]+\.)?runtime\)?\)|runtime|directory),\s*|\["(?:flags|session|testing(?:\/setup)?|ui)", )(["'])([\w-]+\.tsx?)\2/g,
      (literal, prefix: string, quote: string, name: string) =>
        runtimeNames.has(name)
          ? `${prefix}${quote}${name.replace(/\.tsx?$/, ".js")}${quote}`
          : literal,
    );
  }
  if (file === "framework/storybook/stories.ts")
    result = result
      .replace(
        /(["'])(network|docs|overview|session|ready|router|locale|statechart|react)\.tsx?\1/g,
        "$1$2.js$1",
      )
      .replace(
        'endsWith("/runtime/statechart.ts")',
        'endsWith("/runtime/statechart.js")',
      );
  return result;
};

for (const file of files) {
  const input = path.join(root, file);
  const target = path.join(output, file);
  mkdirSync(path.dirname(target), { recursive: true });

  if (!source.test(file) || declarations.test(file)) {
    if (declarations.test(file))
      writeFileSync(target, resolveImports(file, readFileSync(input, "utf8")));
    else copyFileSync(input, target);
    continue;
  }

  if (/\.[cm]js$/.test(file)) {
    writeFileSync(target, resolveImports(file, readFileSync(input, "utf8")));
    continue;
  }

  const { outputText } = ts.transpileModule(
    installedReferences(file, readFileSync(input, "utf8")),
    {
      compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.ESNext,
        rewriteRelativeImportExtensions: true,
        target: ts.ScriptTarget.ES2023,
        verbatimModuleSyntax: true,
      },
      fileName: file,
    },
  );
  writeFileSync(
    target.replace(/\.tsx?$/, ".js"),
    resolveImports(file, outputText),
  );
}

writeFileSync(
  path.join(output, "framework/cli/init-template.json"),
  JSON.stringify(readTemplate(root)),
);

for (const name of ["dbatc", "dba1000c"]) {
  const vocabulary = "framework/microdata/vocabulary.json";
  const target = path.join(packages, name, "src/dist", vocabulary);
  mkdirSync(path.dirname(target), { recursive: true });
  copyFileSync(path.join(output, vocabulary), target);
}
