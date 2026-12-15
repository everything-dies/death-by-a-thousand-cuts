// Checks the code the framework's transforms produce with React's hook rules and the rule against
// effect and ref hooks:
//   node framework/plugin/check-transforms.ts [--root src] [--runtime framework/runtime/index.ts]
// It prints every finding and fails when there is one.

import { parseArgs } from "node:util";

import { lint, produce } from "./transformed.ts";
import type { TransformedFinding as Finding } from "./types.ts";

export const { values } = parseArgs({
  options: {
    root: { default: "src", type: "string" },
    runtime: { default: "framework/runtime/index.ts", type: "string" },
  },
});

export const describe = (finding: Finding) =>
  `${finding.name}:${finding.line} ${finding.rule ?? "parse"}: ${finding.message}`;

export const options = {
  cwd: process.cwd(),
  root: values.root,
  runtime: values.runtime,
};

export const outputs = await produce(options);

export const findings = await lint(options.cwd, outputs);

export const report = (line: string) => process.stderr.write(`${line}\n`);

findings.map(describe).forEach(report);

process.stdout.write(
  `Transformed code: ${outputs.length} files and modules checked with React's hook rules and the rule against effect and ref hooks, ${findings.length} findings.\n`,
);

process.exitCode = findings.length ? 1 : 0;
