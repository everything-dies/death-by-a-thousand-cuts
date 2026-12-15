import { readFileSync } from "node:fs";
import path from "node:path";
import typescript from "typescript";
import type { ESTree } from "vite";

import flags from "#framework/shared/flags.cjs";
import folders from "#framework/shared/folders.cjs";
import {
  name,
  read,
  readEntries,
  unwrap,
  valueOf,
} from "#framework/shared/mocks.ts";
import { scanRoutes } from "#framework/shared/routes.ts";
import type { Entry } from "#framework/shared/types.ts";

import { read as readCallables } from "./exports.ts";
import { collect } from "./inputs.ts";
import { select } from "./interim.ts";
import { parse } from "./markers.ts";
import { readTag } from "./markup.ts";
import { resolveTarget } from "./paths.ts";
import { exportsOf, planRegistry } from "./registry.ts";
import { programOf } from "./services.ts";
import type {
  DeadFinding as Finding,
  Mock,
  Mount,
  DeadRead as Read,
  DeadService as Service,
} from "./types.ts";

export type {
  DeadFinding as Finding,
  Mock,
  Mount,
  DeadRead as Read,
  DeadService as Service,
} from "./types.ts";

export const create = (
  project: string,
  kind: string,
  file: string,
  evidence: string,
  confidence: Finding["confidence"] = "certain",
): Finding => ({
  confidence,
  evidence,
  kind,
  new: false,
  path: folders.posix(path.relative(project, file)),
  source: "framework",
});

export const isPresent = (file: null | string): file is string => file !== null;

export const readSkinFile = ({ file }: { file: null | string }) => file;

export const readLayers = (directory: string) =>
  [
    ...folders.LAYER_NAMES.map(folders.findLayer.bind(undefined, directory)),
    ...folders.listRenderSkins(directory).map(readSkinFile),
  ].filter(isPresent);

export const readBindings = (callable: ESTree.ArrowFunctionExpression) =>
  collect(callable.params[0]);

export const readInputs = (file: string): Read[] =>
  parse(readFileSync(file, "utf8"), file)
    .body.flatMap(readCallables)
    .flatMap(readBindings)
    .map(normalize.bind(undefined, file));

export const normalize = (file: string, input: Read): Read => ({
  path:
    /[/\\]state(?:[/\\]index)?\.[jt]sx?$/.test(file) &&
    input.path[0] === "props"
      ? input.path.slice(1)
      : input.path,
});

export const reaches = (target: readonly string[], input: Read) =>
  input.path.length <= target.length &&
  input.path.every(matches.bind(undefined, target));

export const matches = (
  target: readonly string[],
  segment: string,
  index: number,
) => segment === "*" || segment === target[index];

export const reads = (target: readonly string[], inputs: Read[]) =>
  inputs.some(reaches.bind(undefined, target));

export const readOperations = (service: Service) => {
  const program = programOf(readFileSync(service.index, "utf8"), service.index);

  return exportsOf(service.index, program, program.getTypeChecker()).values;
};

export const scanOperation = (
  project: string,
  service: Service,
  symbol: typescript.Symbol,
) =>
  service.exports?.includes(symbol.name) || service.exports === undefined
    ? []
    : [
        create(
          project,
          "service-operation",
          service.index,
          `No folder or reachable service reads services.${service.segments.map(folders.camelCase).join(".")}.${symbol.name}.`,
        ),
      ];

export const scanService = (project: string, service: Service) =>
  readOperations(service).flatMap(
    scanOperation.bind(undefined, project, service),
  );

export const readCreators = (statement: typescript.Statement): string[] => {
  if (
    !typescript.isImportDeclaration(statement) ||
    !typescript.isStringLiteral(statement.moduleSpecifier) ||
    statement.moduleSpecifier.text !== "react" ||
    statement.importClause?.isTypeOnly
  )
    return [];
  const clause = statement.importClause;
  const bindings = clause?.namedBindings;

  return [
    ...(clause?.name ? [`${clause.name.text}.createElement`] : []),
    ...(bindings && typescript.isNamespaceImport(bindings)
      ? [`${bindings.name.text}.createElement`]
      : bindings && typescript.isNamedImports(bindings)
        ? bindings.elements.filter(isCreator).map(readCreator)
        : []),
  ];
};

export const isCreator = (specifier: typescript.ImportSpecifier) =>
  !specifier.isTypeOnly &&
  (specifier.propertyName ?? specifier.name).text === "createElement";

export const readCreator = (specifier: typescript.ImportSpecifier) =>
  specifier.name.text;

export const collectTags = (
  creators: string[],
  tags: string[],
  node: typescript.Node,
): void => {
  if (
    typescript.isJsxOpeningElement(node) ||
    typescript.isJsxSelfClosingElement(node)
  )
    tags.push(readTag(node.tagName));

  if (
    typescript.isCallExpression(node) &&
    creators.includes(readTag(node.expression)) &&
    node.arguments[0]
  )
    tags.push(readTag(node.arguments[0]));
  typescript.forEachChild(node, collectTags.bind(undefined, creators, tags));
};

export const readMount = (
  root: string,
  file: string,
  tags: string[],
  statement: typescript.Statement,
): Mount[] => {
  if (
    !typescript.isImportDeclaration(statement) ||
    statement.importClause?.isTypeOnly ||
    !typescript.isStringLiteral(statement.moduleSpecifier)
  )
    return [];
  const target = resolveTarget({ root }, statement.moduleSpecifier.text, file);
  const local = statement.importClause?.name?.text;

  return target && folders.isComponentFolder(root, target)
    ? [{ directory: target, uncertain: !local || !tags.includes(local) }]
    : [];
};

export const collectImports = (
  root: string,
  file: string,
  mounts: Mount[],
  node: typescript.Node,
): void => {
  if (
    typescript.isCallExpression(node) &&
    node.expression.kind === typescript.SyntaxKind.ImportKeyword
  ) {
    const argument = node.arguments[0];

    const target =
      argument && typescript.isStringLiteralLike(argument)
        ? resolveTarget({ root }, argument.text, file)
        : undefined;

    if (target && folders.isComponentFolder(root, target))
      mounts.push({ directory: target, uncertain: true });

    if (argument && !typescript.isStringLiteralLike(argument))
      mounts.push({ directory: "*", uncertain: true });
  }

  typescript.forEachChild(
    node,
    collectImports.bind(undefined, root, file, mounts),
  );
};

export const readMounts = (root: string, file: string) => {
  const source = typescript.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    typescript.ScriptTarget.Latest,
    true,
  );

  const tags: string[] = [];
  collectTags(source.statements.flatMap(readCreators), tags, source);
  const dynamic: Mount[] = [];
  collectImports(root, file, dynamic, source);

  return [
    ...source.statements.flatMap(readMount.bind(undefined, root, file, tags)),
    ...dynamic,
  ];
};

export const hasMount = (directory: string, mount: Mount) =>
  mount.directory === directory && !mount.uncertain;

export const hasImport = (directory: string, mount: Mount) =>
  mount.directory === directory || mount.directory === "*";

export const readRoute = (
  root: string,
  route: ReturnType<typeof scanRoutes>[number],
): Mount => ({ directory: path.join(root, route.folder), uncertain: false });

export const isMounted = (root: string, mounts: Mount[], directory: string) =>
  directory === path.join(root, "components/root") ||
  mounts.some(hasMount.bind(undefined, directory));

export const scanComponent = (
  project: string,
  root: string,
  mounts: Mount[],
  directory: string,
) =>
  isMounted(root, mounts, directory)
    ? []
    : [
        create(
          project,
          "component",
          folders.findLayer(directory, "render") ?? directory,
          mounts.some(hasImport.bind(undefined, directory))
            ? "An import may mount this folder dynamically, and no static JSX, React element, or route mounts it."
            : "No component source import or route mounts this component folder.",
          mounts.some(hasImport.bind(undefined, directory))
            ? "review"
            : "certain",
        ),
      ];

export const scanMessage = (
  project: string,
  file: string,
  inputs: Read[],
  key: string,
) =>
  reads(["i18n", ...key.split("/")], inputs)
    ? []
    : [
        create(
          project,
          "message",
          file,
          `No layer reads message i18n.${key.split("/").join(".")}.`,
        ),
      ];

export const scanMessages = (
  project: string,
  root: string,
  directory: string,
) => {
  const file = folders.findLayer(directory, "i18n");

  if (!file) return [];
  const inputs = readLayers(directory).flatMap(readInputs);

  return [...folders.messagesOf(root, file).leaves.keys()].flatMap(
    scanMessage.bind(undefined, project, file, inputs),
  );
};

export const scanSkins = (
  project: string,
  root: string,
  mounts: Mount[],
  directory: string,
) =>
  isMounted(root, mounts, directory)
    ? []
    : [
        ...folders.listSkins(directory),
        ...folders.listRenderSkins(directory),
      ].flatMap(describeSkin.bind(undefined, project, mounts, directory));

export const describeSkin = (
  project: string,
  mounts: Mount[],
  directory: string,
  skin: ReturnType<typeof folders.listSkins>[number],
) =>
  skin.file
    ? [
        create(
          project,
          "skin",
          skin.file,
          mounts.some(hasImport.bind(undefined, directory))
            ? "This skin belongs to a folder that may mount dynamically, with no static mount."
            : "This skin belongs to an unmounted component folder.",
          mounts.some(hasImport.bind(undefined, directory))
            ? "review"
            : "certain",
        ),
      ]
    : [];

export const readMocks = (services: Service[], directory: string) => {
  const file = folders.findLayer(directory, "async");

  return file ? select(readFileSync(file, "utf8"), file, services) : [];
};

export const readVariations = (file: string, entry: Entry): Mock[] => {
  const operation = name(entry.name);
  const value = unwrap(valueOf(entry));

  return operation && typescript.isObjectLiteralExpression(value)
    ? readEntries(value).flatMap(readVariation.bind(undefined, file, operation))
    : [];
};

export const readVariation = (
  file: string,
  operation: string,
  entry: Entry,
): Mock[] => {
  const variation = name(entry.name);

  return variation ? [{ file, operation, variation }] : [];
};

export const matchesMock = (target: Mock, selected: Mock) =>
  target.file === selected.file &&
  target.operation === selected.operation &&
  target.variation === selected.variation;

export const scanMock = (project: string, selected: Mock[], mock: Mock) =>
  selected.some(matchesMock.bind(undefined, mock))
    ? []
    : [
        create(
          project,
          "mock-variation",
          mock.file,
          `No folder chooses mock ${mock.operation}.${mock.variation}, including the implicit typical variation.`,
        ),
      ];

export const scanMocks = (
  project: string,
  selected: Mock[],
  service: Service,
) => {
  const file = folders.findLayer(path.dirname(service.index), "mocks");

  return file
    ? readEntries(read(file).value)
        .flatMap(readVariations.bind(undefined, file))
        .flatMap(scanMock.bind(undefined, project, selected))
    : [];
};

export const scanFlag = (
  project: string,
  root: string,
  inputs: Read[],
  flag: ReturnType<typeof flags.read>[number],
) =>
  reads(["flags", flag.name], inputs)
    ? []
    : [
        create(
          project,
          "flag",
          flags.locate(root) ?? root,
          `No layer or service reads flags.${flag.name}.`,
        ),
      ];

export const readServiceInputs = (service: Service) =>
  readInputs(service.index);

export const scan = (root: string, project = path.dirname(root)): Finding[] => {
  const directories = folders.listComponentFolders(root);
  const graph = planRegistry(root);

  const mounts = [
    ...folders
      .codeFilesBelow(path.join(root, "components"))
      .flatMap(readMounts.bind(undefined, root)),
    ...scanRoutes(root).map(readRoute.bind(undefined, root)),
  ];

  const inputs = [
    ...directories.flatMap(readLayers).flatMap(readInputs),
    ...graph.services.flatMap(readServiceInputs),
  ];

  const selected = directories.flatMap(
    readMocks.bind(undefined, graph.services),
  );

  // Flag injection imports its client for side effects, outside the provider registry.
  const automatic = flags.read(root).some(readsFlag.bind(undefined, inputs))
    ? path.join(root, "clients/flags/index.ts")
    : undefined;

  return [
    ...graph.clients
      .filter(isUnused.bind(undefined, automatic))
      .map(describeClient.bind(undefined, project)),
    ...graph.services.flatMap(scanService.bind(undefined, project)),
    ...directories.flatMap(
      scanComponent.bind(undefined, project, root, mounts),
    ),
    ...directories.flatMap(scanMessages.bind(undefined, project, root)),
    ...graph.services.flatMap(scanMocks.bind(undefined, project, selected)),
    ...directories.flatMap(scanSkins.bind(undefined, project, root, mounts)),
    ...flags
      .read(root)
      .flatMap(scanFlag.bind(undefined, project, root, inputs)),
  ];
};

export const readsFlag = (
  inputs: Read[],
  flag: ReturnType<typeof flags.read>[number],
) => reads(["flags", flag.name], inputs);

export const isUnused = (
  automatic: string | undefined,
  client: { index: string; used: boolean },
) => !client.used && client.index !== automatic;

export const describeClient = (
  project: string,
  client: ReturnType<typeof planRegistry>["clients"][number],
) =>
  create(
    project,
    "client",
    client.index,
    `No reachable service reads clients.${client.folder.split("/").map(folders.camelCase).join(".")}, so the provider registry excludes it.`,
  );
