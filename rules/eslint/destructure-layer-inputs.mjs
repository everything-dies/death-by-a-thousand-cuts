import {
  isIdentifierName,
  isKeyword,
  isStrictBindReservedWord,
} from "@babel/helper-validator-identifier";
import path from "node:path";

export const unwrap = (node) =>
  [
    "ChainExpression",
    "TSAsExpression",
    "TSInstantiationExpression",
    "TSNonNullExpression",
    "TSSatisfiesExpression",
    "TSTypeAssertion",
  ].includes(node?.type)
    ? unwrap(node.expression)
    : node;

export const isFunction = (node) =>
  [
    "ArrowFunctionExpression",
    "FunctionDeclaration",
    "FunctionExpression",
  ].includes(node?.type);

export const resolve = (sourceCode, node) => {
  const value = unwrap(node);

  if (value?.type !== "Identifier") return value;

  const variable = sourceCode
    .getScope(value)
    .variables.find(hasName.bind(undefined, value.name));

  const definition = variable?.defs[0]?.node;

  return definition?.type === "VariableDeclarator"
    ? unwrap(definition.init)
    : definition;
};

export const hasName = (name, value) => value.name === name;

export const readExports = (sourceCode, named, statement) => {
  if (statement.type === "ExportDefaultDeclaration")
    return [resolve(sourceCode, statement.declaration)].filter(isFunction);

  if (!named || statement.type !== "ExportNamedDeclaration" || statement.source)
    return [];

  const declaration = statement.declaration;

  return [
    ...(declaration?.type === "VariableDeclaration"
      ? declaration.declarations.map(readInitializer)
      : [declaration]),
    ...statement.specifiers.map(readLocal.bind(undefined, sourceCode)),
  ].filter(isFunction);
};

export const readInitializer = (declaration) => unwrap(declaration.init);

export const readLocal = (sourceCode, specifier) =>
  resolve(sourceCode, specifier.local);

export const collect = (report, above, node, property) => {
  if (!node) return [];

  if (node.type === "AssignmentPattern")
    return collect(report, above, node.left, property);

  if (node.type === "Identifier")
    return [{ identifier: node, path: above, property }];

  if (node.type === "RestElement") {
    report({ messageId: "rest", node });

    return [];
  }

  if (node.type === "ObjectPattern")
    return node.properties.flatMap(
      collectProperty.bind(undefined, report, above),
    );

  if (node.type === "ArrayPattern")
    return node.elements.flatMap(collect.bind(undefined, report, above));

  return [];
};

export const collectProperty = (report, above, property) => {
  if (property.type === "RestElement") return collect(report, above, property);

  if (property.computed) {
    report({ messageId: "computed", node: property });

    return [];
  }

  return collect(
    report,
    [...above, property.key.name ?? String(property.key.value)],
    property.value,
    property,
  );
};

export const climb = (node, members = [], asserted = false) => {
  const parent = node.parent;

  if (
    [
      "ChainExpression",
      "TSAsExpression",
      "TSInstantiationExpression",
      "TSNonNullExpression",
      "TSSatisfiesExpression",
      "TSTypeAssertion",
    ].includes(parent?.type)
  )
    return climb(
      parent,
      members,
      asserted || parent.type !== "ChainExpression",
    );

  return ["JSXMemberExpression", "MemberExpression"].includes(parent?.type) &&
    parent.object === node
    ? climb(parent, [...members, parent], asserted)
    : { asserted, members, node };
};

// Only the framework's receiver-independent APIs are known here; user values need manual review.
export const isIndependent = (segments) => {
  const [field, ...below] = segments;

  return (
    (field === "handlers" && below.length === 1) ||
    (field === "i18n" && !needsReceiver(below.at(-1))) ||
    (field === "intl" && below.length === 1 && /^format[A-Z]/.test(below[0])) ||
    (field === "state" &&
      (below.join(".") === "send" ||
        (below[0] === "events" && below.length === 2)))
  );
};

export const needsReceiver = (name) =>
  [
    Object.prototype,
    Function.prototype,
    String.prototype,
    Array.prototype,
  ].some(owns.bind(undefined, name));

export const owns = (name, prototype) => Object.hasOwn(prototype, name);

export const readDepth = (flow, segments) =>
  flow && segments[0] === "props"
    ? 2
    : [
          "async",
          "clients",
          "environment",
          "handlers",
          "i18n",
          "intl",
          "locale",
          "routes",
          "services",
          "session",
          "state",
          ...(flow ? ["context", "event"] : []),
        ].includes(segments[0])
      ? Infinity
      : 1;

export const readReference = (sourceCode, flow, above, reference) => {
  const climbed = climb(reference.identifier);
  const { asserted } = climbed;
  const depth = readDepth(flow, [...above, ...climbed.members.map(readKey)]);
  const members = climbed.members.slice(0, depth - above.length);

  const node =
    members.length === climbed.members.length ? climbed.node : members.at(-1);

  const written = reference.isWrite() || writes(node);

  // Keep the input whole so fixing another read cannot remove an optional chain's binding.
  if (!written && isOptional(node)) return { keys: [], node, reference };

  const keys = members.map(readKey);
  const parent = node.parent;

  const called =
    ["CallExpression", "TaggedTemplateExpression"].includes(parent?.type) &&
    (parent.callee === node || parent.tag === node);

  return {
    called,
    keys,
    message: asserted
      ? "assertion"
      : parent?.type === "VariableDeclarator" &&
          parent.init === node &&
          hides(sourceCode, parent)
        ? "alias"
        : keys.includes(undefined)
          ? "computed"
          : written
            ? "write"
            : called &&
                members.length > 0 &&
                !isIndependent([...above, ...keys])
              ? "receiver"
              : undefined,
    node,
    reference,
  };
};

export const writes = (node) => {
  const parent = node.parent;

  if (parent?.type === "AssignmentExpression") return parent.left === node;

  if (["ForInStatement", "ForOfStatement"].includes(parent?.type))
    return parent.left === node;

  if (
    parent?.type === "UpdateExpression" ||
    (parent?.type === "UnaryExpression" && parent.operator === "delete")
  )
    return true;

  return [
    "ArrayPattern",
    "AssignmentPattern",
    "ObjectPattern",
    "RestElement",
  ].includes(parent?.type) ||
    (parent?.type === "Property" &&
      parent.value === node &&
      parent.parent.type === "ObjectPattern")
    ? writes(parent)
    : false;
};

export const hides = (sourceCode, declaration, seen = []) =>
  declaration.id.type !== "Identifier" ||
  sourceCode
    .getDeclaredVariables(declaration)
    .some(follows.bind(undefined, sourceCode, seen));

export const follows = (sourceCode, seen, variable) =>
  !seen.includes(variable) &&
  variable.references
    .filter(isUse)
    .some(reaches.bind(undefined, sourceCode, [...seen, variable]));

export const reaches = (sourceCode, seen, reference) => {
  const { members, node } = climb(reference.identifier);
  const parent = node.parent;

  return (
    members.length > 0 ||
    (parent?.type === "VariableDeclarator" &&
      parent.init === node &&
      hides(sourceCode, parent, seen))
  );
};

export const readKey = (member) =>
  !member.computed &&
  ["Identifier", "JSXIdentifier"].includes(member.property.type)
    ? member.property.name
    : undefined;

export const isOptional = (node) =>
  node.type === "ChainExpression" ||
  node.parent?.type === "ChainExpression" ||
  (["CallExpression", "MemberExpression"].includes(node.parent?.type) &&
    (node.parent.callee === node || node.parent.object === node) &&
    isOptional(node.parent));

export const hasMembers = (read) => read.keys.length > 0;

export const hasProblem = (read) => read.message !== undefined;

export const isWhole = (read) => !read.keys.length;

export const readName = (read) => read.keys.at(-1);

export const hasPrefix = (keys, read) =>
  keys.length < read.keys.length &&
  keys.every(matchesKey.bind(undefined, read.keys));

export const matchesKey = (keys, key, index) => keys[index] === key;

export const hasVariable = (identifier, variable) =>
  variable.identifiers.includes(identifier);

export const clashes = (sourceCode, identifier, names, name) =>
  names.filter(hasName.bind(undefined, name)).length > 1 ||
  sourceCode.scopeManager.scopes.some(
    bindsWithin.bind(
      undefined,
      sourceCode.getScope(identifier),
      identifier,
      name,
    ),
  );

export const bindsWithin = (layer, identifier, name, scope) =>
  shadows(identifier, name, scope) ||
  (scope.block.range[0] >= layer.block.range[0] &&
    scope.block.range[1] <= layer.block.range[1] &&
    scope.variables.some(isOther.bind(undefined, identifier, name)));

export const shadows = (identifier, name, scope) =>
  scope.variables.some(isOther.bind(undefined, identifier, name)) &&
  scope.block.range[0] <= identifier.range[0] &&
  scope.block.range[1] >= identifier.range[1];

export const isOther = (identifier, name, variable) =>
  variable.name === name && !variable.identifiers.includes(identifier);

export const render = (reads, above = []) => {
  const keys = [
    ...new Set(
      reads
        .filter(hasPrefix.bind(undefined, above))
        .filter(isBelow.bind(undefined, above))
        .map(readSegment.bind(undefined, above.length)),
    ),
  ];

  return `{ ${keys.map(renderProperty.bind(undefined, reads, above)).join(", ")} }`;
};

export const isBelow = (above, read) =>
  above.every(matchesKey.bind(undefined, read.keys));

export const readSegment = (index, read) => read.keys[index];

export const renderProperty = (reads, above, key) => {
  const below = [...above, key];

  return [
    ...(reads.some(endsAt.bind(undefined, below)) ? [key] : []),
    ...(reads.some(hasPrefix.bind(undefined, below))
      ? [`${key}: ${render(reads, below)}`]
      : []),
  ].join(", ");
};

export const endsAt = (keys, read) =>
  keys.length === read.keys.length && isBelow(keys, read);

export const replaceRead = (fixer, read) =>
  fixer.replaceText(read.node, [readName(read), ...read.remaining].join("."));

export const retain = (sourceCode, identifier, names, property, read) =>
  !isRequired(sourceCode, identifier, names, read)
    ? property
      ? { ...read, keys: [], remaining: read.keys }
      : retain(sourceCode, identifier, names, property, {
          ...read,
          keys: read.keys.slice(0, -1),
          remaining: [readName(read), ...(read.remaining ?? [])],
        })
    : { ...read, remaining: read.remaining ?? [] };

export const describe = (read) => ({ name: readName(read) });

export const check = (context, flow, callable) => {
  const parameter = callable.params[0];

  if (!parameter) return;

  const pattern =
    parameter.type === "AssignmentPattern" ? parameter.left : parameter;

  const bindings = collect(context.report, [], pattern);
  const variables = context.sourceCode.getDeclaredVariables(callable);

  const groups = bindings.map(
    readBinding.bind(undefined, context.sourceCode, flow, variables),
  );

  const names = groups.flatMap(readNames);

  for (const group of groups) inspect(context, callable, pattern, names, group);
};

export const readBinding = (sourceCode, flow, variables, binding) => {
  const variable = variables.find(
    hasVariable.bind(undefined, binding.identifier),
  );

  return {
    ...binding,
    reads:
      binding.path.length >= readDepth(flow, binding.path)
        ? []
        : (variable?.references ?? [])
            .filter(isUse)
            .map(readReference.bind(undefined, sourceCode, flow, binding.path)),
  };
};

export const isUse = (reference) => !reference.init;

export const readNames = (group) =>
  group.reads.filter(hasMembers).filter(isUnique).map(describe);

export const isUnique = (read, index, reads) =>
  reads.findIndex(matchesPath.bind(undefined, read.keys)) === index;

export const matchesPath = (keys, read) =>
  keys.length === read.keys.length && isBelow(keys, read);

export const inspect = (
  context,
  callable,
  pattern,
  names,
  { identifier, property, reads },
) => {
  const members = reads.filter(hasMembers);
  const opaque = pattern === identifier;

  if (!members.length && !opaque && !reads.some(hasProblem)) return;

  const required = reads.filter(
    isRequired.bind(undefined, context.sourceCode, identifier, names),
  );

  const problem = required.find(hasProblem);
  const available = required.filter(hasMembers);

  if (!opaque && !problem && members.length && !available.length) return;

  const planned = members.map(
    retain.bind(undefined, context.sourceCode, identifier, names, property),
  );

  const overlaps = available.some(overlapsWith.bind(undefined, available));
  const whole = reads.some(isWhole);

  const messageId =
    problem?.message ?? (overlaps || whole ? "whole" : "destructure");

  const node = problem?.node ?? identifier;

  const fixable =
    isImmediate(callable, pattern, identifier, reads) &&
    !problem &&
    (!opaque || !planned.some(isWhole)) &&
    !overlaps &&
    !whole &&
    identifier.parent.type !== "AssignmentPattern" &&
    !identifier.optional &&
    !reads.some(hasComments.bind(undefined, context.sourceCode));

  context.report({
    data: { name: identifier.name },
    fix: fixable
      ? fix.bind(undefined, context.sourceCode, identifier, property, planned)
      : undefined,
    messageId,
    node,
  });
};

// Only a single direct return preserves getter timing, read counts and parameter order.
export const isImmediate = (callable, pattern, identifier, reads) =>
  !callable.async &&
  !callable.generator &&
  callable.params.length === 1 &&
  reads.length === 1 &&
  callable.body === reads[0].node &&
  isSingle(pattern, identifier);

export const isSingle = (pattern, identifier) =>
  pattern === identifier ||
  (pattern.type === "ObjectPattern" &&
    pattern.properties.length === 1 &&
    pattern.properties[0].type === "Property" &&
    !pattern.properties[0].computed &&
    isSingle(pattern.properties[0].value, identifier));

export const hasComments = (sourceCode, read) =>
  sourceCode.getCommentsInside(read.node).length > 0;

export const isRequired = (sourceCode, identifier, names, read) =>
  !read.keys.length ||
  ["alias", "computed", "write"].includes(read.message) ||
  !conflicts(sourceCode, identifier, names, read);

export const conflicts = (sourceCode, identifier, names, read) =>
  !isIdentifierName(readName(read)) ||
  isKeyword(readName(read)) ||
  isStrictBindReservedWord(readName(read), true) ||
  clashes(sourceCode, identifier, names, readName(read)) ||
  sourceCode.scopeManager.scopes.some(
    shadows.bind(undefined, read.reference.identifier, readName(read)),
  ) ||
  sourceCode.scopeManager.globalScope.through.some(
    captures.bind(undefined, sourceCode, identifier, readName(read)),
  );

export const captures = (sourceCode, identifier, name, reference) => {
  const scope = sourceCode.getScope(identifier);

  return (
    reference.identifier.name === name &&
    reference.identifier.range[0] >= scope.block.range[0] &&
    reference.identifier.range[1] <= scope.block.range[1]
  );
};

export const overlapsWith = (members, read) =>
  members.some(hasPrefix.bind(undefined, read.keys));

export const fix = (sourceCode, identifier, property, reads, fixer) => {
  const replacement = render(reads);
  const retained = reads.some(isWhole);
  const target = retained || property?.shorthand ? property : identifier;

  const text = retained
    ? `${sourceCode.getText(property)}, ${sourceCode.getText(property.key)}: ${replacement}`
    : property?.shorthand
      ? `${property.key.name}: ${replacement}`
      : replacement;

  const end = identifier.typeAnnotation?.range[0] ?? target.range[1];
  const range = [target.range[0], end];

  // An unparenthesized arrow parameter needs parentheses once it becomes a pattern.
  const bare =
    !property && sourceCode.getTokenBefore(identifier)?.value !== "(";

  return [
    fixer.replaceTextRange(range, bare ? `(${text})` : text),
    ...reads.filter(hasMembers).map(replaceRead.bind(undefined, fixer)),
  ];
};

export const checkProgram = (context, program) => {
  const file = context.filename.replaceAll(path.sep, "/");
  const service = /\/services\//.test(file);
  const flow = /\/state(?:\/index)?\.[^.]+$/.test(file);

  const named =
    service || /\/(?:handlers|state)(?:\/index)?\.[^.]+$/.test(file);

  const defaults = new Set(
    program.body.flatMap(
      readExports.bind(undefined, context.sourceCode, false),
    ),
  );

  const callables = program.body.flatMap(
    readExports.bind(undefined, context.sourceCode, named),
  );

  for (const callable of new Set(callables)) {
    // Service helpers take ordinary arguments; operations are curried or read the injection.
    if (
      service &&
      !defaults.has(callable) &&
      !isOperation(context.sourceCode, callable)
    )
      continue;
    check(context, flow, callable);
  }
};

export const isOperation = (sourceCode, callable) => {
  const parameter = callable.params[0];

  const pattern =
    parameter?.type === "AssignmentPattern" ? parameter.left : parameter;

  return (
    returns(sourceCode, callable.body) ||
    (pattern?.type === "ObjectPattern" &&
      pattern.properties.some(isInjection)) ||
    sourceCode.getDeclaredVariables(callable).some(readsInjection)
  );
};

export const isInjection = (property) =>
  property.type === "Property" &&
  ["clients", "services"].includes(property.key.name ?? property.key.value);

export const readsInjection = (variable) =>
  variable.defs.some(isParameter) && variable.references.some(reachesInjection);

export const isParameter = (definition) => definition.type === "Parameter";

export const reachesInjection = (reference) =>
  ["clients", "services"].includes(
    climb(reference.identifier).members[0]?.property.name,
  );

export const returns = (sourceCode, node) => {
  if (!node) return false;

  if (isFunction(node)) return true;

  if (node.type === "ReturnStatement") return isFunction(unwrap(node.argument));

  return (sourceCode.visitorKeys[node.type] ?? []).some(
    returnsChild.bind(undefined, sourceCode, node),
  );
};

export const returnsChild = (sourceCode, node, key) => {
  const child = node[key];

  return Array.isArray(child)
    ? child.some(returnsStatement.bind(undefined, sourceCode))
    : returnsStatement(sourceCode, child);
};

export const returnsStatement = (sourceCode, node) =>
  !isFunction(node) && returns(sourceCode, node);

export const create = (context) => ({
  "Program:exit": checkProgram.bind(undefined, context),
});

export default {
  create,
  meta: {
    fixable: "code",
    messages: {
      alias:
        "Destructure this binding in the layer signature, where its dependencies can be read.",
      assertion:
        "Keep type assertions and type arguments intact; destructure this input explicitly.",
      computed:
        "A computed input key cannot be declared in the layer signature. Read it in a helper.",
      destructure:
        "Destructure '{{ name }}' in the layer signature; framework values reach the last level read.",
      receiver:
        "This call may need its receiver. Review its implementation before destructuring it.",
      rest: "Name each layer input in the signature; a rest element hides its dependencies.",
      whole:
        "This input is also read whole. Name its reads explicitly or pass it to a helper.",
      write:
        "Destructuring this input would change a write. Keep the write in a helper.",
    },
    schema: [],
    type: "problem",
  },
};
