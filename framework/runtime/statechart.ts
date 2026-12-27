declare const __DBATC_TIAT_BRIDGE__: boolean;

/**
 * The state layer, a draft: a folder's `state.ts` holds its flow as
 * a statechart, which XState runs. The prototype shape is not yet confirmed by the owner:
 *
 * - `export default ({ async, props }) => ({ …states })`: the first key is where the flow starts,
 *   at every level.
 * - Operations are referenced, not named by strings: `invoke: { src: async.detail }`
 *   runs the operation with the invocation's input and XState's signal. Logic XState already makes,
 *   such as `fromCallback(…)`, is invoked as it is.
 * - Checks and changes are the file's exported functions, referenced where they apply. They receive
 *   XState's `context` and `event`, and the props; a change that returns an object updates the
 *   context with it.
 * - `export const context` gives what the flow remembers, from the props the component first
 *   rendered with (`input`).
 * - The props are the folder's prepared props: the props layer's output when the folder has one, as
 *   the handlers and the render receive them. The flow takes the props it started with, as
 *   XState takes an actor's `input`.
 * - `export const persist = true` saves the flow in the tab's `sessionStorage` on every change, with
 *   XState's own persistence (`getPersistedSnapshot`), and restores it when the component comes
 *   back. What the flow remembers must then be data only: XState saves it as JSON.
 *   Without the export, the flow starts anew on every mount. Persistence is required of the tab: a
 *   storage that refuses the read or the write shows the folder's error layer. An entry that
 *   is not a saved flow, or was saved by another version of the file, starts the flow anew.
 *
 * XState takes checks and logic as they are; the framework only hands them the props, turns a
 * change's returned object into an assignment, an operation into a promise, and puts each level's
 * first key first. An event, `always`, `onDone` and `onError` name one transition or a list of
 * them, of which XState takes the first whose check passes. In this draft a state has one
 * invocation, and a transition one change. Each state carries its own name as an XState tag, and the render receives
 * `state`: one boolean per state name, `snapshot.hasTag(name)`, the `context`, and `send`. XState's own hooks hold the actor (`useActorRef`) and follow it (`useSelector`); an event
 * that changes nothing keeps the snapshot, so it renders nothing.
 */

import type { QueryObserverOptions } from "@tanstack/query-core";
import { QueryObserver } from "@tanstack/query-core";
import { shallowEqual, useActorRef, useSelector } from "@xstate/react";
import { Predicate } from "effect";
import { useContext, useId, useState, useSyncExternalStore } from "react";
import { useErrorBoundary } from "react-error-boundary";
import { UNSAFE_DataRouterContext } from "react-router";
import type {
  ActorRefFrom,
  Snapshot as ActorSnapshot,
  AnyActorLogic,
  AnyActorRef,
  AnyInvokeConfig,
  AnyStateMachine,
  AnyStateNode,
  AnyStateNodeConfig,
  AnyTransitionConfig,
  CallbackActorRef,
  CallbackLogicFunction,
  InspectionEvent,
  StateValue,
} from "xstate";
import {
  createMachine,
  enqueueActions,
  fromCallback,
  fromPromise,
} from "xstate";

import { note, report as notify, partOf } from "./errors";
import { observe } from "./observe";
import { queries } from "./queries";
import { unwrapRouter } from "./route";
import { navigate, sanitize } from "./snapshot";
import type {
  Access,
  Action,
  Args,
  StatechartChange as Change,
  Chart,
  Check,
  Enqueued,
  Events,
  Fail,
  Flags,
  Given,
  Input,
  Invocation,
  StatechartLatest as Latest,
  NavigationGuardInput,
  StatechartOperation as Operation,
  QueryEvent,
  SnapshotRouter as Router,
  Snapshot,
  StateConfig,
  States,
  Transition,
  TransitionConfig,
} from "./types.ts";

export type {
  Action,
  Args,
  StatechartChange as Change,
  Chart,
  Check,
  Enqueued,
  Events,
  Fail,
  Flags,
  Given,
  Input,
  Invocation,
  StatechartOperation as Operation,
  QueryEvent,
  Snapshot,
  StateConfig,
  States,
  Transition,
  TransitionConfig,
} from "./types.ts";

export const update = (observer: QueryObserver, { options }: QueryEvent) => {
  if (options)
    observer.setOptions({ ...options, enabled: false, select: undefined });
};

/** XState starts and stops the query observer with its invocation, after React commits. */
export const watch = (
  options: QueryObserverOptions | undefined,
  { receive, sendBack }: Parameters<CallbackLogicFunction<QueryEvent>>[0],
) => {
  if (!options) return;

  const observer = new QueryObserver(queries, {
    ...options,
    enabled: false,
    select: undefined,
  });

  receive(update.bind(undefined, observer));
  const subscription = observe(observer).subscribe(sendBack);

  return subscription.unsubscribe.bind(subscription);
};

/** The compiler adds this invocation only for a folder with a read layer. */
export const follow = (options: QueryObserverOptions): AnyInvokeConfig => ({
  src: fromCallback(watch.bind(undefined, options)),
});

export const DEFAULT_ACL: Access["acl"] = { allowed: true };

export const EMPTY_FLAGS: Record<never, never> = {};

/** Reads the nearest access decision from props when present, defaulting to allowed. */
export const readAcl = <Props>(props: Props): Access["acl"] =>
  Predicate.isObject(props) &&
  Predicate.hasProperty(props, "acl") &&
  Predicate.isObject(props.acl) &&
  Predicate.hasProperty(props.acl, "allowed") &&
  Predicate.isBoolean(props.acl.allowed)
    ? { allowed: props.acl.allowed }
    : DEFAULT_ACL;

/** Reads live evaluated flags from the chart, defaulting to empty when none are declared. */
export function readFlags<Props, Evaluated>(
  latest: Latest<Props, Evaluated>,
): Evaluated;
export function readFlags<Props>(latest: Latest<Props>) {
  return latest.flags ?? EMPTY_FLAGS;
}

/** Builds the arguments handed to every check, change, and invocation input from live state. */
export const argsOf = <Context, Props, Evaluated>(
  latest: Latest<Props, Evaluated>,
  { context, event }: Given<Context>,
): Args<Context, Props, Evaluated> => ({
  acl: readAcl(latest.props),
  context,
  event,
  flags: readFlags(latest),
  props: latest.props,
});

/** Runs a check with the latest props, acl, and flags. */
export const check = <Context, Props, Evaluated>(
  guard: Check<Context, Props, Evaluated>,
  latest: Latest<Props, Evaluated>,
  given: Given<Context>,
) => guard(argsOf(latest, given));

/** Runs an invocation's input with the latest props, acl, and flags. */
export const pick = <Context, Props, Taken, Evaluated>(
  input: Input<Context, Props, Taken, Evaluated>,
  latest: Latest<Props, Evaluated>,
  given: Given<Context>,
) => input(argsOf(latest, given));

/** Runs a change with the latest props, acl, and flags; when it returns an object, the context takes it. */
export const change = <Context, Props, Evaluated>(
  action: Change<Context, Props, Evaluated>,
  latest: Latest<Props, Evaluated>,
  { context, enqueue, event }: Enqueued<Context>,
) => {
  const patch = action(argsOf(latest, { context, event }));

  if (patch) enqueue.assign(patch);
};

/** Runs an operation the way XState runs a promise: with the invocation's input and its signal. */
export const run = <Taken, Output>(
  operation: Operation<Taken, Output>,
  { input, signal }: { input: Taken; signal: AbortSignal },
) => operation(input, signal);

export const prepareAction = <Context, Props, Evaluated>(
  action: Change<Context, Props, Evaluated> | undefined,
  latest: Latest<Props, Evaluated>,
): Action | undefined =>
  action && enqueueActions(change.bind(undefined, action, latest));

/** A transition's config as XState takes it: its check and its change get the latest props. */
export const prepareConfig = <Context, Props, Evaluated>(
  latest: Latest<Props, Evaluated>,
  transition: TransitionConfig<Context, Props, Evaluated>,
): AnyTransitionConfig => ({
  ...transition,
  actions: prepareAction(transition.actions, latest),
  guard: transition.guard && check.bind(undefined, transition.guard, latest),
});

/** A transition as XState takes it: a target's name passes as it is; each config, alone or in a list, gets the latest props. */
export const prepareTransition = <Context, Props, Evaluated>(
  latest: Latest<Props, Evaluated>,
  transition: Transition<Context, Props, Evaluated>,
): AnyTransitionConfig | readonly AnyTransitionConfig[] | string => {
  if (Predicate.isString(transition)) return transition;

  if (isList(transition))
    return transition.map(prepareConfig.bind(undefined, latest));

  return prepareConfig(latest, transition);
};

/** Whether a transition is a list of configs. */
export const isList = <Context, Props, Evaluated>(
  transition: Transition<Context, Props, Evaluated>,
): transition is readonly TransitionConfig<Context, Props, Evaluated>[] =>
  Array.isArray(transition);

export const prepareOptional = <Context, Props, Evaluated>(
  transition: Transition<Context, Props, Evaluated> | undefined,
  latest: Latest<Props, Evaluated>,
) => transition && prepareTransition(latest, transition);

export const prepareSource = <Taken, Output>(
  source: AnyActorLogic | Operation<Taken, Output>,
) =>
  Predicate.isFunction(source)
    ? fromPromise(run.bind(undefined, source))
    : source;

export const prepareInvocation = <Context, Props, Taken, Output, Evaluated>(
  invocation: Invocation<Context, Props, Taken, Output, Evaluated> | undefined,
  latest: Latest<Props, Evaluated>,
) =>
  invocation &&
  ({
    ...invocation,
    input: invocation.input && pick.bind(undefined, invocation.input, latest),
    onDone: prepareOptional(invocation.onDone, latest),
    onError: prepareOptional(invocation.onError, latest),
    src: prepareSource(invocation.src),
  } satisfies AnyInvokeConfig);

export const prepareEvents = <Context, Props, Evaluated>(
  events: Events<Context, Props, Evaluated> | undefined,
  latest: Latest<Props, Evaluated>,
) => events && Object.entries(events).map(prepareEvent.bind(undefined, latest));

export const prepareEvent = <Context, Props, Evaluated>(
  latest: Latest<Props, Evaluated>,
  [event, transition]: [string, Transition<Context, Props, Evaluated>],
) => [event, prepareTransition(latest, transition)] as const;

export const prepareStates = <Context, Props, Evaluated>(
  states: States<Context, Props, Evaluated> | undefined,
  latest: Latest<Props, Evaluated>,
) => states && Object.entries(states).map(prepareChild.bind(undefined, latest));

/** A named state carries its name as an XState tag, so the render's flag for it is `snapshot.hasTag(name)`. */
export const prepareChild = <Context, Props, Evaluated>(
  latest: Latest<Props, Evaluated>,
  [name, state]: [string, StateConfig<Context, Props, Evaluated>],
): readonly [string, AnyStateNodeConfig] => [
  name,
  { ...prepareState(state, latest), tags: [name] },
];

/** The first key of a level is where it starts, unless the level says otherwise or runs in parallel. */
export const startOf = <Context, Props, Evaluated>(
  state: StateConfig<Context, Props, Evaluated>,
) =>
  state.initial ??
  (state.type === "parallel" ? undefined : Object.keys(state.states ?? {})[0]);

/** A state as XState takes it: its checks and changes get the latest props, its changes assign, its operations are promises, each level starts first-key-first. */
export const prepareState = <Context, Props, Evaluated>(
  state: StateConfig<Context, Props, Evaluated>,
  latest: Latest<Props, Evaluated>,
): AnyStateNodeConfig => {
  const events = prepareEvents(state.on, latest);
  const states = prepareStates(state.states, latest);

  return {
    ...state,
    always: prepareOptional(state.always, latest),
    entry: prepareAction(state.entry, latest),
    exit: prepareAction(state.exit, latest),
    initial: startOf(state),
    invoke: prepareInvocation(state.invoke, latest),
    on: events && Object.fromEntries(events),
    states: states && Object.fromEntries(states),
  };
};

/** The tags of a state and of every state below it. */
export const listTags = (node: AnyStateNode): readonly string[] => [
  ...node.tags,
  ...Object.values(node.states).flatMap(listTags),
];

/** The name of every state, each once: the flags the render reads. */
export const collectFlags = (root: AnyStateNode): Flags => [
  ...new Set(listTags(root)),
];

export const isAuthoredEvent = (name: string) => !name.startsWith("xstate.");

/** The authored event names a state and every state below it listen for. */
export const listEvents = (node: AnyStateNode): readonly string[] => [
  ...Object.keys(node.on).filter(isAuthoredEvent),
  ...Object.values(node.states).flatMap(listEvents),
];

/** Every authored event name handled by the chart, each once. */
export const collectEvents = (root: AnyStateNode): Flags => [
  ...new Set(listEvents(root)),
];

export const EMPTY_EVENTS: Readonly<Record<string, () => void>> = {};

export const bindEvent = (actor: AnyActorRef, type: string) =>
  [type, actor.send.bind(actor, { type })] as const;

/** Stable bound dispatchers for zero-payload chart events. */
export const bindEvents = (names: Flags, actor: AnyActorRef) =>
  names.length
    ? Object.fromEntries(names.map(bindEvent.bind(undefined, actor)))
    : EMPTY_EVENTS;

/** Where the tab keeps a flow: one entry per folder and version of its `state.ts`. */
export const keyOf = (id: string, version: string) =>
  `framework:state:${id}:${version}`;

/**
 * Saves a running flow only when XState's persisted JSON differs from the tab's storage; a failed
 * or stopped one is not saved. A refused storage access shows the folder's error layer.
 */
export const save = (
  key: string,
  machine: AnyStateMachine,
  fail: Fail,
  snapshot: Snapshot,
) => {
  if (snapshot.status !== "active") return;

  try {
    const saved = JSON.stringify(machine.getPersistedSnapshot(snapshot));

    if (sessionStorage.getItem(key) !== saved)
      sessionStorage.setItem(key, saved);
  } catch (error) {
    note(error, {
      folder: machine.id,
      source: "persist:save",
      surface: "chart",
    });
    fail(error);
  }
};

/** A flow XState saved, as the tab's storage gives it back: only a running flow is saved. */
export function isSaved(value: unknown): value is { status: "active" } {
  return Predicate.hasProperty(value, "status") && value.status === "active";
}

/** XState's snapshot of a saved flow, with what its JSON leaves out. */
export const revive = (saved: { status: "active" }) => ({
  ...saved,
  error: undefined,
  output: undefined,
});

/**
 * The flow the tab saved under that key, if any. A storage that refuses the read throws here, while
 * the component renders, so the folder's error layer shows.
 */
export const restore = (key: string, folder?: string) => {
  let entry: null | string;

  try {
    entry = sessionStorage.getItem(key);
  } catch (error) {
    note(error, { folder, source: "persist:restore", surface: "chart" });

    throw error;
  }

  if (entry === null) return undefined;

  try {
    const value: unknown = JSON.parse(entry);

    return isSaved(value) ? revive(value) : undefined;
  } catch (cause) {
    notify(cause, {
      folder,
      handled: true,
      inline: true,
      source: "persist:parse",
      surface: "chart",
    });

    return undefined;
  }
};

/** The machine of a `state.ts`, the flag each of its states gives the render, and how it is saved. */
export const build = <
  Context,
  Props,
  Services,
  View = Context,
  Evaluated = Record<never, never>,
>(
  {
    async: operations,
    context,
    description,
    eventNames,
    flags: evaluated,
    id,
    invoke,
    persist,
    services,
    snapshot,
    stateNames,
    states,
    version,
    view,
  }: Chart<Context, Props, Services, View, Evaluated>,
  props: Props,
) => {
  const latest: Latest<Props, Evaluated> = { flags: evaluated, props };

  const machine = createMachine({
    context,
    description,
    id,
    ...prepareState(
      { states: states({ async: operations, props, services }) },
      latest,
    ),
    invoke,
  });

  const key = keyOf(id, version);
  const initialSnapshot: ActorSnapshot<unknown> | undefined = snapshot
    ? machine.resolveState({
        ...snapshot,
        context: { ...context?.({ input: props }), ...snapshot.context },
      })
    : persist
      ? restore(key, id)
      : undefined;

  return {
    events: eventNames ?? collectEvents(machine.root),
    flags: stateNames ?? collectFlags(machine.root),
    key,
    latest,
    machine,
    persist,
    snapshot: initialSnapshot,
    view,
  };
};

/** A flag: whether the snapshot is in any state of that name, at whichever path, by XState's tags. */
export const flag = (snapshot: Pick<Snapshot, "hasTag">, name: string) =>
  [name, snapshot.hasTag(name)] as const;

/** What the render receives as `state`. */
export const present = <Context>(
  context: Context,
  actor: AnyActorRef,
  flags: Readonly<Record<string, boolean>>,
  events: Readonly<Record<string, () => void>> = bindEvents([], actor),
) => ({
  ...flags,
  context,
  events,
  // XState binds an actor's `send` to it.
  send: actor.send,
});

export const EMPTY_BOOLEAN_FLAGS: Readonly<Record<string, boolean>> = {};

export const selectFlags = (flags: Flags, snapshot: Snapshot) =>
  flags.length
    ? Object.fromEntries(flags.map(flag.bind(undefined, snapshot)))
    : EMPTY_BOOLEAN_FLAGS;

export const selectContext = <Context, View = Context>(
  view: Chart<Context, unknown, unknown, View>["view"],
  { context }: { context: Context },
) => (view ? view.select(context) : context);

export const ignore = () => undefined;

/** React commits the latest props, flags, and address to the running chart without replacing its actor. */
export const subscribe = <Props, Evaluated>(
  actor: {
    getSnapshot(): {
      children: Record<string, CallbackActorRef<QueryEvent> | undefined>;
    };
  },
  machine: AnyStateMachine,
  latest: Latest<Props, Evaluated>,
  props: Props,
  flags: Evaluated | undefined,
  options: QueryObserverOptions | undefined,
  _receive: () => void,
) => {
  latest.props = props;
  latest.flags = flags;
  const [invocation] = machine.root.invoke;

  if (invocation)
    actor.getSnapshot().children[invocation.id]?.send({
      options,
      type: "query",
    });

  return ignore;
};

export const prepareObserver = (
  built: Pick<ReturnType<typeof build>, "key" | "machine" | "persist">,
  fail: Fail,
) =>
  built.persist
    ? save.bind(undefined, built.key, built.machine, fail)
    : undefined;

/**
 * The flow of one component: its actor lives as long as the component, held by XState. The machine
 * is built once, with initial `input` from the first render, while checks, changes, and inputs
 * read the latest committed props, access decision, and flags without replacing the actor.
 */
export function useStatechart<
  Context,
  Props,
  Services,
  View = Context,
  Evaluated = Record<never, never>,
>(chart: Chart<Context, Props, Services, View, Evaluated>, props: Props) {
  const route = useContext(UNSAFE_DataRouterContext);
  const router = unwrapRouter(route?.router);
  const { showBoundary } = useErrorBoundary();
  const blockerKey = useId();

  const [built] = useState(
    (build<Context, Props, Services, View, Evaluated>).bind(
      undefined,
      chart,
      props,
    ),
  );

  // Saving runs outside rendering, so a refused write reaches the error layer through the library's
  // own `showBoundary`.
  const observer = prepareObserver(built, showBoundary);

  const actor = useActorRef(
    built.machine,
    {
      input: props,
      inspect: typeof __DBATC_TIAT_BRIDGE__ !== "undefined" && __DBATC_TIAT_BRIDGE__
        ? tiatInspect.bind(undefined, chart.id, router, built.events)
        : inspect.bind(undefined, chart.id, router),
      snapshot: built.snapshot,
    },
    observer,
  );

  const [subscribeBlocker] = useState(
    (prepareBlocker<Context, Props>).bind(
      undefined,
      router,
      blockerKey,
      actor,
      chart.guard,
      built.latest,
    ),
  );

  useSyncExternalStore(subscribeBlocker, ignore, ignore);

  const failure = actor.getSnapshot();

  if (failure.status === "error")
    note(failure.error, {
      folder: chart.id,
      snapshot: capture.bind(undefined, actor, router),
      source: describeChartSource(failure, { type: "init" }),
      surface: "chart",
    });

  useSyncExternalStore(
    subscribe.bind(
      undefined,
      actor,
      built.machine,
      built.latest,
      props,
      chart.flags,
      chart.query,
    ),
    ignore,
    ignore,
  );

  const context = useSelector(
    actor,
    (selectContext<Context, View>).bind(undefined, built.view),
    shallowEqual,
  );

  const flags = useSelector(
    actor,
    selectFlags.bind(undefined, built.flags),
    shallowEqual,
  );

  const [events] = useState(bindEvents.bind(undefined, built.events, actor));

  // A failure no transition handles reaches the folder's error layer: `useSelector` throws a failed
  // actor's error before it selects.
  return present(context, actor, flags, events);
}

export const prepareBlocker = <Context, Props>(
  router: Router | undefined,
  key: string,
  actor: ActorRefFrom<AnyStateMachine>,
  guard: Chart<Context, Props, unknown>["guard"],
  latest: { props: Props },
) =>
  router && guard
    ? (blockNavigation<Context, Props>).bind(
        undefined,
        router,
        key,
        actor,
        guard,
        latest,
      )
    : noBlocker;

export const noBlocker = () => ignore;

export const blockNavigation = <Context, Props>(
  router: Router,
  key: string,
  actor: ActorRefFrom<AnyStateMachine>,
  guard: (input: NavigationGuardInput<Context, Props>) => boolean,
  latest: { props: Props },
) => {
  const blocks = () =>
    guard({ props: latest.props, snapshot: actor.getSnapshot() });

  let confirming: Snapshot | undefined;

  const beforeUnload = (event: BeforeUnloadEvent) => {
    if (blocks()) event.preventDefault();
  };

  const onRoute: Parameters<Router["subscribe"]>[0] = ({ blockers }) => {
    if (blockers.get(key)?.state !== "blocked" || confirming) return;

    actor.send({ navigation: true, type: "close" });
    confirming = actor.getSnapshot();
  };

  const onSnapshot = (snapshot: Snapshot) => {
    if (!confirming || snapshot.matches(confirming.value)) return;

    confirming = undefined;
    const blocker = router.state.blockers.get(key);

    if (blocker?.state !== "blocked") return;

    if (blocks()) blocker.reset();
    else blocker.proceed();
  };

  router.getBlocker(key, blocks);

  const stop = router.subscribe(onRoute);
  const subscription = actor.subscribe(onSnapshot);

  window.addEventListener("beforeunload", beforeUnload);

  return () => {
    subscription.unsubscribe();
    stop();
    router.deleteBlocker(key);
    window.removeEventListener("beforeunload", beforeUnload);
  };
};

export const capture = (actor: AnyActorRef, router?: Router) =>
  sanitize(
    Object.assign(
      { chart: actor.getPersistedSnapshot() },
      router ? navigate(router) : {},
    ),
  );

export const isStateValue = (value: unknown): value is StateValue =>
  Predicate.isString(value) || Predicate.isObject(value);

export const formatStateEntry = ([key, child]: [
  string,
  StateValue | undefined,
]) => {
  const nested = child === undefined ? undefined : describeState(child);

  return nested ? `${key}.${nested}` : key;
};

export const describeState = (value: StateValue): string | undefined => {
  if (Predicate.isString(value)) return value;

  const entries = Object.entries(value);

  return entries.length ? entries.map(formatStateEntry).join("+") : undefined;
};

export const describeChartSource = (
  snapshot: ActorSnapshot<unknown>,
  event: { type: string },
) => {
  const state =
    Predicate.isObject(snapshot) &&
    Predicate.hasProperty(snapshot, "value") &&
    isStateValue(snapshot.value)
      ? describeState(snapshot.value)
      : undefined;

  return state ? `${state}:${event.type}` : event.type;
};

export const isActorError = (event: {
  type: string;
}): event is { error: unknown; type: string } =>
  event.type.startsWith("xstate.error.actor.") &&
  Predicate.hasProperty(event, "error");

export const report = (
  folder: string,
  actor: AnyActorRef,
  snapshot: ActorSnapshot<unknown>,
  event: { type: string },
  router?: Router,
) => {
  const source = describeChartSource(snapshot, event);

  if (snapshot.status === "error")
    notify(snapshot.error, {
      folder,
      handled: true,
      snapshot: capture.bind(undefined, actor, router),
      source,
      surface: "chart",
    });
  else if (isActorError(event))
    notify(event.error, {
      folder,
      handled: true,
      inline: true,
      snapshot: capture.bind(undefined, actor, router),
      source,
      surface: partOf(event.error) ?? "chart",
    });
};

export const inspect = (
  folder: string,
  router: Router | undefined,
  event: InspectionEvent,
) => {
  if (
    event.type === "@xstate.snapshot" &&
    canPersist(event.actorRef) &&
    event.actorRef.sessionId === event.rootId
  )
    report(folder, event.actorRef, event.snapshot, event.event, router);
};

export const canPersist = (
  actor: InspectionEvent["actorRef"],
): actor is AnyActorRef =>
  "getPersistedSnapshot" in actor &&
  typeof actor.getPersistedSnapshot === "function";

export type TiatTransition = Readonly<{ chartId: string; stateBefore?: string; stateAfter?: string; eventType: string }>;
const tiatListeners = typeof __DBATC_TIAT_BRIDGE__ !== "undefined" && __DBATC_TIAT_BRIDGE__ ? new Set<(transition: TiatTransition) => void>() : undefined;
const tiatStates = tiatListeners && new WeakMap<object, string>();
export const subscribeTiatTransitions = (listener: (transition: TiatTransition) => void) => {
  tiatListeners?.add(listener);
  return () => { tiatListeners?.delete(listener); };
};
export const tiatInspect = (folder: string, router: Router | undefined, names: Flags, event: InspectionEvent) => {
  inspect(folder, router, event);
  if (!tiatListeners?.size || event.type !== "@xstate.snapshot" || event.actorRef.sessionId !== event.rootId) return;
  const snapshot = event.snapshot;
  const after = Predicate.isObject(snapshot) && Predicate.hasProperty(snapshot, "value") && isStateValue(snapshot.value) ? describeState(snapshot.value) : undefined;
  const before = tiatStates?.get(event.actorRef);
  if (after) tiatStates?.set(event.actorRef, after);
  if (!names.includes(event.event.type)) return;
  const transition = Object.freeze({ chartId: folder, ...(before ? { stateBefore: before } : {}), ...(after ? { stateAfter: after } : {}), eventType: event.event.type });
  tiatListeners.forEach(listener => listener(transition));
};
