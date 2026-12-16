/**
 * The types of what the framework injects. Authors never write them: the TypeScript plugin
 * (framework/typescript/) annotates each injected argument with one of these,
 * filling in the app's own clients and services.
 */

import type { MessageFormatElement } from "@formatjs/icu-messageformat-parser";
import type {
  ConfigureStoreOptions,
  Reducer,
  UnknownAction,
} from "@reduxjs/toolkit";
import type {
  QueryKey,
  QueryObserver,
  QueryObserverOptions,
  QueryState,
} from "@tanstack/query-core";
import type { Schema } from "effect";
import type {
  BaseSyntheticEvent,
  ChangeEvent,
  ComponentType,
  ContextType,
  ReactNode,
  Ref,
} from "react";
import type { ToastRegionProps } from "react-aria-components";
import type { FallbackProps, useErrorBoundary } from "react-error-boundary";
import type {
  FieldPath,
  FieldValues,
  SubmitErrorHandler,
  SubmitHandler,
  UseFormProps,
  UseFormRegisterReturn,
  UseFormReturn,
} from "react-hook-form";
import type { createIntl, MessageTag } from "react-intl";
import type { RouterProviderProps } from "react-router";
import type {
  AnyActorLogic,
  AnyInvokeConfig,
  AnyStateMachine,
  DoneActorEvent,
  enqueueActions,
  ErrorActorEvent,
  SnapshotFrom,
} from "xstate";

import type { RouteHooks } from "#framework/shared/route-hooks.ts";

import type { whenIdle } from "./activity";
import type { Clients as ReactClients } from "./clients";
import type { RAW_ROUTER } from "./constants";
import type { query as queryMessages } from "./i18n.ts";
import type { persist } from "./session.ts";

export type RoutePreloader = {
  restore?: () => Promise<void>;
  run?: () => Promise<void>;
};

export type {
  RouteHooks,
  Router,
  RouteValue,
} from "#framework/shared/route-hooks.ts";

/** What clients receive as `env`. */
export declare class Env {}

/** The selected entity: a tenant, a market, or a workspace. */
export declare class Entity {}

declare global {
  interface Window {
    __framework?: { idle?: typeof whenIdle };
  }
}

/**
 * What a service receives from its hook: the clients Root holds, and the other
 * services, through their hooks.
 */
export type Injection<Clients = object, Services = object> = {
  clients: Clients;
  services: Services;
};

/**
 * The locale on screen and what follows it: react-intl's `intl`, and the folder's messages when it
 * has an `i18n.ts`. A component that destructures any of them follows the locale.
 */
export type Language<I18nModule = undefined, Path extends string = string> = ([
  I18nModule,
] extends [undefined]
  ? unknown
  : { i18n: I18n<I18nModule, Path> }) & {
  /** react-intl's `intl` for that locale: `formatNumber`, `formatDate`, `formatList`, `formatRelativeTime`… */
  intl: Intl;
  /** The locale on screen, such as `pt-BR`. */
  locale: string;
};

/** The services async exports receive through their hooks. */
export type AsyncInjection<Clients = object, Services = object> = Access &
  Pick<Injection<Clients, Services>, "services">;

/** The decision of the nearest `acl.ts` above a folder, or `true` without one. */
export type Access = { acl: { allowed: boolean } };

/** What a folder's `acl.ts` receives: the snapshot `services.auth.permissions` answers. */
export type AclInjection<Services> = Services extends {
  auth: { permissions: (...parameters: never[]) => infer Snapshot };
}
  ? { acl: Awaited<Snapshot> }
  : never;

/** Named address inputs shared by reads and component layers. */
export type AddressProps<Parameters extends string = never> = Access & {
  params: Record<Parameters, string>;
  search: Record<string, string | undefined>;
};

export type ReadInjection<
  Clients = object,
  Services = object,
  Parameters extends string = never,
> = AddressProps<Parameters> &
  AsyncInjection<Clients, Services> & { signal: AbortSignal };

/** What a client's factory receives. */
/**
 * The environment's values, decoded from the mode's .env files: what an `environment` marker gives.
 * The framework's declaration (`.framework-types/framework.d.ts`) fills it in, as an app fills `Env`.
 */
export declare class Environment {}

/** What an earlier client's factory receives: the configuration's `env`. */
export type ClientInjection = { env: Env };

/**
 * What a client with markers destructures: `environment` and `session`, which the framework
 * replaces with reads. Its default export is then a hook, evaluated in the clients' provider.
 */
export type ClientMarkers = ClientInjection & {
  environment: Environment;
  session: Session;
};

export type Created<F> = F extends (injection: never) => infer Created
  ? Created
  : never;

/** Props variations, or resolved answers for each service operation, with typical required. */
export type Mocks<Module> = keyof Module extends never
  ? Record<string, Module> & { typical: Module }
  : Module extends Record<
        string,
        (...parameters: never[]) => (...parameters: never[]) => void
      >
    ? {
        [Name in keyof Module]: Created<Module[Name]> extends (
          ...parameters: never[]
        ) => infer Result
          ? Record<string, ReadValue<Result>> & { typical: ReadValue<Result> }
          : never;
      }
    : Record<string, Module> & { typical: Module };

/**
 * Shows a type's members in editors' hovers, instead of the name and arguments of the helper
 * that computed it. The `infer` step is what keeps the helper's name out of the hover.
 */
export type Shown<T> = T extends infer Members
  ? { [Name in keyof Members]: Members[Name] }
  : never;

/** Lint restricts service exports to operation factories. Keep this mapping lazy for services that read themselves. */
export type Named<Module> = {
  [Name in Exclude<keyof Module, "default">]: Extract<
    Created<Module[Name]>,
    (...parameters: never[]) => void
  >;
};

/**
 * A service folder as services see it: its default export's operation, callable, and its named
 * exports' operations as properties (`services.singleFile.fetchSomething`). Hovers show the
 * operations themselves.
 */
export type ServiceNode<Module> = Module extends {
  default: (
    injection: never,
  ) => infer Operation extends (...parameters: never[]) => void;
}
  ? [Exclude<keyof Module, "default">] extends [never]
    ? Operation
    : Operation & Shown<Named<Module>>
  : Shown<Named<Module>>;

/** A client as services see it: what its factory returns. */
export type Client<Module> = Module extends {
  default: (injection: never) => infer Created;
}
  ? Created
  : never;

/** `clients`, from `[name, module]` entries, one per client folder. Written by the TypeScript plugin. */
export type Clients<Entries extends [string, unknown]> = Shown<{
  [Name in Entries[0]]: Client<Extract<Entries, [Name, unknown]>[1]>;
}>;

export type Head<Path> = Path extends `${infer First}.${string}` ? First : Path;

export type Self<Entries, Key> = Entries extends [Key, infer Module]
  ? ServiceNode<Module>
  : never;

export type Below<Entries, Key extends string> = Entries extends [
  `${Key}.${infer Path}`,
  infer Module,
]
  ? [Path, Module]
  : never;

export type NodeOf<Entries, Key extends string> = [Self<Entries, Key>] extends [
  never,
]
  ? ServiceTree<Below<Entries, Key>>
  : [Below<Entries, Key>] extends [never]
    ? Self<Entries, Key>
    : Self<Entries, Key> & ServiceTree<Below<Entries, Key>>;

/**
 * `services`, from `[path, module]` entries, one per service folder (`["a.b.c.d.e", …]`).
 * Written by the TypeScript plugin. Built here, rather than written out, so that hovers show
 * the operations and not the plugin's text.
 */
export type ServiceTree<Entries extends [string, unknown]> = Shown<{
  [Key in Head<Entries[0]>]: NodeOf<Entries, Key>;
}>;

export type ReadValue<Value> =
  Awaited<Value> extends AsyncIterable<infer Item> ? Item : Awaited<Value>;

export type ReadResult<Module extends { default: unknown }> = Module extends {
  query: { select: (...args: never[]) => infer Selected };
}
  ? Selected
  : ReadValue<Created<Module["default"]>>;

/** A folder's own default read result, exposed directly as top-level `data`. */
export type OwnData<Module = undefined> = Module extends { default: unknown }
  ? { data: ReadResult<Module> }
  : unknown;

/** The default read's result and React Router's hook values. */
export type RouteProps<
  Module = undefined,
  Outlet = false,
  Parameters extends string = never,
> = AddressProps<Parameters> &
  (Module extends {
    default: unknown;
  }
    ? { routes: { data: ReadResult<Module> } }
    : unknown) &
  (Outlet extends true ? { routes: { outlet: ReactNode } } : unknown) & {
    routes: RouteHooks;
  };

// ---- The state layer, a draft ------------------------------------

/**
 * What state.ts receives: named async operations and the folder's prepared props.
 */
export type StateInjection<
  Clients = object,
  Services = object,
  Props = Passed,
  Operations = undefined,
> = Access &
  AsyncProps<Operations> &
  Pick<Injection<Clients, Services>, "services"> & {
    props: Props;
  };

/** What a state.ts's `context` receives: the props the component first rendered with. */
export type StateStart<Props = Passed> = { input: Props };

/** An event the flow receives: one the render sends, or XState's own when an invocation settles. */
export type StateEvent = {
  /** Why an invocation failed, on XState's `xstate.error.actor…` event. */
  readonly error?: unknown;
  /** The item an event names, such as the earthquake a person inspects. */
  readonly id?: string;
  /** What an invocation's operation answered, on XState's `xstate.done.actor…` event. */
  readonly output?: unknown;
  readonly type: string;
};

/** What the flow remembers: what its `context` export returns. */
export type StateContext<Module> = Module extends {
  context: (...args: never[]) => infer Context;
}
  ? Context
  : undefined;

/**
 * What a state.ts's checks, changes and inputs receive: XState's context and event, the nearest
 * access decision, declared flags, and the folder's prepared props. A check, change, entry, always
 * or invocation input receives the narrowed union of events that can trigger or enter it; elsewhere,
 * the loose event.
 */
export type StateArgs<
  Module,
  Props = Passed,
  Event = StateEvent,
  FlagMap = undefined,
> = ([FlagMap] extends [undefined] ? unknown : { flags: FlagMap }) &
  Access & {
    context: StateContext<Module>;
    event: Event;
    props: Props;
  };

/** The event XState sends when an invocation's operation answers. */
export type StateDone = DoneActorEvent;

/** The event XState sends when an invocation's operation fails. */
export type StateError = ErrorActorEvent;

/** The names of a chart's states, at every level. */
export type StateNames<States> = {
  [Name in keyof States & string]:
    | Name
    | (States[Name] extends { states: infer Children }
        ? StateNames<Children>
        : never);
}[keyof States & string];

/** The events a chart's transitions name, at every level: what its flow can be sent. */
export type EventNames<States> = {
  [Name in keyof States & string]:
    | (States[Name] extends { on: infer On } ? keyof On & string : never)
    | (States[Name] extends { states: infer Children }
        ? EventNames<Children>
        : never);
}[keyof States & string];

/**
 * An event of this name, with what the folder's `Events` type says it carries; a name `Events`
 * leaves out carries nothing.
 */
export type Received<Events, Name extends string> = Name extends string
  ? (Name extends keyof Events ? Readonly<Events[Name]> : unknown) & {
      readonly type: Name;
    }
  : never;

/**
 * An event the render or a handler sends: one its chart names, with what `Events` says it carries.
 */
export type SentEvent<
  Module extends { default: (...args: never[]) => object },
  Events = undefined,
> = Received<Events, EventNames<ReturnType<Module["default"]>>>;

/** Events whose payload carries no required keys, callable directly without `{ type }`. */
export type ZeroPayloadEventNames<
  Module extends { default: (...args: never[]) => object },
  Events = undefined,
> = {
  [Name in EventNames<ReturnType<Module["default"]>>]: Name extends keyof Events
    ? Record<never, never> extends Events[Name]
      ? Name
      : never
    : Name;
}[EventNames<ReturnType<Module["default"]>>];

/** Bound zero-argument dispatchers for every event that carries no required payload. */
export type BoundEvents<
  Module extends { default: (...args: never[]) => object },
  Events = undefined,
> = {
  readonly [Name in ZeroPayloadEventNames<Module, Events>]: () => void;
};

/** What the render receives as `state`: one boolean per state, the context, bound zero-payload `events`, and `send`. */
export type StateProps<
  Module extends { default: (...args: never[]) => object },
  Events = undefined,
> = {
  readonly [Name in StateNames<ReturnType<Module["default"]>>]: boolean;
} & {
  context: Module extends {
    view: { select: (...args: never[]) => infer Selected };
  }
    ? Selected
    : StateContext<Module>;
  events: BoundEvents<Module, Events>;
  send: (event: SentEvent<Module, Events>) => void;
};

// ---- What renders, placeholders and error files receive ---------------------------------------

/** What a parent passes, when the folder's `types.ts` does not state it (`export type Props`). */
export type Passed = { children?: ReactNode };

/** A component folder's layers, as the TypeScript plugin passes them to `RenderProps`. */
export type Layers = {
  /** What the events of the folder's flow carry: `state.ts`'s `Events` type, when it has one. */
  events?: unknown;
  handlers?: unknown;
  i18n?: unknown;
  outlet?: boolean;
  parameters?: string;
  passed?: unknown;
  path?: string;
  route?: unknown;
  state?: unknown;
};

/** Each named handler export reaches the render as the function it returns. */
export type HandlerProps<Module> = Shown<{
  [Name in Exclude<keyof Module, "default">]: Created<Module[Name]>;
}>;

export type PendingProps<Module> = {
  failed: { [Name in keyof HandlerProps<Module>]: Error | null };
  pending: { [Name in keyof HandlerProps<Module>]: boolean };
};

/** Only the named async exports reach state and handlers, as the operations their factories return. */
export type AsyncProps<Module> = [Module] extends [undefined]
  ? unknown
  : { async: HandlerProps<Omit<Module, "query" | "stream">> };

/** The session's state, shaped like `src/store/slices`: what a layer's `session` marker names. */
/**
 * The session's state, shaped like `src/store/slices`: what a `session` marker names. The framework's
 * declaration (`.framework-types/framework.d.ts`) fills it in.
 */
export declare class Session {}

/** The Redux state, keyed by each slice's folder path. */
export declare class FlatSession {}

/** The `state` a folder with a `state.ts` gives its handlers and its render. */
export type ChartedProps<Folder extends Layers = Layers> =
  Folder["state"] extends { default: (...args: never[]) => object }
    ? {
        state: StateProps<
          Folder["state"],
          "events" extends keyof Folder ? Folder["events"] : undefined
        >;
      }
    : unknown;

/**
 * What a render receives: the props (as `types.ts` states them with `export type Props`, when it
 * does), its `className` (the folder's path), and the nearest route's `routes.data`. Its
 * `session` is a marker: the paths it names become reads, and no object reaches it.
 */
export type RenderProps<Folder extends Layers = Layers> =
  ("handlers" extends keyof Folder
    ? PendingProps<Folder["handlers"]> & {
        handlers: HandlerProps<Folder["handlers"]>;
      }
    : unknown) &
    ("passed" extends keyof Folder ? Folder["passed"] : Passed) &
    ChartedProps<Folder> &
    Language<
      "i18n" extends keyof Folder ? Folder["i18n"] : undefined,
      Folder["path"] & string
    > &
    RouteProps<
      Folder["route"],
      Folder["outlet"],
      Extract<Folder["parameters"], string>
    > & {
      className: string;
      environment: Environment;
      session: Session;
    };

/**
 * What the props layer gives the rest of the folder: its output, `className` and the
 * folder's messages; without a props layer, the render's own values. The flow, the handlers and the
 * render all start from it.
 */
export type FolderProps<
  Preparing,
  Folder extends Layers = Layers,
> = PreparedProps<
  Preparing,
  undefined,
  RenderProps<Omit<Folder, "handlers" | "state">>
>;

/** What each named export of handlers.ts receives when an event calls it: the prepared props and the flow. */
export type HandlerArgs<
  Folder extends Layers = Layers,
  _Clients = object,
  _Services = object,
  Preparing = undefined,
  Operations = undefined,
> = Access &
  AsyncProps<Operations> &
  ChartedProps<Folder> &
  FolderProps<Preparing, Folder> &
  RouteProps<
    Folder["route"],
    Folder["outlet"],
    Extract<Folder["parameters"], string>
  >;

/**
 * What a render receives when its folder has a `props.ts`: its prepared values,
 * `className`, and the folder's messages.
 */
export type PreparedProps<
  Module,
  Handlers = undefined,
  DefaultProps = { className: string },
> = ([Handlers] extends [undefined]
  ? unknown
  : PendingProps<Handlers> & { handlers: HandlerProps<Handlers> }) &
  (Module extends { default: (...args: never[]) => infer Prepared }
    ? Pick<DefaultProps, ("i18n" | "intl" | "locale") & keyof DefaultProps> &
        Prepared & { className: string }
    : DefaultProps);

/** What a placeholder receives: the component's props and its `className`, and the folder's messages when it has an `i18n.ts`. */
/**
 * What a placeholder receives: the props its component's parent passed (`Caller`, the folder's
 * declared `Props`), its `className`, and the language: `intl` and `locale` always, `i18n` when the
 * folder has an `i18n.ts`.
 */
export type PlaceholderProps<
  I18nModule = undefined,
  Caller = unknown,
  Path extends string = string,
> = Access &
  Caller &
  Language<I18nModule, Path> &
  Passed & { className: string; Render: ComponentType };

/** What an error fallback receives: the component's props, its `className`, the error and a way to try again. */
export type ErrorProps<
  I18nModule = undefined,
  Caller = unknown,
  Path extends string = string,
> = Omit<PlaceholderProps<I18nModule, Caller, Path>, "Render"> & {
  /** What failed, as an `Error` even when something else was thrown. */
  error: Error;
  /** Which part failed, its read or a file it loads; absent for an error thrown while rendering. */
  part?: Part;
  /** Renders the component again; a failed `async.ts` default export runs again. */
  resetErrorBoundary: () => void;
};

/**
 * Records how a promise settles on the promise itself, the way React's `use` reads it.
 * React suspends on a promise it has not seen settle, even one that already has; once the
 * promise says it is fulfilled, a render reads its value at once. So a view or a skin that
 * started loading before its component first renders (a preload) costs that render nothing.
 */
export type Tracked<T> = Promise<T> & {
  reason?: unknown;
  status?: "fulfilled" | "pending" | "rejected";
  value?: T;
};

export type ServiceOperation = (...args: never[]) => void;

export type ServiceFactory = (injection: Injection) => ServiceOperation;

export interface ServiceBranch {
  [key: string]: ServiceBranch | undefined;
}

export type Message = MessageFormatElement[] | string;

/** What a component folder's generated module carries about its messages. */
export type LoadedMessages = {
  defaultLocale: string;
  fallback?: boolean;
  locale: string;
  messages: Record<string, MessageFormatElement[]>;
};

export type MessagesSpec = {
  cache?: { intl: Intl; value: Messages };
  i18n?: { default?: MessageSource };
  path: string;
  scope?: string;
  source?: { loaded: LoadedMessages; locale: string };
  translations?: Record<
    string,
    () => Promise<{ default: Record<string, Message> }>
  >;
};

export type Values = Parameters<Intl["formatMessage"]>[1];

export interface Messages {
  [key: string]: ((values: never) => ReactNode) | Messages | string;
}

/** The credential that the app's authenticated client uses. */

/** Flag values come from the application's provider configuration. */
export type FlagValue<Value> = Value extends boolean
  ? boolean
  : Value extends number
    ? number
    : Value extends string
      ? string
      : Value;

export type FlagValues<Configuration> = {
  [Name in keyof Configuration]: Configuration[Name] extends {
    variants: infer Variants;
  }
    ? FlagValue<Variants[keyof Variants]>
    : never;
};

export type Parent = {
  match: (action: unknown) => action is UnknownAction;
  reduce: (state: FlatSession, action: UnknownAction) => void;
};

export type Rules = { path: string; rules: string; skin?: string };

export type SkinModule = { default: () => string };

export type SkinLoader = () => Promise<SkinModule>;

export type SkinLoaders = Record<string, SkinLoader>;

export type SkinEntry =
  | { fallback: true; module?: never }
  | { fallback?: never; module: SkinModule };

export type RegisteredSkin = {
  loaders: SkinLoaders;
  path: string;
  scope: string;
};

export type RenderSkinModule = {
  default: ComponentType<Passed>;
};

export type RenderSkinLoader = () => Promise<RenderSkinModule>;

export type RenderSkinLoaders = Record<string, RenderSkinLoader>;

export type RenderSkinEntry =
  | { Component?: never; fallback: true }
  | { Component: ComponentType<Passed>; fallback?: never };

export type RegisteredRenderSkin = {
  loaders: RenderSkinLoaders;
  path: string;
};

export type RouteFailureProps = {
  error: unknown;
  resetErrorBoundary: () => Promise<void> | void;
};

export type RouteErrorProps = {
  fallback: ComponentType<FallbackProps>;
  folder: string;
  load: () => Promise<{ default: ComponentType<RouteFailureProps> }>;
};

export type LoadedRouteError = {
  Component: ComponentType<FallbackProps> | ComponentType<RouteFailureProps>;
  fallback: boolean;
};

export type MessageQuery = (locale: string) => ReturnType<typeof queryMessages>;

export type MessageFolderProps = {
  Component: ComponentType<Passed>;
  props: Passed;
  spec: MessagesSpec;
};

export type Shortcut = (
  | { focus: string; run?: never }
  | { focus?: never; run: (event: KeyboardEvent) => void }
) & { label: string; when?: boolean };

export type Shortcuts = Record<string, Shortcut>;

export type ShortcutProps = {
  handlers: Record<string, (event: never) => void>;
  path: string;
  shortcuts: Shortcuts;
};

export type Origin = { exclusive: null | string; scopes: readonly string[] };

export type Command = {
  available: boolean;
  id: string;
  keys: string;
  label: string;
};

export type CommandViewProps = {
  commands: Command[];
  onClose: () => void;
  onSelect: (id: number | string) => void;
  searchable: boolean;
  title: string;
};

export type CommandCache = {
  commands: Command[];
};

export type CommandProps = {
  className: string;
  getContainer?: () => HTMLElement | null;
  hotkey?: "?" | "Mod+K";
  label: string;
  searchable?: boolean;
  view: ComponentType<CommandViewProps>;
};

/** What a check or an input receives from XState. */
export type Given<Context> = {
  readonly context: Context;
  readonly event: StateEvent;
};

/** What a check, a change or an input receives: XState's context and event, live access and flags, and the latest props. */
export type Args<Context, Props, Evaluated = Record<never, never>> = Access &
  Given<Context> & {
    readonly flags: Evaluated;
    readonly props: Props;
  };

/** Live holder of the component's latest prepared props and evaluated flags for a running chart. */
export type StatechartLatest<Props, Evaluated = Record<never, never>> = {
  flags?: Evaluated;
  props: Props;
};

export type Check<Context, Props, Evaluated = Record<never, never>> = {
  check(args: Args<Context, Props, Evaluated>): boolean;
}["check"];

/** A change returns what the context takes, or nothing. */
export type StatechartChange<
  Context,
  Props,
  Evaluated = Record<never, never>,
> = {
  change(args: Args<Context, Props, Evaluated>): Partial<Context> | undefined;
}["change"];

export type Input<Context, Props, Taken, Evaluated = Record<never, never>> = {
  pick(args: Args<Context, Props, Evaluated>): Taken;
}["pick"];

export type StatechartOperation<Taken, Output> = {
  run(input: Taken, signal: AbortSignal): Promise<Output>;
}["run"];

export type TransitionConfig<
  Context,
  Props,
  Evaluated = Record<never, never>,
> = {
  readonly actions?: StatechartChange<Context, Props, Evaluated>;
  readonly description?: string;
  readonly guard?: Check<Context, Props, Evaluated>;
  readonly reenter?: boolean;
  readonly target?: string;
};

export type Invocation<
  Context,
  Props,
  Taken,
  Output,
  Evaluated = Record<never, never>,
> = {
  readonly id?: string;
  readonly input?: Input<Context, Props, Taken, Evaluated>;
  readonly onDone?: Transition<Context, Props, Evaluated>;
  readonly onError?: Transition<Context, Props, Evaluated>;
  readonly src: AnyActorLogic | StatechartOperation<Taken, Output>;
};

export type StateConfig<Context, Props, Evaluated = Record<never, never>> = {
  readonly always?: Transition<Context, Props, Evaluated>;
  readonly description?: string;
  readonly entry?: StatechartChange<Context, Props, Evaluated>;
  readonly exit?: StatechartChange<Context, Props, Evaluated>;
  readonly initial?: string;
  readonly invoke?: Invocation<Context, Props, unknown, unknown, Evaluated>;
  readonly on?: Events<Context, Props, Evaluated>;
  readonly states?: States<Context, Props, Evaluated>;
  readonly type?: "final" | "parallel";
};

/**
 * Where a transition goes, as XState takes it: the target's name alone, the transition's config, or
 * a list of configs, of which XState takes the first whose check passes.
 */
export type Transition<Context, Props, Evaluated = Record<never, never>> =
  | readonly TransitionConfig<Context, Props, Evaluated>[]
  | string
  | TransitionConfig<Context, Props, Evaluated>;

export type Events<Context, Props, Evaluated = Record<never, never>> = {
  readonly [event: string]: Transition<Context, Props, Evaluated>;
};

export type States<Context, Props, Evaluated = Record<never, never>> = {
  readonly [name: string]: StateConfig<Context, Props, Evaluated>;
};

export type NavigationGuardInput<Context, Props> = {
  props: Props;
  snapshot: Pick<Snapshot, "hasTag" | "matches"> & { context: Context };
};

/** What the enhanced `state.ts` hands the hook. */
export type Chart<
  Context,
  Props,
  Services,
  View = Context,
  Evaluated = Record<never, never>,
> = {
  async?: object;
  context?: { start(args: { input: Props }): Context }["start"];
  description?: string;
  eventNames?: Flags;
  flags?: Evaluated;
  guard?: (
    input: NavigationGuardInput<NoInfer<Context>, NoInfer<Props>>,
  ) => boolean;
  id: string;
  invoke?: AnyInvokeConfig;
  /** Whether the flow is saved for the tab and restored when the component comes back. */
  persist?: boolean;
  query?: QueryObserverOptions;
  services: Services;
  snapshot?: Parameters<AnyStateMachine["resolveState"]>[0];
  stateNames?: Flags;
  states: {
    describe(injection: {
      async?: object;
      props: Props;
      services: Services;
    }): States<Context, Props, Evaluated>;
  }["describe"];
  /** A hash of the `state.ts` the flow came from: a flow saved by an older file is not restored. */
  version: string;
  view?: { select: (context: NoInfer<Context>) => View };
};

export type Enqueued<Context> = Given<Context> & {
  readonly enqueue: { assign(patch: Partial<Context>): void };
};

/** A change, as XState runs it. */
export type Action = ReturnType<typeof enqueueActions>;

export type Snapshot = SnapshotFrom<AnyStateMachine>;

/** The name of every state, each once: the tags the machine's states carry. */
export type Flags = readonly string[];

/** How a failure outside rendering reaches the nearest error boundary: React Error Boundary's `showBoundary`. */
export type Fail = ReturnType<typeof useErrorBoundary>["showBoundary"];

export type QueryEvent = {
  options: QueryObserverOptions | undefined;
  type: "query";
};

export type Defaults = Parameters<
  NonNullable<
    ConfigureStoreOptions<ReturnType<ReturnType<typeof persist>>>["middleware"]
  >
>[0];

export type Slice = { reducer: Reducer<unknown>; reducerPath: string };

export type WriteOperation = (...parameters: never[]) => QueryState["data"];

/**
 * A read that a write makes stale. With `update`, the write also shows its change in the read's
 * cached answers at once. With `reset`, the write drops the read's cached answers instead of
 * marking them stale (TanStack Query's `resetQueries`): an answer that belongs to the previous
 * identity, such as its grants, never renders again. With `invalidate: false`, settlement skips
 * invalidation. An explicit `reset` still drops the cached answers.
 */
export type Read<Parameters extends unknown[]> = {
  invalidate?: boolean;
  operation: WriteOperation;
  reset?: boolean;
  update?(
    value: QueryState["data"],
    ...parameters: Parameters
  ): QueryState["data"];
};

export type Location = readonly [WriteOperation, readonly string[], QueryKey?];

export type WriteChange = readonly [QueryKey, unknown];

/** A cached answer as it was before a write's update, and when the write's own update stored its change. */
export type Kept = {
  answer: unknown;
  queryKey: QueryKey;
  updatedAt?: number;
};

export type ServiceOperationResult<Factory> =
  Created<Factory> extends (...parameters: never[]) => infer Result
    ? ReadValue<Result>
    : never;

export type ServiceOperationParameters<Factory> =
  Created<Factory> extends (...parameters: infer Parameters) => void
    ? Parameters
    : never;

export type WriteReadEntry<WriteFactory, ReadFactory> = {
  invalidate?: boolean;
  operation: ReadFactory;
  reset?: boolean;
  update?: (
    value: ServiceOperationResult<ReadFactory>,
    ...parameters: ServiceOperationParameters<WriteFactory>
  ) => ServiceOperationResult<ReadFactory>;
};

export type WriteEntry<WriteFactory> = {
  operation: WriteFactory;
  reads: readonly {
    invalidate?: boolean;
    operation: (injection: never) => (...parameters: never[]) => void;
    reset?: boolean;
    update?: (...parameters: never[]) => void;
  }[];
};

export type FormOptions<Input extends FieldValues, Output = Input> = Omit<
  UseFormProps<Input, unknown, Output>,
  "defaultValues" | "resolver" | "shouldUnregister"
>;

export type Control<Input extends FieldValues, Output = Input> = Omit<
  UseFormReturn<Input, unknown, Output>,
  "formState"
>;

export type NativeChange = ChangeEvent<
  HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
>;

export type FieldMessages<Issues extends string = string> = {
  [issue: string]: ReactNode;
  default: ReactNode;
} & { [Key in Issues]?: ReactNode };

export type FieldErrorChildren<
  Issues extends string,
  Messages,
> = Messages extends { default: ReactNode }
  ? [Issues] extends [never]
    ? FieldMessages
    : [Exclude<keyof Messages, "default" | Issues>] extends [never]
      ? FieldMessages<Issues>
      : {
          [Key in keyof Messages]: Key extends "default" | Issues
            ? ReactNode
            : never;
        }
  : FieldMessages<Issues> | ReactNode;

export type Field<
  Input extends FieldValues,
  Name extends FieldPath<Input> = FieldPath<Input>,
  Output = Input,
  Issues extends string = string,
> = {
  change: (
    event: NativeChange,
  ) => ReturnType<UseFormRegisterReturn["onChange"]>;
  form: Control<Input, Output>;
  id: string;
  readonly issues?: Issues;
  name: Name;
  read: () => string | undefined;
  subscribe: (callback: () => void) => () => void;
};

export type Fields<
  Input extends FieldValues,
  Output = Input,
  Names extends FieldPath<Input> = FieldPath<Input>,
  Issues extends string = string,
> = {
  [Name in Names]: Field<Input, Name, Output, Issues>;
};

export type FormTriggerEvent =
  | BaseSyntheticEvent
  | Event
  | { readonly type: string };

export type FormSubmit<Input extends FieldValues, Output = Input> = (
  onValid: SubmitHandler<Output>,
  onInvalid?: SubmitErrorHandler<Input>,
) => (event?: FormTriggerEvent) => Promise<void>;

export type Form<
  Input extends FieldValues,
  Output = Input,
  Names extends FieldPath<Input> = FieldPath<Input>,
  Issues extends string = string,
> = {
  control: Control<Input, Output>;
  fields: Fields<Input, Output, Names, Issues>;
  submit: FormSubmit<Input, Output>;
};

export type FormFromSchema<
  Validation extends Schema.Top,
  Defaults,
  Issues extends string = string,
> = Validation["Encoded"] extends FieldValues
  ? Form<
      Validation["Encoded"],
      Validation["Type"],
      Extract<
        FieldPath<InitialValues<Defaults>>,
        FieldPath<Validation["Encoded"]>
      >,
      Issues
    >
  : never;

export type NativeField = Pick<
  Field<FieldValues>,
  "change" | "id" | "read" | "subscribe"
> & {
  form: { register: (name: never) => UseFormRegisterReturn };
  name: string;
};

export type InitialValues<Defaults> = Defaults extends (
  ...arguments_: never[]
) => infer Values
  ? Values extends FieldValues
    ? Values
    : never
  : Defaults extends FieldValues
    ? Defaults
    : never;

export type Observed = Pick<QueryObserver, "getCurrentResult" | "subscribe">;

/** Router owns these dependencies for one navigation. */
export type Dependencies = ContextType<typeof ReactClients>;

/** The catalog accepts formatter leaves with different argument shapes. */
export type MessageFormatter = (values: never, intl: Intl) => ReactNode;

export interface MessageSource {
  [key: string]: Message | MessageFormatter | MessageSource;
}

/** React-intl's registry supplies values; tags receive React's rich text renderer. */
export type I18nMessage<Id extends string> =
  Id extends keyof FormatjsIntl.MessageArguments
    ? keyof FormatjsIntl.MessageArguments[Id] extends never
      ? string
      : (values: {
          [
            Key in keyof FormatjsIntl.MessageArguments[Id]
          ]: FormatjsIntl.MessageArguments[Id][Key] extends infer Value
            ? Value extends MessageTag
              ? (chunks: ReactNode[]) => ReactNode
              : Value
            : never;
        }) => Extract<
          FormatjsIntl.MessageArguments[Id][keyof FormatjsIntl.MessageArguments[Id]],
          MessageTag
        > extends never
          ? string
          : ReactNode
    : string;

/** A function leaf as the component gets it: called with its values, the locale's `intl` given by the framework. */
export type FunctionLeaf<F> = F extends (
  values: infer Given,
  intl: Intl,
) => infer Result
  ? unknown extends Given
    ? () => Result
    : (values: Given) => Result
  : never;

export type MessagesOf<Tree, Path extends string> = {
  -readonly [Key in keyof Tree]: Tree[Key] extends string
    ? I18nMessage<`${Path}/${Key & string}`>
    : Tree[Key] extends MessageFormatter
      ? FunctionLeaf<Tree[Key]>
      : MessagesOf<Tree[Key], `${Path}/${Key & string}`>;
};

/** A component's message tree, with leaves typed by react-intl's message registry. */
export type I18n<Module, Path extends string = string> = Module extends {
  default: infer Tree;
}
  ? MessagesOf<Tree, Path>
  : never;

/** The `intl` a component gets, for the locale on screen. */
export type Intl = ReturnType<typeof createIntl>;

export type Stream<Value> = {
  reducer?: (previous: null | Value, current: Value) => Value;
};

/** The folder read or write that failed. */
export type Part = "read" | "write";

export type Surface =
  | "chart"
  | "handler"
  | "promise"
  | "render"
  | "resource"
  | "route"
  | Part;

export type ErrorMeta = {
  folder?: string;
  origin?: Details;
  source?: string;
};

export type ErrorSummary = {
  cause?: ErrorSummary | string;
  code?: number | string;
  message: string;
  method?: string;
  name: string;
  path?: string;
  stack?: string;
  status?: number;
};

export type FailureDetail = {
  componentStack?: null | string;
  data?: unknown;
  error: Error;
  folder?: string;
  handled: boolean;
  inline?: boolean;
  location?: string;
  preventToast: () => void;
  snapshot: () => Promise<Schema.JsonObject> | Schema.JsonObject;
  source?: string;
  status?: number;
  statusText?: string;
  surface: Surface;
};

export type FailureHandler = (failure: FailureDetail) => Promise<void> | void;

export type FailureInjection<Services = object> = {
  services: Services;
};

export type SnapshotEnricher = (detail: FailureDetail) => void;

export type FailureRegistration = {
  folder: string;
  handler: FailureHandler;
  raw?: (event: Failure) => void;
};

export type ActivityKind =
  | "fault"
  | "navigation"
  | "read"
  | "refresh"
  | "request"
  | "retry"
  | "stale"
  | "write";

export type ActivityStatus =
  | "aborted"
  | "failed"
  | "pending"
  | "retrying"
  | "settled"
  | "stale";

export type ActivityEvent = {
  readonly at: number;
  readonly attempt?: number;
  readonly durationMs?: number;
  readonly error?: unknown;
  readonly folder?: string;
  readonly id: string;
  readonly kind: ActivityKind;
  readonly live: boolean;
  readonly method?: string;
  readonly path?: string;
  readonly service?: string;
  readonly status: ActivityStatus;
  readonly statusCode?: number;
  readonly text: string;
};

export type ActivityInput = {
  readonly at?: number;
  readonly attempt?: number;
  readonly durationMs?: number;
  readonly error?: unknown;
  readonly folder?: string;
  readonly id?: string;
  readonly kind: ActivityKind;
  readonly live?: boolean;
  readonly method?: string;
  readonly path?: string;
  readonly service?: string;
  readonly status: ActivityStatus;
  readonly statusCode?: number;
  readonly text: string;
};

export type OneOrMany<Value> = readonly Value[] | Value;

export type ActivityMatcher = {
  readonly folder?: OneOrMany<string>;
  readonly kind?: OneOrMany<ActivityKind>;
  readonly live?: boolean;
  readonly path?: OneOrMany<string>;
  readonly service?: OneOrMany<string>;
  readonly status?: OneOrMany<ActivityStatus>;
};

export type ActivityPredicate = (event: ActivityEvent) => boolean;

export type ActivityFilter = ActivityMatcher | ActivityPredicate;

export type ActivityHandler = (event: ActivityEvent) => void;

export type ActivityInjection<Services = object> = {
  services: Services;
};

export type ActivityRegistration = {
  filter?: ActivityFilter;
  folder: string;
  handler: ActivityHandler;
};

export type ActivitySnapshot = {
  readonly busy: boolean;
  readonly count: number;
};

export type ActivityViewProps = {
  readonly children: (state: ActivitySnapshot) => ReactNode;
  readonly delay?: number;
  readonly only?: "busy" | "count";
  readonly where?: ActivityFilter;
};

export type ActivityBusState = {
  detachCache?: () => void;
  queued: boolean;
  sequence: number;
};

export type ActivityHolder = {
  current: ActivitySnapshot;
  timer?: ReturnType<typeof setTimeout>;
};

export type PopoverCloseToken = {
  cancelled: boolean;
};

export type PopoverLifecycleState = {
  cancel?: () => void;
};

export type Failure = CustomEvent<FailureDetail>;

export interface Failures {
  addEventListener(
    type: "failure",
    listener: (event: Failure) => void,
    options?: AddEventListenerOptions | boolean,
  ): void;
  removeEventListener(
    type: "failure",
    listener: (event: Failure) => void,
    options?: boolean | EventListenerOptions,
  ): void;
}

export type Observers = { failures: Failures };

export type Info = {
  componentStack?: null | string;
  errorBoundary?: { props: unknown };
};

export type Details = {
  folder?: string;
  snapshot?: Failure["detail"]["snapshot"];
  source?: string;
  surface?: "chart" | "resource";
};

export type { MemoryRouterOpts, RouteObject, RouterProviderProps } from "react-router";

export type SnapshotRouter = RouterProviderProps["router"];

export type RouterState = SnapshotRouter["state"];

export type RouterSubscriber = Parameters<SnapshotRouter["subscribe"]>[0];

export type RouterSubscribeOptions = Parameters<RouterSubscriber>[1];

export type GatedState = { delivered: RouterState };

export type GatedRouter = SnapshotRouter & {
  readonly [RAW_ROUTER]?: SnapshotRouter;
};

export type ToastItem = Parameters<
  Exclude<ToastRegionProps<Error>["children"], ReactNode>
>[0];

export type ToastOutletProps = {
  className: string;
  getContainer: () => HTMLElement | null;
  notification: ComponentType<ToastItem>;
  title: string;
};

export type SlicePath = Extract<keyof FlatSession, string>;

export type SliceAt<
  Tree,
  Path extends string,
> = Path extends `${infer Head}/${infer Rest}`
  ? Head extends keyof Tree
    ? SliceAt<Tree[Head], Rest>
    : never
  : Path extends keyof Tree
    ? Tree[Path]
    : never;

export type SliceActions<Path extends SlicePath> = {
  [
    Key in keyof SliceAt<Session, Path> as SliceAt<Session, Path>[Key] extends (
      payload: never,
    ) => { payload: unknown; type: string }
      ? Key
      : never
  ]: SliceAt<Session, Path>[Key] extends (payload: infer Payload) => void
    ? Payload
    : never;
};

export type DeepPartial<Value> = Value extends (...args: infer Arguments) => {
  payload: unknown;
  type: string;
}
  ? (...args: Arguments) => void
  : Value extends (...args: never[]) => void
    ? Value
    : Value extends readonly unknown[]
      ? Value
      : Value extends object
        ? { [Key in keyof Value]?: DeepPartial<Value[Key]> }
        : Value;

export type RenderFolderOptions = {
  clients?: Dependencies;
  interim?: boolean;
  route?: string;
};

export type DeferredLoader<Props extends object = Record<never, never>> =
  () => Promise<{ default: ComponentType<Props> }>;

export type DeferredComponent<Props extends object = Record<never, never>> =
  ComponentType<Props> & {
    preload: () => Promise<ComponentType<Props>>;
  };

export type DeferredEntry<Props extends object = Record<never, never>> = {
  has: () => boolean;
  preload: () => Promise<ComponentType<Props>>;
  read: () => ComponentType<Props> | null;
  subscribe: (listener: () => void) => () => void;
};

export type DeferredPendingState = {
  cancelFrame: () => void;
  detach: () => void;
  stopReads: () => void;
};

export type DeferredProps = {
  fallback?: ReactNode;
  load: DeferredLoader;
};

export type RenderCommitBatch = {
  readonly folders: readonly string[];
  readonly mounted: readonly string[];
};

export type RenderCycleListener = (batch: RenderCommitBatch) => void;

export type FiberProps = {
  readonly className?: string;
};

export type HostElement = Pick<
  Element,
  "getAttribute" | "getBoundingClientRect"
>;

export type FiberStateNode = HostElement | { readonly containerInfo?: Element };

export type DevToolsRenderer = {
  readonly version?: string;
};

export type FiberNode = {
  alternate?: FiberNode | null;
  child?: FiberNode | null;
  flags?: number;
  memoizedProps?: FiberProps | null;
  sibling?: FiberNode | null;
  stateNode?: FiberStateNode | null;
  tag: number;
};

export type FiberRoot = {
  current?: FiberNode | null;
};

export type DevToolsHook = {
  checkDCE?: () => void;
  inject?: (renderer: DevToolsRenderer) => number;
  isDisabled?: boolean;
  onCommitFiberRoot?: (
    rendererId: number,
    root: FiberRoot,
    priorityLevel?: number,
  ) => void;
  onCommitFiberUnmount?: (rendererId: number, fiber: FiberNode) => void;
  onPostCommitFiberRoot?: (rendererId: number, root: FiberRoot) => void;
  onScheduleFiberRoot?: (
    rendererId: number,
    root: FiberRoot,
    children: FiberNode | null | undefined,
  ) => void;
  renderers?: Map<number, DevToolsRenderer>;
  setStrictMode?: (rendererId: number, isStrictMode: boolean) => void;
  supportsFiber?: boolean;
};

declare global {
  var __REACT_DEVTOOLS_GLOBAL_HOOK__: DevToolsHook | undefined;
}

declare module "react" {
  interface InputHTMLAttributes<T> {
    field?: NativeField;
  }

  interface SelectHTMLAttributes<T> {
    field?: NativeField;
  }

  interface TextareaHTMLAttributes<T> {
    field?: NativeField;
  }
}

export type TelemetryBoundaryKind =
  | "app"
  | "dialog"
  | "form"
  | "page"
  | "section"
  | "widget";

export type TelemetryTrailKind = "action" | TelemetryBoundaryKind;

export type TelemetryMetaValue = boolean | null | number | string | undefined;

export type TelemetryMeta = Readonly<Record<string, TelemetryMetaValue>>;

export type TelemetryDescriptor = {
  readonly kind: TelemetryBoundaryKind;
  readonly meta?: TelemetryMeta;
  readonly name: string;
};

export type TelemetryTrailNode = {
  readonly folder?: string;
  readonly kind: TelemetryTrailKind;
  readonly meta?: TelemetryMeta;
  readonly name: string;
};

export type TelemetryEventKind =
  | "click"
  | "dead_click"
  | "form_abandon"
  | "form_field"
  | "form_submit"
  | "hover_dwell"
  | "intent"
  | "pageview"
  | "rage_click"
  | "route_leave"
  | "scroll"
  | "session_pause"
  | "session_start"
  | "toggle";

export type TelemetrySession = {
  readonly deltaMs: number;
  readonly elapsedMs: number;
  readonly id: string;
  readonly seq: number;
  readonly visitId: string;
};

export type TelemetryTargetInfo = {
  readonly label?: string;
  readonly role?: string;
  readonly tag?: string;
  readonly xPct?: number;
  readonly yPct?: number;
};

export type TelemetryMetrics = {
  readonly abandonedForms?: number;
  readonly clicks?: number;
  readonly deadClicks?: number;
  readonly durationMs?: number;
  readonly dwellMs?: number;
  readonly edited?: boolean;
  readonly fieldsTouched?: number;
  readonly interactions?: number;
  readonly invalid?: boolean;
  readonly open?: boolean;
  readonly pagesVisited?: number;
  readonly rageClicks?: number;
  readonly scrollPct?: number;
};

export type TelemetryIntent = {
  readonly folder?: string;
  readonly handler: string;
};

export type TelemetryEvent = {
  readonly at: number;
  readonly id: string;
  readonly intent?: TelemetryIntent;
  readonly kind: TelemetryEventKind;
  readonly metrics?: TelemetryMetrics;
  readonly narrative: string;
  readonly route: string;
  readonly session: TelemetrySession;
  readonly target?: TelemetryTargetInfo;
  readonly trail: readonly TelemetryTrailNode[];
};

export type TelemetryMatcher = {
  readonly boundaryKind?: OneOrMany<TelemetryBoundaryKind>;
  readonly folder?: OneOrMany<string>;
  readonly kind?: OneOrMany<TelemetryEventKind>;
  readonly name?: OneOrMany<string>;
  readonly route?: OneOrMany<string>;
};

export type TelemetryPredicate = (event: TelemetryEvent) => boolean;

export type TelemetryFilter = TelemetryMatcher | TelemetryPredicate;

export type TelemetryHandler = (event: TelemetryEvent) => void;

export type TelemetryInjection<Services = object> = {
  readonly services: Services;
};

export type TelemetryRegistration = {
  readonly filter?: TelemetryFilter;
  readonly folder?: string;
  readonly handler: TelemetryHandler;
};

export type TelemetryRelayDetail = {
  at?: number;
  intent?: TelemetryIntent;
  kind: TelemetryEventKind;
  metrics?: TelemetryMetrics;
  route?: string;
  target?: TelemetryTargetInfo;
  trail: TelemetryTrailNode[];
};

export type TelemetryDraft = Omit<TelemetryRelayDetail, "trail"> & {
  trail?: TelemetryRelayDetail["trail"];
};

export type TelemetryDescribeFn<Input = never> = (
  input: Input,
) => null | TelemetryDescriptor | undefined;

export type TelemetryDescriptorReader = () =>
  | null
  | TelemetryDescriptor
  | undefined;

export type TelemetryRelay = {
  readonly dispose: () => void;
  readonly subscribe: (notify: () => void) => () => void;
  readonly target: EventTarget;
};

export type TelemetryPendingClick = {
  intent?: TelemetryIntent;
};

export type TelemetryBusState = {
  cleanup?: () => void;
  history: readonly TelemetryEvent[];
  last: number;
  pending?: TelemetryPendingClick;
  queued: boolean;
  route: string;
  routeStarted: number;
  sequence: number;
  sessionId: string;
  started: number;
  visitId: string;
};

export type TelemetryClickRecord = {
  readonly at: number;
  readonly element: Element;
};

export type TelemetryFieldTrack = {
  edited: boolean;
  invalid: boolean;
  started: number;
};

export type TelemetryHoverTrack = {
  readonly at: number;
  clicked: boolean;
  readonly element: Element;
};

export type TelemetrySensorState = {
  abandoned: number;
  clicks: TelemetryClickRecord[];
  dead: number;
  depth: number;
  fields: Map<Element, TelemetryFieldTrack>;
  forms: Map<HTMLFormElement, Set<Element>>;
  frame: number;
  hover?: TelemetryHoverTrack;
  interactions: number;
  milestones: Set<number>;
  pages: number;
  rage: number;
  started: number;
  submitted: Set<HTMLFormElement>;
};

export type TelemetryScopeProps<Input = unknown> = {
  readonly children: ReactNode;
  readonly describe: TelemetryDescribeFn<Input>;
  readonly folder: string;
  readonly input: Input;
};

export type TelemetryElementRefProps = {
  ref?: Ref<Element>;
};

export type TelemetryCleanup = (() => void) | undefined | void;

export type TelemetrySensorBridge = {
  readonly clearPending: (pending: TelemetryPendingClick) => void;
  readonly dispatch: (
    target: EventTarget | undefined,
    draft: TelemetryDraft,
  ) => void;
  readonly getRoute: () => string;
  readonly resolveTarget: (element: Element | null) => EventTarget;
  readonly setPending: (pending: TelemetryPendingClick) => void;
};
