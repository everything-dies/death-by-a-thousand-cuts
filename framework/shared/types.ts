import type ts from "typescript";
import type { Node, SourceFile } from "typescript";

export type ScannedRoute = { folder: string; name: string; owner: string };

export type Equal<L, R> =
  (<T>() => T extends L ? 1 : 2) extends <T>() => T extends R ? 1 : 2
    ? true
    : false;

export type Diagnostic = {
  column: number;
  explanation: string;
  file: string;
  length: number;
  line: number;
  repair: string;
  rule: string;
  start: number;
};

export type CreateDiagnostic = (
  source: SourceFile,
  node: Node,
  rule: string,
  explanation: string,
  repair: string,
) => Diagnostic;

export type { RouteHooks, Router, RouteValue } from "./route-hooks.ts";

export type Entry = ts.PropertyAssignment | ts.ShorthandPropertyAssignment;
