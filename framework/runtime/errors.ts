import type { FallbackProps } from "react-error-boundary";
import { isRouteErrorResponse } from "react-router";

import type {
  Details,
  ErrorMeta,
  ErrorSummary,
  Failure,
  FailureDetail,
  FailureHandler,
  FailureRegistration,
  Failures,
  Info,
  Part,
  SnapshotEnricher,
} from "./types.ts";

export type {
  Details,
  ErrorSummary,
  Failure,
  FailureDetail,
  FailureHandler,
  FailureInjection,
  FailureRegistration,
  Failures,
  Info,
  Observers,
  Part,
  Surface,
} from "./types.ts";

/** A thrown value as an Error, whatever was thrown. */
export const toError = (thrown: FallbackProps["error"]) =>
  thrown instanceof Error
    ? thrown
    : new Error(
        isRouteErrorResponse(thrown)
          ? `${thrown.status} ${thrown.statusText || "Route failed"}`
          : String(thrown).replace(
              /^\[object Object\]$/,
              "An object was thrown",
            ),
        { cause: thrown },
      );

export const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null;

export const isText = (value: unknown): value is string =>
  typeof value === "string";

/**
 * The key under which the framework notes, on the error itself and out of sight, which part it came
 * from: the error stays the same object, so a consumer's own error types still hold.
 */
export const PART = Symbol.for("framework.part");

/** Consolidates originating folder, site source, and transient boundary/actor origin metadata. */
export const META = Symbol.for("framework.meta");

export const readMeta = (cause: unknown): ErrorMeta | undefined => {
  if (!isObject(cause) || !(META in cause)) return undefined;

  const value: unknown = cause[META];

  return isObject(value) ? value : undefined;
};

export const ensureMeta = (error: Error): ErrorMeta => {
  const existing = readMeta(error);

  if (existing) return existing;

  const created: ErrorMeta = {};

  Object.defineProperty(error, META, { configurable: true, value: created });

  return created;
};

export const mark = (
  part: Part,
  error: FallbackProps["error"],
  folder?: string,
  source?: string,
) => {
  if (error instanceof Error && Object.isExtensible(error)) {
    Object.defineProperty(error, PART, { configurable: true, value: part });

    if (folder || source) {
      const meta = ensureMeta(error);

      if (folder) meta.folder = folder;

      if (source && !meta.source) meta.source = source;
    }
  }

  return error;
};

/** Notes which part an error came from, and rejects with that same error. */
export function markFailure(part: Part, error: FallbackProps["error"]): never {
  throw mark(part, error);
}

/** Which part an error came from, when the framework saw it fail; none for an error thrown while rendering. */
export function partOf(error: FallbackProps["error"]) {
  return error instanceof Error &&
    PART in error &&
    (error[PART] === "read" || error[PART] === "write")
    ? error[PART]
    : undefined;
}

export const GLOBAL_OBSERVER = "*";

export const snapshotEnrichers: SnapshotEnricher[] = [];

export const unregisterSnapshotEnricher = (enricher: SnapshotEnricher) => {
  const index = snapshotEnrichers.indexOf(enricher);

  if (index >= 0) snapshotEnrichers.splice(index, 1);
};

export const registerSnapshotEnricher = (enricher: SnapshotEnricher) => {
  if (!snapshotEnrichers.includes(enricher)) snapshotEnrichers.push(enricher);

  return unregisterSnapshotEnricher.bind(undefined, enricher);
};

export const invokeLegacyListener = (
  listener: (event: Failure) => void,
  detail: FailureDetail,
) => {
  listener(new CustomEvent("failure", { detail }));
};

export const matchesRawListener = (
  listener: (event: Failure) => void,
  registration: FailureRegistration,
) => registration.raw === listener;

export const addLegacyFailureListener: Failures["addEventListener"] = (
  type,
  listener,
) => {
  if (
    type !== "failure" ||
    failureListeners.some(matchesRawListener.bind(undefined, listener))
  )
    return;

  const registration: FailureRegistration = {
    folder: GLOBAL_OBSERVER,
    handler: invokeLegacyListener.bind(undefined, listener),
    raw: listener,
  };

  failureListeners.push(registration);
  failureListeners.sort(compareRegistration);
};

export const removeLegacyFailureListener: Failures["removeEventListener"] = (
  type,
  listener,
) => {
  if (type !== "failure") return;

  const registration = failureListeners.find(
    matchesRawListener.bind(undefined, listener),
  );

  if (registration) unregisterFailureListener(registration);
};

export const failures: Failures = {
  addEventListener: addLegacyFailureListener,
  removeEventListener: removeLegacyFailureListener,
};

export type ToastTimer = {
  pause: () => void;
  reset: (delay: number) => void;
  resume: () => void;
};

export type QueuedToast<T> = {
  content: T;
  key: string;
  onClose?: () => void;
  timeout?: number;
  timer?: ToastTimer;
};

export type ToastOptions = {
  onClose?: () => void;
  timeout?: number;
};

export type ToastQueue<T> = {
  add: (content: T, options?: ToastOptions) => string;
  clear: () => void;
  close: (key: string) => void;
  pauseAll: () => void;
  resumeAll: () => void;
  subscribe: (listener: () => void) => () => void;
  visibleToasts: ReadonlyArray<QueuedToast<T>>;
};

/** A pausable countdown: it starts when a toast's region resumes it, and closes the toast when it ends. */
export class ToastCountdown implements ToastTimer {
  callback: () => void;
  remaining: number;
  startTime = 0;
  timerId: ReturnType<typeof setTimeout> | undefined;

  constructor(callback: () => void, delay: number) {
    this.callback = callback;
    this.remaining = delay;
  }

  reset(delay: number) {
    this.remaining = delay;
    this.resume();
  }

  pause() {
    if (this.timerId === undefined) return;

    clearTimeout(this.timerId);
    this.timerId = undefined;
    this.remaining -= Date.now() - this.startTime;
  }

  resume() {
    if (this.remaining <= 0) return;

    this.startTime = Date.now();
    this.timerId = setTimeout(this.finish.bind(this), this.remaining);
  }

  finish() {
    this.timerId = undefined;
    this.remaining = 0;
    this.callback();
  }
}

/**
 * A headless toast queue with the contract of `@react-stately/toast`'s: newest first, at most
 * `maxVisibleToasts` visible, and `visibleToasts` replaced on every change so subscribers can compare it.
 */
export class HeadlessToastQueue<T> implements ToastQueue<T> {
  maxVisibleToasts: number;
  queue: QueuedToast<T>[] = [];
  sequence = 0;
  subscriptions = new Set<() => void>();
  visibleToasts: ReadonlyArray<QueuedToast<T>> = [];

  constructor(maxVisibleToasts = Infinity) {
    this.maxVisibleToasts = maxVisibleToasts;
  }

  subscribe(listener: () => void) {
    this.subscriptions.add(listener);

    return () => {
      this.subscriptions.delete(listener);
    };
  }

  add(content: T, options: ToastOptions = {}) {
    this.sequence += 1;

    const key = `_${this.sequence.toString(36)}${Math.random().toString(36).slice(2)}`;
    const toast: QueuedToast<T> = {
      ...options,
      content,
      key,
      timer: options.timeout
        ? new ToastCountdown(this.close.bind(this, key), options.timeout)
        : undefined,
    };

    this.queue.unshift(toast);
    this.publish();

    return key;
  }

  close(key: string) {
    const index = this.queue.findIndex((toast) => toast.key === key);
    const closing = this.queue[index];

    if (closing) {
      closing.timer?.pause();
      closing.onClose?.();
      this.queue.splice(index, 1);
    }

    this.publish();
  }

  pauseAll() {
    for (const toast of this.visibleToasts) toast.timer?.pause();
  }

  resumeAll() {
    for (const toast of this.visibleToasts) toast.timer?.resume();
  }

  clear() {
    for (const toast of this.queue) toast.timer?.pause();

    this.queue = [];
    this.publish();
  }

  publish() {
    this.visibleToasts = this.queue.slice(0, this.maxVisibleToasts);

    for (const listener of [...this.subscriptions]) listener();
  }
}

export const toasts: ToastQueue<Error> = new HeadlessToastQueue<Error>(3);

export const REPORTED = Symbol.for("framework.reported");

export const FROZEN_LIMIT = 32;

export const frozen: object[] = [];

export const dispatching = { active: false };

export const hasReported = (cause: unknown) =>
  isObject(cause) && (REPORTED in cause || frozen.includes(cause));

export const markReported = (cause: unknown) => {
  if (!isObject(cause)) return;

  if (Object.isExtensible(cause)) {
    Object.defineProperty(cause, REPORTED, { value: true });

    return;
  }

  if (!frozen.includes(cause)) {
    if (frozen.length >= FROZEN_LIMIT) frozen.shift();
    frozen.push(cause);
  }
};

export const snapshot = () => ({});

export const matches = (error: Error, { content }: { content: Error }) =>
  error.name === content.name && error.message === content.message;

export const collapse = () => {
  const visible = toasts.visibleToasts;

  for (const toast of visible)
    if (visible.find(matches.bind(undefined, toast.content))?.key !== toast.key)
      toasts.close(toast.key);
};

toasts.subscribe(collapse);

export const ROOT_FOLDER = "components/root";

export const PENDING_LIMIT = 20;

export const failureListeners: FailureRegistration[] = [];

export const pendingFailures: FailureDetail[] = [];

export const rootFailureState = { attached: false };

export const isFunction = (
  value: unknown,
): value is (...args: never[]) => void => typeof value === "function";

export const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  isObject(value) && "then" in value && isFunction(value.then);

export const matchesFailureScope = (
  scope: string,
  folder: string | undefined,
) =>
  scope === GLOBAL_OBSERVER ||
  scope === ROOT_FOLDER ||
  (folder !== undefined &&
    (folder === scope || folder.startsWith(`${scope}/`)));

export const compareRegistration = (
  first: FailureRegistration,
  second: FailureRegistration,
) => {
  if (first.folder === GLOBAL_OBSERVER)
    return second.folder === GLOBAL_OBSERVER ? 0 : -1;

  if (second.folder === GLOBAL_OBSERVER) return 1;

  if (first.folder === ROOT_FOLDER)
    return second.folder === ROOT_FOLDER ? 0 : 1;

  if (second.folder === ROOT_FOLDER) return -1;

  return second.folder.length - first.folder.length;
};

export const isRootRegistration = ({ folder }: FailureRegistration) =>
  folder === ROOT_FOLDER;

export const logListenerError = (folder: string, cause: unknown) => {
  const { error: write } = console;

  write(`[framework:failure] ${folder}`, cause);
};

export const invokeFailureListener = (
  detail: FailureDetail,
  { folder, handler }: FailureRegistration,
) => {
  if (!matchesFailureScope(folder, detail.folder)) return;

  try {
    const result = handler(detail);

    if (isThenable(result))
      void Promise.resolve(result).catch(
        logListenerError.bind(undefined, folder),
      );
  } catch (cause) {
    logListenerError(folder, cause);
  }
};

export const unregisterFailureListener = (
  registration: FailureRegistration,
) => {
  const index = failureListeners.indexOf(registration);

  if (index >= 0) failureListeners.splice(index, 1);

  if (registration.folder === ROOT_FOLDER)
    rootFailureState.attached = failureListeners.some(isRootRegistration);
};

export const registerFailureListener = (
  folder: string,
  handler: FailureHandler,
) => {
  const registration: FailureRegistration = { folder, handler };
  failureListeners.push(registration);
  failureListeners.sort(compareRegistration);

  if (folder === ROOT_FOLDER && !rootFailureState.attached) {
    rootFailureState.attached = true;

    const queued = pendingFailures.splice(0, pendingFailures.length);

    for (const detail of queued) invokeFailureListener(detail, registration);
  }

  return unregisterFailureListener.bind(undefined, registration);
};

export const clearPendingFailures = () => {
  pendingFailures.length = 0;
};

export const markToastPrevented = (state: { prevented: boolean }) => {
  state.prevented = true;
};

export const notify = ({ error, handled, inline, surface }: FailureDetail) => {
  if (
    !inline &&
    (["chart", "read", "render", "write"].includes(surface) ||
      (surface === "handler" && handled)) &&
    !toasts.visibleToasts.some(matches.bind(undefined, error))
  )
    toasts.add(error, { timeout: 8000 });
};

export const respond = (cause: unknown) => {
  if (!isRouteErrorResponse(cause)) return undefined;

  const data: unknown = cause.data;

  return { data, status: cause.status, statusText: cause.statusText };
};

export const report = (
  cause: unknown,
  detail: Partial<Omit<FailureDetail, "error" | "preventToast">> = {},
) => {
  if (dispatching.active) return;

  if (hasReported(cause)) return;

  const error = toError(cause);

  if (hasReported(error)) return;

  markReported(cause);
  markReported(error);

  const origin = inspect(error);
  const meta = readMeta(error);

  if (meta) meta.origin = undefined;

  dispatching.active = true;

  try {
    const toastState = { prevented: false };

    const failureDetail: FailureDetail = {
      error,
      handled: true,
      ...(respond(cause) ?? respond(error.cause)),
      ...detail,
      folder: origin.folder ?? read(error) ?? detail.folder,
      preventToast: markToastPrevented.bind(undefined, toastState),
      snapshot: origin.snapshot ?? detail.snapshot ?? snapshot,
      source: origin.source ?? readSource(error) ?? detail.source,
      surface: origin.surface ?? detail.surface ?? partOf(error) ?? "render",
    };

    for (const enrich of snapshotEnrichers.slice()) enrich(failureDetail);

    for (const registration of failureListeners.slice())
      invokeFailureListener(failureDetail, registration);

    if (!rootFailureState.attached) {
      if (pendingFailures.length >= PENDING_LIMIT) pendingFailures.shift();
      pendingFailures.push(failureDetail);
    }

    if (!toastState.prevented) notify(failureDetail);
  } finally {
    dispatching.active = false;
  }
};

/** React returns the boundary's props, including the framework's snapshot callback. */
export const contains = (value: unknown): value is Details =>
  typeof value === "object" &&
  value !== null &&
  (!("folder" in value) ||
    value.folder === undefined ||
    typeof value.folder === "string") &&
  (!("snapshot" in value) ||
    value.snapshot === undefined ||
    typeof value.snapshot === "function") &&
  (!("source" in value) ||
    value.source === undefined ||
    typeof value.source === "string") &&
  (!("surface" in value) ||
    value.surface === undefined ||
    value.surface === "chart" ||
    value.surface === "resource");

export const describe = ({ errorBoundary }: Info): Details =>
  contains(errorBoundary?.props) ? errorBoundary.props : {};

export const caught = (cause: unknown, info: Info = {}) => {
  const details = describe(info);

  report(cause, {
    componentStack: info.componentStack,
    folder: details.folder,
    handled: true,
    inline: true,
    snapshot: details.snapshot,
    source: details.source ?? "boundary",
    surface: details.surface,
  });
};

export const recoverable = (
  cause: unknown,
  info: { componentStack?: null | string } = {},
) =>
  report(cause, {
    componentStack: info.componentStack,
    handled: true,
    inline: true,
    source: "recoverable",
    surface: "render",
  });

export const uncaught = (
  cause: unknown,
  info: { componentStack?: null | string } = {},
) =>
  report(cause, {
    componentStack: info.componentStack,
    handled: false,
    source: "uncaught",
  });

export const callbacks = {
  onCaughtError: caught,
  onRecoverableError: recoverable,
  onUncaughtError: uncaught,
};

export const read = (cause: unknown) => {
  const folder = readMeta(cause)?.folder;

  return isText(folder) ? folder : undefined;
};

export const readSource = (cause: unknown) => {
  const source = readMeta(cause)?.source;

  return isText(source) ? source : undefined;
};

/** Initial actor errors carry their detail until React reports them after rendering. */
export const note = (cause: unknown, detail: Details) => {
  if (
    cause instanceof Error &&
    Object.isExtensible(cause) &&
    !hasReported(cause)
  )
    ensureMeta(cause).origin = detail;
};

/** Marks a rejected dynamic import as a resource failure before rethrowing to Suspense. */
export function markResource(
  folder: string,
  source: string,
  cause: unknown,
): never {
  note(cause, { folder, source, surface: "resource" });

  throw cause;
}

export const inspect = (cause: unknown): Details => {
  const origin = readMeta(cause)?.origin;

  return contains(origin) ? origin : {};
};

export const MAX_CAUSE_DEPTH = 6;

export const isNumber = (value: unknown): value is number =>
  typeof value === "number";

export const isBoolean = (value: unknown): value is boolean =>
  typeof value === "boolean";

export const hasStatus = (error: Error): error is Error & { status: number } =>
  "status" in error && isNumber(error.status);

export const hasMethod = (error: Error): error is Error & { method: string } =>
  "method" in error && isText(error.method);

export const hasPath = (error: Error): error is Error & { path: string } =>
  "path" in error && isText(error.path);

export const hasCode = (
  error: Error,
): error is Error & { code: number | string } =>
  "code" in error && (isNumber(error.code) || isText(error.code));

export const describeCause = (
  cause: unknown,
  depth: number,
): ErrorSummary | string | undefined => {
  if (cause === undefined) return undefined;

  if (cause instanceof Error)
    return depth >= MAX_CAUSE_DEPTH
      ? `${cause.name}: ${cause.message}`
      : describeError(cause, depth + 1);

  if (isRouteErrorResponse(cause))
    return `${cause.status} ${cause.statusText || "Route failed"}`;

  if (isText(cause) || isNumber(cause) || isBoolean(cause))
    return String(cause);

  try {
    return JSON.stringify(cause) ?? toError(cause).message;
  } catch {
    return toError(cause).message;
  }
};

/** Flattens an Error and its recursive cause chain, preserving HTTP status, method, path, and code. */
export const describeError = (error: Error, depth = 0): ErrorSummary => {
  const summary: ErrorSummary = {
    message: error.message,
    name: error.name,
    stack: error.stack,
  };

  if (hasStatus(error)) summary.status = error.status;

  if (hasMethod(error)) summary.method = error.method;

  if (hasPath(error)) summary.path = error.path;

  if (hasCode(error)) summary.code = error.code;

  const cause = describeCause(error.cause, depth);

  if (cause !== undefined) summary.cause = cause;

  return summary;
};
