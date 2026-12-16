/**
 * The framework's runtime, imported as `framework`. Its Vite
 * plugin is `framework/plugin/index.ts`; its TypeScript plugin, which types what it injects,
 * is `framework/typescript/`.
 *
 * An app declares the shape of what it injects by augmenting these interfaces:
 * `declare module 'framework' { interface Env { API_URL: string } }`.
 */

import { installRenderObserver } from "./render-cycles";

installRenderObserver();

export { emitActivity, matchesActivity } from "./activity-bus";

export { wait as whenIdle } from "./activity-hook";

export { SOURCE_LOCALE } from "./constants";

export const css = String.raw;

export { callbacks, describeError, failures, report, toasts } from "./errors";

export type {
  ErrorSummary,
  Failure,
  FailureDetail,
  FailureHandler,
  FailureInjection,
  Observers,
} from "./errors";

export { FieldError } from "./field-error";

export type {
  Control,
  Field,
  Fields,
  Form,
  FormFromSchema,
  FormOptions,
  FormSubmit,
  FormTriggerEvent,
} from "./forms";

export type { I18n, Intl, Message } from "./i18n-types";

export { bootstrap, mount } from "./mount";

export type { MountOptions } from "./mount";

export { identify, queries } from "./queries";

export { isObservingRenderCycles, observeRenderCycles } from "./render-cycles";

export { prepareRoute, readyRoute } from "./route";

export type { Shortcut, Shortcuts } from "./shortcuts";

export {
  clearTelemetry,
  dispatchTelemetry,
  emitRoutePageview,
  getTelemetryHistory,
  getTelemetrySession,
  matchesTelemetry,
  rootTelemetryTarget,
  subscribeTelemetryHistory,
} from "./telemetry-bus";

export {
  TelemetryAnchor,
  TelemetryScope,
  useTelemetryHistory,
  useTelemetryListener,
  useTelemetryRef,
  useTelemetryTarget,
} from "./telemetry-scope";

export { transition } from "./transition";

export type {
  Access,
  AclInjection,
  ActivityEvent,
  ActivityFilter,
  ActivityHandler,
  ActivityInjection,
  ActivityInput,
  ActivityKind,
  ActivityMatcher,
  ActivityPredicate,
  ActivitySnapshot,
  ActivityStatus,
  AsyncInjection,
  BoundEvents,
  ChartedProps,
  Client,
  ClientInjection,
  ClientMarkers,
  Clients,
  Entity,
  Env,
  Environment,
  ErrorProps,
  EventNames,
  FlagValue,
  FlagValues,
  FlatSession,
  FolderProps,
  HandlerArgs,
  HandlerProps,
  Injection,
  Language,
  MemoryRouterOpts,
  Mocks,
  NavigationGuardInput,
  OwnData,
  PlaceholderProps,
  PreparedProps,
  ReadInjection,
  Received,
  RenderCommitBatch,
  RenderProps,
  RouteObject,
  RouteProps,
  RouterProviderProps,
  SentEvent,
  ServiceNode,
  ServiceTree,
  Session,
  SliceActions,
  SlicePath,
  StateArgs,
  StateContext,
  StateDone,
  StateError,
  StateEvent,
  StateInjection,
  StateProps,
  StateStart,
  TelemetryBoundaryKind,
  TelemetryDescribeFn,
  TelemetryDescriptor,
  TelemetryEvent,
  TelemetryEventKind,
  TelemetryFilter,
  TelemetryHandler,
  TelemetryInjection,
  TelemetryIntent,
  TelemetryMatcher,
  TelemetryMeta,
  TelemetryMetaValue,
  TelemetryMetrics,
  TelemetryPredicate,
  TelemetryRegistration,
  TelemetryRelayDetail,
  TelemetrySession,
  TelemetryTargetInfo,
  TelemetryTrailKind,
  TelemetryTrailNode,
  WriteEntry,
  WriteReadEntry,
  ZeroPayloadEventNames,
} from "./types";
