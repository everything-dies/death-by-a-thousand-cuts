import { parseForESLint } from "@typescript-eslint/parser";
import { Option, Schema } from "effect";
import ts from "typescript";

import { directive, extensions, outputs } from "./constants.ts";

export const compilerConfig = Schema.Struct({
  compilerOptions: Schema.optional(
    Schema.Struct({
      noCheck: Schema.optional(Schema.Unknown),
      skipDefaultLibCheck: Schema.optional(Schema.Unknown),
      skipLibCheck: Schema.optional(Schema.Unknown),
    }),
  ),
});

if (ts.sys.fileExists("eslint-suppressions.json")) {
  process.stderr.write(
    "eslint-suppressions.json: Bulk suppressions are forbidden.\n",
  );
  process.exitCode = 1;
}

for (const file of ts.sys.readDirectory(".", [".json"], outputs, [
  "**/tsconfig*.json",
])) {
  const config: unknown = ts.readConfigFile(file, readSource).config;

  const decoded = Schema.decodeUnknownOption(compilerConfig)(config);

  const options = Option.isSome(decoded)
    ? decoded.value.compilerOptions
    : undefined;

  if (options === undefined) continue;

  for (const option of [
    "noCheck",
    "skipDefaultLibCheck",
    "skipLibCheck",
  ] as const) {
    if (options[option] !== true) continue;

    process.stderr.write(
      `${file}: Disabling TypeScript checks with ${option} is forbidden.\n`,
    );
    process.exitCode = 1;
  }
}

/** Whether a statement is a directive: a string standing alone, such as `"use client";`. */
export const isDirectiveStatement = (statement: ts.Statement) =>
  ts.isExpressionStatement(statement) &&
  ts.isStringLiteral(statement.expression);

/** The directive prologue of a file or a function body: the directives it opens with. */
export const prologueOf = (statements: ts.NodeArray<ts.Statement>) => {
  const end = statements.findIndex(isNotDirective);

  return end === -1 ? [...statements] : statements.slice(0, end);
};

/** Whether a node can open with a directive prologue: a file, or a function's body. */
export const hasPrologue = (node: ts.Node) =>
  ts.isSourceFile(node) || (ts.isBlock(node) && ts.isFunctionLike(node.parent));

function report(source: ts.SourceFile, position: number, message: string) {
  const { character, line } = source.getLineAndCharacterOfPosition(position);
  process.stderr.write(
    `${source.fileName}:${line + 1}:${character + 1}: ${message}\n`,
  );
  process.exitCode = 1;
}

for (const file of ts.sys.readDirectory(".", extensions, outputs)) {
  const text = ts.sys.readFile(file);

  if (text === undefined) throw new Error(`Could not read ${file}`);

  const { ast, services } = parseForESLint(text, {
    comment: true,
    filePath: file,
    jsDocParsingMode: "all",
    range: true,
  });

  const source = services.esTreeNodeToTSNodeMap.get(ast);

  if (!ts.isSourceFile(source)) throw new Error(`Could not parse ${file}`);

  const visit = (node: ts.Node) => {
    if (node.kind === ts.SyntaxKind.AnyKeyword)
      report(source, node.getStart(source), "Explicit 'any' is forbidden.");

    if ((ts.isSourceFile(node) || ts.isBlock(node)) && hasPrologue(node))
      for (const statement of prologueOf(node.statements))
        report(
          source,
          statement.getStart(source),
          'Directive prologues ("use …") are forbidden.',
        );

    ts.forEachChild(node, visit);

    for (const doc of ts.getJSDocCommentsAndTags(node))
      if (doc.parent === node && ts.isJSDoc(doc)) visit(doc);
  };

  visit(source);

  for (const comment of ast.comments ?? []) {
    if (directive.test(comment.value))
      report(
        source,
        comment.range[0],
        "Check-suppression directives are forbidden.",
      );
  }
}

export { report };

export function readSource(name: string) {
  return ts.sys.readFile(name);
}

export function isNotDirective(statement: ts.Statement) {
  return !isDirectiveStatement(statement);
}
