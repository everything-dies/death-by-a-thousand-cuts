// Root's module, wrapped with what the framework keeps in context for every layer below it: the
// environment's values, the session's store, and the clients the services
// read. Each is read with `use(Context)`. Around them all, the app's last
// error boundary: a failure no folder's error layer shows bubbles up to it.

import path from "node:path";

import type { assess } from "#framework/shared/environment/environment.ts";
import folders from "#framework/shared/folders.cjs";

import { uses } from "./flag-routes.ts";
import {
  provide as provideObservers,
  start as startFailures,
} from "./observers.ts";
import { declare } from "./routes.ts";
import { printTree } from "./trees.ts";
import type { Classification, Placed, ProvidedClient } from "./types.ts";

export type { Placed, ProvidedClient } from "./types.ts";

/** The marker Root's module carries, so a later edit can tell whether the clients it holds changed. */
export const CLIENTS_MARKER = "// framework:clients ";

export const signatureOf = (clients: readonly ProvidedClient[]) =>
  JSON.stringify(clients.map(nameOf));

export const nameOf = ({ name }: ProvidedClient) => name;

export const placeClient = (
  { name }: ProvidedClient,
  index: number,
): Placed => ({
  segments: name.split("."),
  value: `frameworkClient${index}`,
});

export const treeOf = (clients: readonly ProvidedClient[]) =>
  printTree(clients.map(placeClient));

export const importClient = ({ file }: ProvidedClient, index: number) =>
  `import createFrameworkClient${index} from ${JSON.stringify(file)};`;

/** A hook client is called as it renders; an earlier client is made once. */
export const createClient = ({ hook }: ProvidedClient, index: number) =>
  hook
    ? `  const frameworkClient${index} = createFrameworkClient${index}(frameworkInjection);`
    : `  const frameworkClient${index} = useFrameworkMemo(() => createFrameworkClient${index}(frameworkInjection), []);`;

export const clientName = (_client: ProvidedClient, index: number) =>
  `frameworkClient${index}`;

/** The provider of the clients the services read; none when they read none. */
export const clientsProvider = (
  directory: string,
  clients: readonly ProvidedClient[],
  configuration: null | string,
) =>
  clients.length === 0
    ? []
    : [
        'import { useMemo as useFrameworkMemo } from "react";',
        `import { Clients as FrameworkClientsContext } from ${JSON.stringify(path.join(directory, "clients.ts"))};`,
        ...(configuration
          ? [
              `import frameworkConfiguration from ${JSON.stringify(configuration)};`,
            ]
          : []),
        ...clients.map(importClient),
        // What an earlier client receives: the configuration's `env` (temporary).
        `const frameworkInjection = { env: ${configuration ? "frameworkConfiguration.env" : "{}"} };`,
        "function FrameworkClients({ children }) {",
        ...clients.map(createClient),
        `  const value = useFrameworkMemo(() => (${treeOf(clients)}), [${clients.map(clientName).join(", ")}]);`,
        "  return createFrameworkElement(FrameworkClientsContext, { value }, children);",
        "}",
      ];

export const provide = (
  runtime: string,
  code: string,
  clients: readonly ProvidedClient[] = [],
  configuration: null | string = null,
  root: null | string = null,
  environment: ReturnType<typeof assess>["values"] = { mode: "development" },
  types = path.join(root ?? ".", "../.framework-types"),
  classification: Classification = {},
) =>
  code.replace(
    /export default ([^;]+);\s*$/,
    provided.bind(
      undefined,
      path.dirname(path.resolve(runtime)),
      clients,
      configuration,
      root,
      environment,
      types,
      classification,
    ),
  );

export const provided = (
  directory: string,
  clients: readonly ProvidedClient[],
  configuration: null | string,
  root: null | string,
  environment: ReturnType<typeof assess>["values"],
  types: string,
  classification: Classification,
  _match: string,
  value: string,
) => {
  const rootFailure = root
    ? folders.findLayer(path.join(root, "components/root"), "failure")
    : null;

  const rootActivity = root
    ? folders.findLayer(path.join(root, "components/root"), "activity")
    : null;

  const rootTelemetry = root
    ? folders.featuresOf(root, path.join(root, "components/root")).telemetry
    : null;

  const hasRootFlags = Boolean(
    root && uses(root, path.join(root, "components/root")),
  );

  const rootListeners = [
    ...(rootFailure ? ["createFrameworkElement(FrameworkRootFailure)"] : []),
    ...(rootActivity ? ["createFrameworkElement(FrameworkRootActivity)"] : []),
    ...(rootTelemetry?.hasListen
      ? ["createFrameworkElement(FrameworkRootTelemetry)"]
      : []),
  ];

  const routedInner = rootFailure
    ? 'createFrameworkElement(FrameworkBoundary, { FallbackComponent: FrameworkFailure, folder: "components/root", onReset: reset }, children)'
    : "children";

  const routedChildren = rootListeners.length
    ? `createFrameworkElement(FrameworkFragment, null, ${rootListeners.join(", ")}, ${routedInner})`
    : routedInner;

  const withFlags = hasRootFlags
    ? `createFrameworkElement(OpenFeatureProvider, null, ${routedChildren})`
    : routedChildren;

  return [
    CLIENTS_MARKER + signatureOf(clients),
    ...startFailures(root, directory),
    ...provideObservers(root, directory),
    ...(hasRootFlags
      ? ['import { OpenFeatureProvider } from "@openfeature/react-sdk";']
      : []),
    'import { QueryClientProvider, useQueryErrorResetBoundary } from "@tanstack/react-query";',
    `import { queries } from ${JSON.stringify(path.join(directory, "queries.ts"))};`,
    ...(rootListeners.length
      ? [
          'import { createElement as createFrameworkElement, Fragment as FrameworkFragment } from "react";',
          ...(rootFailure
            ? [
                `import { "framework:failure" as FrameworkRootFailure } from ${JSON.stringify(rootFailure)};`,
              ]
            : []),
          ...(rootTelemetry?.hasListen
            ? [
                `import { "framework:telemetry-listener" as FrameworkRootTelemetry } from ${JSON.stringify(rootTelemetry.file)};`,
              ]
            : []),
          ...(rootActivity
            ? [
                `import { "framework:activity" as FrameworkRootActivity } from ${JSON.stringify(rootActivity)};`,
              ]
            : []),
        ]
      : ['import { createElement as createFrameworkElement } from "react";']),
    `import { Catch as FrameworkBoundary } from ${JSON.stringify(path.join(directory, "boundary.tsx"))};`,
    `import { Failure as FrameworkFailure } from ${JSON.stringify(path.join(directory, "failure.ts"))};`,
    `import { Environment } from ${JSON.stringify(path.join(directory, "environment.ts"))};`,
    `import { registerSession as registerFrameworkSession } from ${JSON.stringify(path.join(directory, "route.ts"))};`,
    `import { restoreSession as restoreFrameworkSession, Session } from ${JSON.stringify(path.join(directory, "session.ts"))};`,
    "registerFrameworkSession(restoreFrameworkSession);",
    `const frameworkEnvironment = Object.freeze(${JSON.stringify(environment)});`,
    ...clientsProvider(directory, clients, configuration),
    `const FrameworkView = ${value};`,
    "export function FrameworkProviders({ children }) {",
    "  const { reset } = useQueryErrorResetBoundary();",
    "  return createFrameworkElement(",
    "    FrameworkBoundary,",
    '    { FallbackComponent: FrameworkFailure, folder: "components/root", onReset: reset },',
    "    createFrameworkElement(",
    "      Environment,",
    "      { value: frameworkEnvironment },",
    "      createFrameworkElement(",
    "        Session,",
    "        null,",
    "        createFrameworkElement(",
    "          QueryClientProvider,",
    "          { client: queries },",
    clients.length === 0
      ? `          ${withFlags},`
      : `          createFrameworkElement(FrameworkClients, null, ${withFlags}),`,
    "        ),",
    "      ),",
    "    ),",
    "  );",
    "}",
    "export function FrameworkLayout(props) {",
    "  return createFrameworkElement(FrameworkProviders, null, createFrameworkElement(FrameworkView, props));",
    "}",
    ...declare(root, directory, types, classification),
  ].join("\n");
};
