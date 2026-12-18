import { getInitialSnapshot, transition } from "xstate";
import type {
  AnyMachineSnapshot,
  AnyStateMachine,
  EventObject,
  StateValue,
} from "xstate";

/** One event taken from one state value to the next. */
export type ModelStep = {
  event: EventObject;
  from: StateValue;
  to: StateValue;
};

/** A deterministic route from the machine's initial state to `stateValue`, with the snapshot it ends in. */
export type ModelPath = {
  key: string;
  snapshot: AnyMachineSnapshot;
  stateValue: StateValue;
  steps: readonly ModelStep[];
};

/** An event with the payload its handlers read. */
export type ModelEvent = EventObject & Record<string, unknown>;

export type ModelEvents = Record<
  string,
  | ((snapshot: AnyMachineSnapshot) => readonly ModelEvent[])
  | readonly ModelEvent[]
>;

export type ModelPathsOptions = {
  /**
   * Events to try for an event type, replacing the bare `{ type }` the machine's own transitions imply.
   * An empty list removes the type from the model. Types the machine never names may be added here.
   */
  events?: ModelEvents;
  /** The machine's input, given to its initial snapshot. */
  input?: unknown;
  /** The longest path, in steps; deeper states are not explored. Defaults to unbounded. */
  maxDepth?: number;
  /** Names a snapshot's identity; snapshots with the same name are one state. Defaults to the state value. */
  serializeState?: (snapshot: AnyMachineSnapshot) => string;
  /**
   * `"shortest"` (default) yields the shortest path to every reachable state, plus one path for each
   * transition those paths do not already take. `"simple"` yields every path that never revisits a state.
   */
  strategy?: "shortest" | "simple";
};

export type ModelRunnerContext = {
  /** Compares what the app shows with the path's state (or `expected`); throws on a mismatch. */
  assertState: (
    actual: AnyMachineSnapshot | StateValue,
    expected?: StateValue,
  ) => void;
  path: ModelPath;
  /** Runs `perform` for each of the path's steps in order, awaiting each, and stops at the first throw. */
  step: (
    perform: (step: ModelStep, index: number) => Promise<void> | void,
  ) => Promise<void>;
};

export type ModelRunner = (context: ModelRunnerContext) => Promise<void> | void;

type Edge = { event: EventObject; snapshot: AnyMachineSnapshot };

export const IGNORED_EVENT = /^\*$|^xstate\.(?:init|stop)$/u;

export const serializeValue = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([left], [right]) =>
            left < right ? -1 : left > right ? 1 : 0,
          ),
        )
      : item,
  );

/** `"a"` and `{ a: {} }` are the same state value. */
export const normalizeValue = (value: StateValue): StateValue =>
  typeof value === "string"
    ? { [value]: {} }
    : Object.fromEntries(
        Object.entries(value).map(([key, child]) => [
          key,
          normalizeValue(child ?? {}),
        ]),
      );

export const sameValue = (left: StateValue, right: StateValue) =>
  serializeValue(normalizeValue(left)) ===
  serializeValue(normalizeValue(right));

export const collectEventTypes = (
  node: AnyStateMachine["root"],
  types: Set<string>,
) => {
  for (const type of Object.keys(node.on))
    if (!IGNORED_EVENT.test(type)) types.add(type);

  for (const child of Object.values(node.states))
    collectEventTypes(child, types);
};

export const eventTypesOf = (machine: AnyStateMachine) => {
  const types = new Set<string>();

  collectEventTypes(machine.root, types);

  return [...types].sort();
};

export const candidatesOf = (
  types: readonly string[],
  events: ModelEvents,
  snapshot: AnyMachineSnapshot,
): readonly EventObject[] => {
  const seen = new Set<string>();
  const named = new Set(types);
  const candidates: EventObject[] = [];

  for (const type of [...types, ...Object.keys(events)].sort()) {
    if (!named.has(type) && !Object.hasOwn(events, type)) continue;

    named.delete(type);

    const supplied = Object.hasOwn(events, type) ? events[type] : undefined;

    const list: readonly ModelEvent[] =
      typeof supplied === "function"
        ? supplied(snapshot)
        : (supplied ?? [{ type }]);

    for (const event of list) {
      const id = serializeValue(event);

      if (seen.has(id)) continue;

      seen.add(id);
      candidates.push(event);
    }
  }

  return candidates;
};

export const edgesOf = (
  machine: AnyStateMachine,
  types: readonly string[],
  events: ModelEvents,
  snapshot: AnyMachineSnapshot,
): readonly Edge[] => {
  const edges: Edge[] = [];

  for (const event of candidatesOf(types, events, snapshot)) {
    if (!snapshot.can(event)) continue;

    const [next] = transition(machine, snapshot, event);

    edges.push({ event, snapshot: next });
  }

  return edges;
};

const edgeId = (from: string, event: EventObject) =>
  `${from} --${serializeValue(event)}-->`;

export const shortestPaths = (
  machine: AnyStateMachine,
  initial: AnyMachineSnapshot,
  types: readonly string[],
  events: ModelEvents,
  name: (snapshot: AnyMachineSnapshot) => string,
  maxDepth: number,
): ModelPath[] => {
  const paths = new Map<string, ModelPath>();
  const order: string[] = [];
  const taken = new Set<string>();
  const extras: ModelPath[] = [];
  const startKey = name(initial);

  paths.set(startKey, {
    key: startKey,
    snapshot: initial,
    stateValue: initial.value,
    steps: [],
  });
  order.push(startKey);

  for (let index = 0; index < order.length; index += 1) {
    const fromKey = order[index] ?? startKey;
    const from = paths.get(fromKey);

    if (!from || from.steps.length >= maxDepth) continue;

    for (const { event, snapshot } of edgesOf(
      machine,
      types,
      events,
      from.snapshot,
    )) {
      const toKey = name(snapshot);
      const step = { event, from: from.stateValue, to: snapshot.value };
      const id = edgeId(fromKey, event);

      if (taken.has(id)) continue;

      taken.add(id);

      if (paths.has(toKey)) {
        extras.push({
          key: `${toKey} ${id.slice(0, -3)}`,
          snapshot,
          stateValue: snapshot.value,
          steps: [...from.steps, step],
        });
        continue;
      }

      paths.set(toKey, {
        key: toKey,
        snapshot,
        stateValue: snapshot.value,
        steps: [...from.steps, step],
      });
      order.push(toKey);
    }
  }

  return [...order.flatMap((key) => paths.get(key) ?? []), ...extras];
};

export const simplePaths = (
  machine: AnyStateMachine,
  initial: AnyMachineSnapshot,
  types: readonly string[],
  events: ModelEvents,
  name: (snapshot: AnyMachineSnapshot) => string,
  maxDepth: number,
): ModelPath[] => {
  const found: ModelPath[] = [];

  const visit = (
    snapshot: AnyMachineSnapshot,
    steps: readonly ModelStep[],
    visited: ReadonlySet<string>,
  ) => {
    const key = name(snapshot);

    found.push({
      key: steps.length
        ? `${key} ${serializeValue(steps.map(({ event }) => event))}`
        : key,
      snapshot,
      stateValue: snapshot.value,
      steps,
    });

    if (steps.length >= maxDepth) return;

    for (const edge of edgesOf(machine, types, events, snapshot)) {
      const toKey = name(edge.snapshot);

      if (visited.has(toKey)) continue;

      visit(
        edge.snapshot,
        [
          ...steps,
          { event: edge.event, from: snapshot.value, to: edge.snapshot.value },
        ],
        new Set([...visited, toKey]),
      );
    }
  };

  visit(initial, [], new Set([name(initial)]));

  return found;
};

/**
 * Every path through a statechart, found by running its pure `transition` function: no actor, no timers,
 * no DOM. Event types come from the machine's own transitions plus `options.events`; a candidate only
 * counts when the snapshot can take it, so guards decide which branches exist. The result is the same
 * on every run, ordered by discovery with event types in alphabetical order.
 */
export const modelPaths = (
  machine: AnyStateMachine,
  options: ModelPathsOptions = {},
): ModelPath[] => {
  const {
    events = {},
    input,
    maxDepth = Number.POSITIVE_INFINITY,
    serializeState = (snapshot: AnyMachineSnapshot) =>
      serializeValue(snapshot.value),
    strategy = "shortest",
  } = options;

  const initial = getInitialSnapshot(machine, input);
  const types = eventTypesOf(machine);
  const find = strategy === "simple" ? simplePaths : shortestPaths;

  return find(machine, initial, types, events, serializeState, maxDepth);
};

export const describePath = ({ key, steps }: ModelPath) =>
  `${key} (${steps.map(({ event }) => event.type).join(" → ") || "initial"})`;

/**
 * Runs `runner` for every path `modelPaths` finds, one after another, so the same statechart drives a
 * unit flow test or a browser suite. A failure names the path it came from and keeps the original as `cause`.
 */
export const runModelPaths = async (
  machine: AnyStateMachine,
  runner: ModelRunner,
  options: ModelPathsOptions = {},
): Promise<ModelPath[]> => {
  const paths = modelPaths(machine, options);

  for (const path of paths) {
    const assertState: ModelRunnerContext["assertState"] = (
      actual,
      expected = path.stateValue,
    ) => {
      const value =
        typeof actual === "object" && "value" in actual ? actual.value : actual;

      if (!sameValue(value, expected))
        throw new Error(
          `Expected state ${serializeValue(expected)} but found ${serializeValue(value)} at ${describePath(path)}`,
        );
    };

    const step: ModelRunnerContext["step"] = async (perform) => {
      for (const [index, taken] of path.steps.entries())
        await perform(taken, index);
    };

    try {
      await runner({ assertState, path, step });
    } catch (error) {
      throw new Error(`Model path failed: ${describePath(path)}`, {
        cause: error,
      });
    }
  }

  return paths;
};
