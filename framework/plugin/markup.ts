import ts from "typescript";

export const isDefault = (
  statement: ts.Statement,
): statement is ts.ExportAssignment =>
  ts.isExportAssignment(statement) && !statement.isExportEquals;

export const collectReturns = (
  statements: ts.ReturnStatement[],
  node: ts.Node,
): void => {
  if (ts.isFunctionLike(node)) return;

  if (ts.isReturnStatement(node)) statements.push(node);
  else ts.forEachChild(node, collectReturns.bind(undefined, statements));
};

export const isFragment = (specifier: ts.ImportSpecifier) =>
  !specifier.isTypeOnly &&
  (specifier.propertyName ?? specifier.name).text === "Fragment";

export const readName = (specifier: ts.ImportSpecifier) => specifier.name.text;

export const readFragments = (statement: ts.Statement): string[] => {
  if (
    !ts.isImportDeclaration(statement) ||
    !ts.isStringLiteral(statement.moduleSpecifier) ||
    statement.moduleSpecifier.text !== "react" ||
    !statement.importClause ||
    statement.importClause.isTypeOnly
  )
    return [];

  const { name, namedBindings } = statement.importClause;

  return [
    ...(name ? [`${name.text}.Fragment`] : []),
    ...(namedBindings && ts.isNamespaceImport(namedBindings)
      ? [`${namedBindings.name.text}.Fragment`]
      : (namedBindings?.elements.filter(isFragment).map(readName) ?? [])),
  ];
};

export const binds = (name: string, node: ts.Node): boolean => {
  if (ts.isIdentifier(node)) return node.text === name;

  if (ts.isBindingElement(node)) return binds(name, node.name);

  return (
    (ts.isObjectBindingPattern(node) || ts.isArrayBindingPattern(node)) &&
    node.elements.some(binds.bind(undefined, name))
  );
};

export const declares = (
  scope: ts.ConciseBody,
  name: string,
  node: ts.Node,
): boolean => {
  if (ts.isParameter(node)) return binds(name, node.name);

  if (ts.isVariableDeclaration(node))
    return (
      ts.isVariableDeclarationList(node.parent) &&
      (!(node.parent.flags & ts.NodeFlags.BlockScoped) ||
        (ts.isVariableStatement(node.parent.parent) &&
          node.parent.parent.parent === scope)) &&
      binds(name, node.name)
    );

  if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node))
    return node.parent === scope && node.name?.text === name;

  if (ts.isFunctionLike(node) || ts.isClassLike(node)) return false;

  return Boolean(ts.forEachChild(node, declares.bind(undefined, scope, name)));
};

export const isUnshadowed = (declaration: ts.ArrowFunction, tag: string) => {
  const name = tag.split(".")[0] ?? tag;

  return (
    !declaration.parameters.some(
      declares.bind(undefined, declaration.body, name),
    ) && !declares(declaration.body, name, declaration.body)
  );
};

export const read = (source: ts.SourceFile): string[] => {
  const declaration = source.statements.find(isDefault)?.expression;

  if (!declaration || !ts.isArrowFunction(declaration)) return [];
  const { body } = declaration;

  const fragments = source.statements
    .flatMap(readFragments)
    .filter(isUnshadowed.bind(undefined, declaration));

  if (!ts.isBlock(body))
    return readElements(fragments, body).filter(
      isUnshadowed.bind(undefined, declaration),
    );
  const statements: ts.ReturnStatement[] = [];
  collectReturns(statements, body);
  const statement = statements[0];

  return statements.length === 1 &&
    statement &&
    body.statements.includes(statement) &&
    statement.expression
    ? readElements(fragments, statement.expression).filter(
        isUnshadowed.bind(undefined, declaration),
      )
    : [];
};

export const readTag = (node: ts.Node): string => {
  if (ts.isIdentifier(node)) return node.text;

  return ts.isPropertyAccessExpression(node)
    ? `${readTag(node.expression)}.${node.name.text}`
    : "";
};

/** Only fragments and intrinsic elements preserve unconditional child placement. */
export const readElements = (
  fragments: readonly string[],
  node: ts.Node,
): string[] => {
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isTypeAssertionExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node)
  )
    return readElements(fragments, node.expression);

  if (ts.isJsxExpression(node))
    return node.expression ? readElements(fragments, node.expression) : [];

  if (ts.isJsxFragment(node))
    return node.children.flatMap(readElements.bind(undefined, fragments));

  if (ts.isJsxElement(node)) {
    const { tagName } = node.openingElement;

    if (
      (ts.isIdentifier(tagName) && /^[a-z]/.test(tagName.text)) ||
      fragments.includes(readTag(tagName))
    )
      return node.children.flatMap(readElements.bind(undefined, fragments));

    return ts.isIdentifier(tagName) ? [tagName.text] : [];
  }

  if (
    ts.isJsxSelfClosingElement(node) &&
    ts.isIdentifier(node.tagName) &&
    !/^[a-z]/.test(node.tagName.text)
  )
    return [node.tagName.text];

  return [];
};
