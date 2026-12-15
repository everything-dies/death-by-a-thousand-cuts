import type ts from "typescript";
import type { EventObject, StateNodeConfig } from "xstate";

import type { DeadFinding, File } from "#framework/plugin/types.ts";
import type { Diagnostic } from "#framework/shared/types.ts";

/** Version 1 describes saved files in the development compiler phase, without a running request. */
export type Explanation = {
  diagnostics: Diagnostic[];
  failure: null | string;
  files: File[];
  folder: null | string;
  phase: "saved-source-development";
  problems: { file: string; line?: number; message: string }[];
  route: { parameters: { folder: string; name: string }[]; template: string };
  services: { file: string; hook: string; name: string }[];
  status: "diagnostics" | "error" | "explained" | "partial";
  target: string;
  version: 1;
};

export type Previous = { findings: DeadFinding[]; problems: DeadFinding[] };

export type Markup = { attributes: Record<string, string>; tag: string };

export type Folder = { fallback: Markup[]; folder: string; markup: Markup[] };

export type Violation = {
  descendant: string;
  file: string;
  folder: string;
  rule: string;
};

// First snapshot actions run during render. XState selects inert actions without executing the chart's functions.
export type Callable =
  | ts.ArrowFunction
  | ts.FunctionDeclaration
  | ts.FunctionExpression;

export type Binding = {
  parameter: ts.ParameterDeclaration;
  path: readonly string[];
};

export type Finding = {
  column: number;
  file: string;
  line: number;
  message: string;
};

export type Configuration = StateNodeConfig<
  Record<string, never>,
  EventObject,
  never,
  never,
  never,
  never,
  string,
  unknown,
  EventObject,
  Record<string, never>
>;

export type Action = Exclude<
  Configuration["entry"],
  readonly unknown[] | undefined
>;

export type Transition = Exclude<
  Configuration["always"],
  readonly unknown[] | undefined
>;

export type Inspection = {
  bindings: readonly Binding[];
  checker: ts.TypeChecker;
  findings: Finding[];
  outcomes: boolean[];
};
