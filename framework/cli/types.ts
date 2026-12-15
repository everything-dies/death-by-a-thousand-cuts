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
