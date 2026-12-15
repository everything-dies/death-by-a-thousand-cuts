import { readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import ts from "typescript";
import { createActor, createMachine, enqueueActions } from "xstate";

import { programOf } from "../plugin/services.ts";
import folders from "../shared/folders.cjs";

import type {
  Action,
  Binding,
  Callable,
  Configuration,
  Finding,
  Inspection,
  Transition,
} from "./types.ts";

export type {
  Action,
  Binding,
  Callable,
  Configuration,
  Finding,
  Inspection,
  Transition,
} from "./types.ts";

const { layerOf, listComponentFolders } = folders;

export const isCallable = (node: ts.Node): node is Callable =>
  ts.isArrowFunction(node) ||
  ts.isFunctionDeclaration(node) ||
  ts.isFunctionExpression(node);

export const readName = (node: ts.Node) =>
  ts.isIdentifier(node) || ts.isStringLiteralLike(node) ? node.text : undefined;

export const findProperty = (node: ts.ObjectLiteralExpression, name: string) =>
  node.properties.find(matches.bind(undefined, name));

export const matches = (name: string, node: ts.ObjectLiteralElementLike) =>
  node.name && readName(node.name) === name;

export const readValue = (node: ts.ObjectLiteralElementLike | undefined) =>
  node && ts.isPropertyAssignment(node)
    ? node.initializer
    : node && ts.isShorthandPropertyAssignment(node)
      ? node.name
      : undefined;

export const resolve = (
  checker: ts.TypeChecker,
  node: ts.Node,
  seen: readonly ts.Node[] = [],
): ts.Node => {
  if (seen.includes(node)) return node;

  const visited = [...seen, node];

  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node)
  )
    return resolve(checker, node.expression, visited);

  if (ts.isIdentifier(node)) {
    const symbol = ts.isShorthandPropertyAssignment(node.parent)
      ? checker.getShorthandAssignmentValueSymbol(node.parent)
      : checker.getSymbolAtLocation(node);

    const declaration = symbol?.valueDeclaration;

    if (declaration && isCallable(declaration)) return declaration;

    if (
      declaration &&
      ts.isVariableDeclaration(declaration) &&
      declaration.initializer
    )
      return resolve(checker, declaration.initializer, visited);
  }

  if (
    ts.isPropertyAccessExpression(node) ||
    ts.isElementAccessExpression(node)
  ) {
    const object = resolve(checker, node.expression, visited);

    const name = ts.isPropertyAccessExpression(node)
      ? node.name.text
      : readName(node.argumentExpression);

    const value =
      ts.isObjectLiteralExpression(object) && name !== undefined
        ? readValue(findProperty(object, name))
        : undefined;

    if (value) return resolve(checker, value, visited);
  }

  return node;
};

export const locate = (
  checker: ts.TypeChecker,
  bindings: readonly Binding[],
  node: ts.Node,
  seen: readonly ts.Node[] = [],
): readonly string[] => {
  if (seen.includes(node)) return [];

  const visited = [...seen, node];
  const resolved = resolve(checker, node);

  if (resolved !== node) return locate(checker, bindings, resolved, visited);

  if (ts.isIdentifier(node)) {
    const symbol = ts.isShorthandPropertyAssignment(node.parent)
      ? checker.getShorthandAssignmentValueSymbol(node.parent)
      : checker.getSymbolAtLocation(node);

    const declaration = symbol?.valueDeclaration;

    if (declaration) return locate(checker, bindings, declaration, visited);
  }

  if (ts.isParameter(node))
    return bindings.find(hasParameter.bind(undefined, node))?.path ?? [];

  if (ts.isBindingElement(node)) {
    const parent = locate(checker, bindings, node.parent.parent, visited);
    const name = readName(node.propertyName ?? node.name);

    return parent.length ? [...parent, name ?? "*"] : [];
  }

  if (ts.isVariableDeclaration(node) && node.initializer)
    return locate(checker, bindings, node.initializer, visited);

  if (
    ts.isPropertyAccessExpression(node) ||
    ts.isElementAccessExpression(node)
  ) {
    const parent = locate(checker, bindings, node.expression, visited);

    const name = ts.isPropertyAccessExpression(node)
      ? node.name.text
      : readName(node.argumentExpression);

    return parent.length ? [...parent, name ?? "*"] : [];
  }

  return [];
};

export const hasParameter = (
  parameter: ts.ParameterDeclaration,
  binding: Binding,
) => binding.parameter === parameter;

export const isExternal = (origin: readonly string[]) =>
  origin[0] === "injection" ||
  (origin[0] === "flow" && origin[1] !== "context" && origin[1] !== "event");

export const collectExternal = (
  checker: ts.TypeChecker,
  bindings: readonly Binding[],
  node: ts.Node,
): boolean => {
  const origin = locate(checker, bindings, node);

  if (origin.length) return isExternal(origin);

  return Boolean(
    ts.forEachChild(node, collectExternal.bind(undefined, checker, bindings)),
  );
};

export const describe = (node: ts.Node, message: string): Finding => {
  const source = node.getSourceFile();
  const position = source.getLineAndCharacterOfPosition(node.getStart());

  return {
    column: position.character + 1,
    file: source.fileName,
    line: position.line + 1,
    message,
  };
};

export const bind = (
  checker: ts.TypeChecker,
  bindings: readonly Binding[],
  argumentsPassed: readonly ts.Expression[],
  parameter: ts.ParameterDeclaration,
  index: number,
): Binding => {
  const argument = argumentsPassed[index];
  const origin = argument ? locate(checker, bindings, argument) : [];

  return {
    parameter,
    path:
      origin.length ||
      !argument ||
      !collectExternal(checker, bindings, argument)
        ? origin
        : ["injection"],
  };
};

export const inspect = (
  checker: ts.TypeChecker,
  bindings: readonly Binding[],
  visited: readonly ts.Node[],
  findings: Finding[],
  node: ts.Node,
): undefined => {
  if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
    const callable = resolve(checker, node.expression);

    if (collectExternal(checker, bindings, node.expression))
      findings.push(
        describe(
          node,
          "Initial entry calls an injected value outside the flow. Move the call to an event or invocation.",
        ),
      );
    else if (
      isCallable(callable) &&
      callable.body &&
      !visited.includes(callable)
    )
      inspect(
        checker,
        [
          ...bindings,
          ...callable.parameters.map(
            bind.bind(undefined, checker, bindings, node.arguments ?? []),
          ),
        ],
        [...visited, callable],
        findings,
        callable.body,
      );
    else if (
      !isCallable(callable) &&
      node.arguments?.some(collectExternal.bind(undefined, checker, bindings))
    )
      // shortcut: unresolved helpers cannot prove injected arguments safe, use project analysis when entries need these calls.
      findings.push(
        describe(
          node,
          "Initial entry passes an injected value to an unresolved call. Keep the entry limited to context changes.",
        ),
      );
  }

  ts.forEachChild(
    node,
    inspect.bind(undefined, checker, bindings, visited, findings),
  );

  return undefined;
};

export const checkEntry = (
  checker: ts.TypeChecker,
  bindings: readonly Binding[],
  findings: Finding[],
  entry: ts.Node,
) => {
  const callable = resolve(checker, entry);

  if (!isCallable(callable) || !callable.body) {
    findings.push(
      describe(
        entry,
        "Cannot inspect the initial entry. Use a function declared in the state layer.",
      ),
    );

    return;
  }

  const parameter = callable.parameters[0];

  inspect(
    checker,
    parameter ? [...bindings, { parameter, path: ["flow"] }] : bindings,
    [callable],
    findings,
    callable.body,
  );
};

export const reject = (
  { findings }: Inspection,
  node: ts.Node,
  message: string,
) => findings.push(describe(node, message));

export const decide = (outcomes: boolean[]) => {
  const outcome = outcomes.shift();

  if (outcome === undefined)
    throw new Error("Cannot determine the eventless guard.", {
      cause: outcomes,
    });

  return outcome;
};

export const prepareAction = (
  { bindings, checker, findings }: Inspection,
  node: ts.Node,
): Action =>
  enqueueActions(checkEntry.bind(undefined, checker, bindings, findings, node));

export const prepareRejection = (
  inspection: Inspection,
  node: ts.Node,
  message: string,
): Action => enqueueActions(reject.bind(undefined, inspection, node, message));

export const prepareTransition = (
  inspection: Inspection,
  node: ts.Node,
): Transition => {
  const transition = resolve(inspection.checker, node);

  if (ts.isStringLiteralLike(transition)) return transition.text;

  if (
    !ts.isObjectLiteralExpression(transition) ||
    transition.properties.some(isDynamic)
  )
    return {
      actions: prepareRejection(
        inspection,
        node,
        "Cannot inspect the initial eventless transition. Use a literal transition configuration.",
      ),
    };

  const actions = readValue(findProperty(transition, "actions"));
  const guard = readValue(findProperty(transition, "guard"));
  const reenter = readValue(findProperty(transition, "reenter"));
  const target = readValue(findProperty(transition, "target"));
  const name = target && readName(resolve(inspection.checker, target));

  return {
    actions: [
      ...(actions ? [prepareAction(inspection, actions)] : []),
      ...(target && name === undefined
        ? [
            prepareRejection(
              inspection,
              target,
              "Cannot determine the initial eventless target. Use a literal state name.",
            ),
          ]
        : []),
    ],
    guard: guard ? decide.bind(undefined, inspection.outcomes) : undefined,
    reenter:
      reenter &&
      resolve(inspection.checker, reenter).kind === ts.SyntaxKind.TrueKeyword,
    target: name,
  };
};

export const prepareTransitions = (inspection: Inspection, node: ts.Node) => {
  const transitions = resolve(inspection.checker, node);

  return ts.isArrayLiteralExpression(transitions)
    ? transitions.elements.map(prepareTransition.bind(undefined, inspection))
    : prepareTransition(inspection, transitions);
};

export const prepareState = (
  inspection: Inspection,
  node: ts.Node,
  visited: readonly ts.Node[] = [],
): Configuration => {
  const state = resolve(inspection.checker, node);

  if (
    !ts.isObjectLiteralExpression(state) ||
    state.properties.some(isDynamic) ||
    visited.includes(state)
  )
    return {
      entry: prepareRejection(
        inspection,
        node,
        "Cannot inspect the initial state. Use a literal state configuration.",
      ),
    };

  const always = readValue(findProperty(state, "always"));
  const entry = readValue(findProperty(state, "entry"));
  const identifier = readValue(findProperty(state, "id"));
  const initial = readValue(findProperty(state, "initial"));
  const states = readValue(findProperty(state, "states"));
  const type = readValue(findProperty(state, "type"));
  const name = initial && readName(resolve(inspection.checker, initial));
  const kind = type && readName(resolve(inspection.checker, type));

  const children =
    states && prepareStates(inspection, states, [...visited, state]);

  const known = name !== undefined && children && Object.hasOwn(children, name);

  return {
    always: always ? prepareTransitions(inspection, always) : undefined,
    entry: [
      ...(entry ? [prepareAction(inspection, entry)] : []),
      ...(initial && kind !== "parallel" && !known
        ? [
            prepareRejection(
              inspection,
              initial,
              "Cannot determine the named initial state.",
            ),
          ]
        : []),
    ],
    id: identifier && readName(resolve(inspection.checker, identifier)),
    initial:
      kind === "parallel"
        ? undefined
        : known
          ? name
          : Object.keys(children ?? {})[0],
    states: children,
    type: kind === "parallel" || kind === "final" ? kind : undefined,
  };
};

export const prepareChild = (
  inspection: Inspection,
  visited: readonly ts.Node[],
  property: ts.ObjectLiteralElementLike,
) => {
  const value = readValue(property);

  return [
    (property.name && readName(property.name)) ?? "",
    value ? prepareState(inspection, value, visited) : {},
  ] as const;
};

export const prepareStates = (
  inspection: Inspection,
  node: ts.Node,
  visited: readonly ts.Node[] = [],
): NonNullable<Configuration["states"]> => {
  const states = resolve(inspection.checker, node);

  if (
    !ts.isObjectLiteralExpression(states) ||
    states.properties.some(isDynamic)
  )
    return {
      unresolved: {
        entry: prepareRejection(
          inspection,
          node,
          "Cannot determine the initial state. Use literal state keys without spreads.",
        ),
      },
    };

  return Object.fromEntries(
    states.properties.map(prepareChild.bind(undefined, inspection, visited)),
  );
};

export const checkStates = (
  checker: ts.TypeChecker,
  bindings: readonly Binding[],
  findings: Finding[],
  node: ts.Node,
  outcomes: readonly boolean[] = [],
) => {
  const remaining = [...outcomes];
  const inspection = { bindings, checker, findings, outcomes: remaining };

  try {
    const states = prepareStates(inspection, node);

    const machine = createMachine({
      initial: Object.keys(states)[0],
      // shortcut: fail closed after 1000 microsteps, raise the limit for longer initial sequences.
      options: { maxIterations: 1000 },
      states,
    });

    const snapshot = createActor(machine).getSnapshot();

    if (snapshot.status === "error") throw snapshot.error;
  } catch (error) {
    if (error instanceof Error && error.cause === remaining) {
      checkStates(checker, bindings, findings, node, [...outcomes, false]);
      checkStates(checker, bindings, findings, node, [...outcomes, true]);
    } else
      findings.push(
        describe(
          node,
          `Cannot inspect the initial eventless path: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
  }
};

export const isDynamic = (property: ts.ObjectLiteralElementLike) =>
  !property.name ||
  readName(property.name) === undefined ||
  !readValue(property);

export const checkReturn = (
  checker: ts.TypeChecker,
  bindings: readonly Binding[],
  findings: Finding[],
  node: ts.Node,
): undefined => {
  if (ts.isReturnStatement(node) && node.expression)
    checkStates(checker, bindings, findings, node.expression);
  else if (!isCallable(node))
    ts.forEachChild(
      node,
      checkReturn.bind(undefined, checker, bindings, findings),
    );

  return undefined;
};

export const check = (code: string, file: string): Finding[] => {
  const program = programOf(code, file);
  const source = program.getSourceFile(file);
  const exported = source?.statements.find(ts.isExportAssignment);

  if (!exported) return [];

  const checker = program.getTypeChecker();
  const callable = resolve(checker, exported.expression);
  const findings: Finding[] = [];

  if (!isCallable(callable) || !callable.body)
    return [
      describe(exported, "Cannot inspect the state layer's default export."),
    ];

  const parameter = callable.parameters[0];
  const bindings = parameter ? [{ parameter, path: ["injection"] }] : [];

  if (ts.isBlock(callable.body))
    checkReturn(checker, bindings, findings, callable.body);
  else checkStates(checker, bindings, findings, callable.body);

  return findings.filter(isFirst.bind(undefined, findings));
};

export const matchesFinding = (first: Finding, second: Finding) =>
  first.file === second.file &&
  first.line === second.line &&
  first.column === second.column &&
  first.message === second.message;

export const isFirst = (
  findings: readonly Finding[],
  finding: Finding,
  index: number,
) => findings.findIndex(matchesFinding.bind(undefined, finding)) === index;

export const checkFolder = (root: string, folder: string) => {
  const { callable, file } = layerOf(root, folder, "state");

  return callable && file ? check(readFileSync(file, "utf8"), file) : [];
};

export const scan = (root: string) =>
  listComponentFolders(root).flatMap(checkFolder.bind(undefined, root));

export const report = ({ column, file, line, message }: Finding) =>
  process.stderr.write(
    `${path.relative(process.cwd(), file)}:${line}:${column}: ${message}\n`,
  );

if (import.meta.main) {
  const { values } = parseArgs({
    options: { root: { default: "src", type: "string" } },
  });
  const findings = scan(path.resolve(values.root));
  findings.forEach(report);
  process.stdout.write(`Initial state entries: ${findings.length} findings.\n`);

  if (findings.length) process.exitCode = 1;
}
