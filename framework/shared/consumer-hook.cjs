const path = require("node:path");

const folders = require("./folders.cjs");
const routes = require("./routes-key.cjs");

/** @type {typeof import("typescript")} */
const typescript = folders.typescriptFor(__dirname);

const isHook = (name, module) =>
  /^use[A-Z]/.test(name) || (name === "use" && module === "react");

const isInside = (root, file) => {
  const relative = folders.posix(path.relative(root, file));

  return !relative.startsWith("../") && !path.isAbsolute(relative);
};

const isIsolated = (file) =>
  /\.(?:test|spec|stories|story)\.[cm]?[jt]sx?$/.test(file) ||
  /(?:^|\/)(?:__tests__|__stories__|tests|stories)\//.test(folders.posix(file));

/** @param {import("typescript").Node} node */
const readName = (node) =>
  typescript.isIdentifier(node) || typescript.isStringLiteralLike(node)
    ? node.text
    : undefined;

/** @param {import("typescript").Expression} expression @returns {import("typescript").Expression} */
const unwrap = (expression) =>
  typescript.isParenthesizedExpression(expression) ||
  typescript.isAsExpression(expression) ||
  typescript.isTypeAssertionExpression(expression) ||
  typescript.isNonNullExpression(expression) ||
  typescript.isSatisfiesExpression(expression) ||
  typescript.isAwaitExpression(expression)
    ? unwrap(expression.expression)
    : expression;

/** @param {import("typescript").Expression} expression */
const readReference = (expression) => {
  const target = unwrap(expression);

  return typescript.isPropertyAccessExpression(target)
    ? target.name
    : typescript.isElementAccessExpression(target)
      ? target.argumentExpression
      : target;
};

/** @param {import("typescript").Node} node */
const readDefinition = (node) => {
  if (
    (typescript.isFunctionDeclaration(node) ||
      typescript.isFunctionExpression(node) ||
      typescript.isMethodDeclaration(node)) &&
    node.body
  )
    return node.name;

  if (
    (typescript.isVariableDeclaration(node) ||
      typescript.isPropertyDeclaration(node) ||
      typescript.isPropertyAssignment(node)) &&
    node.initializer
  ) {
    const value = unwrap(node.initializer);

    if (
      typescript.isArrowFunction(value) ||
      typescript.isFunctionExpression(value)
    )
      return node.name;
  }

  return undefined;
};

/** Read module paths without scanning project files. */
const readOptions = (root) => {
  const configuration = typescript.findConfigFile(
    root,
    typescript.sys.fileExists.bind(typescript.sys),
  );

  const parsed = configuration
    ? typescript.parseJsonConfigFileContent(
        typescript.readConfigFile(
          configuration,
          typescript.sys.readFile.bind(typescript.sys),
        ).config,
        { ...typescript.sys, readDirectory: readNothing },
        path.dirname(configuration),
      )
    : undefined;

  return {
    ...parsed?.options,
    allowJs: true,
    jsx: typescript.JsxEmit.Preserve,
    module: typescript.ModuleKind.ESNext,
    moduleResolution: typescript.ModuleResolutionKind.Bundler,
    noLib: true,
    noResolve: false,
    strict: true,
    target: typescript.ScriptTarget.Latest,
    types: [],
  };
};

/** @typedef {{ checker: import("typescript").TypeChecker, locate: (node: import("typescript").Node) => import("typescript").Node, options: import("typescript").CompilerOptions, program: import("typescript").Program, resolution?: import("typescript").ModuleResolutionCache, root: string }} Context */

/** Bind value dependencies once per diagnostic pass.
 * @param {import("typescript").SourceFile[]} sources
 * @param {string} root
 * @param {import("typescript").CompilerOptions} [options]
 * @param {import("typescript").ModuleResolutionCache} [resolution]
 * @returns {Context}
 */
const bind = (sources, root, options = readOptions(root), resolution) => {
  const host = typescript.createCompilerHost(options, true);

  const resolved =
    resolution ??
    typescript.createModuleResolutionCache(
      root,
      host.getCanonicalFileName.bind(host),
      options,
    );

  const program = typescript.createProgram(sources.map(readFileName), options, {
    ...host,
    getModuleResolutionCache: identify.bind(undefined, resolved),
    getSourceFile: readSource.bind(undefined, host, sources),
    resolveModuleNameLiterals: resolveImports.bind(
      undefined,
      root,
      options,
      resolved,
    ),
  });

  return reuse(program, root, identify, resolved);
};

const readNothing = () => [];

const identify = (value) => value;

/** Skip binding only when no reachable source can name a hook or require binding. */
const prepare = (sources, root, required = false) => {
  const options = readOptions(root);

  const resolution = typescript.createModuleResolutionCache(
    root,
    identify,
    options,
  );

  const context = {
    checker: undefined,
    locate: identify,
    options,
    program: undefined,
    resolution,
    root,
  };

  return required ||
    sources.length !== 1 ||
    needsBinding(context, [], sources[0])
    ? bind(sources, root, options, resolution)
    : context;
};

const needsBinding = (context, seen, source) =>
  /\buse(?:[A-Z]|\b)|\brequire\b|\\/.test(source.text) ||
  typescript
    .preProcessFile(source.text, true, true)
    .importedFiles.some(
      needsImport.bind(
        undefined,
        context,
        [...seen, source.fileName],
        source.fileName,
      ),
    );

const needsImport = (context, seen, file, reference) => {
  const target = typescript.resolveModuleName(
    reference.fileName,
    file,
    context.options,
    typescript.sys,
    context.resolution,
  ).resolvedModule;

  if (
    !target ||
    seen.includes(target.resolvedFileName) ||
    (!isInside(context.root, target.resolvedFileName) &&
      !reference.fileName.startsWith(".") &&
      !path.isAbsolute(reference.fileName))
  )
    return false;
  const text = typescript.sys.readFile(target.resolvedFileName);

  return (
    text !== undefined &&
    needsBinding(context, seen, { fileName: target.resolvedFileName, text })
  );
};

/** @param {import("typescript").Program} program
 * @param {string} root
 * @param {(node: import("typescript").Node) => import("typescript").Node} [locate]
 * @param {import("typescript").ModuleResolutionCache} [resolution]
 * @returns {Context}
 */
const reuse = (
  program,
  root,
  locate = identify,
  resolution = typescript.createModuleResolutionCache(
    root,
    identify,
    program.getCompilerOptions(),
  ),
) => ({
  checker: program.getTypeChecker(),
  locate,
  options: program.getCompilerOptions(),
  program,
  resolution,
  root,
});

const resolveImports = (root, options, resolution, specifiers, file) =>
  specifiers.map(
    resolveImport.bind(undefined, root, options, resolution, file),
  );

const resolveImport = (root, options, resolution, file, specifier) => {
  // Resolve package and path aliases only when readExport follows their values.
  if (
    (typescript.isImportDeclaration(specifier.parent) &&
      !specifier.text.startsWith(".") &&
      !path.isAbsolute(specifier.text)) ||
    (typescript.isImportDeclaration(specifier.parent) &&
      specifier.parent.importClause?.isTypeOnly) ||
    (typescript.isExportDeclaration(specifier.parent) &&
      specifier.parent.isTypeOnly)
  )
    return { resolvedModule: undefined };

  const resolved = typescript.resolveModuleName(
    specifier.text,
    file,
    options,
    typescript.sys,
    resolution,
  );

  const target = resolved.resolvedModule;

  return target &&
    (isInside(root, target.resolvedFileName) ||
      specifier.text.startsWith(".") ||
      path.isAbsolute(specifier.text))
    ? resolved
    : { resolvedModule: undefined };
};

const readFileName = (source) => source.fileName;

const matchesFile = (file, source) => file === source.fileName;

const readSource = (host, sources, file, ...parameters) =>
  sources.find(matchesFile.bind(undefined, file)) ??
  host.getSourceFile(file, ...parameters);

const isBound = (context, node) => {
  const symbol = context.checker.resolveName(
    node.text,
    context.locate(node),
    typescript.SymbolFlags.Value,
    false,
  );

  return (
    symbol?.declarations?.some(isAuthored.bind(undefined, context.root)) ??
    Boolean(symbol)
  );
};

const isAuthored = (root, declaration) => {
  const source = declaration.getSourceFile();

  return !source.isDeclarationFile || isInside(root, source.fileName);
};

/** @param {import("typescript").Node} node */
const readSpecifier = (context, node) => {
  if (
    (typescript.isImportDeclaration(node) ||
      typescript.isExportDeclaration(node)) &&
    node.moduleSpecifier &&
    typescript.isStringLiteralLike(node.moduleSpecifier)
  )
    return node.moduleSpecifier;

  if (
    typescript.isCallExpression(node) &&
    (node.expression.kind === typescript.SyntaxKind.ImportKeyword ||
      (typescript.isIdentifier(node.expression) &&
        node.expression.text === "require" &&
        !isBound(context, node.expression))) &&
    node.arguments.length === 1 &&
    node.arguments[0] &&
    typescript.isStringLiteralLike(node.arguments[0])
  )
    return node.arguments[0];

  return undefined;
};

const resolve = (context, specifier) =>
  typescript.resolveModuleName(
    specifier.text,
    specifier.getSourceFile().fileName,
    context.options,
    typescript.sys,
    context.resolution,
  ).resolvedModule?.resolvedFileName;

const matchesName = (name, symbol) => symbol.name === name;

/** @typedef {{ name?: string, module?: string, specifier?: import("typescript").StringLiteralLike, object?: import("typescript").ObjectLiteralExpression }} Hook */

/** @returns {Hook | undefined} */
const readExport = (context, specifier, name, seen) => {
  if (seen.includes(specifier)) return undefined;
  const file = resolve(context, specifier);
  const key = `${file}:${name}`;

  if (seen.includes(key)) return undefined;
  const visited = [...seen, specifier, key];

  if (
    (!file || !isInside(context.root, file)) &&
    !specifier.text.startsWith(".") &&
    !path.isAbsolute(specifier.text)
  )
    return name === "default" && specifier.text === "react"
      ? { specifier }
      : isHook(name, specifier.text)
        ? { module: specifier.text, name }
        : undefined;

  if (!file) return undefined;
  const present = context.program.getSourceFile(file);
  const text = present ? undefined : typescript.sys.readFile(file);

  const source =
    present ??
    (text === undefined
      ? undefined
      : typescript.createSourceFile(
          file,
          text,
          typescript.ScriptTarget.Latest,
          true,
        ));

  if (!source) return undefined;

  const bound = present
    ? context
    : bind([source], context.root, context.options, context.resolution);

  const symbol = bound.checker.getSymbolAtLocation(source);

  const exported =
    symbol &&
    bound.checker
      .getExportsOfModule(symbol)
      .find(matchesName.bind(undefined, name));

  const found = exported && readSymbol(bound, exported, visited);

  if (found) return found;

  for (const statement of source?.statements ?? []) {
    if (
      !typescript.isExportDeclaration(statement) ||
      statement.exportClause ||
      statement.isTypeOnly
    )
      continue;
    const target = readSpecifier(bound, statement);
    const value = target && readExport(bound, target, name, visited);

    if (value) return value;
  }

  return undefined;
};

/** @returns {Hook | undefined} */
const readSymbol = (context, symbol, seen) => {
  for (const declaration of symbol.declarations ?? []) {
    if (seen.includes(declaration)) continue;
    const visited = [...seen, declaration];
    const definition = readDefinition(declaration);
    const name = definition && readName(definition);

    if (
      name &&
      isHook(name) &&
      isInside(context.root, declaration.getSourceFile().fileName)
    )
      return { name };

    if (typescript.isImportSpecifier(declaration)) {
      if (declaration.isTypeOnly || declaration.parent.parent.isTypeOnly)
        continue;

      return readExport(
        context,
        declaration.parent.parent.parent.moduleSpecifier,
        (declaration.propertyName ?? declaration.name).text,
        visited,
      );
    }

    if (
      typescript.isNamespaceImport(declaration) ||
      typescript.isImportClause(declaration)
    ) {
      const clause = typescript.isImportClause(declaration)
        ? declaration
        : declaration.parent;

      if (clause.isTypeOnly) continue;

      const specifier = readSpecifier(context, clause.parent);

      if (!specifier) continue;

      return typescript.isImportClause(declaration)
        ? readExport(context, specifier, "default", visited)
        : { specifier };
    }

    if (typescript.isNamespaceExport(declaration)) {
      const specifier = readSpecifier(context, declaration.parent);

      return specifier ? { specifier } : undefined;
    }

    if (typescript.isExportSpecifier(declaration)) {
      if (declaration.isTypeOnly || declaration.parent.parent.isTypeOnly)
        continue;
      const specifier = declaration.parent.parent.moduleSpecifier;

      if (specifier)
        return readExport(
          context,
          specifier,
          (declaration.propertyName ?? declaration.name).text,
          visited,
        );

      const target =
        context.checker.getExportSpecifierLocalTargetSymbol(declaration);

      return target && readSymbol(context, target, visited);
    }

    if (
      typescript.isBindingElement(declaration) &&
      typescript.isObjectBindingPattern(declaration.parent) &&
      !declaration.dotDotDotToken
    ) {
      const value = declaration.parent.parent;

      const owner =
        typescript.isVariableDeclaration(value) && value.initializer
          ? readValue(context, value.initializer, visited)
          : undefined;

      const key = readName(declaration.propertyName ?? declaration.name);

      return owner?.specifier && key
        ? readExport(context, owner.specifier, key, visited)
        : undefined;
    }

    if (
      (typescript.isVariableDeclaration(declaration) ||
        typescript.isPropertyAssignment(declaration) ||
        typescript.isPropertyDeclaration(declaration)) &&
      declaration.initializer
    )
      return readValue(context, declaration.initializer, visited);

    if (typescript.isExportAssignment(declaration))
      return readValue(context, declaration.expression, visited);
  }

  return undefined;
};

/** @param {import("typescript").Expression} expression
 * @returns {Hook | undefined}
 */
const readValue = (context, expression, seen = []) => {
  const target = unwrap(expression);

  if (seen.includes(target)) return undefined;
  const visited = [...seen, target];
  const specifier = readSpecifier(context, target);

  if (specifier) return { specifier };

  if (typescript.isObjectLiteralExpression(target)) return { object: target };

  if (typescript.isConditionalExpression(target))
    return (
      readValue(context, target.whenTrue, visited) ??
      readValue(context, target.whenFalse, visited)
    );

  if (typescript.isCallExpression(target)) {
    const callable = unwrap(target.expression);

    if (
      typescript.isPropertyAccessExpression(callable) &&
      callable.name.text === "bind"
    )
      return readValue(context, callable.expression, visited);
  }

  if (
    typescript.isPropertyAccessExpression(target) ||
    typescript.isElementAccessExpression(target)
  ) {
    const owner = readValue(context, target.expression, visited);
    const name = readName(readReference(target));

    if (owner?.specifier && name)
      return readExport(context, owner.specifier, name, visited);

    const symbol =
      name &&
      owner?.object &&
      context.checker
        .getTypeAtLocation(context.locate(owner.object))
        .getProperty(name);

    return symbol ? readSymbol(context, symbol, visited) : undefined;
  }

  const symbol = typescript.isIdentifier(target)
    ? context.checker.resolveName(
        target.text,
        context.locate(target),
        typescript.SymbolFlags.Value,
        false,
      )
    : undefined;

  return symbol && readSymbol(context, symbol, visited);
};

const describeRepair = (name, module) => {
  const key = name.slice(3, 4).toLowerCase() + name.slice(4);

  return ["react-router", "react-router-dom"].includes(module) &&
    routes.keys.includes(key)
    ? `Read routes.${key} in the layer's parameter.`
    : "A layer or a marker of the framework must give this value. Read it in the layer's parameter, or ask for the missing layer.";
};

const report = (source, create, issues, reference, hook, action) => {
  if (!hook?.name) return;

  issues.push(
    create(
      source,
      reference,
      "framework/consumer-hook",
      `A consumer cannot ${action} the hook ${hook.name}.`,
      describeRepair(hook.name, hook.module),
    ),
  );
};

/** @param {import("typescript").Node} node */
const visit = (context, source, create, issues, node) => {
  const specifier = readSpecifier(context, node);
  const file = specifier && resolve(context, specifier);

  if (specifier && file && isIsolated(path.relative(context.root, file)))
    issues.push(
      create(
        source,
        specifier,
        "framework/consumer-hook",
        "A production consumer cannot import a test or story module.",
        "Move shared production code into a module outside tests and stories.",
      ),
    );

  if (context.checker && typescript.isCallExpression(node)) {
    report(
      source,
      create,
      issues,
      readReference(node.expression),
      readValue(context, node.expression),
      "call",
    );

    for (const argument of node.arguments)
      report(
        source,
        create,
        issues,
        readReference(argument),
        readValue(context, argument),
        "pass",
      );
  }

  const definition = readDefinition(node);
  const name = definition && readName(definition);

  if (name && isHook(name))
    report(source, create, issues, definition, { name }, "define");

  typescript.forEachChild(
    node,
    visit.bind(undefined, context, source, create, issues),
  );
};

/** @param {import("typescript").SourceFile} source
 * @param {string} root
 * @param {import("./types.ts").CreateDiagnostic} create
 * @param {import("./types.ts").Diagnostic[]} issues
 * @param {ReturnType<typeof prepare>} [context]
 */
const check = (source, root, create, issues, context) => {
  if (
    !isInside(root, source.fileName) ||
    source.isDeclarationFile ||
    !folders.isCode(source.fileName) ||
    isIsolated(path.relative(root, source.fileName))
  )
    return;

  visit(context ?? prepare([source], root), source, create, issues, source);
};

module.exports = {
  bind,
  check,
  describeRepair,
  identify,
  isAuthored,
  isBound,
  isHook,
  isInside,
  isIsolated,
  matchesFile,
  matchesName,
  needsBinding,
  needsImport,
  prepare,
  readDefinition,
  readExport,
  readFileName,
  readName,
  readNothing,
  readOptions,
  readReference,
  readSource,
  readSpecifier,
  readSymbol,
  readValue,
  report,
  resolve,
  resolveImport,
  resolveImports,
  reuse,
  typescript,
  unwrap,
  visit,
};
