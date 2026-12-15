import type { NodePath, types } from "@babel/core";
import { transformSync } from "@babel/core";
import MagicString from "magic-string";
import { readFileSync } from "node:fs";
import path from "node:path";
import { types as nodeTypes } from "node:util";
import ts from "typescript";
import type { Plugin } from "vite";

import diagnostics from "#framework/shared/diagnostics.cjs";
import folders from "#framework/shared/folders.cjs";
import {
  isDefault,
  name,
  read,
  readEntries,
  readNamed,
  unwrap,
  valueOf,
} from "#framework/shared/mocks.ts";
import type { Entry } from "#framework/shared/types.ts";

import { describe } from "./address.ts";
import { remove } from "./examples.ts";
import { DEFAULT_RUNTIME } from "./constants.ts";
import { reserve, topLevelNames } from "./exports.ts";
import { locate, resolveTarget } from "./paths.ts";
import { CLASSIFICATION, classify, createProgram } from "./routes.ts";
import {
  branchesOf,
  defaultExportOf,
  demandsIn,
  localOf,
  serviceNamed,
  servicesNamed,
  treeOf,
} from "./services.ts";
import type {
  Classification,
  InterimContext as Context,
  Decision,
  InterimPlanned as Planned,
  Prepared,
  Service,
} from "./types.ts";

export type {
  InterimContext as Context,
  Decision,
  InterimPlanned as Planned,
  Prepared,
} from "./types.ts";

export const readOverrides = (directory: string) => {
  const file = folders.findLayer(directory, "mocks");
  const reads = file && readNamed(file, "reads");

  return reads
    ? Object.fromEntries(readEntries(reads).map(selectOverride))
    : {};
};

export const selectOverride = (entry: Entry): [string, string] => {
  const value = valueOf(entry);

  if (!ts.isStringLiteral(value))
    throw Error("A folder mock variation must be a string");

  const key = name(entry.name);

  if (!key) throw Error("A folder mock operation needs a static name");

  return [key, value.text];
};

export const select = (
  code: string,
  file: string,
  services: readonly Service[],
) => {
  const named = servicesNamed(code, file, services);
  const demands = demandsIn(code, file, "default");
  const variations = readOverrides(locate(file).dir);

  return named.flatMap(
    selectService.bind(undefined, services, file, demands, variations),
  );
};

export const selectService = (
  services: readonly Service[],
  file: string,
  demands: readonly (readonly string[])[],
  variations: Record<string, string>,
  serviceName: string,
) => {
  const service = serviceNamed(services, file, serviceName);
  const mockFile = folders.findLayer(path.dirname(service.index), "mocks");

  if (!mockFile) return [];
  const { value } = read(mockFile);

  return readEntries(value).flatMap(
    selectOperation.bind(undefined, mockFile, serviceName, demands, variations),
  );
};

export const reaches = (
  serviceName: string,
  operation: string,
  demand: readonly string[],
) => {
  const target = ["services", ...serviceName.split("."), operation];

  return demand.every(matches.bind(undefined, target));
};

export const matches = (target: string[], segment: string, index: number) =>
  target[index] === segment;

export const selectOperation = (
  file: string,
  service: string,
  demands: readonly (readonly string[])[],
  overrides: Record<string, string>,
  entry: Entry,
) => {
  const operation = name(entry.name);

  if (!operation || !demands.some(reaches.bind(undefined, service, operation)))
    return [];
  const variation = overrides[operation] ?? "typical";
  const value = unwrap(valueOf(entry));

  if (
    !ts.isObjectLiteralExpression(value) ||
    !readEntries(value).some(hasVariation.bind(undefined, variation))
  )
    throw Error(`${file}: ${operation} has no ${variation} variation`);

  return [{ file, operation, service, variation }];
};

export const hasVariation = (variation: string, entry: Entry) =>
  name(entry.name) === variation;

export const isComplete = (
  code: string,
  file: string,
  services: readonly Service[],
) => {
  const selected = select(code, file, services);
  const demands = demandsIn(code, file, "default");

  return selected.length > 0 && demands.every(covers.bind(undefined, selected));
};

export const covers = (
  selected: ReturnType<typeof select>,
  demand: readonly string[],
) =>
  demand[0] !== "services" ||
  selected.some(coversOperation.bind(undefined, demand));

export const coversOperation = (
  demand: readonly string[],
  selected: ReturnType<typeof select>[number],
) => reaches(selected.service, selected.operation, demand);

export const INTERIM = "framework:interim-read";
export const PREPARED = "framework:interim-prepared";

export const isNeeded = (
  root: string,
  directory: string,
  services: readonly Service[],
) => {
  const reads = planReads(root, services);
  const read = reads.find(owns.bind(undefined, directory));

  return !read?.live && visit(root, new Set<string>(), reads).has(directory);
};

export const isPlanned = (read: Planned | undefined): read is Planned =>
  Boolean(read);

export const owns = (directory: string, read: Planned) =>
  read.directory === directory;

export const collect = (root: string, reached = new Set<string>()) =>
  visit(root, reached, planReads(root));

export const planReads = (
  root: string,
  services: readonly Service[] = folders.listServices(root),
) => {
  const program = services.length ? createProgram(root, services) : undefined;

  return folders
    .listComponentFolders(root)
    .map(plan.bind(undefined, root, services, program))
    .filter(isPlanned);
};

/** Visit each folder once from the reads that can show their interim render. */
export const visit = (root: string, reached: Set<string>, reads: Planned[]) => {
  reached.clear();
  const pending = reads.flatMap(starts);

  while (pending.length) {
    const directory = pending.pop();

    if (!directory || reached.has(directory)) continue;
    reached.add(directory);
    const file = folders.findLayer(directory, "render");

    if (!file) continue;

    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );

    pending.push(
      ...source.statements.flatMap(readChild.bind(undefined, root, file)),
    );
  }

  return reached;
};

export const starts = ({ complete, directory, live }: Planned) => {
  if (!complete || live) return [];
  const placeholder = folders.findLayer(directory, "placeholder");

  return !placeholder || showsRender(placeholder) ? [directory] : [];
};

export const plan = (
  root: string,
  services: readonly Service[],
  program: ts.Program | undefined,
  directory: string,
): Planned | undefined => {
  const file = folders.findLayer(directory, "async");

  if (!file) return undefined;
  const code = readFileSync(file, "utf8");

  try {
    const exported = defaultExportOf(code, file);

    return {
      complete:
        exported?.type === "ExportDefaultDeclaration" &&
        exported.declaration.type === "ArrowFunctionExpression" &&
        isComplete(code, file, services),
      directory,
      file,
      live: classify(root, code, file, services, program),
    };
  } catch (cause) {
    const source = ts.createSourceFile(
      file,
      code,
      ts.ScriptTarget.Latest,
      true,
    );

    const issue = diagnostics.collect(source, root)[0];

    throw issue ? diagnostics.fail(issue) : cause;
  }
};

export const showsRender = (file: string) => {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );

  const declaration = source.statements.find(isDefault)?.expression;

  const parameter =
    declaration && ts.isArrowFunction(declaration)
      ? declaration.parameters[0]?.name
      : undefined;

  return parameter && ts.isObjectBindingPattern(parameter)
    ? parameter.elements.some(bindsRender)
    : false;
};

export const bindsRender = (element: ts.BindingElement) => {
  const key = element.propertyName ?? element.name;

  return (
    (ts.isIdentifier(key) || ts.isStringLiteral(key)) && key.text === "Render"
  );
};

export const readChild = (
  root: string,
  file: string,
  statement: ts.Statement,
) => {
  if (
    !ts.isImportDeclaration(statement) ||
    statement.importClause?.isTypeOnly ||
    !ts.isStringLiteral(statement.moduleSpecifier)
  )
    return [];
  const target = resolveTarget({ root }, statement.moduleSpecifier.text, file);

  return target && folders.isComponentFolder(root, target) ? [target] : [];
};

/** The copied read resolves mock values synchronously and never enters a query cache. */
export const lower = (
  code: string,
  file: string,
  services: readonly Service[],
  runtime: string,
  root: string,
  classification?: Classification,
) => {
  if (!needs(root, file, classification, services, code)) return "";
  const selected = select(code, file, services);
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const declaration = source.statements.find(isDefault)?.expression;

  if (!declaration || !ts.isArrowFunction(declaration))
    throw Error(`${file}: interim needs an arrow read`);
  const edits = new MagicString(code);
  strip(edits, declaration);
  const read = edits.slice(declaration.getStart(source), declaration.end);
  const named = servicesNamed(code, file, services);
  const { parameters, search } = describeRead(code, file);

  return [
    `import { useParams as useInterimParams, useSearchParams as useInterimSearch } from "react-router";`,
    `import { useAcl as useInterimAcl } from ${JSON.stringify(path.join(path.dirname(runtime), "acl.ts"))};`,
    `const frameworkInterimRead = ${read};\nexport { frameworkInterimRead };`,
    ...selected.map(declareMock),
    `export function useInterimRead() {`,
    `const params = ${parameters.length ? "useInterimParams()" : "{}"};`,
    `const search = ${search.length ? "Object.fromEntries(useInterimSearch()[0])" : "{}"};`,
    ...named.map(declareService.bind(undefined, selected)),
    ...branchesOf(named),
    `return frameworkInterimRead({ services: ${treeOf(named)}, params, search, acl: useInterimAcl() });`,
    `}`,
    `export { useInterimRead as "framework:interim" };`,
  ].join("\n");
};

export const needs = (
  root: string,
  file: string,
  classification?: Classification,
  services?: readonly Service[],
  code?: string,
) => {
  const needed = readNeeded(classification, file);

  if (classification?.getModuleInfo || needed !== undefined)
    return needed ?? false;

  // Direct compiler tests call prepareRead and compile component modules without Vite metadata.
  const listed = services ?? folders.listServices(root);

  return (
    isComplete(code ?? readFileSync(file, "utf8"), file, listed) &&
    isNeeded(
      root,
      locate(file).dir,
      services ? folders.listServices(root) : listed,
    )
  );
};

export const readNeeded = (
  classification: Classification | undefined,
  file: string,
) => {
  const needed: unknown = classification?.getModuleInfo?.(file)?.meta[INTERIM];

  return needed === true || needed === false
    ? needed
    : classification?.describeRead?.(file)?.interim;
};

export const describeRead = (code: string, file: string) => {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const declaration = source.statements.find(isDefault)?.expression;
  const text = declaration?.getText(source) ?? "";

  const exported = defaultExportOf(`export default ${text};`, file);

  if (
    !exported ||
    exported.type !== "ExportDefaultDeclaration" ||
    exported.declaration.type !== "ArrowFunctionExpression"
  )
    throw Error(`${file}: interim needs an arrow read`);

  return describe(exported.declaration);
};

// shortcut: interim reads support direct calls and awaited Promise.all, extend lowering when a placeholder needs another promise combinator.
export const strip = (edits: MagicString, node: ts.Node): void => {
  if (ts.isAwaitExpression(node)) {
    const expression = node.expression;

    const argument = ts.isCallExpression(expression)
      ? expression.arguments[0]
      : undefined;

    if (
      ts.isCallExpression(expression) &&
      argument &&
      ts.isPropertyAccessExpression(expression.expression) &&
      ts.isIdentifier(expression.expression.expression) &&
      expression.expression.expression.text === "Promise" &&
      expression.expression.name.text === "all" &&
      expression.arguments.length === 1
    ) {
      edits.remove(node.getStart(), argument.getStart());
      edits.remove(argument.end, expression.end);
      strip(edits, argument);

      return;
    }

    edits.remove(node.getStart(), expression.getStart());
  }

  if (ts.isModifier(node) && node.kind === ts.SyntaxKind.AsyncKeyword)
    edits.remove(node.getStart(), node.end);
  ts.forEachChild(node, strip.bind(undefined, edits));
};

export const identify = ({
  operation,
  service,
}: ReturnType<typeof select>[number]) =>
  `frameworkInterim_${service.replaceAll(".", "$")}_${operation}`;

/** Reuse Babel's lexical bindings to keep only the selected value and its dependencies. */
export const prune = (
  selected: string,
  prefix: string,
  program: NodePath<types.Program>,
) => {
  program.scope.crawl();

  for (const binding of Object.keys(program.scope.bindings)) {
    if (binding !== selected) remove(program, binding);
  }

  for (const [binding, declaration] of Object.entries(program.scope.bindings)) {
    if (declaration.kind === "module")
      program.scope.rename(binding, `${prefix}_${binding}`);
  }
};

export const rewrite = (selected: string, prefix: string) => ({
  visitor: { Program: prune.bind(undefined, selected, prefix) },
});

export const declareMock = (selection: ReturnType<typeof select>[number]) => {
  const { code, source, statement, value } = read(selection.file);

  const operation = readEntries(value).find(
    hasVariation.bind(undefined, selection.operation),
  );

  const variations = operation && unwrap(valueOf(operation));

  const variation =
    variations && ts.isObjectLiteralExpression(variations)
      ? readEntries(variations).find(
          hasVariation.bind(undefined, selection.variation),
        )
      : undefined;

  if (!variation)
    throw Error(`${selection.file}: missing selected mock variation`);

  const selected = reserve(
    topLevelNames(code, selection.file),
    "frameworkSelected",
  );

  const edits = new MagicString(code);
  edits.overwrite(
    statement.getStart(source),
    statement.end,
    `const ${selected} = ${valueOf(variation).getText(source)};`,
  );

  for (const declaration of source.statements) {
    if (declaration === statement || !ts.canHaveModifiers(declaration))
      continue;

    for (const modifier of ts.getModifiers(declaration) ?? []) {
      if (modifier.kind === ts.SyntaxKind.ExportKeyword)
        edits.remove(modifier.getStart(source), modifier.end);
    }
  }

  const output = transformSync(edits.toString(), {
    babelrc: false,
    configFile: false,
    filename: selection.file,
    parserOpts: { plugins: ["typescript"] },
    plugins: [rewrite.bind(undefined, selected, identify(selection))],
  });

  if (!output?.code)
    throw Error(`${selection.file}: could not lower the selected mock`);

  const lowered = ts.createSourceFile(
    selection.file,
    output.code,
    ts.ScriptTarget.Latest,
    true,
  );

  const body = new MagicString(output.code);
  const imports: string[] = [];

  for (const declaration of lowered.statements) {
    if (!ts.isImportDeclaration(declaration)) continue;
    const imported = new MagicString(declaration.getText(lowered));

    if (
      ts.isStringLiteral(declaration.moduleSpecifier) &&
      declaration.moduleSpecifier.text.startsWith(".")
    ) {
      imported.overwrite(
        declaration.moduleSpecifier.getStart(lowered) -
          declaration.getStart(lowered),
        declaration.moduleSpecifier.end - declaration.getStart(lowered),
        JSON.stringify(
          path.resolve(
            path.dirname(selection.file),
            declaration.moduleSpecifier.text,
          ),
        ),
      );
    }

    imports.push(imported.toString());
    body.remove(declaration.getStart(lowered), declaration.end);
  }

  return `${imports.join("\n")}\nexport function ${identify(selection)}Operation() { ${body.toString()}\nreturn ${selected}; }`;
};

export const belongs = (
  service: string,
  selection: ReturnType<typeof select>[number],
) => selection.service === service;

export const assign = (selection: ReturnType<typeof select>[number]) =>
  `${JSON.stringify(selection.operation)}: ${identify(selection)}Operation`;

export const isDefaultOperation = (
  selection: ReturnType<typeof select>[number],
) => selection.operation === "default";

export const isNamedOperation = (
  selection: ReturnType<typeof select>[number],
) => selection.operation !== "default";

export const declareService = (
  selected: ReturnType<typeof select>,
  service: string,
) => {
  const operations = selected.filter(belongs.bind(undefined, service));
  const callable = operations.find(isDefaultOperation);
  const named = `{ ${operations.filter(isNamedOperation).map(assign).join(", ")} }`;

  return `const ${localOf(service)} = ${callable ? `Object.assign(${identify(callable)}Operation, ${named})` : named};`;
};

export const mark = (
  edits: MagicString,
  source: ts.SourceFile,
  attributes: string,
  node: ts.Node,
): void => {
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
    const opening = ts.isJsxElement(node) ? node.openingElement : node;
    edits.appendLeft(opening.attributes.end, ` {...${attributes}}`);

    return;
  }

  ts.forEachChild(node, mark.bind(undefined, edits, source, attributes));
};

export const transformRender = (
  options: { root: string; runtime: string },
  code: string,
  file: string,
  reached: ReadonlySet<string> = collect(options.root),
) => {
  if (
    !file.startsWith(options.root + path.sep) ||
    !/[/\\]render(?:[/\\]index)?\.[jt]sx$/.test(file) ||
    !reached.has(locate(file).dir)
  )
    return null;

  const source = ts.createSourceFile(
    file,
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );

  const declaration = source.statements.find(isDefault)?.expression;

  if (!declaration || !ts.isArrowFunction(declaration)) return null;
  const names = topLevelNames(code, file);
  const hook = reserve(names, "useInterimAttributes");
  const attributes = reserve(names, "interimAttributes");
  const edits = new MagicString(code);
  mark(edits, source, attributes, declaration.body);

  if (!edits.hasChanged()) return null;
  edits.prepend(
    `import { useAttributes as ${hook} } from ${JSON.stringify(path.join(path.dirname(options.runtime), "interim.ts"))};\n`,
  );
  const body = declaration.body;
  const injection = `\nconst ${attributes} = ${hook}();\n`;

  if (ts.isBlock(body)) edits.appendLeft(body.getStart(source) + 1, injection);
  else {
    edits.appendLeft(body.getStart(source), `{${injection}return `);
    edits.appendRight(body.end, `;\n}`);
  }

  return {
    code: edits.toString(),
    map: edits.generateMap({ hires: true, source: file }),
  };
};

export const transform = (
  options: { root: string; runtime: string },
  code: string,
  file: string,
) => transformRender(options, code, file);

export const compile = (
  options: { root: string; runtime: string },
  reached: ReadonlySet<string>,
  code: string,
  file: string,
) => transformRender(options, code, file, reached);

export const decide = (
  reached: ReadonlySet<string>,
  { complete, directory, file, live }: Planned,
) => ({
  file,
  interim: complete && !live && reached.has(directory),
  live,
});

export const prepare = (root: string): Prepared => {
  const reads = planReads(root);
  const reached = visit(root, new Set<string>(), reads);

  return { reached, reads: reads.map(decide.bind(undefined, reached)) };
};

export const isDecision = (value: unknown): value is Decision =>
  typeof value === "object" &&
  value !== null &&
  "file" in value &&
  typeof value.file === "string" &&
  "interim" in value &&
  typeof value.interim === "boolean" &&
  "live" in value &&
  typeof value.live === "boolean";

export const isPrepared = (value: unknown): value is Prepared => {
  if (
    typeof value !== "object" ||
    value === null ||
    !("reached" in value) ||
    !nodeTypes.isSet(value.reached) ||
    !("reads" in value) ||
    !Array.isArray(value.reads)
  )
    return false;

  for (const directory of value.reached)
    if (typeof directory !== "string") return false;

  for (const read of value.reads) if (!isDecision(read)) return false;

  return true;
};

// Rolldown first allows module loads after buildStart. The runtime module owns the plan.
export const sourceOf = (runtime: string) =>
  path.join(path.dirname(runtime), "interim.ts");

// Vite development resolves installed modules with a versioned ID.
const developmentPlans = new WeakMap<object, Map<string, Prepared>>();

export const readPrepared = (
  context: Classification | undefined,
  source: string,
) => {
  const cached = context?.environment
    ? developmentPlans.get(context.environment)?.get(source)
    : undefined;

  if (cached) return cached;

  const prepared: unknown = context?.getModuleInfo?.(source)?.meta[PREPARED];

  return isPrepared(prepared) ? prepared : undefined;
};

export const agrees = (file: string, read: Prepared["reads"][number]) =>
  read.file === file;

export const find = (prepared: Prepared, file: string) =>
  prepared.reads.find(agrees.bind(undefined, file));

export const view = (
  context: Classification | undefined,
  runtime: string,
): Classification | undefined => {
  const prepared = readPrepared(context, sourceOf(runtime));

  return prepared && context
    ? {
        describeRead: find.bind(undefined, prepared),
        getModuleInfo: context.getModuleInfo?.bind(context),
        isReached: prepared.reached.has.bind(prepared.reached),
      }
    : context;
};

export const load = (root: string, source: string) =>
  function (this: Pick<Context, "getModuleInfo">, file: string) {
    if (file !== source) return null;
    const module = this.getModuleInfo(file);
    const prepared = readPrepared(this, source) ?? prepare(root);
    const meta = { [PREPARED]: prepared };

    if (module) module.meta = { ...module.meta, ...meta };

    return { code: readFileSync(file, "utf8"), meta };
  };

export const initialize = async (
  context: Pick<Context, "getModuleInfo" | "load"> & {
    readonly environment?: Context["environment"];
  },
  source: string,
  root?: string,
) => {
  const prepared = readPrepared(context, source);

  if (prepared) return prepared;

  const { environment } = context;

  if (root && environment?.config.command === "serve") {
    const plan = prepare(root);
    const plans = developmentPlans.get(environment) ?? new Map();

    plans.set(source, plan);
    developmentPlans.set(environment, plans);

    return plan;
  }

  await context.load({ id: source, resolveDependencies: false });

  return readPrepared(context, source);
};

export const start = (root: string, source: string) =>
  function (
    this: Pick<Context, "addWatchFile" | "getModuleIds" | "getModuleInfo">,
  ) {
    this.addWatchFile(root);
    clear(this, source);
  };

export const clear = (
  context: Pick<Context, "getModuleIds" | "getModuleInfo"> & {
    readonly environment?: Context["environment"];
  },
  source: string,
) => {
  if (context.environment)
    developmentPlans.get(context.environment)?.delete(source);

  for (const id of context.getModuleIds()) {
    const info = context.getModuleInfo(id);

    if (!info) continue;
    delete info.meta[CLASSIFICATION];
    delete info.meta[INTERIM];

    if (id === source) delete info.meta[PREPARED];
  }
};

export const transformPrepared = (
  options: { root: string; runtime: string },
  source: string,
) =>
  async function (
    this: Pick<Context, "getModuleInfo" | "load"> & {
      readonly environment?: Context["environment"];
    },
    code: string,
    id: string,
  ) {
    const [file = id, query] = id.split("?");

    if (!file.startsWith(options.root + path.sep)) return null;
    const { layer } = locate(file);

    if (layer !== "render" && (layer !== "async" || query)) return null;
    const prepared = await initialize(this, source, options.root);

    if (!prepared) throw Error(`${source}: missing interim plan`);

    if (layer === "render")
      return query ? null : compile(options, prepared.reached, code, file);
    const read = find(prepared, file);

    return read
      ? { code, meta: { [CLASSIFICATION]: read.live, [INTERIM]: read.interim } }
      : null;
  };

export const affects = (
  root: string,
  file: string,
  event: "create" | "delete" | "update",
) =>
  file.startsWith(root + path.sep) &&
  (event !== "update" ||
    Boolean(folders.findServiceRoot(root, file)) ||
    ["async", "mocks", "placeholder", "render"].includes(locate(file).layer));

export const change = (root: string, source: string) =>
  function (
    this: Pick<Context, "environment" | "getModuleIds" | "getModuleInfo">,
    file: string,
    { event }: { event: "create" | "delete" | "update" },
  ) {
    // Build watchers run buildStart again; development has no new build boundary.
    if (
      this.environment.config.command !== "serve" ||
      !affects(root, file, event)
    )
      return;
    const graph = this.environment.moduleGraph;

    if (graph)
      for (const id of this.getModuleIds()) {
        const module = graph.getModuleById(id);

        if (
          module &&
          (id === source ||
            module.file?.startsWith(root + path.sep) ||
            module.file?.endsWith("/loader.js"))
        )
          graph.invalidateModule(module);
      }

    clear(this, source);
  };

export default (options: { root: string; runtime?: string }) => {
  const resolved = {
    root: path.resolve(options.root),
    runtime: path.resolve(options.runtime ?? DEFAULT_RUNTIME),
  };

  const source = sourceOf(resolved.runtime);

  return {
    buildStart: start(resolved.root, source),
    enforce: "pre",
    load: load(resolved.root, source),
    name: "framework:interim",
    perEnvironmentStartEndDuringDev: true,
    perEnvironmentWatchChangeDuringDev: true,
    transform: transformPrepared(resolved, source),
    watchChange: change(resolved.root, source),
  } satisfies Plugin;
};
