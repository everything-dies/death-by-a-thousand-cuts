import { Effect } from "effect";
import { existsSync } from "node:fs";
import ts from "typescript";

import { toError } from "#framework/runtime/errors";

import type { Description, Kind } from "./types.ts";

export type { Description, Kind } from "./types.ts";

// What the consumer's types say about each name, read with TypeScript's own checker.

export const isLiteral = (type: ts.Type): type is ts.StringLiteralType =>
  type.isStringLiteral();

export const extract = (type: ts.StringLiteralType) => type.value;

export const classify = (type: ts.Type): Kind => {
  const parts = type.isUnion() ? type.types : [type];

  if (type.flags & ts.TypeFlags.NumberLike) return "number";

  if (type.flags & ts.TypeFlags.BooleanLike) return "boolean";

  if (type.flags & ts.TypeFlags.String) return "string";

  if (parts.every(isLiteral)) return "literals";

  return "other";
};

export const describe = (
  checker: ts.TypeChecker,
  property: ts.Symbol,
): Description => {
  const declaration = property.valueDeclaration;

  const named =
    declaration && ts.isPropertyDeclaration(declaration)
      ? declaration.name
      : undefined;

  const type = checker.getNonNullableType(checker.getTypeOfSymbol(property));
  const parts = type.isUnion() ? type.types : [type];

  return {
    kind: classify(type),
    length: named ? named.getWidth() : 0,
    literals: parts.filter(isLiteral).map(extract),
    name: property.name,
    optional: (property.flags & ts.SymbolFlags.Optional) !== 0,
    start: named ? named.getStart() : 0,
    text: checker.typeToString(type),
  };
};

/** The default export's properties: a nameless class with `declare` fields, or any type. */
export const inspect = (
  checker: ts.TypeChecker,
  source: ts.SourceFile,
): ReadonlyArray<Description> => {
  const module = checker.getSymbolAtLocation(source);

  const exported = module
    ? checker.tryGetMemberInModuleExports("default", module)
    : undefined;

  return exported
    ? checker
        .getPropertiesOfType(checker.getDeclaredTypeOfSymbol(exported))
        .map(describe.bind(undefined, checker))
    : [];
};

export const compile = (file: string) =>
  existsSync(file)
    ? ts.createProgram([file], {
        noEmit: true,
        skipLibCheck: true,
        strict: true,
        types: [],
      })
    : undefined;

/** For the dev server and the build, which have no program of their own: one program, for this one file. */
export const load = Effect.fn("handmade.load")(analyze);

export function* analyze(file: string) {
  const program = yield* Effect.try({
    catch: toError,
    try: compile.bind(undefined, file),
  });

  const source = program?.getSourceFile(file);

  return program && source ? inspect(program.getTypeChecker(), source) : [];
}
