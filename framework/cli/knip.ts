import type { Issue, IssueRecords, ReporterOptions } from "knip";
import path from "node:path";

import type { DeadFinding as Finding } from "#framework/plugin/types.ts";

import { fail } from "./dead.ts";

export const classify = (kind: string) => {
  switch (kind) {
    case "dependencies":
    case "devDependencies":
    case "optionalPeerDependencies":
      return "dependency";
    case "exports":
    case "nsExports":
      return "export";
    case "files":
      return "file";
    case "nsTypes":
    case "types":
      return "type";
    case "unlisted":
      return "unlisted-dependency";
    default:
      return kind;
  }
};

export const describe = (project: string, issue: Issue): Finding => ({
  confidence: [
    "dependencies",
    "devDependencies",
    "exports",
    "files",
    "nsExports",
    "nsTypes",
    "types",
    "unlisted",
  ].includes(issue.type)
    ? "certain"
    : "review",
  evidence: `Knip reports ${issue.type}: ${issue.symbol}${issue.symbols?.length ? ` (${issue.symbols.map(readSymbol).join(", ")})` : ""}.`,
  kind: classify(issue.type),
  new: false,
  path: path.relative(project, issue.filePath).split(path.sep).join("/"),
  source: "knip",
});

export const readSymbol = (symbol: { symbol: string }) => symbol.symbol;

export const include = (options: ReporterOptions, issue: Issue) =>
  options.report[issue.type] ? [describe(options.cwd, issue)] : [];

export const collect = (options: ReporterOptions, records: IssueRecords) =>
  Object.values(records)
    .flatMap(Object.values)
    .flatMap(include.bind(undefined, options));

export const readErrors = (failed: boolean) =>
  failed
    ? [
        fail(
          "knip",
          "knip.ts",
          "Knip could not load one or more configuration files",
        ),
      ]
    : [];

export default (options: ReporterOptions) => {
  const findings = [
    ...Object.values(options.issues).flatMap(collect.bind(undefined, options)),
    ...readErrors(options.hasConfigLoadErrors),
  ];

  process.stdout.write(JSON.stringify(findings));
};
