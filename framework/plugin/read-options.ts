import MagicString from "magic-string";
import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import type { ESTree, Plugin } from "vite";

import folders from "#framework/shared/folders.cjs";

import { describe } from "./address.ts";
import { readDeclarations, readDefault } from "./exports.ts";
import { find } from "./flags.ts";
import { parse } from "./markers.ts";
import { resolveTarget } from "./paths.ts";
import { exportsOf, factoryOf } from "./registry.ts";
import {
  isAsynchronousOperation,
  operationKey,
  programOf,
} from "./services.ts";
import type { ReadOptions as Options, Service } from "./types.ts";

export type { ReadOptions as Options } from "./types.ts";

export const isMarker = (specifier: ESTree.ImportDeclarationSpecifier) =>
  specifier.type === "ImportSpecifier" &&
  (specifier.imported.type === "Identifier"
    ? specifier.imported.name
    : specifier.imported.value) === "identify";

export const importsMarker = (statement: ESTree.Program["body"][number]) =>
  statement.type === "ImportDeclaration" &&
  statement.source.value === "framework" &&
  statement.specifiers.some(isMarker);

export const importsSource = (
  name: string,
  statement: ESTree.Program["body"][number],
): statement is ESTree.ImportDeclaration =>
  statement.type === "ImportDeclaration" &&
  statement.importKind !== "type" &&
  statement.specifiers.some(binds.bind(undefined, name));

export const binds = (
  name: string,
  specifier: ESTree.ImportDeclarationSpecifier,
) => specifier.local.name === name;

export const matches = (source: string, service: Service) =>
  service.index === source;

export const isNamed = (name: string, symbol: ts.Symbol) =>
  symbol.name === name;

export const hasNoParameters = (signature: ts.Signature) => {
  const parameter = signature.getDeclaration()?.parameters[0];

  return (
    signature.parameters.length === 0 ||
    (signature.parameters.length === 1 &&
      parameter?.type?.kind === ts.SyntaxKind.TypeReference &&
      parameter.type.getText() === "AbortSignal" &&
      !parameter.dotDotDotToken)
  );
};

export const acceptsOperation = (source: string, name: string) => {
  const program = programOf(readFileSync(source, "utf8"), source);
  const checker = program.getTypeChecker();

  const symbol = exportsOf(source, program, checker).values.find(
    isNamed.bind(undefined, name),
  );

  const factory = symbol && factoryOf(symbol);
  const signature = factory && checker.getSignatureFromDeclaration(factory);

  return Boolean(
    symbol &&
    isAsynchronousOperation(checker, symbol) &&
    signature &&
    checker
      .getReturnTypeOfSignature(signature)
      .getCallSignatures()
      .every(hasNoParameters),
  );
};

export const readReference = (argument: ESTree.Node | undefined) =>
  argument?.type === "Identifier"
    ? argument
    : argument?.type === "MemberExpression" &&
        !argument.computed &&
        argument.object.type === "Identifier" &&
        argument.property.type === "Identifier"
      ? argument.object
      : undefined;

export const readOperation = (
  imported: ESTree.ImportDeclaration,
  argument: ESTree.Node,
) => {
  const reference = readReference(argument);

  if (!reference) return undefined;

  const specifier = imported.specifiers.find(
    binds.bind(undefined, reference.name),
  );

  return specifier?.type === "ImportSpecifier" &&
    specifier.importKind !== "type" &&
    argument.type === "Identifier"
    ? specifier.imported.type === "Identifier"
      ? specifier.imported.name
      : specifier.imported.value
    : specifier?.type === "ImportDefaultSpecifier" &&
        argument.type === "Identifier"
      ? "default"
      : specifier?.type === "ImportNamespaceSpecifier" &&
          argument.type === "MemberExpression" &&
          argument.property.type === "Identifier"
        ? argument.property.name
        : undefined;
};

export const rewrite = (
  root: string,
  file: string,
  program: ESTree.Program,
  edits: MagicString,
  marker: string,
  { init }: ESTree.VariableDeclarator,
) => {
  if (
    init?.type !== "CallExpression" ||
    init.callee.type !== "Identifier" ||
    init.callee.name !== marker
  )
    return false;
  const [argument] = init.arguments;
  const reference = readReference(argument);

  const imported =
    reference &&
    program.body.find(importsSource.bind(undefined, reference.name));

  const target =
    imported &&
    imported.type === "ImportDeclaration" &&
    resolveTarget({ root }, String(imported.source.value), file);

  const source =
    target &&
    (folders.findLayer(target, "index") ??
      folders.findLayer(
        path.dirname(target),
        path.basename(target).replace(folders.CODE, ""),
      ));

  const service =
    source && folders.listServices(root).find(matches.bind(undefined, source));

  if (service && imported?.type === "ImportDeclaration" && argument) {
    const operation = readOperation(imported, argument);

    if (
      init.arguments.length !== 1 ||
      !operation ||
      !acceptsOperation(service.index, operation)
    )
      throw new Error(
        `${file}: identify needs a direct import of an asynchronous service operation without parameters.`,
      );

    edits.overwrite(
      init.start,
      init.end,
      JSON.stringify({
        queryKey: [...operationKey(root, service, operation), []],
      }),
    );

    return true;
  }

  const callable =
    source &&
    parse(readFileSync(source, "utf8"), source).body.flatMap(readDefault)[0];

  const inputs = callable && describe(callable);

  if (
    !source ||
    !folders.isComponentFolder(root, path.dirname(source)) ||
    folders.findLayer(path.dirname(source), "async") !== source ||
    !inputs ||
    inputs.acl ||
    inputs.parameters.length ||
    inputs.search.length ||
    (callable && find(callable)) ||
    !imported ||
    imported.type !== "ImportDeclaration" ||
    imported.specifiers.length !== 1 ||
    imported.specifiers[0]?.type !== "ImportDefaultSpecifier" ||
    argument?.type !== "Identifier" ||
    init.arguments.length !== 1
  )
    throw new Error(
      `${file}: identify needs a direct import of a read without address, flag or access inputs.`,
    );

  edits.overwrite(
    imported.start,
    imported.end,
    `import { "framework:query" as ${argument.name} } from ${JSON.stringify(imported.source.value)};`,
  );
  edits.overwrite(init.start, init.end, argument.name);

  return true;
};

export const transform = ({ root }: Options, code: string, file: string) => {
  if (
    !file.startsWith(path.resolve(root) + path.sep) ||
    !code.includes("identify")
  )
    return null;
  const program = parse(code, file);
  const imported = program.body.find(importsMarker);

  if (imported?.type !== "ImportDeclaration") return null;
  const marker = imported.specifiers.find(isMarker)?.local.name;

  if (!marker) return null;
  const edits = new MagicString(code);

  const changed = program.body
    .flatMap(readDeclarations)
    .map(
      rewrite.bind(undefined, path.resolve(root), file, program, edits, marker),
    );

  return changed.includes(true)
    ? {
        code: edits.toString(),
        map: edits.generateMap({ hires: true, source: file }),
      }
    : null;
};

export default (options: Options): Plugin => ({
  enforce: "pre",
  name: "framework:read-options",
  transform: transform.bind(undefined, options),
});
