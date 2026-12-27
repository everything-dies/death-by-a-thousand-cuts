import { queries } from "./queries.ts";
import { statusCodeOf } from "./activity-bus.ts";
import { subscribeTiatTransitions } from "./statechart.ts";
import type { SnapshotRouter } from "./types.ts";

export type TiatEvent = Readonly<{
  stepId: string;
  routePattern?: string;
  ops?: readonly Readonly<{ opId: string; status?: number }>[];
  states?: readonly Readonly<{ chartId: string; stateBefore?: string; stateAfter?: string; eventType: string }>[];
  signals?: readonly string[];
}>;
export type TiatBridge = Readonly<{
  version: "dbatc@1";
  buildId: string;
  snapshot: () => Readonly<{ version: "dbatc@1"; buildId: string; routePattern?: string }>;
  subscribe: (listener: (event: TiatEvent) => void) => () => void;
}>;

let step = "unattributed";
export function withTiatStep<T>(stepId: string, fn: () => T): T {
  const previous = step;
  step = /^[a-zA-Z0-9_./:-]+$/.test(stepId) ? stepId : "unattributed";
  try { return fn(); } finally { step = previous; }
}

const identifier = (value: unknown): value is string =>
  typeof value === "string" && /^[a-zA-Z0-9_./:-]+$/.test(value) &&
  !value.includes("//") && !value.split(/[./:]/).some(part => /^\d+$/.test(part));

export function installTiatBridge({ buildId, routePatterns, staticFolders = [], staticSources = [], router }: {
  buildId: string;
  routePatterns: Readonly<Record<string, string>>;
  staticFolders?: readonly string[];
  staticSources?: readonly string[];
  router?: SnapshotRouter;
}): () => void {
  if (typeof window === "undefined") return () => undefined;
  const listeners = new Set<(event: TiatEvent) => void>();
  const routePattern = () => {
    const matches = router?.state.matches ?? [];
    for (let index = matches.length - 1; index >= 0; index--) {
      const id = matches[index]?.route.id;
      if (id && Object.hasOwn(routePatterns, id)) return routePatterns[id];
    }
    return undefined;
  };
  const emit = (fields: Omit<TiatEvent, "stepId" | "routePattern">) => {
    if (!listeners.size) return;
    const pattern = routePattern();
    const event = Object.freeze({ stepId: step, ...(pattern ? { routePattern: pattern } : {}), ...fields });
    listeners.forEach(listener => { try { listener(event); } catch { /* Observers must not interrupt the application. */ } });
  };
  const operation = (meta: Record<string, unknown> | undefined, value: unknown) => {
    if (!listeners.size) return;
    const folder = meta?.frameworkFolder;
    const source = meta?.frameworkSource;
    const opId = identifier(folder) && identifier(source) && staticFolders.includes(folder) && staticSources.includes(source) ? `${folder}:${source}` : "unknown";
    const status = statusCodeOf(value);
    emit({ ops: Object.freeze([Object.freeze({ opId, ...(status === undefined ? {} : { status }) })]) });
  };
  const stopQueries = queries.getQueryCache().subscribe(event => {
    if (event.type !== "updated" || !["fetch", "success", "error"].includes(event.action.type)) return;
    operation(event.query.meta, event.action.type === "success" ? event.action.data : event.action.type === "error" ? event.action.error : undefined);
  });
  const stopMutations = queries.getMutationCache().subscribe(event => {
    if (event.type !== "updated" || !["pending", "success", "error"].includes(event.action.type)) return;
    operation(event.mutation.meta, event.action.type === "success" ? event.action.data : event.action.type === "error" ? event.action.error : undefined);
  });
  const stopTransitions = subscribeTiatTransitions(transition => emit({ states: Object.freeze([transition]) }));
  const stopRouter = router?.subscribe(() => emit({ signals: Object.freeze(["navigation"]) }));
  const bridge: TiatBridge = Object.freeze({
    version: "dbatc@1",
    buildId,
    snapshot: () => { const pattern = routePattern(); return Object.freeze({ version: "dbatc@1" as const, buildId, ...(pattern ? { routePattern: pattern } : {}) }); },
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  });
  window.__framework ??= {};
  window.__framework.tiat = bridge;
  return () => { stopQueries(); stopMutations(); stopTransitions(); stopRouter?.(); if (window.__framework?.tiat === bridge) delete window.__framework.tiat; };
}
