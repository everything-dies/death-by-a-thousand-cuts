import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import type { DeadFinding as Finding } from "#framework/plugin/types.ts";

import type { Previous } from "./types.ts";

export type { Previous } from "./types.ts";

export const identify = (finding: Finding) =>
  JSON.stringify([
    finding.source,
    finding.kind,
    finding.path,
    finding.evidence,
  ]);

export const compare = (first: Finding, second: Finding) =>
  first.kind.localeCompare(second.kind) ||
  first.path.localeCompare(second.path) ||
  first.evidence.localeCompare(second.evidence) ||
  first.source.localeCompare(second.source);

export const mark = (previous: Finding[], finding: Finding): Finding => ({
  ...finding,
  new: !previous.some(matches.bind(undefined, identify(finding))),
});

export const matches = (identity: string, finding: Finding) =>
  identify(finding) === identity;

export const fail = (
  source: Finding["source"],
  file: string,
  message: string,
): Finding => ({
  confidence: "review",
  evidence: `The ${source} scan could not complete: ${message}.`,
  kind: "scan-error",
  new: false,
  path: file,
  source,
});

export const isFinding = (value: unknown): value is Finding =>
  typeof value === "object" &&
  value !== null &&
  "kind" in value &&
  typeof value.kind === "string" &&
  "path" in value &&
  typeof value.path === "string" &&
  "evidence" in value &&
  typeof value.evidence === "string" &&
  "source" in value &&
  (value.source === "framework" || value.source === "knip") &&
  "confidence" in value &&
  (value.confidence === "certain" || value.confidence === "review") &&
  "new" in value &&
  typeof value.new === "boolean";

export const parse = (text: string): Finding[] => {
  const value: unknown = JSON.parse(text);

  if (!Array.isArray(value) || !value.every(isFinding))
    throw Error("Expected an array of dead code findings");

  return value;
};

export const readPrevious = (file: string): Previous => {
  try {
    return { findings: parse(readFileSync(file, "utf8")), problems: [] };
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return { findings: [], problems: [] };

    return {
      findings: [],
      problems: [
        fail(
          "framework",
          "reports/dead-code/report.json",
          error instanceof Error ? error.message : String(error),
        ),
      ],
    };
  }
};

export const runLayer = (
  project: string,
  source: Finding["source"],
  arguments_: string[],
): Finding[] => {
  const result = spawnSync(process.execPath, arguments_, {
    cwd: project,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout: 180_000,
  });

  try {
    if (result.error || result.status !== 0)
      throw (
        result.error ??
        Error(result.stderr.trim() || `Exit status ${result.status}`)
      );

    if (result.stderr.trim()) process.stderr.write(result.stderr);

    return parse(result.stdout);
  } catch (error) {
    return [
      fail(
        source,
        source === "knip" ? "knip.ts" : "framework/cli/scan.ts",
        error instanceof Error ? error.message : String(error),
      ),
    ];
  }
};

export const escape = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll("|", "&#124;")
    .replaceAll("`", "&#96;")
    .replaceAll(/\r?\n/g, " ");

export const renderRow = (finding: Finding) =>
  `| ${escape(finding.path)} | ${escape(finding.evidence)} | ${finding.source} | ${finding.confidence} | ${finding.new ? "yes" : "no"} |`;

export const hasKind = (kind: string, finding: Finding) =>
  finding.kind === kind;

export const readKind = (finding: Finding) => finding.kind;

export const renderKind = (kind: string, finding: Finding) =>
  hasKind(kind, finding) ? [renderRow(finding)] : [];

export const renderGroup = (findings: Finding[], kind: string) =>
  [
    `## ${kind}`,
    "",
    "| Path | Evidence | Source | Confidence | New |",
    "| --- | --- | --- | --- | --- |",
    ...findings.flatMap(renderKind.bind(undefined, kind)),
    "",
  ].join("\n");

export const render = (findings: Finding[]) =>
  [
    "# Dead code report",
    "",
    `${findings.length} findings. ${findings.filter(isNew).length} new findings.`,
    "",
    "Layers: Knip and framework discovery. This scan does not collect runtime coverage.",
    "Convention files are Knip entries. The framework checks their injected reads, render mounts, routes, messages, mock selections, skins, and flags.",
    "Opaque reads retain their subtree. Dynamic component imports require review. Scanner errors appear as findings, so an incomplete scan stays visible.",
    "A finding is new when its source, kind, path, and evidence were absent from the previous report. The first run marks every finding new.",
    "",
    ...[...new Set(findings.map(readKind))]
      .sort()
      .map(renderGroup.bind(undefined, findings)),
  ].join("\n");

export const isNew = (finding: Finding) => finding.new;

export const encode = (text: string) =>
  text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");

export const escapeAnnotation = (text: string) =>
  encode(text).replaceAll(":", "%3A").replaceAll(",", "%2C");

export const warn = (finding: Finding) =>
  process.stdout.write(
    `::warning file=${escapeAnnotation(finding.path)}::${encode(finding.evidence)}\n`,
  );

export const publish = (findings: Finding[]) => {
  const summary = process.env.GITHUB_STEP_SUMMARY;

  if (!summary) return;
  const added = findings.filter(isNew);
  appendFileSync(summary, render(added));
  added.forEach(warn);
};

const commands = () => ({
  knip: [
    fileURLToPath(new URL("../bin/knip.js", import.meta.resolve("knip"))),
    "--reporter",
    fileURLToPath(
      new URL(`./knip${path.extname(import.meta.filename)}`, import.meta.url),
    ),
    "--no-exit-code",
  ],
  framework: [
    fileURLToPath(
      new URL(`./scan${path.extname(import.meta.filename)}`, import.meta.url),
    ),
  ],
});

export const run = (
  project = process.cwd(),
  scanners = commands(),
  root = "src",
): Finding[] => {
  const directory = path.join(project, "reports/dead-code");
  const file = path.join(directory, "report.json");
  const previous = readPrevious(file);

  const findings = [
    ...previous.problems,
    ...runLayer(project, "knip", scanners.knip),
    ...runLayer(project, "framework", [...scanners.framework, "--root", root]),
  ]
    .map(mark.bind(undefined, previous.findings))
    .sort(compare);

  mkdirSync(directory, { recursive: true });
  writeFileSync(file, `${JSON.stringify(findings, null, 2)}\n`);
  writeFileSync(path.join(directory, "report.md"), render(findings));
  publish(findings);
  process.stdout.write(
    `Dead code: ${findings.length} findings, ${findings.filter(isNew).length} new. See reports/dead-code/report.md.\n`,
  );

  return findings;
};

export const main = () => {
  try {
    const { values } = parseArgs({ options: { root: { type: "string" } } });
    run(process.cwd(), commands(), values.root);
  } catch (error) {
    process.stderr.write(
      `${fail("framework", "reports/dead-code/report.json", error instanceof Error ? error.message : String(error)).evidence}\n`,
    );
  }

  process.exitCode = 0;
};

if (import.meta.main) main();
