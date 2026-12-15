const { readFileSync } = require("node:fs");
const path = require("node:path");

const { createMapping } = require("#framework/typescript/transform.cjs");

const callables = require("./callable-export.cjs");
const hooks = require("./consumer-hook.cjs");
const exportsOf = require("./exports.cjs");
const folders = require("./folders.cjs");
const markers = require("./marker-shape.cjs");
const parameters = require("./route-parameter.cjs");

/** @type {typeof import("typescript")} */
const typescript = folders.typescriptFor(__dirname);

/** @typedef {import("./types.ts").Diagnostic} Issue */

const fields = [
  require("./field-conflict.cjs"),
  require("./field-binding.cjs"),
];

const flags = require("./flags.cjs");
const routes = require("./routes-key.cjs");

/** @param {import("typescript").SourceFile} source @param {import("typescript").Node} node
 * @param {string} rule @param {string} explanation @param {string} repair @returns {Issue}
 */
const create = (source, node, rule, explanation, repair) => {
  const start = node.getStart(source);
  const { character, line } = source.getLineAndCharacterOfPosition(start);

  return {
    column: character + 1,
    explanation,
    file: source.fileName,
    length: node.end - start,
    line: line + 1,
    repair,
    rule,
    start,
  };
};

/** @param {Issue} issue */
const describe = (issue) =>
  `[${issue.rule}] ${issue.explanation} ${issue.repair}`;

/** Source rules inspect authored code. Service conflicts also inspect child folders.
 * @param {import("typescript").SourceFile | import("typescript").SourceFile[]} source @param {string} root
 * @param {import("./consumer-hook.cjs").Context} [binding]
 * @returns {Issue[]}
 */
const collect = (source, root, binding) => {
  const sources = Array.isArray(source) ? source : [source];

  if (!sources.length) return [];
  const prepared = sources.map(prepare.bind(undefined, root));
  const required = prepared.some(requiresBinding.bind(undefined, root));

  const context =
    binding && !required
      ? binding
      : hooks.prepare(prepared.map(readPreparedSource), root, required);

  return prepared.flatMap(
    collectSource.bind(undefined, root, context, binding),
  );
};

/** @param {string} root @param {ReturnType<typeof prepare>} prepared */
const requiresBinding = (root, prepared) =>
  prepared.typed ||
  (folders.stripExtension(path.basename(prepared.source.fileName)) ===
    "index" &&
    folders.findServiceRoot(root, prepared.source.fileName));

const readPosition = (_file, position) => position;

const bind = (program, root, toSeen = readPosition) =>
  hooks.reuse(program, root, locate.bind(undefined, program, toSeen));

const locate = (program, toSeen, node) => {
  const source = node.getSourceFile();
  const bound = program.getSourceFile(source.fileName);

  if (!bound || bound === source) return node;

  if (typescript.isSourceFile(node)) return bound;

  return (
    findScopeNode(
      bound,
      toSeen(source.fileName, node.getStart(source)),
      bound,
    ) ?? node
  );
};

const prepare = (root, source) => {
  /** @type {Issue[]} */
  const issues = [];

  return { issues, source, ...prepareServices(source, root, issues) };
};

/** @param {ReturnType<typeof prepare>} prepared */
const readPreparedSource = ({ source, typed }) => typed ?? source;

const restore = (source, mapping, issue) => {
  if (!mapping) return issue;
  const start = mapping.toOriginal(issue.start);
  const { character, line } = source.getLineAndCharacterOfPosition(start);

  return {
    ...issue,
    column: character + 1,
    length: mapping.toOriginal(issue.start + issue.length) - start,
    line: line + 1,
    start,
  };
};

const collectSource = (root, context, binding, prepared) => {
  const { mapping, source, typed } = prepared;
  /** @type {Issue[]} */
  const issues = [];
  /** @type {Issue[]} */
  const found = [];
  hooks.check(
    binding ? source : (typed ?? source),
    root,
    create,
    found,
    binding ?? context,
  );
  issues.push(
    ...found.map(
      restore.bind(undefined, source, binding ? undefined : mapping),
    ),
  );
  routes.check(source, root, create, issues);
  flags.check(source, root, create, issues);
  checkLayers(source, root, exportsOf.locate(root, source.fileName), issues);
  issues.push(...prepared.issues);
  checkServices(prepared, context, issues);

  for (const { child, name, node } of readConflicts(
    root,
    context,
    typed ?? source,
  ))
    issues.push(
      restore(
        source,
        mapping,
        create(
          typed ?? source,
          node,
          "framework/service-conflict",
          `${source.fileName} exports ${name}, which conflicts with the service path ${child}.`,
          "Rename the export or the service folder.",
        ),
      ),
    );
  visit(source, issues, source);

  return issues;
};

const readConflicts = (root, { checker }, source) => {
  const serviceRoot = folders.findServiceRoot(root, source.fileName);

  if (
    !serviceRoot ||
    folders.stripExtension(path.basename(source.fileName)) !== "index"
  )
    return [];
  const symbol = checker.getSymbolAtLocation(source);
  const directory = path.dirname(source.fileName);

  const service = {
    index: source.fileName,
    segments: path.relative(serviceRoot, directory).split(path.sep),
  };

  return symbol
    ? checker
        .getExportsOfModule(symbol)
        .flatMap(
          folders.findServiceConflict.bind(
            undefined,
            directory,
            service,
            folders.listServices(root),
          ),
        )
    : [];
};

/** @param {import("typescript").SourceFile} source @param {string} root @param {string | undefined} layer @param {Issue[]} issues */
const checkLayers = (source, root, layer, issues) => {
  if (!layer) return;
  callables.check(source, layer, create, issues);
  markers.check(source, layer, create, issues);
  parameters.check(source, root, layer, create, issues);
};

const parse = (code, file) =>
  typescript.createSourceFile(file, code, typescript.ScriptTarget.Latest, true);

/** @param {Issue} issue */
const fail = (issue) =>
  Object.assign(new Error(describe(issue)), toVite(issue));

/** @template Value @param {string} code @param {string} file @param {string} layer @param {Value | undefined} callable @returns {Value} */
const requireCallable = (code, file, layer, callable) => {
  if (callable) return callable;

  throw fail(callables.describe(parse(code, file), layer, create));
};

const validate = (code, file, layer, root = path.parse(file).root) => {
  /** @type {Issue[]} */
  const issues = [];
  checkLayers(parse(code, file), root, layer, issues);

  if (issues[0]) throw fail(issues[0]);
};

/** @param {import("typescript").SourceFile} source @param {Issue[]} issues @param {import("typescript").Node} node */
const visit = (source, issues, node) => {
  if (
    (typescript.isJsxOpeningElement(node) ||
      typescript.isJsxSelfClosingElement(node)) &&
    ["input", "select", "textarea"].includes(node.tagName.getText(source))
  ) {
    const marker = node.attributes.properties.find(
      isMarker.bind(undefined, source),
    );

    if (marker && typescript.isJsxAttribute(marker))
      for (const rule of fields)
        rule.check(source, node, marker, create, issues);
  }

  typescript.forEachChild(node, visit.bind(undefined, source, issues));
};

/** @param {import("typescript").SourceFile} source @param {import("typescript").JsxAttributeLike} attribute @returns {attribute is import("typescript").JsxAttribute} */
const isMarker = (source, attribute) =>
  typescript.isJsxAttribute(attribute) &&
  attribute.name.getText(source) === "field";

/** @param {string} file @param {string} text @param {string} root
 * @param {import("./consumer-hook.cjs").Context} [binding]
 */
const read = (file, text, root, binding) => {
  const source = typescript.createSourceFile(
    file,
    text,
    typescript.ScriptTarget.Latest,
    true,
  );

  return collect(source, root, binding).map(
    toTypescript.bind(undefined, source),
  );
};

/** @param {import("typescript").SourceFile} source @param {Issue} issue @returns {import("typescript").Diagnostic} */
const toTypescript = (source, issue) => ({
  category: typescript.DiagnosticCategory.Error,
  code: 95_001,
  file: source,
  length: issue.length,
  messageText: describe(issue),
  source: issue.rule,
  start: issue.start,
});

/** @param {Issue} issue */
const toVite = (issue) => ({
  id: issue.file,
  loc: { column: issue.column - 1, file: issue.file, line: issue.line },
  message: describe(issue),
  pos: issue.start,
});

/** Use TypeScript's binding and property checks on the visible service namespaces only.
 * The full type program checks operation contracts.
 * @param {import("typescript").SourceFile} source @param {string} root @param {Issue[]} issues
 */
const prepareServices = (source, root, issues) => {
  const serviceRoot = folders.findServiceRoot(root, source.fileName);

  const service =
    serviceRoot &&
    folders.stripExtension(path.basename(source.fileName)) === "index";

  const directory =
    folders.stripExtension(path.basename(source.fileName)) === "index"
      ? path.dirname(path.dirname(source.fileName))
      : path.dirname(source.fileName);

  const asynchronous =
    folders.isComponentFolder(root, directory) &&
    folders.findLayer(directory, "async") === source.fileName;

  const activity =
    folders.isComponentFolder(root, directory) &&
    folders.findLayer(directory, "activity") === source.fileName;

  const failure =
    folders.isComponentFolder(root, directory) &&
    folders.findLayer(directory, "failure") === source.fileName;

  const telemetry =
    directory && folders.findLayer(directory, "telemetry") === source.fileName;

  if (!service && !asynchronous && !activity && !failure && !telemetry) return;

  const discovered = folders.listServices(root);
  const services = folders.visibleServices(discovered, source.fileName);

  const hidden = discovered.filter(
    isHiddenService.bind(undefined, source.fileName),
  );

  const clashes = folders.sharedNames(services, readServicePath);

  for (const { name, owners } of clashes)
    if (owners.some(isServiceSource.bind(undefined, source.fileName)))
      issues.push(
        create(
          source,
          source.statements[0] ?? source,
          "framework/service-conflict",
          `Visible services share the path services.${name}: ${owners.map(readServiceDirectory).join(", ")}.`,
          "Rename one service folder.",
        ),
      );

  if (clashes.length || !hidden.length) return;
  const callables = exportsOf.read(typescript, source, true);
  const type = `{ [name: string]: FrameworkServiceScopeOpen; services: ${describeServices(source, services)} }`;

  const edits = callables
    .flatMap(annotateServices.bind(undefined, source, type))
    .sort(compareEdits);

  if (!edits.length) return;

  const prefix =
    "type FrameworkServiceScopeOpen = { [name: string]: FrameworkServiceScopeOpen };\n";

  const insertions = [{ at: 0, inserted: prefix }, ...edits];

  const text = insertions
    .toReversed()
    .reduce(insertServiceType, callables.reduce(maskServiceType, source.text));

  const typed = typescript.createSourceFile(
    source.fileName,
    text,
    typescript.ScriptTarget.Latest,
    true,
  );

  return {
    hidden,
    mapping: createMapping(insertions.map(readInsertion)),
    typed,
  };
};

const checkServices = (
  { hidden, mapping, source, typed },
  { checker, program },
  issues,
) => {
  if (!typed) return;

  for (const diagnostic of program.getSemanticDiagnostics(typed)) {
    if (
      ![2339, 2551, 7053].includes(diagnostic.code) ||
      diagnostic.start === undefined
    )
      continue;
    const found = findScopeNode(typed, diagnostic.start, typed);

    const element =
      found && diagnostic.code === 7053
        ? encloseScopeNode(found, diagnostic.start + (diagnostic.length ?? 0))
        : undefined;

    const node =
      element && typescript.isElementAccessExpression(element)
        ? element.argumentExpression
        : found;

    const target =
      element && typescript.isElementAccessExpression(element)
        ? element.expression
        : node && readScopeTarget(node);

    const prefix = target && readScopePath(checker, target);

    if (
      prefix === undefined ||
      !node ||
      (!typescript.isIdentifier(node) &&
        !typescript.isStringLiteralLike(node)) ||
      !hidden.some(
        hasServicePrefix.bind(undefined, [
          ...(prefix ? prefix.split(".") : []),
          node.text,
        ]),
      )
    )
      continue;
    const start = mapping.toOriginal(node.getStart(typed));
    const original = findScopeNode(source, start, source);

    if (original)
      issues.push(
        create(
          source,
          original,
          "framework/service-scope",
          `services.${[prefix, node.text].filter(Boolean).join(".")} is not visible from this folder.`,
          "Use a service in this folder's services directory or an ancestor's services directory.",
        ),
      );
  }
};

const readServicePath = (service) =>
  service.segments.map(folders.camelCase).join(".");

const readServiceDirectory = (service) => path.dirname(service.index);

const describeServices = (source, services, prefix = []) => {
  const keys = [
    ...new Set(services.map(readServiceKey.bind(undefined, prefix))),
  ].filter(isServiceKey);

  const entries = keys.map(
    describeServiceKey.bind(undefined, source, services, prefix),
  );

  return `{ __frameworkVisibleServices?: ${JSON.stringify(prefix.join("."))}; ${entries.join("; ")} }`;
};

const readServiceKey = (prefix, service) =>
  service.segments.map(folders.camelCase)[prefix.length];

const isServiceKey = (key) => key !== undefined;

const hasServicePrefix = (prefix, service) =>
  prefix.every(matchesServiceKey.bind(undefined, service));

const matchesServiceKey = (service, key, index) =>
  folders.camelCase(service.segments[index] ?? "") === key;

const hasServiceLength = (length, service) =>
  service.segments.length === length;

const describeServiceKey = (source, services, prefix, key) => {
  const keys = [...prefix, key];
  const below = services.filter(hasServicePrefix.bind(undefined, keys));
  const own = below.find(hasServiceLength.bind(undefined, keys.length));
  const members = own ? describeServiceMembers(source, own) : "";

  return `${JSON.stringify(key)}: ${members}${describeServices(source, below, keys)}`;
};

const isServiceSource = (file, service) => file === service.index;

const isHiddenService = (file, service) => !folders.seesService(file, service);

/** @param {import("typescript").SourceFile} source @param {{ index: string }} service */
const describeServiceMembers = (source, service) => {
  const authored =
    source.fileName === service.index
      ? source
      : typescript.createSourceFile(
          service.index,
          readFileSync(service.index, "utf8"),
          typescript.ScriptTarget.Latest,
          true,
        );

  const names = authored.statements
    .filter(exportsOf.isNamed.bind(undefined, typescript))
    .flatMap(readServiceNames);

  const members = [
    ...new Set([
      ...names,
      ...Object.getOwnPropertyNames(Function.prototype),
      "prototype",
    ]),
  ].map(describeServiceMember);

  return `{ ${members.join("; ")} } & `;
};

const readServiceNames = (statement) =>
  statement.declarationList.declarations.map(readDeclarationName);

const readDeclarationName = (declaration) => declaration.name.text;

const describeServiceMember = (name) =>
  `${JSON.stringify(name)}: FrameworkServiceScopeOpen`;

/** @param {import("typescript").TypeChecker} checker @param {import("typescript").Node} target */
const readScopePath = (checker, target) => {
  const marker = checker
    .getTypeAtLocation(target)
    .getProperty("__frameworkVisibleServices");

  if (!marker) return undefined;
  const type = checker.getTypeOfSymbolAtLocation(marker, target);
  const path = (type.isUnion() ? type.types : [type]).find(isScopePath);

  return path?.value;
};

/** @param {import("typescript").Type} type @returns {type is import("typescript").StringLiteralType} */
const isScopePath = (type) => type.isStringLiteral();

/** @param {import("typescript").SourceFile} source @param {string} type @param {import("typescript").ArrowFunction} callable */
const annotateServices = (source, type, callable) => {
  const parameter = callable.parameters[0];

  if (!parameter) return [];
  const bare = !callable.getChildren(source).some(isOpeningParenthesis);

  return [
    ...(bare ? [{ at: parameter.getStart(source), inserted: "(" }] : []),
    { at: parameter.name.end, inserted: `: ${type}${bare ? ")" : ""}` },
  ];
};

const isOpeningParenthesis = (node) =>
  node.kind === typescript.SyntaxKind.OpenParenToken;

/** @param {string} text @param {import("typescript").ArrowFunction} callable */
const maskServiceType = (text, callable) => {
  const parameter = callable.parameters[0];

  if (!parameter?.type) return text;
  const start = parameter.name.end;
  const end = parameter.type.end;

  return (
    text.slice(0, start) +
    text.slice(start, end).replaceAll(/[^\r\n]/g, " ") +
    text.slice(end)
  );
};

const compareEdits = (first, second) => first.at - second.at;

const insertServiceType = (text, edit) =>
  text.slice(0, edit.at) + edit.inserted + text.slice(edit.at);

const readInsertion = (edit) => ({ at: edit.at, length: edit.inserted.length });

/** @param {import("typescript").Node} node @param {number} position @param {import("typescript").SourceFile} source @returns {import("typescript").Node | undefined} */
const findScopeNode = (node, position, source) => {
  if (position < node.getStart(source) || position >= node.end)
    return undefined;

  return (
    typescript.forEachChild(
      node,
      findScopeChild.bind(undefined, position, source),
    ) ?? node
  );
};

/** @param {import("typescript").Node} node @param {number} end @returns {import("typescript").Node} */
const encloseScopeNode = (node, end) =>
  node.end >= end || !node.parent ? node : encloseScopeNode(node.parent, end);

const findScopeChild = (position, source, node) =>
  findScopeNode(node, position, source);

/** @param {import("typescript").Node} node */
const readScopeTarget = (node) =>
  typescript.isBindingElement(node.parent)
    ? node.parent.parent
    : typescript.isPropertyAccessExpression(node.parent) ||
        typescript.isElementAccessExpression(node.parent)
      ? node.parent.expression
      : undefined;

module.exports = {
  annotateServices,
  bind,
  checkLayers,
  checkServices,
  collect,
  collectSource,
  compareEdits,
  create,
  describe,
  describeServiceKey,
  describeServiceMember,
  describeServiceMembers,
  describeServices,
  encloseScopeNode,
  fail,
  fields,
  findScopeChild,
  findScopeNode,
  hasServiceLength,
  hasServicePrefix,
  insertServiceType,
  isHiddenService,
  isMarker,
  isOpeningParenthesis,
  isScopePath,
  isServiceKey,
  isServiceSource,
  locate,
  maskServiceType,
  matchesServiceKey,
  parse,
  prepare,
  prepareServices,
  read,
  readConflicts,
  readDeclarationName,
  readInsertion,
  readPosition,
  readPreparedSource,
  readScopePath,
  readScopeTarget,
  readServiceDirectory,
  readServiceKey,
  readServiceNames,
  readServicePath,
  requireCallable,
  requiresBinding,
  restore,
  toTypescript,
  toVite,
  typescript,
  validate,
  visit,
};
