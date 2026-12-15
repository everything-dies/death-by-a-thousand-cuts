import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { read as explain } from "#framework/plugin/explain.ts";
import { resolveOptions } from "#framework/plugin/index.ts";
import { hookOf as invokeService } from "#framework/plugin/services.ts";
import type { Options } from "#framework/plugin/types.ts";
import type { File, Input } from "#framework/plugin/types.ts";
import folders from "#framework/shared/folders.cjs";
import type { Diagnostic } from "#framework/shared/types.ts";

import type { Explanation } from "./types.ts";

export type { Explanation } from "./types.ts";

export const relative = (cwd: string, file: string) =>
  path.isAbsolute(file) ? folders.posix(path.relative(cwd, file)) : file;

export const locate = (options: Options, directory: string): string => {
  if (folders.isComponentFolder(options.root, directory)) return directory;

  if (directory.startsWith(options.root + path.sep))
    return locate(options, path.dirname(directory));

  throw Error("The target has no component folder.");
};

export const create = (target: string): Explanation => ({
  diagnostics: [],
  failure: null,
  files: [],
  folder: null,
  phase: "saved-source-development",
  problems: [],
  route: { parameters: [], template: "/" },
  services: [],
  status: "error",
  target,
  version: 1,
});

export const read = (
  target: string,
  cwd = process.cwd(),
  runtime = "framework/runtime/index.ts",
): Explanation => {
  const base = create(target);

  try {
    const project = realpathSync(cwd);

    const options = resolveOptions({
      cwd: project,
      root: "src",
      runtime,
    });

    const file = realpathSync(path.resolve(project, target));
    const root = realpathSync(options.root);

    if (!file.startsWith(root + path.sep))
      throw Error("The target must be inside the project's src folder.");

    const directory = statSync(file).isDirectory()
      ? file
      : locate(options, path.dirname(file));

    if (!folders.isComponentFolder(options.root, directory))
      throw Error("The target must be a component folder or one of its files.");

    const selected = folders.LAYER_NAMES.map(
      folders.findLayer.bind(undefined, directory),
    ).filter(isFile);

    const files = selected
      .map(explain.bind(undefined, options))
      .map(normalize.bind(undefined, project));

    const issues = files.flatMap(readDiagnostics);

    const problems = folders
      .problemsIn(options.root, [directory])
      .map(normalizeProblem.bind(undefined, project, options.root));

    const segments = folders.readRoute(path.relative(options.root, directory));

    return {
      ...base,
      diagnostics: issues,
      files,
      folder: relative(project, directory),
      problems,
      route: {
        parameters: segments
          .filter(folders.isParameter)
          .map(describeParameter.bind(undefined, project, options.root)),
        template: `/${segments.map(readSegment).filter(isSegment).join("/")}`,
      },
      services: folders
        .visibleServices(
          folders.listServices(options.root),
          path.join(directory, "render.tsx"),
        )
        .map(describeService.bind(undefined, project)),
      status: files.some(hasFailure)
        ? "partial"
        : issues.length || problems.length
          ? "diagnostics"
          : "explained",
      target: relative(project, file),
    };
  } catch (error) {
    return {
      ...base,
      failure: error instanceof Error ? error.message : String(error),
    };
  }
};

export const isFile = (file: null | string): file is string => file !== null;

export const isSegment = (name: string) => name !== "index";

export const readSegment = ({ name }: { name: string }) => name;

export const readDiagnostics = ({ diagnostics }: File) => diagnostics;

export const hasFailure = ({ failure }: File) => failure !== null;

export const describeParameter = (
  cwd: string,
  root: string,
  { folder, name }: { folder: string; name: string },
) => ({ folder: relative(cwd, path.join(root, folder)), name: name.slice(1) });

export const describeService = (
  cwd: string,
  service: { index: string; segments: string[] },
) => ({
  file: relative(cwd, service.index),
  hook: invokeService(service),
  name: service.segments.map(folders.camelCase).join("."),
});

export const normalize = (cwd: string, file: File): File => ({
  ...file,
  diagnostics: file.diagnostics.map(normalizeDiagnostic.bind(undefined, cwd)),
  file: relative(cwd, file.file),
  inputs: file.inputs.map(normalizeInput.bind(undefined, cwd)),
});

export const normalizeInput = (cwd: string, input: Input): Input => ({
  ...input,
  owner: input.owner.split(", ").map(relative.bind(undefined, cwd)).join(", "),
});

export const normalizeDiagnostic = (
  cwd: string,
  issue: Diagnostic,
): Diagnostic => ({ ...issue, file: relative(cwd, issue.file) });

export const normalizeProblem = (
  cwd: string,
  root: string,
  problem: { file: string; line?: number; message: string },
) => ({ ...problem, file: relative(cwd, path.resolve(root, problem.file)) });

export const render = (report: Explanation) =>
  [
    `${report.target} [${report.phase}]`,
    ...(report.failure ? [report.failure] : []),
    ...(report.folder
      ? [
          `Route: ${report.route.template}`,
          ...report.route.parameters.map(renderParameter),
          `Services: ${report.services.map(readServiceName).join(", ") || "none"}`,
        ]
      : []),
    ...report.files.flatMap(renderFile),
    ...report.diagnostics.map(renderDiagnostic),
    ...report.problems.map(renderProblem),
  ].join("\n");

export const renderParameter = ({
  folder,
  name,
}: Explanation["route"]["parameters"][number]) =>
  `  :${name} comes from ${folder}`;

export const readServiceName = ({ name }: Explanation["services"][number]) =>
  name;

export const readRoot = ({ path: [root] }: Input) => root ?? "*";

export const isFirst = (name: string, index: number, names: string[]) =>
  names.indexOf(name) === index;

export const hasRoot = (root: string, input: Input) => readRoot(input) === root;

export const readBinding = (input: Input) => input.binding;

export const hasBinding = (binding: string, input: Input) =>
  input.binding === binding;

export const renderName = (input: Input) => {
  const name = input.path.slice(1).join(".") || input.path[0] || "*";

  return name === input.local ? name : `${name} as ${input.local}`;
};

export const renderBinding = (inputs: Input[], binding: string) => {
  const selected = inputs.filter(hasBinding.bind(undefined, binding));

  return `${selected.map(renderName).join(", ")} → ${binding} (${selected[0]?.owner})`;
};

export const renderGroup = (file: File, root: string) => {
  const inputs = file.inputs.filter(hasRoot.bind(undefined, root));

  return `  ${root}: ${inputs.map(readBinding).filter(isFirst).map(renderBinding.bind(undefined, inputs)).join("; ")}`;
};

export const renderFile = (file: File) => [
  `${file.file}:`,
  ...(file.query
    ? [`  Read: ${file.query.binding} (${file.query.owner})`]
    : []),
  ...(file.failure ? [`  ${file.failure}`] : []),
  ...file.inputs
    .map(readRoot)
    .filter(isFirst)
    .map(renderGroup.bind(undefined, file)),
  ...file.registrations.map(renderRegistration),
  ...(!file.inputs.length && !file.failure
    ? ["  No destructured layer inputs."]
    : []),
];

export const renderRegistration = (
  registration: File["registrations"][number],
) => `  field ${registration.local} → ${registration.binding}`;

export const renderDiagnostic = (issue: Diagnostic) =>
  `${issue.file}:${issue.line}:${issue.column} [${issue.rule}] ${issue.explanation} ${issue.repair}`;

export const renderProblem = (problem: Explanation["problems"][number]) =>
  `${problem.file}:${problem.line ?? 1} ${problem.message}`;

export const run = (
  arguments_: string[],
  cwd = process.cwd(),
  runtime?: string,
) => {
  try {
    const { positionals, values } = parseArgs({
      allowPositionals: true,
      args: arguments_,
      options: { json: { type: "boolean" } },
    });

    if (positionals.length !== 1)
      throw Error(
        "Usage: npm run framework:explain -- <folder-or-file> [--json]",
      );

    return format(
      read(positionals[0] ?? "", cwd, runtime),
      values.json ?? false,
    );
  } catch (error) {
    return format(
      {
        ...create(arguments_.join(" ")),
        failure: error instanceof Error ? error.message : String(error),
      },
      arguments_.includes("--json"),
    );
  }
};

export const format = (report: Explanation, json: boolean) => ({
  code:
    report.status === "error" || report.status === "partial"
      ? 2
      : report.status === "diagnostics"
        ? 1
        : 0,
  output: json ? JSON.stringify(report) : render(report),
});

if (import.meta.main) {
  const result = run(process.argv.slice(2));
  process.stdout.write(`${result.output}\n`);
  process.exitCode = result.code;
}
