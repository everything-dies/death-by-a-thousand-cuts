import { transformSync } from "@babel/core";
import type { UnknownAction } from "@reduxjs/toolkit";
import * as Query from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import * as XStateReact from "@xstate/react";
import compiler from "babel-plugin-react-compiler";
import { Predicate, Schema } from "effect";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as React from "react";
import * as Boundary from "react-error-boundary";
import * as HookForm from "react-hook-form";
import * as ReactIntl from "react-intl";
import * as Redux from "react-redux";
import * as ReactRouter from "react-router";
import * as CompilerRuntime from "react/compiler-runtime";
import * as JSXRuntime from "react/jsx-runtime";
import { firstValueFrom, Subject } from "rxjs";
import ts from "typescript";
import { onTestFinished } from "vitest";
import * as XState from "xstate";

import { transform as markFields } from "#framework/plugin/forms.ts";
import framework from "#framework/plugin/index.ts";
import {
  find,
  compile as markInterim,
  prepare,
} from "#framework/plugin/interim.ts";
import { transform as markRoutes } from "#framework/plugin/route-data.ts";
import * as aclRuntime from "#framework/runtime/acl";
import * as activity from "#framework/runtime/activity";
import * as boundaries from "#framework/runtime/boundary.tsx";
import * as clientsRuntime from "#framework/runtime/clients";
import * as environment from "#framework/runtime/environment";
import * as errors from "#framework/runtime/errors";
import * as failureRuntime from "#framework/runtime/failure";
import * as formsRuntime from "#framework/runtime/forms";
import * as handlersRuntime from "#framework/runtime/handlers";
import * as messages from "#framework/runtime/i18n";
import * as interimRuntime from "#framework/runtime/interim";
import * as loaderRuntime from "#framework/runtime/loader";
import * as operationsRuntime from "#framework/runtime/operations";
import * as platform from "#framework/runtime/platform";
import * as prefetch from "#framework/runtime/prefetch";
import * as queryModule from "#framework/runtime/queries";
import { queries } from "#framework/runtime/queries";
import * as route from "#framework/runtime/route";
import {
  isBootstrapped,
  key,
  listener,
  restoreSession,
  Session,
  store,
} from "#framework/runtime/session";
import * as skinsRuntime from "#framework/runtime/skins";
import * as snapshots from "#framework/runtime/snapshot";
import * as statechart from "#framework/runtime/statechart";
import * as styles from "#framework/runtime/style";
import { settle as settleWrite } from "#framework/runtime/writes";
import type { Location } from "#framework/runtime/writes";
import folders from "#framework/shared/folders.cjs";

import type { FixtureProps } from "./types.ts";

export const roots: string[] = [];

export async function verifySharedFolders() {
  const pending = Promise.withResolvers<{ username: string }>();

  const profile = vi
    .fn<() => Promise<{ username: string }>>()
    .mockReturnValue(pending.promise);

  const Folder = compile(
    "shared-profile",
    {
      "components/first/async.ts":
        "export default ({ services: { auth: { profile } } }) => profile();",
      "components/first/render.tsx":
        "export default ({ routes: { data } }) => <p>First:{data.username}</p>;",
      "components/second/async.ts":
        "export default ({ services: { auth: { profile } } }) => profile();",
      "components/second/render.tsx":
        "export default ({ routes: { data } }) => <p>Second:{data.username}</p>;",
      "render.tsx":
        'import First from "./components/first"; import Second from "./components/second"; export default () => <><First /><Second /></>;',
    },
    { auth: profile },
  );

  const shown = render(
    <Query.QueryClientProvider client={queries}>
      <ReactRouter.MemoryRouter>
        <React.Suspense>
          <Folder />
        </React.Suspense>
      </ReactRouter.MemoryRouter>
    </Query.QueryClientProvider>,
  );

  await vi.waitFor(expectCalls.bind(undefined, profile, 1));
  pending.resolve({ username: "shared" });
  expect(await shown.findByText("First:shared")).toBeDefined();
  expect(await shown.findByText("Second:shared")).toBeDefined();
  expect(profile).toHaveBeenCalledOnce();
  expect(
    queries.getQueriesData({ queryKey: ["framework", "read", "operation"] }),
  ).toHaveLength(1);
}

export const expectCalls = (
  operation: ReturnType<typeof vi.fn>,
  count: number,
) => expect(operation).toHaveBeenCalledTimes(count);

test(
  "two compiled folders share the profile operation entry and request",
  verifySharedFolders,
);

/** What the plugin wrote for each fixture file a test compiled, by file. */
export const emitted = new Map<string, string>();

afterEach(() => {
  cleanup();
  emitted.clear();
  queries.clear();
  listener.clearListeners();

  for (const root of roots.splice(0))
    rmSync(root, { force: true, recursive: true });
});

function isFixtureModule(
  value: unknown,
): value is { default: React.ComponentType<FixtureProps> } {
  if (value === null || typeof value !== "object" || !("default" in value))
    return false;
  const component = value.default;

  return (
    typeof component === "function" ||
    (component !== null &&
      typeof component === "object" &&
      "$$typeof" in component &&
      component.$$typeof === Symbol.for("react.memo"))
  );
}

/** `overrides` replaces a runtime module by its file name in `framework/runtime`, for one compiled folder. */
function compile(
  name: string,
  layers: Record<string, string>,
  services = {},
  overrides: {
    "async.ts"?: () => Promise<void>;
    imports?: (file: string) => Promise<void>;
    "queries.ts"?: typeof queryModule;
    routes?: (routes: ReactRouter.RouteObject[]) => void;
  } = {},
  compileReact = false,
) {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-compiled-"));
  roots.push(cwd);
  const dir = path.join(cwd, "src", "components", name);

  for (const [file, source] of Object.entries(layers)) {
    const target = path.join(dir, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, source);
  }

  // Each service a fixture reads is a service folder of its own, which calls the test's spy: the
  // read reaches it through the service's hook, as the app's reads do.
  for (const service of Object.keys(services)) {
    const index = path.join(cwd, "src", "services", service, "index.ts");
    mkdirSync(path.dirname(index), { recursive: true });
    writeFileSync(
      index,
      `import spies from "test:spies";\n${service === "auth" ? "export const profile = () => async (...input) => spies.services.auth(...input); export const permissions = () => person => person === undefined ? spies.services.auth() : person ?? { role: 'guest' };\n" : ""}export default () => (...input) => spies.services[${JSON.stringify(service)}](...input);\n`,
    );
  }

  const runtime = path.resolve(import.meta.dirname, "..");
  // The build plans reads once and passes the plan to each layer transform.
  const prepared = prepare(path.join(cwd, "src"));

  const plugin = framework({
    cwd,
    root: "src",
    runtime: path.join(runtime, "index.ts"),
  });

  const dependencies = new Map<string, unknown>([
    ["react", React],
    ["framework", formsRuntime],
    ["@everything-dies/paso-inferior", HookForm],
    ["react-hook-form", HookForm],
    ["effect", { Predicate, Schema }],
    [path.join(runtime, "forms.ts"), formsRuntime],
    [path.join(runtime, "boundary.tsx"), boundaries],
    [path.join(runtime, "snapshot.ts"), snapshots],
    [path.join(runtime, "platform.ts"), { connect }],
    ["react-router", ReactRouter],
    ["react-router/dom", ReactRouter],
    ["@tanstack/react-query", Query],
    [path.join(runtime, "queries.ts"), queryModule],
    [path.join(runtime, "loader.ts"), loaderRuntime],
    [path.join(runtime, "operations.ts"), operationsRuntime],
    [path.join(runtime, "interim.ts"), interimRuntime],
    [path.join(runtime, "acl.ts"), aclRuntime],
    [path.join(runtime, "handler-guard.ts"), handlersRuntime],
    [path.join(runtime, "handlers.ts"), handlersRuntime],
    [path.join(runtime, "route.ts"), route],
    [path.join(runtime, "prefetch.ts"), prefetch],
    [path.join(runtime, "environment.ts"), environment],
    [path.join(runtime, "failure.ts"), failureRuntime],
    [
      path.join(runtime, "session.ts"),
      { isBootstrapped, listener, restoreSession, Session, store },
    ],
    [path.join(runtime, "skins.ts"), skinsRuntime],
    [path.join(runtime, "style.ts"), styles],
    ["react-redux", Redux],
    ["react/jsx-runtime", JSXRuntime],
    ["react/compiler-runtime", CompilerRuntime],
    ["react-intl", ReactIntl],
    ["react-error-boundary", Boundary],
    // What the fixtures call to report what they did.
    ["test:spies", { __esModule: true, default: { services } }],
    [path.join(runtime, "clients.ts"), clientsRuntime],
    [path.join(runtime, "activity.ts"), activity],
    [path.join(runtime, "activity-hook.ts"), activity],
    [path.join(runtime, "errors.ts"), errors],
    [path.join(runtime, "i18n.ts"), messages],
    [path.join(runtime, "statechart.ts"), statechart],
    ["xstate", XState],
    ["@xstate/react", XStateReact],
    ...Object.entries(overrides).map(([file, module]): [string, unknown] => [
      path.join(runtime, file),
      module,
    ]),
  ]);

  const require = (importer: string, sourceId: string) => {
    const candidate = sourceId.startsWith(".")
      ? path.resolve(path.dirname(importer), sourceId)
      : sourceId;

    const resolved =
      existsSync(candidate) || !sourceId.startsWith(".")
        ? candidate
        : existsSync(`${candidate}.ts`)
          ? `${candidate}.ts`
          : candidate;

    const id = folders.isComponentFolder(path.join(cwd, "src"), resolved)
      ? (folders.findLayer(resolved, "render") ?? resolved)
      : resolved;

    if (dependencies.has(id)) return dependencies.get(id);

    if (id.endsWith(".json"))
      return { default: JSON.parse(readFileSync(id, "utf8")) };
    const virtual = id.startsWith("\0") ? id : "\0" + id;
    const generated = plugin.load.call({ addWatchFile() {} }, virtual);
    const source = generated ?? readFileSync(id, "utf8");

    const fields = generated
      ? source
      : (markFields(path.join(cwd, "src"), source, id)?.code ?? source);

    const interim = generated
      ? fields
      : (markInterim(
          {
            root: path.join(cwd, "src"),
            runtime: path.join(runtime, "index.ts"),
          },
          prepared.reached,
          fields,
          id,
        )?.code ?? fields);

    const marked = generated
      ? source
      : (markRoutes(
          {
            root: path.join(cwd, "src"),
            runtime: path.join(runtime, "index.ts"),
          },
          interim,
          id,
        )?.code ?? interim);

    const transformed = generated
      ? source
      : (plugin.transform.call(
          {
            addWatchFile() {},
            describeRead: find.bind(undefined, prepared),
            environment: { config: { mode: "development" } },
            error() {
              throw new Error(`Could not transform fixture ${id}`);
            },
          },
          marked,
          id,
        )?.code ?? marked);

    emitted.set(id, transformed);

    const optimized = compileReact
      ? transformSync(transformed, {
          babelrc: false,
          configFile: false,
          filename: id,
          parserOpts: { plugins: ["typescript", "jsx"] },
          plugins: [compiler],
        })?.code
      : transformed;

    if (!optimized) throw new Error(`Expected compiled code for ${id}.`);

    const { outputText } = ts.transpileModule(
      (
        optimized +
        (name === "root" && id === path.join(dir, "render.tsx")
          ? "\nexport { createFrameworkRoutes };"
          : "")
      ).replaceAll("import(", "request("),
      {
        compilerOptions: {
          jsx: ts.JsxEmit.ReactJSX,
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
        },
        fileName: id.endsWith(".tsx") ? id : "compiled.ts",
      },
    );

    const exports = {};
    dependencies.set(id, exports);
    new Function(
      "require",
      "exports",
      "request",
      // As a bundler does: development code, without hot updates.
      outputText
        .replaceAll("import.meta.env.DEV", "true")
        .replaceAll("import.meta.env.BASE_URL", '"/"')
        .replaceAll("import.meta.hot", "undefined"),
    )(
      require.bind(undefined, id),
      exports,
      request.bind(
        undefined,
        require,
        id,
        overrides["async.ts"],
        overrides.imports,
      ),
    );

    return exports;
  };

  const compiled = require("", path.join(dir, "render.tsx"));

  if (!isFixtureModule(compiled))
    throw new Error(`Expected a generated component for ${name}.`);

  if (overrides.routes && isRouterModule(compiled)) {
    const routes = compiled.createFrameworkRoutes({});
    const root = routes[0];

    const Providers = compiled.FrameworkProviders;

    if (root) root.element = <Providers>{root.element}</Providers>;
    overrides.routes(routes);
  }

  return compiled.default;
}

export const isRouterModule = (
  value: unknown,
): value is {
  createFrameworkRoutes: (props: FixtureProps) => ReactRouter.RouteObject[];
  FrameworkProviders: React.ComponentType<{ children?: React.ReactNode }>;
} =>
  value !== null &&
  typeof value === "object" &&
  "createFrameworkRoutes" in value &&
  typeof value.createFrameworkRoutes === "function";

/** A fixture import can delay or reject the read module without changing its query options. */
export const request = <Loaded,>(
  require: (importer: string, file: string) => Loaded,
  importer: string,
  override: (() => Promise<void>) | undefined,
  intercept: ((file: string) => Promise<void>) | undefined,
  file: string,
) => {
  const ready = intercept
    ? intercept(file)
    : override && /\/async(?:\/index)?\.ts$/.test(file)
      ? override()
      : proceed();

  return ready.then(require.bind(undefined, importer, file));
};

export const proceed = () => Promise.resolve();

/** The query cache every lazy folder reads its parts from, as Root provides it in the app. */
export const Provided = ({ children }: { children: React.ReactNode }) => (
  <Query.QueryClientProvider client={queries}>
    {children}
  </Query.QueryClientProvider>
);

/** What a boundary shows: the message of the error it caught. */
export const Caught = ({ error }: { error: unknown }) => (
  <p role="alert">{String(error)}</p>
);

/** The query cache inside an error boundary, as Root gives every folder in the app. */
export const Guarded = ({ children }: { children: React.ReactNode }) => (
  <Boundary.ErrorBoundary FallbackComponent={Caught}>
    <Provided>{children}</Provided>
  </Boundary.ErrorBoundary>
);

export const settle = () =>
  act(async () => {
    for (let i = 0; i < 6; i++) {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    }
  });

test("compiled render receives shaped props, keeps its state and language, and cascades one route answer", async () => {
  const Folder = compile("compiled-language", {
    "i18n.ts": 'export default { title: "English" };',
    "i18n/pt-br.json": '{"components/compiled-language/title":"Português"}',
    "props.ts":
      'export default (props) => { if (Object.hasOwn(props, "i18n")) throw new Error("Messages reached props"); return { label: props.label }; };',
    "render.tsx": `
      import { useState } from 'react';
      export default ({ className, i18n, label }) => {
        const [count, setCount] = useState(0);
        return <button className={className} onClick={() => setCount(count + 1)}>{i18n.title}:{label}:{count}</button>;
      };
    `,
  });

  const page = (locale: string, label: string) => (
    <Query.QueryClientProvider client={queries}>
      <messages.LocaleProvider locale={locale}>
        <React.Suspense>
          <Folder label={label} className="wide" />
        </React.Suspense>
      </messages.LocaleProvider>
    </Query.QueryClientProvider>
  );

  const shown = await act(async () => render(page("en", "first")));
  await settle();
  const button = shown.container.querySelector("button")!;
  expect(button.className).toBe("components/compiled-language wide");
  expect(button.textContent).toBe("English:first:0");
  await act(async () => button.click());
  await act(async () =>
    React.startTransition(() => shown.rerender(page("pt-BR", "next"))),
  );
  await settle();
  expect(shown.container.querySelector("button")).toBe(button);
  expect(button.textContent).toBe("Português:next:1");

  await verifyCascade();
});

test("the compiled error fallback retries the render’s read", async () => {
  const read = vi
    .fn<() => Promise<string>>()
    .mockImplementationOnce(() => {
      throw new Error("read failed");
    })
    .mockResolvedValue("ready");

  const Folder = compile(
    "compiled-retry/routes/index",
    {
      "async.ts": "export default ({ services }) => services.read();",
      "error.tsx":
        "export default ({ error, resetErrorBoundary }) => <button onClick={resetErrorBoundary}>{error.message}</button>;",
      "placeholder.tsx": "export default () => <span>Loading</span>;",
      "render.tsx": "export default ({ routes: { data } }) => <p>{data}</p>;",
    },
    { read },
  );

  const shown = await act(async () =>
    render(<Folder />, { onCaughtError: () => {}, wrapper: Provided }),
  );

  await settle();
  const button = shown.container.querySelector("button")!;
  expect(button.textContent).toBe("read failed");
  await act(async () => button.click());
  await settle();
  expect(shown.container.textContent).toBe("ready");
  expect(read).toHaveBeenCalledTimes(2);
});

test("compiled handlers receive the current props", async () => {
  const write = vi.fn<(label: string) => void>();

  const Folder = compile(
    "compiled-handlers",
    {
      "handlers.ts":
        'import spies from "test:spies";\nexport const save = ({ label }) => () => spies.services.write(label);',
      "render.tsx":
        "export default ({ handlers, label }) => <button onClick={handlers.save}>{label}</button>;",
    },
    { write },
  );

  const shown = await act(async () => render(<Folder label="first" />));

  const button = shown.container.querySelector("button")!;
  await act(async () => button.click());
  await act(async () => shown.rerender(<Folder label="second" />));
  await act(async () => button.click());
  expect(write.mock.calls).toEqual([["first"], ["second"]]);
});

test("the compiled placeholder and error fallback receive the props their component was given", async () => {
  const layers = {
    "async.ts": "export default ({ services }) => services.read();",
    "error.tsx":
      "export default ({ error, label }) => <p>{label}: {error.message}</p>;",
    "placeholder.tsx":
      "export default ({ label }) => <span>Loading {label}</span>;",
    "render.tsx": "export default ({ routes: { data } }) => <p>{data}</p>;",
  };

  const Waiting = compile("compiled-caller-waiting/routes/index", layers, {
    read: () => new Promise<string>(() => {}),
  });

  const waiting = await act(async () =>
    render(<Waiting label="first" />, { wrapper: Provided }),
  );

  await settle();
  expect(waiting.container.textContent).toBe("Loading first");

  const Failing = compile("compiled-caller-failing/routes/index", layers, {
    read: () => {
      throw new Error("read failed");
    },
  });

  const failing = await act(async () =>
    render(<Failing label="second" />, {
      onCaughtError: () => {},
      wrapper: Provided,
    }),
  );

  await settle();
  expect(failing.container.textContent).toBe("second: read failed");
});

// Each component with translations is wrapped by a provider of
// its own, holding only its messages, so react-intl's own hooks work in its layers.
test("the render, placeholder and error layer each read their own folder's messages through react-intl", async () => {
  const layers = {
    "async.ts": "export default ({ services }) => services.read();",
    "error.tsx": `
      import { useIntl } from 'react-intl';
      export default ({ i18n }) => {
        const provided = useIntl();
        return <p>{i18n.failed}|{Object.keys(provided.messages).join(",")}</p>;
      };
    `,
    "i18n.ts":
      'export default { failed: "Failed", loading: "Loading", title: "Title" };',
    "placeholder.tsx": `
      import { useIntl } from 'react-intl';
      export default ({ i18n }) => {
        const provided = useIntl();
        return <span>{i18n.loading}|{Object.keys(provided.messages).join(",")}</span>;
      };
    `,
    "render.tsx": `
      import { useIntl } from 'react-intl';
      export default ({ routes: { data }, i18n, intl }) => {
        const provided = useIntl();
        return <p>{i18n.title}|{data}|{String(provided === intl)}|{Object.keys(provided.messages).join(",")}</p>;
      };
    `,
  };

  const ids = [
    "components/compiled-provided-%s/routes/index/failed",
    "components/compiled-provided-%s/routes/index/loading",
    "components/compiled-provided-%s/routes/index/title",
  ];

  const own = (name: string) =>
    ids.map((id) => id.replace("%s", name)).join(",");

  const receive = vi.fn<(resolve: (value: string) => void) => void>();
  const answer = new Promise<string>(receive);
  const [resolve] = receive.mock.calls[0] ?? [];

  if (!resolve) throw new Error("Expected the read's resolver.");

  const Waiting = compile("compiled-provided-waiting/routes/index", layers, {
    read: () => answer,
  });

  const waiting = await act(async () =>
    render(<Waiting />, { wrapper: Provided }),
  );

  await settle();
  expect(waiting.container.textContent).toBe(`Loading|${own("waiting")}`);

  await act(async () => resolve("ready"));
  await settle();
  expect(waiting.container.textContent).toBe(
    `Title|ready|true|${own("waiting")}`,
  );

  const Failing = compile("compiled-provided-failing/routes/index", layers, {
    read: () => {
      throw new Error("read failed");
    },
  });

  const failing = await act(async () =>
    render(<Failing />, { onCaughtError: () => {}, wrapper: Provided }),
  );

  await settle();
  expect(failing.container.textContent).toBe(`Failed|${own("failing")}`);
});

export { compile, isFixtureModule };

export const readSession = (name: string) => {
  const value: unknown = (
    store.getState() as unknown as Record<string, unknown>
  )[name];

  if (!Predicate.isString(value))
    throw new Error(`Missing session value: ${name}`);

  return value;
};

export const restore = (locale: string): UnknownAction =>
  store.dispatch({
    key,
    payload: { "settings/i18n/locale": locale },
    type: "persist/REHYDRATE",
  });

export const complete = () => Promise.resolve("ready");

test("suspending queries load the current locale before the consumer render reads its messages", async () => {
  const previous = readSession("settings/i18n/locale");
  restore("pt-BR");
  expect(readSession("settings/i18n/locale")).toBe("pt-BR");

  const Folder = compile(
    "compiled-prefetch",
    {
      "async.ts": "export default ({ services }) => services.read();",
      "i18n.ts": 'export default { title: "English" };',
      "i18n/pt-br.json": '{"components/compiled-prefetch/title":"Português"}',
      "render.tsx": `
      import { queries } from ${JSON.stringify(path.resolve(import.meta.dirname, "../queries.ts"))};
      export default ({ className, i18n, intl, locale }) => {
        if (!queries.getQueryData(["framework", "messages", "components/compiled-prefetch", locale])) throw new Error("Messages were not prefetched");
        return <p className={className}>{i18n.title}:{intl.locale}</p>;
      };
    `,
    },
    { read: complete },
  );

  try {
    const shown = await act(async () =>
      render(
        <Query.QueryClientProvider client={queries}>
          <messages.LocaleProvider locale="pt-BR">
            <React.Suspense fallback={<span>Loading</span>}>
              <Folder />
            </React.Suspense>
          </messages.LocaleProvider>
        </Query.QueryClientProvider>,
      ),
    );

    await settle();
    expect(shown.container.textContent).toBe("Português:pt-BR");
    expect(
      queries.getQueryData([
        "framework",
        "messages",
        "components/compiled-prefetch",
        "en-US",
      ]),
    ).toBeUndefined();
  } finally {
    restore(previous);
  }
});

export const selectionLayers = {
  "async.ts": "export default () => Promise.resolve('ready');",
  "i18n.ts": 'export default { title: "English" };',
  "i18n/pt-br.json": '{"components/compiled-selection/title":"Português"}',
  "placeholder.tsx": `
    import application from "test:spies";
    export default () => {
      application.services.wait();
      return <span>Waiting</span>;
    };
  `,
  "render.tsx": `
    import application from "test:spies";
    export default ({ i18n, locale }) => {
      application.services.observe();
      return <p>{i18n.title}:{locale}</p>;
    };
  `,
  "style/skins/atelier.ts": 'export default () => "color: white;";',
  "style/skins/default.ts": 'export default () => "color: black;";',
};

export const selectSkin = (skin: string): UnknownAction =>
  store.dispatch({
    key,
    payload: { "settings/style/skin": skin },
    type: "persist/REHYDRATE",
  });

export const showSelection = (
  Folder: React.ComponentType<FixtureProps>,
  locale: string,
) => (
  <Redux.Provider store={store}>
    <Query.QueryClientProvider client={queries}>
      <messages.LocaleProvider locale={locale}>
        <Folder />
      </messages.LocaleProvider>
    </Query.QueryClientProvider>
  </Redux.Provider>
);

test("a new pair of cached messages and skin never invokes the folder placeholder", async () => {
  const previous = readSession("settings/style/skin");
  selectSkin("default");
  const observe = vi.fn<() => void>();
  const wait = vi.fn<() => void>();

  const Folder = compile("compiled-selection", selectionLayers, {
    observe,
    wait,
  });

  const shown = render(showSelection(Folder, "en-US"));

  try {
    await settle();
    await act(async () => shown.rerender(showSelection(Folder, "pt-BR")));
    await settle();
    await act(async () => shown.rerender(showSelection(Folder, "en-US")));
    await act(async () => selectSkin("atelier"));
    await settle();
    const paragraph = shown.getByText("English:en-US");
    wait.mockClear();

    await act(async () => shown.rerender(showSelection(Folder, "pt-BR")));

    expect(wait).not.toHaveBeenCalled();
    expect(shown.queryByText("Waiting")).toBeNull();
    expect(shown.getByText("Português:pt-BR")).toBe(paragraph);
  } finally {
    selectSkin(previous);
  }
});

test("a skin-only switch leaves the compiled render uncalled", async () => {
  const previous = readSession("settings/style/skin");
  selectSkin("default");
  const observe = vi.fn<() => void>();
  const wait = vi.fn<() => void>();

  const Folder = compile("compiled-selection", selectionLayers, {
    observe,
    wait,
  });

  const shown = render(showSelection(Folder, "en-US"));

  try {
    await settle();
    observe.mockClear();
    await act(async () => selectSkin("atelier"));
    await settle();

    expect(observe).not.toHaveBeenCalled();
    expect(shown.getByText("English:en-US")).toBeDefined();
  } finally {
    selectSkin(previous);
  }
});

test("a locale switch gives the compiled render new messages and their formatter", async () => {
  const previous = readSession("settings/style/skin");
  selectSkin("default");
  const observe = vi.fn<() => void>();
  const wait = vi.fn<() => void>();

  const Folder = compile("compiled-selection", selectionLayers, {
    observe,
    wait,
  });

  const shown = render(showSelection(Folder, "en-US"));

  try {
    await settle();
    observe.mockClear();
    await act(async () => shown.rerender(showSelection(Folder, "pt-BR")));
    await settle();

    expect(observe).toHaveBeenCalledTimes(1);
    expect(shown.getByText("Português:pt-BR")).toBeDefined();
  } finally {
    selectSkin(previous);
  }
});

export const keptLayers = {
  "async.ts": "export default () => Promise.resolve('ready');",
  "i18n.ts": 'export default { loading: "Loading", title: "English" };',
  "i18n/pt-br.json":
    '{"components/compiled-kept/loading":"Carregando","components/compiled-kept/title":"Português"}',
  "placeholder.tsx": `
    import application from "test:spies";
    export default ({ i18n }) => {
      application.services.place(i18n.loading);
      return <span>{i18n.loading}</span>;
    };
  `,
  "render.tsx":
    "export default ({ i18n, locale }) => <p>{i18n.title}:{locale}</p>;",
};

export const showKept = (
  Folder: React.ComponentType<FixtureProps>,
  locale: string,
) => (
  <Query.QueryClientProvider client={queries}>
    <messages.LocaleProvider locale={locale}>
      <React.Suspense fallback={<span>Above</span>}>
        <Folder />
      </React.Suspense>
    </messages.LocaleProvider>
  </Query.QueryClientProvider>
);

test("before any messages have loaded, the placeholder waits for them instead of showing the source's", async () => {
  const previous = readSession("settings/i18n/locale");
  restore("pt-BR");
  const place = vi.fn<(loading: string) => void>();

  try {
    const Folder = compile("compiled-kept", keptLayers, { place });
    const shown = render(showKept(Folder, "pt-BR"));

    expect(shown.queryByText("Loading")).toBeNull();

    await settle();
    expect(shown.getByText("Português:pt-BR")).toBeDefined();
    expect(place).not.toHaveBeenCalledWith("Loading");
  } finally {
    restore(previous);
  }
});

export const retryLayers = {
  "async.ts": "export default () => Promise.resolve('ready');",
  "error.tsx":
    "export default ({ error, resetErrorBoundary }) => <button onClick={resetErrorBoundary}>{error.message}</button>;",
  "placeholder.tsx": "export default () => <span>Loading</span>;",
  "render.tsx": "export default ({ routes: { data } }) => <p>{data}</p>;",
  "style/skins/atelier.ts": 'export default () => "color: white;";',
  "style/skins/default.ts": 'export default () => "color: black;";',
};

export const partLayers = {
  ...retryLayers,
  "error.tsx":
    "export default ({ error, part, resetErrorBoundary }) => <button onClick={resetErrorBoundary}>{part ?? 'none'}: {error.message}</button>;",
};

export async function showPart(
  name: string,
  layers: Record<string, string>,
  services: Parameters<typeof compile>[2],
  overrides: Parameters<typeof compile>[3],
) {
  const Folder = compile(`${name}/routes/index`, layers, services, overrides);
  const shown = render(showSelection(Folder, "en-US"));

  await settle();

  return shown.container.querySelector("button")?.textContent;
}

test("the error layer is told which part failed", async () => {
  const previous = readSession("settings/style/skin");
  selectSkin("default");

  try {
    expect(
      await showPart(
        "compiled-part-read",
        {
          ...partLayers,
          "async.ts": "export default ({ services }) => services.read();",
        },
        {
          read: () => Promise.reject(new Error("read failed")),
        },
        {},
      ),
    ).toBe("read: read failed");

    expect(
      await showPart(
        "compiled-part-thrown",
        {
          ...partLayers,
          "render.tsx":
            "export default () => { throw new Error('thrown while rendering'); };",
        },
        {},
        {},
      ),
    ).toBe("none: thrown while rendering");
  } finally {
    selectSkin(previous);
  }
});

test("a folder's state.ts runs as a statechart: the render reads its flags and context, and its handlers send events", async () => {
  const signals: AbortSignal[] = [];

  const detail = vi.fn<(id: string, signal: AbortSignal) => Promise<string>>(
    (id, signal) => {
      signals.push(signal);

      return Promise.resolve(`Detail of ${id}`);
    },
  );

  const Folder = compile(
    "compiled-charted",
    {
      "handlers.ts":
        'export const choose = ({ state }) => () => state.send({ id: "second", type: "choose" });',
      "render.tsx":
        'export default ({ handlers, state }) => <button onClick={handlers.choose}>{state.reading ? "Reading " + state.context.chosen : state.context.detail}</button>;',
      "state.ts": `
        export const context = ({ input }) => ({ chosen: input.label, detail: undefined });
        export const choose = ({ event: { id } }) => ({ chosen: id, detail: undefined });
        export const readChosen = ({ context: { chosen } }) => chosen;
        export const keepDetail = ({ event: { output } }) => ({ detail: output });
        export default ({ services }) => ({
          reading: {
            invoke: { input: readChosen, onDone: { actions: keepDetail, target: "shown" }, src: services.detail },
          },
          shown: { on: { choose: { actions: choose, target: "reading" } } },
        });
      `,
    },
    { detail },
  );

  const shown = render(<Folder label="first" />, { wrapper: Guarded });

  expect(await shown.findByText("Detail of first")).toBeDefined();

  await act(async () => {
    shown.getByRole("button").click();
    await Promise.resolve();
  });

  expect(await shown.findByText("Detail of second")).toBeDefined();
  expect(detail.mock.calls.map(([id]) => id)).toEqual(["first", "second"]);
  expect(signals.map(isLive)).toEqual([true, true]);
});

/** Whether XState handed the operation a signal it has not aborted: the read finished first. */
export const isLive = (signal: AbortSignal) => !signal.aborted;

export const describeAddress = (page: string, name = "Ada") => [
  "framework",
  "read",
  "components/chart-address/routes/:name",
  { params: { name }, search: { page } },
];

export async function mountAddress(page: string) {
  queries.setQueryData(describeAddress("1"), "page 1");
  queries.setQueryData(describeAddress("7"), "page 7");
  queries.setQueryData(describeAddress("7", "Grace"), "Grace page 7");
  const receive = vi.fn<(answer: string) => void>();
  const actors = vi.fn<(actor: XState.AnyActorRef) => void>();

  const Folder = compile(
    "chart-address/routes/:name",
    {
      "async.ts": `
        export const select = () => "selected read";
        export const query = { select, staleTime: Infinity };
        export default ({ params: { name }, search: { page }, services: { read } }) => read(name, page);
      `,
      "render.tsx":
        "export default ({ state: { context: { answer } } }) => <p>{answer}</p>;",
      "state.ts": `
        import spies from "test:spies";
        export const context = ({ self }) => { spies.services.capture(self); return { answer: "waiting" }; };
        export const keep = (receive, { event: { data } }) => { receive(data); return { answer: data }; };
        export default ({ services: { receive } }) => ({ following: { on: { read: { actions: keep.bind(undefined, receive) } } } });
      `,
    },
    { capture: actors, read: resolveAddress, receive },
  );

  const router = ReactRouter.createMemoryRouter(
    [
      {
        element: (
          <Guarded>
            <Folder />
          </Guarded>
        ),
        path: "/people/:name",
      },
    ],
    { initialEntries: [`/people/Ada?page=${page}`] },
  );

  const shown = await act(renderAddress.bind(undefined, router));
  await settle();

  return { actors, receive, router, shown };
}

export async function verifyOwnAddress() {
  const { receive, router, shown } = await mountAddress("7");

  try {
    expect(receive.mock.calls).toEqual([["page 7"]]);
    expect(shown.container.textContent).toBe("page 7");
  } finally {
    shown.unmount();
    router.dispose();
  }
}

export async function verifyFormerAddress() {
  const { receive, router, shown } = await mountAddress("1");

  try {
    await act(router.navigate.bind(router, "/people/Ada?page=7"));
    await settle();
    receive.mockClear();
    await act(
      queries.setQueryData.bind(
        queries,
        describeAddress("1"),
        "old address update",
      ),
    );
    await settle();
    expect(receive).not.toHaveBeenCalled();
    expect(shown.container.textContent).toBe("page 7");
  } finally {
    shown.unmount();
    router.dispose();
  }
}

export async function verifyMovingAddress() {
  const { actors, receive, router, shown } = await mountAddress("1");
  const actor = actors.mock.calls.at(-1)?.[0];

  try {
    expect(actor).toBeDefined();
    await act(router.navigate.bind(router, "/people/Ada?page=7"));
    await settle();
    expect(shown.container.textContent).toBe("page 7");
    expect(actors.mock.calls.at(-1)?.[0]).toBe(actor);
    await act(router.navigate.bind(router, "/people/Grace?page=7"));
    await settle();
    expect(shown.container.textContent).toBe("Grace page 7");
    await act(
      queries.setQueryData.bind(
        queries,
        describeAddress("7", "Grace"),
        "Grace page 7 update",
      ),
    );
    await settle();
    expect(shown.container.textContent).toBe("Grace page 7 update");
    expect(actors.mock.calls.at(-1)?.[0]).toBe(actor);
    expect(actors).toHaveBeenCalledTimes(1);
    expect(receive.mock.calls).toEqual([
      ["page 1"],
      ["page 7"],
      ["Grace page 7"],
      ["Grace page 7 update"],
    ]);
  } finally {
    shown.unmount();
    router.dispose();
  }
}

test(
  "a compiled chart first receives only its exact cached address",
  verifyOwnAddress,
);

test(
  "a compiled chart ignores updates from its former address",
  verifyFormerAddress,
);

test(
  "a mounted chart follows search and parameter changes with the same actor",
  verifyMovingAddress,
);

export const reviseChart = (node: HTMLElement | null) => {
  if (node)
    queries.setQueryData(
      ["framework", "read", "components/chart-mount/components/chart"],
      "current",
    );
};

export async function verifyChartMount(cached: boolean) {
  const pending = Promise.withResolvers<string>();
  const read = vi.fn<() => Promise<string>>().mockReturnValue(pending.promise);
  const parent = vi.fn<() => void>();
  const chart = vi.fn<() => void>();
  const map = vi.fn<() => void>();
  const parentMounted = vi.fn<React.RefCallback<HTMLElement>>();
  const chartMounted = vi.fn<React.RefCallback<HTMLElement>>(reviseChart);
  const receive = vi.fn<(value: string) => void>();
  const mapMounted = vi.fn<React.RefCallback<HTMLElement>>();
  const flowing = vi.spyOn(statechart, "useStatechart");

  if (cached)
    queries.setQueryData(
      ["framework", "read", "components/chart-mount/components/chart"],
      "initial",
    );

  const Folder = compile(
    "chart-mount",
    {
      "components/chart/async.ts":
        'export const select = () => "answer"; export const query = { select, staleTime: Infinity }; export default ({ services: { read } }) => read();',
      "components/chart/render.tsx":
        'import spies from "test:spies"; export default ({ routes: { data }, state: { context: { answer } } }) => { spies.services.chart(); return <p ref={spies.services.chartMounted}>{answer}:{data}</p>; };',
      "components/chart/state.ts":
        'export const context = () => ({ answer: "current" }); export const notify = (receive, { event: { data } }) => { receive(data); return { answer: data }; }; export default ({ services: { receive } }) => ({ ready: { on: { read: { actions: notify.bind(undefined, receive) } } } });',
      "components/map/render.tsx":
        'import spies from "test:spies"; export default () => { spies.services.map(); return <aside ref={spies.services.mapMounted}>Map</aside>; };',
      "placeholder.tsx": "export default () => <p>Waiting</p>;",
      "render.tsx":
        'import Chart from "./components/chart"; import Map from "./components/map"; import spies from "test:spies"; export default () => { spies.services.parent(); return <main ref={spies.services.parentMounted}><Map /><Chart /></main>; };',
    },
    {
      chart,
      chartMounted,
      map,
      mapMounted,
      parent,
      parentMounted,
      read,
      receive,
    },
    {},
    true,
  );

  const shown = await act(
    render.bind(
      undefined,
      <Guarded>
        <Folder />
      </Guarded>,
    ),
  );

  await settle();
  expect(chart).toHaveBeenCalledTimes(cached ? 1 : 0);
  expect(read).toHaveBeenCalledTimes(cached ? 0 : 1);
  act(pending.resolve.bind(undefined, "initial"));
  await settle();
  const renders = flowing.mock.calls.length;
  flowing.mockRestore();
  expect(shown.getByText("current:answer")).toBeDefined();
  expect(parent).toHaveBeenCalledTimes(1);
  expect(map).toHaveBeenCalledTimes(1);
  expect(chart).toHaveBeenCalledTimes(1);
  expect(receive.mock.calls).toEqual([["current"]]);
  expect(parentMounted).toHaveBeenCalledTimes(1);
  expect(mapMounted).toHaveBeenCalledTimes(1);
  expect(chartMounted).toHaveBeenCalledTimes(1);
  expect(renders).toBe(1);
}

test.each([true, false])(
  "a compiled chart mounts once without parent or sibling work (cached: %s)",
  verifyChartMount,
);

/** A detail operation that answers at once. */
export const readDetail = (id: string) => Promise.resolve(`Detail of ${id}`);

export const chartedLayers = (persist: boolean) => ({
  "async.ts": "export const detail = ({ services: { detail } }) => detail;",
  "handlers.ts":
    'export const choose = ({ state }) => () => state.send({ id: "second", type: "choose" });',
  "render.tsx":
    'export default ({ handlers, state }) => <button onClick={handlers.choose}>{state.reading ? "Reading " + state.context.chosen : state.context.detail}</button>;',
  "state.ts": `
    ${persist ? "export const persist = true;" : ""}
    export const context = ({ input }) => ({ chosen: input.label, detail: undefined });
    export const choose = ({ event: { id } }) => ({ chosen: id, detail: undefined });
    export const readChosen = ({ context: { chosen } }) => chosen;
    export const keepDetail = ({ event: { output } }) => ({ detail: output });
    export default ({ async: { detail } }) => ({
      reading: {
        invoke: { input: readChosen, onDone: { actions: keepDetail, target: "shown" }, src: detail },
      },
      shown: { on: { choose: { actions: choose, target: "reading" } } },
    });
  `,
});

/** Mounts the folder, chooses the second item, and leaves: what the person did before coming back. */
export const chooseAndLeave = async (
  Folder: React.ComponentType<FixtureProps>,
) => {
  const shown = render(<Folder label="first" />, { wrapper: Guarded });

  expect(await shown.findByText("Detail of first")).toBeDefined();

  await act(async () => {
    shown.getByRole("button").click();
    await Promise.resolve();
  });

  expect(await shown.findByText("Detail of second")).toBeDefined();
  shown.unmount();
};

test("a flow whose state.ts persists comes back as it was left, from the tab's storage, without reading again", async () => {
  sessionStorage.clear();
  const detail = vi.fn<typeof readDetail>(readDetail);
  const Folder = compile("compiled-kept", chartedLayers(true), { detail });

  await chooseAndLeave(Folder);

  const again = render(<Folder label="first" />, { wrapper: Guarded });

  expect(again.getByRole("button").textContent).toBe("Detail of second");
  await settle();
  expect(detail.mock.calls.map(([id]) => id)).toEqual(["first", "second"]);
  expect(sessionStorage.length).toBe(1);
});

test("a flow whose state.ts does not persist starts anew when its component comes back", async () => {
  sessionStorage.clear();
  const detail = vi.fn<typeof readDetail>(readDetail);
  const Folder = compile("compiled-fresh", chartedLayers(false), { detail });

  await chooseAndLeave(Folder);

  const again = render(<Folder label="first" />, { wrapper: Guarded });

  expect(await again.findByText("Detail of first")).toBeDefined();
  expect(detail.mock.calls.map(([id]) => id)).toEqual([
    "first",
    "second",
    "first",
  ]);
  expect(sessionStorage.length).toBe(0);
});

test("the props layer's output reaches the flow, its checks, the handlers and the render; what it leaves out reaches none of them", async () => {
  const Folder = compile("compiled-prepared", {
    "handlers.ts":
      'export const rename = ({ label, state, title }) => () => state.send({ id: title + ":" + String(label), type: "rename" });',
    "props.ts":
      "export default ({ label }) => ({ title: label.toUpperCase() });",
    "render.tsx":
      'export default ({ handlers, label, state, title }) => <button onClick={handlers.rename}>{String(label)}/{title}/{state.context.name}/{state.FIRST ? "named by the props" : "unnamed"}</button>;',
    "state.ts": `
      export const context = ({ input: { title } }) => ({ name: title });
      export const isOwn = ({ event: { id }, props: { title } }) => id.startsWith(title);
      export const rename = ({ event: { id } }) => ({ name: id });
      export default ({ props: { title } }) => ({ [title]: { on: { rename: { actions: rename, guard: isOwn } } } });
    `,
  });

  const shown = render(<Folder label="first" />, { wrapper: Guarded });

  expect(shown.getByRole("button").textContent).toBe(
    "undefined/FIRST/FIRST/named by the props",
  );

  await act(async () => {
    shown.getByRole("button").click();
    await Promise.resolve();
  });

  expect(shown.getByRole("button").textContent).toBe(
    "undefined/FIRST/FIRST:undefined/named by the props",
  );
});

/** Whether the plugin wrote a call to, or an import of, the flow's hook into a file. */
export const mentionsStatechart = (code: string) =>
  code.includes("useStatechart");

test("a folder with only a state.ts and a render calls its flow; a folder without a state.ts mentions none", () => {
  const Charted = compile("compiled-state-only", {
    "render.tsx":
      'export default ({ state }) => <p>{state.idle ? "idle" : "elsewhere"}</p>;',
    "state.ts": "export default () => ({ idle: {} });",
  });

  expect(render(<Charted />, { wrapper: Guarded }).container.textContent).toBe(
    "idle",
  );
  cleanup();
  emitted.clear();

  const Plain = compile("compiled-stateless", {
    "render.tsx": "export default () => <p>plain</p>;",
  });

  expect(render(<Plain />, { wrapper: Guarded }).container.textContent).toBe(
    "plain",
  );
  expect([...emitted.values()].some(mentionsStatechart)).toBe(false);
});

/** Two branches that each hold a state named `idle`; the render shows every flag it reads. */
export const twinLayers = (first: string, second: string) => ({
  "handlers.ts":
    'export const move = ({ state }) => () => state.send({ type: "move" });',
  "render.tsx":
    'export default ({ handlers, state }) => <button onClick={handlers.move}>{["idle", "editing", "reviewing"].filter((name) => state[name]).join(",")}</button>;',
  "state.ts": `export default () => ({
    ${first}: { on: { move: "${second}" }, states: { idle: {} } },
    ${second}: { states: { idle: {} } },
  });`,
});

test("a name that several states share is true while any of them is active, whichever branch is declared last", async () => {
  for (const [first, second] of [
    ["editing", "reviewing"],
    ["reviewing", "editing"],
  ] as const) {
    const Folder = compile(
      `compiled-twins-${first}`,
      twinLayers(first, second),
    );

    const shown = render(<Folder />, { wrapper: Guarded });
    const button = shown.getByRole("button");

    expect(button.textContent).toBe(`idle,${first}`);

    await act(async () => {
      button.click();
      await Promise.resolve();
    });

    expect(button.textContent).toBe(`idle,${second}`);
    cleanup();
  }
});

test("a name that two parallel regions share stays true while either region is in it", async () => {
  const Folder = compile("compiled-parallel-twins", {
    "handlers.ts":
      'export const work = ({ state }) => () => state.send({ type: "work" });',
    "render.tsx":
      "export default ({ handlers, state }) => <button onClick={handlers.work}>{String(state.idle)}/{String(state.busy)}</button>;",
    "state.ts": `export default () => ({
      both: {
        type: "parallel",
        states: {
          left: { states: { idle: {} } },
          right: { states: { idle: { on: { work: "busy" } }, busy: {} } },
        },
      },
    });`,
  });

  const button = render(<Folder />, { wrapper: Guarded }).getByRole("button");

  expect(button.textContent).toBe("true/false");

  await act(async () => {
    button.click();
    await Promise.resolve();
  });

  expect(button.textContent).toBe("true/true");
});

export const keptGetItem = Storage.prototype.getItem;
export const keptSetItem = Storage.prototype.setItem;

/** The tab's storage when site data is blocked: reading it throws. */
export function refuseRead(this: Storage, key: string) {
  if (this === sessionStorage)
    throw new DOMException("Storage is unavailable", "SecurityError");

  return keptGetItem.call(this, key);
}

/** The tab's storage when it is full: writing to it throws. */
export function refuseWrite(this: Storage, key: string, value: string) {
  if (this === sessionStorage)
    throw new DOMException("Storage quota exceeded", "QuotaExceededError");

  keptSetItem.call(this, key, value);
}

test("a flow that persists shows the error layer when the tab's storage refuses the read", async () => {
  sessionStorage.clear();
  const detail = vi.fn<typeof readDetail>(readDetail);

  const Folder = compile("compiled-refused-read", chartedLayers(true), {
    detail,
  });

  const reading = vi
    .spyOn(Storage.prototype, "getItem")
    .mockImplementation(refuseRead);

  try {
    const shown = render(<Folder label="first" />, { wrapper: Guarded });

    expect((await shown.findByRole("alert")).textContent).toContain(
      "Storage is unavailable",
    );
  } finally {
    reading.mockRestore();
  }
});

test("a flow that persists shows the error layer when the tab's storage refuses the write", async () => {
  sessionStorage.clear();
  const detail = vi.fn<typeof readDetail>(readDetail);

  const Folder = compile("compiled-refused-write", chartedLayers(true), {
    detail,
  });

  const writing = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(refuseWrite);

  try {
    const shown = render(<Folder label="first" />, { wrapper: Guarded });

    expect((await shown.findByRole("alert")).textContent).toContain(
      "Storage quota exceeded",
    );
  } finally {
    writing.mockRestore();
  }
});

test("a flow that does not persist never touches the tab's storage, so a refused storage changes nothing", async () => {
  const detail = vi.fn<typeof readDetail>(readDetail);
  const Folder = compile("compiled-unstored", chartedLayers(false), { detail });

  const reading = vi
    .spyOn(Storage.prototype, "getItem")
    .mockImplementation(refuseRead);

  const writing = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(refuseWrite);

  try {
    const shown = render(<Folder label="first" />, { wrapper: Guarded });

    expect(await shown.findByText("Detail of first")).toBeDefined();
    expect(shown.queryByRole("alert")).toBeNull();
  } finally {
    reading.mockRestore();
    writing.mockRestore();
  }
});

/** A detail operation that fails. */
export const refuseDetail = (id: string) =>
  Promise.reject(new Error(`No detail for ${id}`));

test("a flow's failure that no transition handles reaches the error layer", async () => {
  const detail = vi.fn<typeof refuseDetail>(refuseDetail);

  const Folder = compile(
    "compiled-failing-flow",
    {
      "render.tsx":
        'export default ({ state }) => <p>{state.reading ? "Reading" : "Shown"}</p>;',
      "state.ts": `
        export const readChosen = ({ props: { label } }) => label;
        export default ({ services }) => ({
          reading: { invoke: { input: readChosen, onDone: { target: "shown" }, src: services.detail } },
          shown: {},
        });
      `,
    },
    { detail },
  );

  const shown = render(<Folder label="first" />, { wrapper: Guarded });

  expect((await shown.findByRole("alert")).textContent).toContain(
    "No detail for first",
  );
});

export const completeCascade = () => Promise.resolve({ label: "shared" });

export function verifyLanguage() {
  for (const form of ["state.ts", "state/index.ts"]) {
    for (const input of [
      "{ props: { locale } }",
      "{ props: { intl: { locale } } }",
      "{ props }",
    ]) {
      const value = input === "{ props }" ? "props.locale" : "locale";

      const Folder = compile("compiled-flow-language", {
        [form]: `export default (${input}) => ({ [${value}]: {} });`,
        "render.tsx":
          'export default ({ state }) => <p>{String(state["pt-BR"])}</p>;',
      });

      const shown = render(
        <ReactIntl.IntlProvider locale="pt-BR">
          <Guarded>
            <Folder />
          </Guarded>
        </ReactIntl.IntlProvider>,
      );

      // `{ props }` read as `props.locale` names nothing: the folder's files decide, and this folder has no i18n file.
      expect(shown.container.textContent).toBe(
        input === "{ props }" ? "undefined" : "true",
      );
      cleanup();
    }
  }
}

test(
  "a flow receives the language inputs it names from the provider on first mount",
  verifyLanguage,
);

export const click = async (button: HTMLElement) => button.click();

export const showCascade = async (Folder: React.ComponentType<FixtureProps>) =>
  render(
    <ReactIntl.IntlProvider locale="en">
      <Guarded>
        <Folder />
      </Guarded>
    </ReactIntl.IntlProvider>,
  );

export const verifyCascade = async () => {
  const read = vi.fn<() => Promise<{ label: string }>>(completeCascade);

  const Folder = compile(
    "app/routes/report",
    {
      "async.ts": "export default ({ services }) => services.read();",
      "components/child/handlers.ts":
        'import { show } from "./helpers.ts"; export const choose = ({ routes: { data: { label } } }) => show.bind(undefined, label);',
      "components/child/helpers.ts":
        "export const show = (label, event) => { event.currentTarget.textContent = label; };",
      "components/child/props.ts":
        "export default ({ routes: { data: { label } } }) => ({ label });",
      "components/child/render.tsx":
        "export default ({ handlers, label, state }) => <button onClick={handlers.choose}>{label}:{String(state.shared)}</button>;",
      "components/child/state.ts":
        "export default ({ routes: { data: { label } } }) => ({ [label]: {} });",
      "props.ts":
        'export default ({ routes: { data: { label } }, ...incoming }) => { if (Object.hasOwn(incoming, "async")) throw new Error("Async reached props"); return { label }; };',
      "render.tsx":
        'import Child from "./components/child"; export default ({ label, ...incoming }) => { if (Object.hasOwn(incoming, "async")) throw new Error("Async reached render"); return <p>{label}/<Child /></p>; };',
    },
    { read },
  );

  const shown = await act(showCascade.bind(undefined, Folder));

  await settle();

  expect(shown.container.textContent).toBe("shared/shared:true");
  const button = shown.getByRole("button", { name: "shared:true" });

  await act(click.bind(undefined, button));

  expect(shown.container.textContent).toBe("shared/shared");
  expect(read).toHaveBeenCalledTimes(1);
};

export async function verifyUnread() {
  const read = vi.fn<typeof completeCascade>(completeCascade);

  const Folder = compile(
    "compiled-unread",
    {
      "async.ts": "export default ({ services }) => services.read();",
      "render.tsx": "export default () => <p>Ready</p>;",
    },
    { read },
  );

  const shown = await act(
    render.bind(undefined, <Folder />, { wrapper: Guarded }),
  );

  expect(await shown.findByText("Ready")).toBeDefined();
  expect(read).toHaveBeenCalledTimes(1);
}

test(
  "a declared async read starts when the render leaves its answer unread",
  verifyUnread,
);

export async function verifyScope() {
  const Folder = compile("compiled-descendant-messages", {
    "components/child/render.tsx":
      'import { useIntl } from "react-intl"; export default () => <p>{useIntl().formatMessage({ id: "components/compiled-descendant-messages/title" })}</p>;',
    "i18n.ts": 'export default { title: "Scoped" };',
    "render.tsx":
      'import Child from "./components/child"; export default () => <Child />;',
  });

  const shown = await act(
    render.bind(undefined, <Folder />, { wrapper: Guarded }),
  );

  expect(await shown.findByText("Scoped")).toBeDefined();
}

test("an unread catalog still provides messages to descendants", verifyScope);

export const ignoreCaught = () => undefined;

export async function verifyRetry() {
  const read = vi
    .fn<typeof completeCascade>(completeCascade)
    .mockRejectedValueOnce(new Error("Try again"));

  const Folder = compile(
    "compiled-descendant-retry",
    {
      "components/child/async.ts":
        "export default ({ services }) => services.read();",
      "components/child/render.tsx": "export default () => <p>Recovered</p>;",
      "error.tsx":
        "export default ({ error, resetErrorBoundary }) => <button onClick={resetErrorBoundary}>{error.message}</button>;",
      "render.tsx":
        'import Child from "./components/child"; export default () => <Child />;',
    },
    { read },
  );

  const shown = await act(
    render.bind(undefined, <Folder />, {
      onCaughtError: ignoreCaught,
      wrapper: Provided,
    }),
  );

  const retry = await shown.findByRole("button");
  expect(retry.textContent).toBe("Try again");
  await act(click.bind(undefined, retry));
  expect(await shown.findByText("Recovered")).toBeDefined();
  expect(read).toHaveBeenCalledTimes(2);
}

test(
  "a parent boundary resets a descendant's failed query without its own read",
  verifyRetry,
);

export function verifyMetadata() {
  for (const nested of [false, true]) {
    const Folder = compile("compiled-metadata", {
      [nested ? "handlers/index.ts" : "handlers.ts"]:
        "export type Click = () => void;",
      [nested ? "props/index.ts" : "props.ts"]:
        "export type Props = { label: string }; export const examples = { plain: { label: 'example' } };",
      [nested ? "state/index.ts" : "state.ts"]:
        "export type Metadata = string;",
      "render.tsx":
        'export default ({ ["locale"]: language, intl, handlers, label }) => <p>{language}/{intl.locale}/{Object.keys(handlers).length}/{label}</p>;',
      "types.ts": "export type Events = { open: {} };",
    });

    const shown = render(
      <ReactIntl.IntlProvider locale="pt-BR">
        <Guarded>
          <Folder label="caller" />
        </Guarded>
      </ReactIntl.IntlProvider>,
    );

    expect(shown.container.textContent).toBe("pt-BR/pt-BR/0/caller");
    cleanup();
  }
}

test(
  "metadata leaves caller props and computed language reads available",
  verifyMetadata,
);

export async function verifyReadInheritance() {
  const Folder = compile("app/routes/report", {
    "async.ts": 'export default async () => ({ rates: "route" });',
    "components/panel/async.ts":
      'export default async () => ({ feed: "panel" });',
    "components/panel/components/leaf/render.tsx":
      "export default ({ routes: { data: { rates } } }) => <output>{rates}</output>;",
    "components/panel/props.ts":
      "export default ({ routes: { data: { feed } } }) => ({ label: feed });",
    "components/panel/render.tsx":
      'import Leaf from "./components/leaf"; export default ({ label, routes: { data: { feed } } }) => <div>{label}:{feed}<Leaf /></div>;',
    "render.tsx":
      'import Panel from "./components/panel"; export default ({ routes: { data: { rates } } }) => <section>{rates}<Panel /></section>;',
  });

  const root = path.join(roots.at(-1) ?? "", "src");
  const directory = path.join(root, "components/app/routes/report");
  const panel = path.join(directory, "components/panel");
  const leaf = path.join(panel, "components/leaf");

  expect(folders.featuresOf(root, directory).route.read).toBe(
    path.join(directory, "async.ts"),
  );
  expect(folders.featuresOf(root, panel).route.read).toBe(
    path.join(panel, "async.ts"),
  );
  expect(folders.featuresOf(root, leaf).route.read).toBe(
    path.join(directory, "async.ts"),
  );

  const shown = await act(showCascade.bind(undefined, Folder));
  await settle();
  expect(shown.container.textContent).toBe("routepanel:panelroute");
  expect(shown.getByRole("status").textContent).toBe("route");
}

test(
  "an ordinary folder's read reaches its own layers while descendants inherit the route read",
  verifyReadInheritance,
);

export const hiddenLayers = {
  "components/child/i18n.ts": 'export default { title: "Child" };',
  "components/child/i18n/pt-br.json":
    '{"components/compiled-hidden-messages/components/child/title":"Filho"}',
  "components/child/render.tsx":
    "export default () => <span>Hidden child</span>;",
  "components/child/style/skins/atelier.ts":
    'export default () => "color: white;";',
  "components/child/style/skins/default.ts":
    'export default () => "color: black;";',
  "render.tsx": `
    import Child from "./components/child";
    import application from "test:spies";
    export default ({ label }) => {
      application.services.observe();
      return <p>Unchanged{label === "show" && <Child />}</p>;
    };
  `,
};

export const readPhase = (call: Parameters<React.ProfilerOnRenderCallback>) =>
  call[1];

export async function verifyHidden(selection: "messages" | "skin") {
  const previous = {
    locale: readSession("settings/i18n/locale"),
    skin: readSession("settings/style/skin"),
  };

  selectSkin("default");
  restore("en-US");
  const observe = vi.fn<() => void>();
  const commit = vi.fn<React.ProfilerOnRenderCallback>();

  const Folder = compile(`compiled-hidden-${selection}`, hiddenLayers, {
    observe,
  });

  try {
    const shown = await act(
      render.bind(
        undefined,
        <Redux.Provider store={store}>
          <Provided>
            <React.Profiler id="plain-parent" onRender={commit}>
              <Folder />
            </React.Profiler>
          </Provided>
        </Redux.Provider>,
      ),
    );

    await settle();

    const before = shown.getByText("Unchanged");
    observe.mockClear();
    commit.mockClear();
    await act(
      selection === "skin"
        ? selectSkin.bind(undefined, "atelier")
        : restore.bind(undefined, "pt-BR"),
    );
    await settle();
    expect(shown.getByText("Unchanged")).toBe(before);
    expect(shown.queryByText("Hidden child")).toBeNull();
    expect(observe).not.toHaveBeenCalled();
    expect(commit.mock.calls.map(readPhase)).toEqual([]);
  } finally {
    cleanup();
    selectSkin(previous.skin);
    restore(previous.locale);
  }
}

test.each(["messages", "skin"] as const)(
  "a hidden child's %s selection causes no parent commit",
  verifyHidden,
);

export const resolveAddress = (name: string, days: string | undefined) =>
  Promise.resolve(`${name}:${days ?? "absent"}`);

export async function verifyAddress() {
  const read = vi.fn<typeof resolveAddress>(resolveAddress);

  const Folder = compile(
    "address/routes/:name",
    {
      "async.ts":
        "export default ({ params: { name }, search: { days }, services: { read } }) => read(name, days);",
      "components/child/async/index.ts":
        "export default ({ params: { name }, search: { days: period = '7' }, services: { read } }) => read(name, period);",
      "components/child/render.tsx":
        "export default ({ routes: { data } }) => <span>{data}</span>;",
      "render.tsx":
        "import Child from './components/child'; export default ({ routes: { data } }) => <><p>{data}</p><Child /></>;",
    },
    { read },
  );

  const router = ReactRouter.createMemoryRouter(
    [{ element: <Folder />, path: "/people/:name/:unused" }],
    { initialEntries: ["/people/Ada/one?days=3&ignored=first"] },
  );

  const shown = await act(renderAddress.bind(undefined, router));
  await settle();
  expect(shown.container.textContent).toBe("Ada:3Ada:3");
  expect(read).toHaveBeenCalledTimes(2);

  const key = [
    "framework",
    "read",
    "components/address/routes/:name",
    { params: { name: "Ada" }, search: { days: "3" } },
  ];

  expect(queries.getQueryData(key)).toBe("Ada:3");
  expect(
    queries.getQueryData([
      "framework",
      "read",
      "components/address/routes/:name",
    ]),
  ).toBeUndefined();
  expect(
    queries.getQueryData([
      "framework",
      "read",
      "components/address/routes/:name/components/child",
      key[3],
    ]),
  ).toBe("Ada:3");

  await act(
    router.navigate.bind(router, "/people/Ada/two?ignored=second&days=3"),
  );
  await settle();
  expect(read).toHaveBeenCalledTimes(2);

  await act(router.navigate.bind(router, "/people/Ada/two?days=5"));
  await settle();
  expect(shown.container.textContent).toBe("Ada:5Ada:5");
  expect(read).toHaveBeenCalledTimes(4);
  expect(queries.getQueryData(key)).toBe("Ada:3");

  await act(router.navigate.bind(router, "/people/Ada/three?days=3"));
  await settle();
  expect(shown.container.textContent).toBe("Ada:3Ada:3");
  expect(read).toHaveBeenCalledTimes(4);

  await act(router.navigate.bind(router, "/people/Grace/three?days=3"));
  await settle();
  expect(shown.container.textContent).toBe("Grace:3Grace:3");
  expect(read).toHaveBeenCalledTimes(6);

  await act(router.navigate.bind(router, "/people/Ada/three"));
  await settle();
  expect(shown.container.textContent).toBe("Ada:absentAda:7");
  expect(read).toHaveBeenCalledWith("Ada", undefined);
  expect(read).toHaveBeenCalledWith("Ada", "7");
  router.dispose();
}

export const renderAddress = (
  router: ReturnType<typeof ReactRouter.createMemoryRouter>,
) =>
  render(
    <Provided>
      <ReactRouter.RouterProvider router={router} />
    </Provided>,
  );

test(
  "route and child reads select address names, change keys, and reuse cached answers",
  verifyAddress,
);

export const programmaticCases = [
  {
    buttons: 0,
    layers: {
      "handlers.ts":
        'import { close } from "./helpers.ts"; export const choose = ({ routes: { navigate, location: { search } } }) => close.bind(undefined, navigate, search);',
      "helpers.ts":
        'export const close = (navigate, search, event) => { if (event.key !== "Escape") return; navigate({ pathname: "/catalogue", search }, { replace: true }); };',
    },
    name: "handler",
    pathname: "/catalogue",
    search: "?category=books&page=2",
  },
  {
    buttons: 1,
    layers: {
      "handlers.ts":
        'import { close } from "./helpers.ts"; export const choose = ({ routes: { searchParams: [parameters, setParameters] } }) => close.bind(undefined, parameters, setParameters);',
      "helpers.ts":
        'export const close = (parameters, setParameters, event) => { if (event.key !== "Escape") return; const next = new URLSearchParams(parameters); next.set("page", "3"); setParameters(next, { replace: true }); };',
    },
    name: "search",
    pathname: "/catalogue/product",
    search: "?category=books&page=3",
  },
  {
    buttons: 0,
    layers: {
      "handlers.ts":
        'import { close } from "./helpers.ts"; export const choose = ({ state: { send } }) => close.bind(undefined, send);',
      "helpers.ts":
        'export const close = (send, event) => { if (event.key !== "Escape") return; send({ type: "close" }); };',
      "state.ts":
        'export const close = (navigate) => { navigate({ pathname: "/catalogue", search: "?category=books&page=2" }, { replace: true }); }; export default ({ routes: { navigate } }) => ({ open: { on: { close: { target: "closed", actions: close.bind(undefined, navigate) } } }, closed: {} });',
    },
    name: "flow",
    pathname: "/catalogue",
    search: "?category=books&page=2",
  },
] as const;

export async function verifyProgrammaticRoutes({
  buttons,
  layers,
  name,
  pathname,
  search,
}: (typeof programmaticCases)[number]) {
  const Folder = compile(`compiled-routes-${name}`, {
    ...layers,
    "render.tsx":
      "export default ({ handlers: { choose } }) => <button onKeyDown={choose}>Close</button>;",
  });

  const router = ReactRouter.createMemoryRouter(
    [
      {
        element: (
          <Guarded>
            <Folder />
          </Guarded>
        ),
        path: "/catalogue/product",
      },
      { element: <p>Catalogue</p>, path: "/catalogue" },
    ],
    { initialEntries: ["/catalogue/product?category=books&page=2"] },
  );

  try {
    const shown = await act(renderAddress.bind(undefined, router));
    await settle();
    const button = shown.getByRole("button");
    expect(router.state.location.pathname).toBe("/catalogue/product");
    expect(router.state.location.search).toBe("?category=books&page=2");
    await act(press.bind(undefined, button, "Enter"));
    expect(router.state.location.pathname).toBe("/catalogue/product");
    expect(router.state.location.search).toBe("?category=books&page=2");
    await act(press.bind(undefined, button, "Escape"));
    await settle();
    expect(router.state.location.pathname).toBe(pathname);
    expect(router.state.location.search).toBe(search);
    expect(router.state.historyAction).toBe("REPLACE");
    expect(shown.queryAllByRole("button")).toHaveLength(buttons);
  } finally {
    router.dispose();
  }
}

export const press = (element: HTMLElement, key: string) =>
  element.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key }));

test.each(programmaticCases)(
  "$name uses native router values for a program step",
  verifyProgrammaticRoutes,
);

export async function verifyLayerAddress() {
  const Folder = compile(
    "layer-address/routes/:name",
    {
      "props.ts":
        "export default ({ params: { name }, search: { days: period = '7' } }) => ({ label: `${name}:${period}` });",
      "render.tsx":
        "export default ({ label, search: { category = 'all' } }) => <p>{label}:{category}</p>;",
    },
    {},
    {},
    true,
  );

  const router = ReactRouter.createMemoryRouter(
    [{ element: <Folder />, path: "/people/:name/:unused" }],
    { initialEntries: ["/people/Ada/one?days=3&category=books"] },
  );

  const shown = await act(renderAddress.bind(undefined, router));

  expect(shown.container.textContent).toBe("Ada:3:books");
  await act(
    router.navigate.bind(router, "/people/Ada/two?days=5&category=lamps"),
  );
  expect(shown.container.textContent).toBe("Ada:5:lamps");
  await act(router.navigate.bind(router, "/people/Grace/two"));
  expect(shown.container.textContent).toBe("Grace:7:all");
  await act(
    router.navigate.bind(router, "/people/Grace/three?ignored=changed"),
  );
  expect(shown.container.textContent).toBe("Grace:7:all");
  router.dispose();
}

test(
  "compiled props and render receive only named address values on navigation",
  verifyLayerAddress,
);

export const splitLayers = {
  "../app/render.tsx":
    "export default ({ routes: { outlet } }) => <><header>Header</header>{outlet}</>;",
  "../app/routes/park/render.tsx": "export default () => <p>Park</p>;",
  "../app/routes/reading/async.ts":
    "export default ({ search: { days }, services: { read } , signal }) => read(days, signal);",
  "../app/routes/reading/error.tsx":
    "export default ({ resetErrorBoundary }) => <button onClick={resetErrorBoundary}>Retry module</button>;",
  "../app/routes/reading/render.tsx":
    "export default ({ routes: { data } }) => <p>Reading:{data}</p>;",
  "render.tsx": 'import App from "../app"; export default () => <App />;',
};

export const intercept = (
  pending: Promise<void>,
  calls: string[],
  file: string,
) => {
  calls.push(file);

  return file.endsWith("/routes/reading/render.tsx")
    ? pending
    : Promise.resolve();
};

export const expectSplitImports = (calls: string[]) => {
  expect(
    calls.some(endsWith.bind(undefined, "/routes/reading/render.tsx")),
  ).toBe(true);
  expect(
    calls.some(endsWith.bind(undefined, "/routes/reading/loader.js")),
  ).toBe(true);
  expect(calls.some(endsWith.bind(undefined, "/routes/park/render.tsx"))).toBe(
    false,
  );
};

export const endsWith = (suffix: string, value: string) =>
  value.endsWith(suffix);

export async function verifySplitRead() {
  const pending = Promise.withResolvers<void>();
  const trees = Promise.withResolvers<ReactRouter.RouteObject[]>();
  const calls: string[] = [];

  const read = vi
    .fn<(days: string, signal: AbortSignal) => Promise<string>>()
    .mockResolvedValue("answer");

  compile(
    "root",
    splitLayers,
    { read },
    {
      imports: intercept.bind(undefined, pending.promise, calls),
      routes: trees.resolve,
    },
  );

  const router = ReactRouter.createMemoryRouter(await trees.promise, {
    initialEntries: ["/reading?days=3"],
  });

  const shown = await act(
    render.bind(undefined, <ReactRouter.RouterProvider router={router} />),
  );

  try {
    await settle();
    expectSplitImports(calls);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0]?.[0]).toBe("3");
    expect(shown.queryByText("Reading:answer")).toBeNull();
    expect(
      queries.getQueryData([
        "framework",
        "read",
        "components/app/routes/reading",
        { search: { days: "3" } },
      ]),
    ).toBe("answer");
    pending.resolve();
    await settle();
    expect(await shown.findByText("Reading:answer")).toBeDefined();
    expect(read).toHaveBeenCalledTimes(1);
  } finally {
    shown.unmount();
    router.dispose();
    pending.resolve();
  }
}

test(
  "a matched route starts both imports and caches its read before the view arrives",
  verifySplitRead,
);

export const waitForAbort = (signal: AbortSignal) =>
  new Promise<never>(rejectOnAbort.bind(undefined, signal));

export const rejectOnAbort = (
  signal: AbortSignal,
  _resolve: (value: never) => void,
  reject: (cause: unknown) => void,
) =>
  signal.addEventListener(
    "abort",
    reject.bind(undefined, new Error("aborted")),
    { once: true },
  );

export const readUntilAbort = (_days: string, signal: AbortSignal) =>
  waitForAbort(signal);

export async function verifySplitCancellation() {
  const pending = Promise.withResolvers<void>();
  const trees = Promise.withResolvers<ReactRouter.RouteObject[]>();
  const read = vi.fn<typeof readUntilAbort>(readUntilAbort);
  compile(
    "root",
    splitLayers,
    { read },
    {
      imports: intercept.bind(undefined, pending.promise, []),
      routes: trees.resolve,
    },
  );

  const router = ReactRouter.createMemoryRouter(await trees.promise, {
    initialEntries: ["/reading?days=3"],
  });

  const shown = await act(
    render.bind(undefined, <ReactRouter.RouterProvider router={router} />),
  );

  try {
    await settle();
    const signal = read.mock.calls[0]?.[1];
    expect(signal?.aborted).toBe(false);
    act(() => {
      void router.navigate("/reading?days=3&ignored=changed");
    });
    await settle();
    expect(read).toHaveBeenCalledTimes(2);
    expect(signal?.aborted).toBe(true);
    const replacement = read.mock.calls[1]?.[1];
    expect(replacement?.aborted).toBe(false);
    await act(router.navigate.bind(router, "/park"));
    await settle();
    expect(signal?.aborted).toBe(true);
    expect(await shown.findByText("Park")).toBeDefined();
    pending.resolve();
    await settle();
    expect(read).toHaveBeenCalledTimes(2);
    expect(shown.queryByText(/Reading:/)).toBeNull();
  } finally {
    shown.unmount();
    router.dispose();
    pending.resolve();
  }
}

test(
  "leaving a split route cancels its pending read and ignores its later module",
  verifySplitCancellation,
);

export async function verifySplitFailure() {
  const pending = Promise.withResolvers<void>();
  const trees = Promise.withResolvers<ReactRouter.RouteObject[]>();

  const requests = vi.fn<(file: string) => Promise<void>>(
    intercept.bind(undefined, pending.promise, []),
  );

  const read = vi
    .fn<(days: string, signal: AbortSignal) => Promise<string>>()
    .mockResolvedValue("answer");

  compile(
    "root",
    splitLayers,
    { read },
    { imports: requests, routes: trees.resolve },
  );

  const router = ReactRouter.createMemoryRouter(await trees.promise, {
    initialEntries: ["/reading?days=3"],
  });

  const shown = await act(
    render.bind(undefined, <ReactRouter.RouterProvider router={router} />, {
      onCaughtError: ignoreCaught,
    }),
  );

  try {
    await settle();
    expect(read).toHaveBeenCalledTimes(1);
    pending.reject(new Error("module failed"));
    await settle();
    const retry = await shown.findByRole("button", { name: "Retry module" });
    expect(shown.getByText("Header")).toBeDefined();
    expect(shown.queryByText("Reading:answer")).toBeNull();
    requests.mockImplementation(proceed);
    await act(click.bind(undefined, retry));
    await settle();
    expect(await shown.findByText("Reading:answer")).toBeDefined();
    expect(requests.mock.calls.filter(isReadingRequest)).toHaveLength(2);
    expect(read).toHaveBeenCalledTimes(2);
  } finally {
    shown.unmount();
    router.dispose();
  }
}

export const isReadingRequest = ([file]: [string]) =>
  file.endsWith("/routes/reading/render.tsx");

test(
  "a failed split module keeps the header and retries in place after an early read",
  verifySplitFailure,
);

export const resolveStreamAbort = (
  signal: AbortSignal,
  resolve: (value: void) => void,
) =>
  signal.addEventListener("abort", resolve.bind(undefined, undefined), {
    once: true,
  });

export async function* streamUntilAbort(
  close: () => void,
  _days: string,
  signal: AbortSignal,
) {
  try {
    yield "initial";
    await new Promise<void>(resolveStreamAbort.bind(undefined, signal));
  } finally {
    close();
  }
}

export async function verifySplitStream(failModule: boolean) {
  const pending = Promise.withResolvers<void>();
  const trees = Promise.withResolvers<ReactRouter.RouteObject[]>();
  const close = vi.fn<() => void>();

  const read = vi.fn<
    (days: string, signal: AbortSignal) => ReturnType<typeof streamUntilAbort>
  >(streamUntilAbort.bind(undefined, close));

  compile(
    "root",
    {
      ...splitLayers,
      "../app/routes/reading/async.ts":
        "export const stream = {}; " +
        splitLayers["../app/routes/reading/async.ts"],
    },
    { read },
    {
      imports: intercept.bind(undefined, pending.promise, []),
      routes: trees.resolve,
    },
  );

  const router = ReactRouter.createMemoryRouter(await trees.promise, {
    initialEntries: ["/reading?days=3"],
  });

  const shown = await act(
    render.bind(undefined, <ReactRouter.RouterProvider router={router} />, {
      onCaughtError: ignoreCaught,
    }),
  );

  try {
    await settle();
    expect(read).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();

    if (failModule) pending.reject(new Error("module failed"));
    else {
      pending.resolve();
      await settle();
      await shown.findByText("Reading:initial");
      await act(router.navigate.bind(router, "/park"));
    }

    await settle();
    expect(close).toHaveBeenCalledTimes(failModule ? 0 : 1);
    expect(shown.queryByText(/Reading:/)).toBeNull();
  } finally {
    shown.unmount();
    router.dispose();
    pending.resolve();
  }
}

test.each([false, true])(
  "a local live read starts after its module and closes after departure (%s)",
  verifySplitStream,
);

export async function verifyOtherRoute() {
  const trees = Promise.withResolvers<ReactRouter.RouteObject[]>();
  const calls: string[] = [];
  const read = vi.fn<typeof readUntilAbort>(readUntilAbort);
  compile(
    "root",
    splitLayers,
    { read },
    {
      imports: intercept.bind(undefined, Promise.resolve(), calls),
      routes: trees.resolve,
    },
  );

  const router = ReactRouter.createMemoryRouter(await trees.promise, {
    initialEntries: ["/park"],
  });

  const shown = await act(
    render.bind(undefined, <ReactRouter.RouterProvider router={router} />),
  );

  try {
    await settle();
    expect(await shown.findByText("Park")).toBeDefined();
    expect(read).not.toHaveBeenCalled();
    expect(calls.some(endsWith.bind(undefined, "/loader.js"))).toBe(false);
    expect(
      calls.some(endsWith.bind(undefined, "/routes/reading/render.tsx")),
    ).toBe(false);
  } finally {
    shown.unmount();
    router.dispose();
  }
}

test(
  "an unrelated route loads no launch module and opens no read",
  verifyOtherRoute,
);

export const holdAt = (
  suffix: string,
  pending: Promise<void>,
  calls: string[],
  file: string,
) => {
  calls.push(file);

  return file.endsWith(suffix) ? pending : Promise.resolve();
};

export const answerAddress = (
  name: string,
  days: string,
  _signal: AbortSignal,
) => Promise.resolve(`${name}:${days}`);

export async function verifySplitAddress() {
  const pending = Promise.withResolvers<void>();
  const trees = Promise.withResolvers<ReactRouter.RouteObject[]>();
  const read = vi.fn<typeof answerAddress>(answerAddress);
  compile(
    "root",
    {
      ...splitLayers,
      "../app/routes/reading/async.ts": "export type Metadata = string;",
      "../app/routes/reading/render.tsx":
        "export default ({ routes: { outlet } }) => outlet;",
      "../app/routes/reading/routes/:name/async.ts":
        "export default ({ params: { name }, search: { days = '7' }, services: { read }, signal }) => read(name, days, signal);",
      "../app/routes/reading/routes/:name/render.tsx":
        "export default ({ routes: { data } }) => <p>Detail:{data}</p>;",
    },
    { read },
    {
      imports: holdAt.bind(
        undefined,
        "/routes/:name/render.tsx",
        pending.promise,
        [],
      ),
      routes: trees.resolve,
    },
  );

  const router = ReactRouter.createMemoryRouter(await trees.promise, {
    initialEntries: ["/reading/Ada?days=3"],
  });

  const shown = await act(
    render.bind(undefined, <ReactRouter.RouterProvider router={router} />),
  );

  try {
    await settle();
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0]?.slice(0, 2)).toEqual(["Ada", "3"]);
    expect(shown.queryByText("Detail:Ada:3")).toBeNull();

    const key = [
      "framework",
      "read",
      "components/app/routes/reading/routes/:name",
      { params: { name: "Ada" }, search: { days: "3" } },
    ];

    expect(queries.getQueryData(key)).toBe("Ada:3");
    expect(queries.getQueryData(key.slice(0, 3))).toBeUndefined();
    pending.resolve();
    await settle();
    expect(await shown.findByText("Detail:Ada:3")).toBeDefined();
    expect(read).toHaveBeenCalledTimes(1);
    await act(router.navigate.bind(router, "/reading/Ada?days=3&ignored=1"));
    await settle();
    expect(read).toHaveBeenCalledTimes(2);
    await act(router.navigate.bind(router, "/reading/Grace"));
    await settle();
    expect(await shown.findByText("Detail:Grace:7")).toBeDefined();
    expect(read.mock.calls.at(-1)?.slice(0, 2)).toEqual(["Grace", "7"]);
    expect(read).toHaveBeenCalledTimes(3);
  } finally {
    shown.unmount();
    router.dispose();
    pending.resolve();
  }
}

test(
  "a nested loader and render share params, selected search names, defaults, and cache keys",
  verifySplitAddress,
);

export async function verifySplitChildren() {
  const pending = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<string>();
  const trees = Promise.withResolvers<ReactRouter.RouteObject[]>();

  const read = vi
    .fn<(days: string, signal: AbortSignal) => Promise<string>>()
    .mockReturnValue(answer.promise);

  compile(
    "root",
    {
      ...splitLayers,
      "../app/routes/reading/async.ts": "export type Metadata = string;",
      "../app/routes/reading/components/child/async.ts":
        splitLayers["../app/routes/reading/async.ts"],
      "../app/routes/reading/components/child/placeholder.tsx":
        "export default () => <p>Waiting child</p>;",
      "../app/routes/reading/components/child/render.tsx":
        "export default ({ routes: { data } }) => <p>Child:{data}</p>;",
      "../app/routes/reading/components/hidden/async.ts":
        "export default ({ services: { hidden } }) => hidden();",
      "../app/routes/reading/components/hidden/render.tsx":
        "export default () => <p>Hidden</p>;",
      "../app/routes/reading/render.tsx":
        'import Child from "./components/child"; import Hidden from "./components/hidden"; export default ({ visible }) => <><h2>Static reading header</h2><Child />{visible && <Hidden />}</>;',
    },
    { hidden: read, read },
    {
      imports: intercept.bind(undefined, pending.promise, []),
      routes: trees.resolve,
    },
  );

  const router = ReactRouter.createMemoryRouter(await trees.promise, {
    initialEntries: ["/reading?days=3"],
  });

  const shown = await act(
    render.bind(undefined, <ReactRouter.RouterProvider router={router} />),
  );

  try {
    await settle();
    expect(read).not.toHaveBeenCalled();
    expect(shown.queryByText("Child:child")).toBeNull();
    pending.resolve();
    await settle();
    expect(await shown.findByText("Static reading header")).toBeDefined();
    expect(await shown.findByText("Waiting child")).toBeDefined();
    expect(router.state.navigation.state).toBe("idle");
    expect(shown.queryByText("Child:child")).toBeNull();
    answer.resolve("child");
    await settle();
    expect(await shown.findByText("Child:child")).toBeDefined();
    expect(read).toHaveBeenCalledTimes(1);
    expect(shown.queryByText("Hidden")).toBeNull();
  } finally {
    shown.unmount();
    router.dispose();
    pending.resolve();
    answer.resolve("child");
  }
}

test(
  "a route without its own read paints its static content while an unconditional child waits",
  verifySplitChildren,
);

export const rejectAt = (suffix: string, file: string) =>
  file.endsWith(suffix)
    ? Promise.reject(new Error("module failed"))
    : Promise.resolve();

export async function verifyImmediateFailure(launch: boolean) {
  const trees = Promise.withResolvers<ReactRouter.RouteObject[]>();

  const requests = vi.fn<(file: string) => Promise<void>>(
    rejectAt.bind(
      undefined,
      launch ? "/loader.js" : "/routes/reading/render.tsx",
    ),
  );

  const read = vi
    .fn<(days: string, signal: AbortSignal) => Promise<string>>()
    .mockResolvedValue("answer");

  compile(
    "root",
    splitLayers,
    { read },
    { imports: requests, routes: trees.resolve },
  );

  const router = ReactRouter.createMemoryRouter(await trees.promise, {
    initialEntries: ["/reading?days=3"],
  });

  const shown = await act(
    render.bind(undefined, <ReactRouter.RouterProvider router={router} />, {
      onCaughtError: ignoreCaught,
    }),
  );

  try {
    await settle();
    const retry = await shown.findByRole("button", { name: "Retry module" });
    expect(shown.getByText("Header")).toBeDefined();
    expect(read).toHaveBeenCalledTimes(launch ? 0 : 1);
    expect(read.mock.calls[0]?.[1].aborted).toBe(launch ? undefined : true);
    requests.mockImplementation(proceed);
    await act(click.bind(undefined, retry));
    await settle();
    expect(await shown.findByText("Reading:answer")).toBeDefined();
    expect(read).toHaveBeenCalledTimes(launch ? 1 : 2);
  } finally {
    shown.unmount();
    router.dispose();
  }
}

test.each([false, true])(
  "parallel module failures release their reads and Retry runs the loader (%s)",
  verifyImmediateFailure,
);

export async function verifyAbandonedLaunch() {
  const pending = Promise.withResolvers<void>();
  const trees = Promise.withResolvers<ReactRouter.RouteObject[]>();
  const read = vi.fn<typeof readUntilAbort>(readUntilAbort);
  compile(
    "root",
    splitLayers,
    { read },
    {
      imports: holdAt.bind(undefined, "/loader.js", pending.promise, []),
      routes: trees.resolve,
    },
  );

  const router = ReactRouter.createMemoryRouter(await trees.promise, {
    initialEntries: ["/reading?days=3"],
  });

  const shown = await act(
    render.bind(undefined, <ReactRouter.RouterProvider router={router} />),
  );

  try {
    await act(router.navigate.bind(router, "/park"));
    pending.resolve();
    await settle();
    expect(await shown.findByText("Park")).toBeDefined();
    expect(read).not.toHaveBeenCalled();
    expect(shown.queryByText(/Reading:/)).toBeNull();
  } finally {
    shown.unmount();
    router.dispose();
    pending.resolve();
  }
}

test(
  "an abandoned loader never starts a read when its module arrives later",
  verifyAbandonedLaunch,
);

export async function verifyPlainFailure() {
  const trees = Promise.withResolvers<ReactRouter.RouteObject[]>();

  const requests = vi.fn<(file: string) => Promise<void>>(
    rejectAt.bind(undefined, "/routes/reading/render.tsx"),
  );

  const read = vi.fn<typeof readUntilAbort>(readUntilAbort);
  compile(
    "root",
    {
      ...splitLayers,
      "../app/routes/reading/async.ts": "export type Metadata = string;",
      "../app/routes/reading/render.tsx":
        "export default () => <p>Module ready</p>;",
    },
    { read },
    { imports: requests, routes: trees.resolve },
  );

  const router = ReactRouter.createMemoryRouter(await trees.promise, {
    initialEntries: ["/reading"],
  });

  const shown = await act(
    render.bind(undefined, <ReactRouter.RouterProvider router={router} />, {
      onCaughtError: ignoreCaught,
    }),
  );

  try {
    await settle();
    const retry = await shown.findByRole("button", { name: "Retry module" });
    const header = shown.getByText("Header");
    expect(read).not.toHaveBeenCalled();
    requests.mockImplementation(proceed);
    await act(click.bind(undefined, retry));
    await settle();
    expect(await shown.findByText("Module ready")).toBeDefined();
    expect(shown.getByText("Header")).toBe(header);
    expect(requests.mock.calls.filter(isReadingRequest)).toHaveLength(2);
    expect(read).not.toHaveBeenCalled();
  } finally {
    shown.unmount();
    router.dispose();
  }
}

test(
  "a route without a read retries a failed module through the native error element",
  verifyPlainFailure,
);

export const showPending = (Folder: React.ComponentType<FixtureProps>) =>
  render(<Folder />);

export const completePending = (writing: Subject<void>) => {
  writing.next();

  return Promise.resolve();
};

export async function verifyPendingHandlers() {
  const writing = new Subject<void>();

  const write = vi
    .fn<() => Promise<void>>()
    .mockReturnValue(firstValueFrom(writing));

  const Folder = compile(
    "compiled-pending-handlers",
    {
      "handlers.ts":
        'import spies from "test:spies"; export const addOne = () => () => spies.services.write();',
      "render.tsx":
        "export default ({ handlers: { addOne }, pending: { addOne: sending } }) => <button aria-busy={sending} disabled={sending} onClick={addOne}>Stock</button>;",
    },
    { write },
    {},
    true,
  );

  const shown = await act(showPending.bind(undefined, Folder));
  const button = shown.getByRole("button");
  expect(button.getAttribute("aria-busy")).toBe("false");
  act(button.click.bind(button));
  expect(button.getAttribute("aria-busy")).toBe("true");
  expect(button.hasAttribute("disabled")).toBe(true);
  await act(completePending.bind(undefined, writing));
  expect(button.getAttribute("aria-busy")).toBe("false");
  expect(button.hasAttribute("disabled")).toBe(false);
  expect(write).toHaveBeenCalledOnce();
}

test(
  "React Compiler preserves live pending flags from generated handler hooks",
  verifyPendingHandlers,
);

export const readAccess = async () => ({ role: "guest" });

export async function verifyInheritedAccess() {
  for (const decision of [true, false]) {
    const Folder = compile(
      "access-inherited",
      {
        "acl.ts": `export default () => ${decision};`,
        "components/child/render.tsx":
          'export default ({ acl: { allowed } }) => <p>{allowed ? "Allowed" : "Refused"}</p>;',
        "render.tsx":
          'import Child from "./components/child"; export default ({ acl: { allowed } }) => <section data-allowed={allowed}><Child /></section>;',
      },
      { auth: readAccess },
    );

    const shown = render(
      <Provided>
        <Folder />
      </Provided>,
    );

    expect(
      await shown.findByText(decision ? "Allowed" : "Refused"),
    ).toBeTruthy();
    expect(
      shown.container.querySelector("section")?.getAttribute("data-allowed"),
    ).toBe(String(decision));
    shown.unmount();
  }
}

export async function verifyReplacedAccess() {
  const auth = vi.fn<typeof readAccess>(readAccess);

  const Folder = compile(
    "access-replaced",
    {
      "acl.ts": "export default () => false;",
      "components/child/acl.ts":
        'export default ({ acl: { role } }) => role === "guest";',
      "components/child/components/grandchild/render.tsx":
        'export default ({ acl: { allowed } }) => <p>{allowed ? "Nested allowed" : "Nested refused"}</p>;',
      "components/child/render.tsx":
        'import Grandchild from "./components/grandchild"; export default ({ acl: { allowed } }) => <section data-allowed={allowed}><Grandchild /></section>;',
      "components/sibling/render.tsx":
        'export default ({ acl: { allowed } }) => <p>{allowed ? "Sibling allowed" : "Sibling refused"}</p>;',
      "render.tsx":
        'import Child from "./components/child"; import Sibling from "./components/sibling"; export default () => <><Child /><Sibling /></>;',
    },
    { auth },
  );

  const shown = render(
    <Provided>
      <Folder />
    </Provided>,
  );

  expect(await shown.findByText("Nested allowed")).toBeTruthy();
  expect(await shown.findByText("Sibling refused")).toBeTruthy();
  expect(auth).toHaveBeenCalledOnce();
}

export async function verifyHiddenAccess() {
  const read = vi.fn<typeof readAccess>(readAccess);

  const Folder = compile(
    "access-hidden",
    {
      "acl.ts": "export default () => false;",
      "components/child/async.ts":
        "export default ({ services: { read } }) => read();",
      "components/child/render.tsx": "export default () => <p>Private</p>;",
      "render.tsx":
        'import Child from "./components/child"; export default ({ acl: { allowed } }) => <main>{allowed ? <Child /> : <p>Refused</p>}</main>;',
    },
    { auth: readAccess, read },
  );

  const shown = render(
    <Provided>
      <Folder />
    </Provided>,
  );

  expect(await shown.findByText("Refused")).toBeTruthy();
  await settle();
  expect(read).not.toHaveBeenCalled();
}

test(
  "a folder without an ACL rule inherits its parent's decision",
  verifyInheritedAccess,
);

test(
  "a nested ACL rule replaces the decision only for its subtree",
  verifyReplacedAccess,
);

test("a refused folder never reads its hidden children", verifyHiddenAccess);

export async function verifySharedProfile(role: string) {
  const profile = vi
    .fn<() => Promise<{ role: string }>>()
    .mockResolvedValue({ role });

  const read = vi
    .fn<() => Promise<string>>()
    .mockResolvedValue("Protected data");

  const Folder = compile(
    "app/routes/orders",
    {
      "acl.ts": 'export default ({ acl: { role } }) => role === "admin";',
      "components/private/async.ts":
        "export default ({ services: { read } }) => read();",
      "components/private/render.tsx":
        "export default ({ routes: { data } }) => <p>{data}</p>;",
      "components/session/async.ts":
        "export default ({ services: { auth: { profile } } }) => profile();",
      "components/session/render.tsx":
        "export default ({ routes: { data: { role } } }) => <p>Account:{role}</p>;",
      "render.tsx":
        'import Session from "./components/session"; import Private from "./components/private"; export default ({ acl: { allowed } }) => <><Session />{allowed ? <Private /> : <p>Refused</p>}</>;',
    },
    { auth: profile, read },
  );

  const shown = render(
    <Provided>
      <Folder />
    </Provided>,
  );

  expect(await shown.findByText(`Account:${role}`)).toBeTruthy();
  expect(
    await shown.findByText(role === "admin" ? "Protected data" : "Refused"),
  ).toBeTruthy();
  await settle();
  expect(profile).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(role === "admin" ? 1 : 0);

  const queryKey = [
    "framework",
    "read",
    "components/app/routes/orders/components/session",
  ];

  expect(queries.getQueryData(queryKey)).toEqual({ role });
  expect(
    queries.getQueryData(["framework", "read", "auth.permissions"]),
  ).toBeUndefined();

  profile.mockResolvedValue({ role: "guest" });
  read.mockClear();

  const locations: Location[] = [
    [
      profile,
      ["components/app/routes/orders/components/session"],
      ["framework", "read", "operation", "services/auth/index.ts", "profile"],
    ],
  ];

  await act(
    settleWrite.bind(
      undefined,
      [{ operation: profile, reset: true }],
      locations,
    ),
  );
  expect(await shown.findByText("Account:guest")).toBeTruthy();
  expect(await shown.findByText("Refused")).toBeTruthy();
  expect(shown.queryByText("Protected data")).toBeNull();
  expect(profile).toHaveBeenCalledTimes(2);
  expect(read).not.toHaveBeenCalled();
  shown.unmount();

  const revisited = render(
    <Provided>
      <Folder />
    </Provided>,
  );

  expect(await revisited.findByText("Refused")).toBeTruthy();
  expect(read).not.toHaveBeenCalled();
}

test.each(["admin", "guest"])(
  "an ACL page shares one profile request with its %s session and resets its decision",
  verifySharedProfile,
);

export async function verifyAccessLayers() {
  const Folder = compile(
    "access-layers",
    {
      "acl.ts": "export default () => false;",
      "async.ts":
        "export default async ({ acl: { allowed } }) => allowed; export const inspect = ({ acl: { allowed } }) => () => Promise.resolve(allowed);",
      "handlers.ts":
        "export const inspect = ({ acl: { allowed } }) => Boolean.bind(undefined, allowed);",
      "props.ts":
        "export default ({ acl: { allowed }, routes: { data } }) => ({ prepared: String(allowed), read: String(data) });",
      "render.tsx":
        "export default ({ acl: { allowed }, handlers: { inspect }, prepared, read, state: { checked } }) => <p>{String(allowed)}:{prepared}:{read}:{String(checked)}:{String(inspect())}</p>;",
      "state.ts":
        "export const accepts = ({ event: { output } }) => output === false; export default ({ acl: { allowed }, async: { inspect } }) => ({ [allowed ? 'allowed' : 'refused']: { invoke: { src: inspect, onDone: { guard: accepts, target: 'checked' } } }, checked: {} });",
    },
    { auth: readAccess },
  );

  const shown = render(
    <Guarded>
      <Folder />
    </Guarded>,
  );

  expect(await shown.findByText("false:false:false:true:false")).toBeTruthy();
}

export async function verifyRefreshedAccess() {
  const Folder = compile(
    "access-refreshed",
    {
      "acl.ts": 'export default ({ acl: { role } }) => role === "admin";',
      "render.tsx":
        'export default ({ acl: { allowed } }) => <p>{allowed ? "Allowed" : "Refused"}</p>;',
    },
    { auth: readAccess },
  );

  const shown = render(
    <Provided>
      <Folder />
    </Provided>,
  );

  expect(await shown.findByText("Refused")).toBeTruthy();
  queries.setQueryData(
    ["framework", "read", "operation", "services/auth/index.ts", "profile", []],
    {
      role: "admin",
    },
  );
  expect(await shown.findByText("Allowed")).toBeTruthy();
}

test(
  "reads, preparation, handlers, flows and renders receive the folder decision",
  verifyAccessLayers,
);

test(
  "a refreshed permission snapshot updates mounted decisions",
  verifyRefreshedAccess,
);

export const waitForAccess = () => new Promise<never>(ignoreAccess);

export const ignoreAccess = () => undefined;

export async function verifyAccessFallbacks() {
  for (const layer of ["error", "placeholder"]) {
    const Folder = compile(
      `access-${layer}`,
      {
        [`${layer}.tsx`]:
          'export default ({ acl: { allowed } }) => <p>{allowed ? "Allowed" : "Refused fallback"}</p>;',
        "acl.ts": "export default () => false;",
        "async.ts": "export default ({ services: { read } }) => read();",
        "render.tsx": "export default () => null;",
      },
      {
        auth: readAccess,
        read: layer === "error" ? refuseAccess : waitForAccess,
      },
    );

    const shown = render(
      <Guarded>
        <Folder />
      </Guarded>,
    );

    expect(await shown.findByText("Refused fallback")).toBeTruthy();
    shown.unmount();
  }
}

export const refuseAccess = () => Promise.reject(new Error("Read refused"));

test(
  "error and placeholder layers receive their folder's own decision",
  verifyAccessFallbacks,
);

export const type = (control: HTMLElement, value: string) => {
  for (const index of Array.from({ length: value.length }).keys())
    fireEvent.change(control, { target: { value: value.slice(0, index + 1) } });

  return Promise.resolve();
};

export const submitForm = (form: HTMLElement) => fireEvent.submit(form);

export const waitForSchema = (loading: Promise<void>, file: string) =>
  file.endsWith("/schema.ts") ? loading : Promise.resolve();

export async function verifyFormMount(body: string) {
  const rendered = vi.fn<() => void>();

  const Folder = compile(
    "form-mount",
    {
      "forms/sign-in/index.ts": 'export default { username: "" };',
      "forms/sign-in/schema.ts":
        'import { Schema } from "effect"; export default Schema.Struct({ username: Schema.NonEmptyString });',
      "render.tsx":
        'import spies from "test:spies"; export default ({ label, forms: { signIn: { fields: { username } } } }) => ' +
        body,
    },
    { rendered },
    {},
    true,
  );

  const shown = render(<Folder />);

  await shown.findByRole("textbox", { name: "Username" });
  expect(rendered).toHaveBeenCalledTimes(1);
  await act(type.bind(undefined, shown.getByRole("textbox"), "emilys"));
  expect(rendered).toHaveBeenCalledTimes(1);
  shown.rerender(<Folder label="hidden" />);
  expect(shown.queryByRole("textbox")).toBeNull();
  shown.rerender(<Folder />);
  expect(shown.container.querySelector<HTMLInputElement>("input")?.value).toBe(
    "",
  );
  expect(rendered).toHaveBeenCalledTimes(3);
}

test.each([
  '(spies.services.rendered(), label === "hidden" ? null : <input aria-label="Username" field={username} />);',
  '{ spies.services.rendered(); if (label === "hidden") return null; return <input aria-label="Username" field={username} />; };',
  '{ spies.services.rendered(); const describe = () => { return "Username"; }; if (label === "hidden") return; return <input aria-label={describe()} field={username} />; };',
])("a compiled form renders its consumer once on mount: %s", verifyFormMount);

export const release = async (loading: { resolve: () => void }) => {
  loading.resolve();
  await vi.dynamicImportSettled();
};

export async function verifySessionForm() {
  const loading = Promise.withResolvers<void>();

  const imports = vi.fn<(file: string) => Promise<void>>(
    waitForSchema.bind(undefined, loading.promise),
  );

  const writing = Promise.withResolvers<void>();
  const rendered = vi.fn<() => void>();

  const submitted = vi
    .fn<(values: { password: string; username: string }) => Promise<void>>()
    .mockReturnValue(writing.promise);

  const Folder = compile(
    "session",
    {
      "forms/sign-in/index.ts":
        'export default { password: "", username: "" };',
      "forms/sign-in/options.ts": 'export default { mode: "onTouched" };',
      "forms/sign-in/schema.ts": `import { Schema } from "effect";
        export default Schema.Struct({
          password: Schema.String.check(Schema.isNonEmpty({ message: "missing" })),
          username: Schema.String.check(Schema.isNonEmpty({ message: "missing" })),
        });`,
      "handlers.ts":
        'import spies from "test:spies"; export const submit = ({ forms: { signIn: { submit } } }) => submit(spies.services.submitted);',
      "props.ts":
        'export default ({ label }) => ({ signedIn: label === "signed" });',
      "render.tsx": `import spies from "test:spies";
        import { FieldError } from "framework";
        export default ({ forms: { signIn: { fields: { password, username } } }, handlers: { submit }, pending: { submit: pending }, signedIn }) => {
          spies.services.rendered();
          return signedIn ? <div>Signed in</div> : <form aria-label="Session" noValidate onSubmit={submit}>
            <label>Username<input field={username} /></label>
            <FieldError field={username}>Enter your username.</FieldError>
            <label>Password<input field={password} type="password" /></label>
            <FieldError field={password}>Enter your password.</FieldError>
            <button type="submit" data-pending={pending ? "true" : undefined} aria-disabled={pending ? true : undefined}>Sign in</button>
          </form>;
        };`,
    },
    { rendered, submitted },
    { imports },
  );

  const shown = render(
    <Provided>
      <Folder />
    </Provided>,
  );

  const form = await shown.findByRole("form");
  const baseline = rendered.mock.calls.length;
  expect(baseline).toBe(1);
  expect(imports).not.toHaveBeenCalled();
  await act(submitForm.bind(undefined, form));
  expect(imports).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining("/forms/sign-in/schema.ts"),
  );
  expect(shown.container.querySelectorAll("label + span[id]")).toHaveLength(0);
  expect(shown.queryAllByRole("alert")).toHaveLength(0);
  expect(submitted).not.toHaveBeenCalled();
  await act(release.bind(undefined, loading));
  expect(
    await shown.findAllByText(/^Enter your (username|password)\.$/),
  ).toHaveLength(2);
  expect(shown.queryAllByRole("alert")).toHaveLength(0);
  expect(submitted).not.toHaveBeenCalled();
  const afterValidation = rendered.mock.calls.length;
  await act(type.bind(undefined, shown.getByLabelText("Username"), "emilys"));
  await act(
    type.bind(undefined, shown.getByLabelText("Password"), "emilyspass"),
  );
  expect(rendered.mock.calls.length).toBe(afterValidation);
  expect(afterValidation).toBeGreaterThanOrEqual(baseline);
  await act(submitForm.bind(undefined, form));
  expect(submitted).toHaveBeenCalledExactlyOnceWith(
    { password: "emilyspass", username: "emilys" },
    expect.objectContaining({ type: "submit" }),
  );
  expect(shown.container.querySelectorAll("label + span[id]")).toHaveLength(0);
  expect(shown.queryAllByRole("alert")).toHaveLength(0);
  const button = shown.getByRole("button", { name: "Sign in" });
  expect(button.getAttribute("data-pending")).toBe("true");
  expect(button.getAttribute("aria-disabled")).toBe("true");
  act(writing.resolve);
  await settle();
  expect(button.hasAttribute("data-pending")).toBe(false);
  expect(button.hasAttribute("aria-disabled")).toBe(false);
  act(
    shown.rerender.bind(
      undefined,
      <Provided>
        <Folder label="signed" />
      </Provided>,
    ),
  );
  await settle();
  expect(shown.queryByRole("form")).toBeNull();
  act(
    shown.rerender.bind(
      undefined,
      <Provided>
        <Folder />
      </Provided>,
    ),
  );
  await settle();
  expect(
    shown.container.querySelector<HTMLInputElement>('input[name="username"]')
      ?.value,
  ).toBe("");
  expect(
    shown.container.querySelector<HTMLInputElement>('input[name="password"]')
      ?.value,
  ).toBe("");
}

test(
  "session keystrokes leave the component alone and errors stay in their leaves",
  verifySessionForm,
);

export const compare = (
  expected: formsRuntime.Field<{ username: string }> | undefined,
  [, actual]: [string, formsRuntime.Field<{ username: string }>],
) => expect(actual).toBe(expected);

export async function verifySharedForms() {
  const capture =
    vi.fn<
      (name: string, value: formsRuntime.Field<{ username: string }>) => void
    >();

  const Folder = compile(
    "shared-forms",
    {
      "forms/sign-in/index.ts": 'export default { username: "" };',
      "forms/sign-in/schema.ts":
        'import { Schema } from "effect"; export default Schema.Struct({ username: Schema.NonEmptyString });',
      "handlers.ts":
        'import spies from "test:spies"; export const inspect = ({ forms: { signIn: { fields: { username } } } }) => spies.services.capture.bind(undefined, "handler", username);',
      "props.ts":
        'import spies from "test:spies"; export default ({ forms: { signIn: { fields: { username } } } }) => { spies.services.capture("props", username); return {}; };',
      "render.tsx":
        'import spies from "test:spies"; export default ({ forms: { signIn: { fields: { username } } }, handlers: { inspect }, state: { ready } }) => { spies.services.capture("render", username); return <><input field={username} /><button data-ready={ready} onClick={inspect}>Inspect form</button></>; };',
      "state.ts":
        'import spies from "test:spies"; export default ({ forms: { signIn: { fields: { username } } } }) => { spies.services.capture("state", username); return { ready: {} }; };',
    },
    { capture },
  );

  const shown = render(
    <Guarded>
      <Folder />
    </Guarded>,
  );

  const button = await shown.findByRole("button");
  act(button.click.bind(button));
  expect(button.getAttribute("data-ready")).toBe("true");
  const expected = capture.mock.calls[0]?.[1];
  expect(expected?.name).toBe("username");
  expect(capture).toHaveBeenCalledWith("props", expected);
  expect(capture).toHaveBeenCalledWith("state", expected);
  expect(capture).toHaveBeenCalledWith("render", expected);
  expect(capture).toHaveBeenCalledWith(
    "handler",
    expected,
    expect.objectContaining({ type: "click" }),
  );
  capture.mock.calls.forEach(compare.bind(undefined, expected));
}

test(
  "props, handlers, state and render share stable form bindings",
  verifySharedForms,
);

export async function verifyPasoInferiorForm() {
  const rendered = vi.fn<() => void>();
  const submitted = vi.fn<(values: { username: string }) => void>();

  const Folder = compile(
    "paso-form",
    {
      "forms/sign-in/index.ts": 'export default { username: "" };',
      "forms/sign-in/schema.ts": `import { Schema } from "effect";
        export default Schema.Struct({
          username: Schema.String.check(Schema.isNonEmpty({ message: "Username required" })),
        });`,
      "handlers.ts":
        'import spies from "test:spies"; export const submit = ({ forms: { signIn: { submit } } }) => submit(spies.services.submitted);',
      "render.tsx": `import spies from "test:spies";
        export default ({ forms: { signIn }, handlers: { submit } }) => {
          spies.services.rendered();
          return (
            <form aria-label="Paso" noValidate onSubmit={submit}>
              <label>
                Username
                <input bind={signIn.username} aria-invalid={!!signIn.username.error} />
              </label>
              <output data-testid="live">{signIn.username.value}</output>
              {signIn.username.error && <span data-testid="err">{signIn.username.error}</span>}
              <button disabled={signIn.isSubmitting} type="submit">Go</button>
            </form>
          );
        };`,
    },
    { rendered, submitted },
    {},
    true,
  );

  const shown = render(
    <Provided>
      <Folder />
    </Provided>,
  );

  const input = await shown.findByLabelText("Username");
  expect(rendered).toHaveBeenCalledTimes(1);
  expect(input.getAttribute("aria-invalid")).toBe("false");

  // Submit empty -> isolated error leaf updates without re-rendering consumer component
  await act(submitForm.bind(undefined, shown.getByRole("form")));
  expect((await shown.findByTestId("err")).textContent).toBe(
    "Username required",
  );
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(submitted).not.toHaveBeenCalled();

  const afterError = rendered.mock.calls.length;
  await act(type.bind(undefined, input, "ada"));
  expect(shown.getByTestId("live").textContent).toBe("ada");
  expect(rendered.mock.calls.length).toBe(afterError);

  await act(submitForm.bind(undefined, shown.getByRole("form")));
  expect(submitted).toHaveBeenCalledExactlyOnceWith(
    { username: "ada" },
    expect.objectContaining({ type: "submit" }),
  );
}

test(
  "a compiled form lowers paso-inferior bind, inline error, value, and formState macros with zero consumer hooks",
  verifyPasoInferiorForm,
);

export async function verifyPasoControlledAndMixed() {
  const rendered = vi.fn<() => void>();
  const submitted = vi.fn<
    (values: { note: string; role: string; title: string }) => void
  >();

  const Folder = compile(
    "paso-mixed",
    {
      "forms/item/index.ts":
        'export default { note: "", role: "editor", title: "" };',
      "forms/item/schema.ts": `import { Schema } from "effect";
        export default Schema.Struct({
          note: Schema.String,
          role: Schema.String,
          title: Schema.String.check(Schema.isNonEmpty({ message: "missing" })),
        });`,
      "handlers.ts":
        'import spies from "test:spies"; export const submit = ({ forms: { item: { submit } } }) => submit(spies.services.submitted);',
      "render.tsx": `import spies from "test:spies";
        import { FieldError } from "framework";
        const RolePicker = ({ onChange, value }) => (
          <button
            data-testid="role-picker"
            onClick={() => onChange(value === "editor" ? "admin" : "editor")}
            type="button"
          >
            {value}
          </button>
        );
        export default ({ forms: { item }, handlers: { submit } }) => {
          spies.services.rendered();
          const { fields: { title } } = item;
          return (
            <form aria-label="Mixed" noValidate onSubmit={submit}>
              <label>Title<input field={title} /></label>
              <FieldError field={title}>{{ default: "Invalid", missing: "Title required" }}</FieldError>
              <label>Note<input bind={item.note} /></label>
              <item.role as={RolePicker} />
              <button type="submit">Save</button>
            </form>
          );
        };`,
    },
    { rendered, submitted },
    {},
    true,
  );

  const shown = render(
    <Provided>
      <Folder />
    </Provided>,
  );

  const titleInput = await shown.findByLabelText("Title");
  const noteInput = shown.getByLabelText("Note");
  const roleButton = shown.getByTestId("role-picker");

  expect(rendered).toHaveBeenCalledTimes(1);
  expect(roleButton.textContent).toBe("editor");

  await act(async () => roleButton.click());
  expect(roleButton.textContent).toBe("admin");
  expect(rendered).toHaveBeenCalledTimes(1);

  await act(submitForm.bind(undefined, shown.getByRole("form")));
  expect(await shown.findByText("Title required")).toBeDefined();
  expect(titleInput.getAttribute("aria-invalid")).toBe("true");
  expect(titleInput.getAttribute("aria-errormessage")).toBe(
    shown.getByText("Title required").id,
  );

  const baseline = rendered.mock.calls.length;
  await act(type.bind(undefined, titleInput, "Lamp"));
  await act(type.bind(undefined, noteInput, "Fragile"));
  expect(rendered.mock.calls.length).toBe(baseline);

  await act(submitForm.bind(undefined, shown.getByRole("form")));
  expect(submitted).toHaveBeenCalledExactlyOnceWith(
    { note: "Fragile", role: "admin", title: "Lamp" },
    expect.objectContaining({ type: "submit" }),
  );
}

test(
  "controlled <as>, native bind, and framework field+FieldError compose in one React-Compiler folder with zero keystroke rerenders",
  verifyPasoControlledAndMixed,
);

export async function verifyInterimChildren() {
  const read = vi.fn<() => Promise<string>>().mockResolvedValue("Real answer");

  const Folder = compile(
    "interim-parent",
    {
      "../../services/read/mocks.ts":
        'export default { default: { typical: "Mock answer", empty: "" } };',
      "async.ts":
        "export default async ({ services: { read } }) => { const [data] = await Promise.all([read()]); return data; };",
      "components/child/async.ts":
        "export default ({ services: { read } }) => read();",
      "components/child/placeholder.tsx":
        "export default () => <p>Child loading</p>;",
      "components/child/render.tsx":
        "export default ({ routes: { data } }) => <p>{data}</p>;",
      "render.tsx":
        'import Child from "./components/child"; export default ({ routes: { data } }) => <section><h2>{data}</h2><Child /></section>;',
    },
    { read },
  );

  const shown = render(
    <Provided>
      <interimRuntime.Interim value>
        <Folder />
      </interimRuntime.Interim>
    </Provided>,
  );

  expect(
    await shown.findByText("Mock answer", { selector: "h2" }),
  ).toBeTruthy();
  expect(shown.getByText("Mock answer", { selector: "p" })).toBeTruthy();
  expect(shown.container.querySelector("section")?.hasAttribute("inert")).toBe(
    true,
  );
  expect(read).not.toHaveBeenCalled();
  expect(queries.getQueryCache().getAll()).toHaveLength(0);
}

test(
  "interim children inherit mocks and skip both folder and operation caches",
  verifyInterimChildren,
);

export async function verifyInterimFeed() {
  const watch = vi
    .fn<() => Promise<never>>()
    .mockReturnValue(new Promise(() => {}));

  const Folder = compile(
    "observatory-trams",
    {
      "../../services/auth/mocks.ts":
        'export default { profile: { typical: [{ line: "7" }] } };',
      "async.ts":
        "export default async ({ services: { auth: { profile } }, signal }) => profile(signal);",
      "render.tsx":
        "export default ({ routes: { data } }) => <p>{data[0].line}</p>;",
    },
    { auth: watch },
  );

  const shown = render(
    <Provided>
      <Folder />
    </Provided>,
  );

  expect(await shown.findByText("7")).toBeTruthy();
  expect(shown.container.querySelector("p")?.getAttribute("aria-hidden")).toBe(
    "true",
  );
}

test(
  "an Observatory interim render receives plain feed mock data",
  verifyInterimFeed,
);

export async function verifyDefaultInterim() {
  const pending = Promise.withResolvers<string>();
  const read = vi.fn<() => Promise<string>>().mockReturnValue(pending.promise);

  const Folder = compile(
    "interim-default",
    {
      "../../services/read/mocks.ts":
        'export default { default: { typical: "Interim answer" } };',
      "async.ts": "export default ({ services: { read } }) => read();",
      "render.tsx":
        "export default ({ routes: { data } }) => <section><p>{data}</p></section>;",
    },
    { read },
  );

  const shown = render(
    <Provided>
      <Folder />
    </Provided>,
  );

  expect(await shown.findByText("Interim answer")).toBeTruthy();
  expect(
    shown.container.querySelector("section")?.getAttribute("aria-hidden"),
  ).toBe("true");
  expect(read).toHaveBeenCalledTimes(1);
  act(pending.resolve.bind(undefined, "Real answer"));
  await settle();
  expect(await shown.findByText("Real answer")).toBeTruthy();
  expect(shown.queryByText("Interim answer")).toBeNull();
  expect(shown.container.querySelector("section")?.hasAttribute("inert")).toBe(
    false,
  );
  expect(read).toHaveBeenCalledTimes(1);
}

test(
  "a folder without a placeholder shows its real Render with typical mocks",
  verifyDefaultInterim,
);

export const connect = () => {
  const disconnect = platform.connect();
  onTestFinished(disconnect);

  return disconnect;
};

export async function verifyModuleDeparture() {
  const pending = Promise.withResolvers<void>();
  const trees = Promise.withResolvers<ReactRouter.RouteObject[]>();
  const read = vi.fn<typeof readUntilAbort>(readUntilAbort);

  compile(
    "root",
    splitLayers,
    { read },
    {
      imports: intercept.bind(undefined, pending.promise, []),
      routes: trees.resolve,
    },
  );

  queries.setQueryData(["framework:route", "components/app/routes/reading"], {
    default: React.Fragment,
  });

  const router = ReactRouter.createMemoryRouter(await trees.promise, {
    initialEntries: ["/reading?days=3"],
  });

  const shown = await act(
    render.bind(undefined, <ReactRouter.RouterProvider router={router} />, {
      onCaughtError: ignoreCaught,
    }),
  );

  try {
    await settle();
    const signal = read.mock.calls[0]?.[1];
    expect(signal?.aborted).toBe(false);
    pending.reject(Error("module failed"));
    await settle();
    expect(
      await shown.findByRole("button", { name: "Retry module" }),
    ).toBeDefined();
    expect(signal?.aborted).toBe(true);
    expect(
      queries
        .getQueryCache()
        .find({
          queryKey: [
            "framework",
            "read",
            "components/app/routes/reading",
            { search: { days: "3" } },
          ],
        })
        ?.getObserversCount(),
    ).toBe(0);
  } finally {
    shown.unmount();
    router.dispose();
    pending.resolve();
  }
}

test(
  "a route module failure releases its pending critical read",
  verifyModuleDeparture,
);

export async function verifyPermissionFailure() {
  const profile = vi
    .fn<() => Promise<{ role: string }>>()
    .mockRejectedValue(new Error("Account unavailable"));

  const Folder = compile(
    "app/routes/protected",
    {
      "../../render.tsx": "export default () => null;",
      "acl.ts": 'export default ({ acl: { role } }) => role === "admin";',
      "error.tsx":
        'export default ({ acl: { allowed }, resetErrorBoundary }) => <><p role="status">{allowed ? "ACL: allowed" : "ACL: refused"}</p><button onClick={resetErrorBoundary}>Retry permission</button></>;',
      "render.tsx":
        'export default ({ acl: { allowed } }) => <p>{allowed ? "Allowed" : "Refused"}</p>;',
    },
    { auth: profile },
  );

  const shown = render(
    <Provided>
      <aclRuntime.Acl value={aclRuntime.ALLOWED}>
        <Folder />
      </aclRuntime.Acl>
    </Provided>,
    { onCaughtError: ignoreCaught },
  );

  const retry = await shown.findByRole("button", { name: "Retry permission" });
  expect(shown.getByRole("status").textContent).toBe("ACL: refused");
  expect(profile).toHaveBeenCalledTimes(1);
  profile.mockResolvedValue({ role: "admin" });
  fireEvent.click(retry);
  expect(await shown.findByText("Allowed")).toBeTruthy();
  expect(profile).toHaveBeenCalledTimes(2);
}

test(
  "a split folder handles and retries its own failed permission read",
  verifyPermissionFailure,
);

export async function verifyResolvedFailure(decision: boolean) {
  const profile = vi
    .fn<() => Promise<{ role: string }>>()
    .mockResolvedValue({ role: decision ? "admin" : "guest" });

  const Folder = compile(
    "app/routes/protected",
    {
      "../../render.tsx": "export default () => null;",
      "acl.ts": 'export default ({ acl: { role } }) => role === "admin";',
      "error.tsx":
        'export default ({ acl: { allowed } }) => <p role="status">{allowed ? "ACL: allowed" : "ACL: refused"}</p>;',
      "render.tsx": 'export default () => { throw Error("Render failed"); };',
    },
    { auth: profile },
  );

  const shown = render(
    <Provided>
      <aclRuntime.Acl
        value={decision ? aclRuntime.REFUSED : aclRuntime.ALLOWED}
      >
        <Folder />
      </aclRuntime.Acl>
    </Provided>,
    { onCaughtError: ignoreCaught },
  );

  expect((await shown.findByRole("status")).textContent).toBe(
    decision ? "ACL: allowed" : "ACL: refused",
  );
  expect(profile).toHaveBeenCalledOnce();
  queries.setQueryData(
    ["framework", "read", "operation", "services/auth/index.ts", "profile", []],
    { role: decision ? "guest" : "admin" },
  );
  expect(
    await shown.findByText(decision ? "ACL: refused" : "ACL: allowed"),
  ).toBeTruthy();
}

test.each([true, false])(
  "a render failure keeps the resolved local permission %s",
  verifyResolvedFailure,
);

export async function verifyRoutePermissionFailure(nested: boolean) {
  const trees = Promise.withResolvers<ReactRouter.RouteObject[]>();

  const directory = nested
    ? "../app/routes/reading/routes/protected"
    : "../app/routes/reading";

  const profile = vi
    .fn<() => Promise<{ role: string }>>()
    .mockRejectedValueOnce(new Error("Account unavailable"))
    .mockResolvedValue({ role: "admin" });

  const read = vi.fn<() => Promise<string>>().mockResolvedValue("answer");

  const layers = { ...splitLayers };

  if (nested) {
    layers["../app/routes/reading/async.ts"] =
      "export default async () => null;";
    layers["../app/routes/reading/render.tsx"] =
      "export default ({ routes: { outlet } }) => outlet;";
  }

  compile(
    "root",
    {
      ...layers,
      [`${directory}/acl.ts`]:
        'export default ({ acl: { role } }) => role === "admin";',
      [`${directory}/async.ts`]: splitLayers["../app/routes/reading/async.ts"],
      [`${directory}/error.tsx`]:
        'export default ({ acl: { allowed }, resetErrorBoundary }) => <><p role="status">{allowed ? "ACL: allowed" : "ACL: refused"}</p><button onClick={resetErrorBoundary}>Try again</button></>;',
      [`${directory}/render.tsx`]:
        splitLayers["../app/routes/reading/render.tsx"],
    },
    { auth: profile, read },
    { routes: trees.resolve },
  );

  const router = ReactRouter.createMemoryRouter(await trees.promise, {
    initialEntries: [nested ? "/reading/protected" : "/reading"],
  });

  const shown = render(
    <aclRuntime.Acl value={aclRuntime.ALLOWED}>
      <ReactRouter.RouterProvider router={router} />
    </aclRuntime.Acl>,
    { onCaughtError: ignoreCaught },
  );

  try {
    expect(
      (await shown.findByRole("status", {}, { timeout: 5_000 })).textContent,
    ).toBe("ACL: refused");
    expect(profile).toHaveBeenCalledOnce();
    expect(read).not.toHaveBeenCalled();
    fireEvent.click(shown.getByRole("button", { name: "Try again" }));
    expect(await shown.findByText("Reading:answer")).toBeTruthy();
    expect(profile).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledOnce();
  } finally {
    shown.unmount();
    router.dispose();
  }
}

test.each([false, true])(
  "a route loader refuses an unresolved permission and recovers inline, nested %s",
  verifyRoutePermissionFailure,
);

export async function verifyAuthorizedReadFailure(nested: boolean) {
  const trees = Promise.withResolvers<ReactRouter.RouteObject[]>();

  const directory = nested
    ? "../app/routes/reading/routes/protected"
    : "../app/routes/reading";

  const profile = vi
    .fn<() => Promise<{ role: string }>>()
    .mockResolvedValue({ role: "admin" });

  const read = vi
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce(new Error("Route data unavailable"))
    .mockResolvedValue("answer");

  const layers = { ...splitLayers };

  if (nested) {
    layers["../app/routes/reading/async.ts"] =
      "export default async () => null;";
    layers["../app/routes/reading/render.tsx"] =
      "export default ({ routes: { outlet } }) => outlet;";
  }

  compile(
    "root",
    {
      ...layers,
      [`${directory}/acl.ts`]:
        'export default ({ acl: { role } }) => role === "admin";',
      [`${directory}/async.ts`]: splitLayers["../app/routes/reading/async.ts"],
      [`${directory}/error.tsx`]:
        'export default ({ acl: { allowed }, resetErrorBoundary }) => <><p role="status">{allowed ? "ACL: allowed" : "ACL: refused"}</p><button onClick={resetErrorBoundary}>Try again</button></>;',
      [`${directory}/render.tsx`]:
        splitLayers["../app/routes/reading/render.tsx"],
    },
    { auth: profile, read },
    { routes: trees.resolve },
  );

  const router = ReactRouter.createMemoryRouter(await trees.promise, {
    initialEntries: [nested ? "/reading/protected" : "/reading"],
  });

  const shown = render(
    <aclRuntime.Acl value={aclRuntime.REFUSED}>
      <ReactRouter.RouterProvider router={router} />
    </aclRuntime.Acl>,
    { onCaughtError: ignoreCaught },
  );

  try {
    expect((await shown.findByRole("status")).textContent).toBe("ACL: allowed");
    expect(profile).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledOnce();
    fireEvent.click(shown.getByRole("button", { name: "Try again" }));
    expect(await shown.findByText("Reading:answer")).toBeTruthy();
    expect(profile).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledTimes(2);
  } finally {
    shown.unmount();
    router.dispose();
  }
}

test.each([false, true])(
  "a route data failure keeps its resolved permission and recovers inline, nested %s",
  verifyAuthorizedReadFailure,
);

test("a folder without render/skins emits zero render-skin runtime code", () => {
  const cwd = mkdtempSync(path.join(tmpdir(), "framework-no-render-skins-"));
  roots.push(cwd);
  const dir = path.join(cwd, "src/components/plain");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "render.tsx"), "export default () => <p>Plain</p>;\n");

  const plugin = framework({
    cwd,
    root: "src",
    runtime: path.resolve(import.meta.dirname, "..", "index.ts"),
  });

  const result = plugin.transform.call(
    {
      addWatchFile() {},
      environment: { config: { mode: "development" } },
      error() {
        throw new Error("Transform failed");
      },
    },
    "export default () => <p>Plain</p>;\n",
    path.join(dir, "render.tsx"),
  );

  const code = result?.code ?? "";
  expect(code).not.toContain("FrameworkRenderSkin");
  expect(code).not.toContain("useRenderSkin");
  expect(code).not.toContain("followRenderSkins");
  expect(code).not.toContain("renderSkins");
});

test("render/skins/<name>.tsx lazy-loads on switch, receives props/i18n/handlers, and falls back to render.tsx", async () => {
  const previous = readSession("settings/style/skin");
  const unlisten = listener.startListening({
    effect: skinsRuntime.dispatchSkinChange,
    predicate: skinsRuntime.hasSkinReady,
  });

  onTestFinished(() => {
    unlisten();
    skinsRuntime.registeredRenderSkins.length = 0;
    selectSkin(previous);
  });

  selectSkin("default");
  const ping = vi.fn<() => void>();
  const requested: string[] = [];

  const Folder = compile(
    "render-skin-card",
    {
      "handlers.ts":
        'import spies from "test:spies"; export const ping = () => () => spies.services.ping();',
      "i18n.ts": 'export default { badge: "Alt badge" };',
      "props.ts":
        "export type Props = { label: string }; export default ({ label }: Props) => ({ text: label.toUpperCase() });",
      "render.tsx":
        'export default ({ text }) => <p data-skin="base">{text}</p>;',
      "render/skins/alt.tsx":
        'export default ({ handlers, i18n, text }) => <div data-skin="alt"><span>{text}:{i18n.badge}</span><button onClick={handlers.ping}>Ping</button></div>;',
    },
    { ping },
    {
      imports: (file) => {
        requested.push(file);

        return Promise.resolve();
      },
    },
  );

  const shown = render(
    <Redux.Provider store={store}>
      <Query.QueryClientProvider client={queries}>
        <messages.LocaleProvider locale="en-US">
          <React.Suspense fallback="Loading">
            <Folder label="hello" />
          </React.Suspense>
        </messages.LocaleProvider>
      </Query.QueryClientProvider>
    </Redux.Provider>,
  );

  await settle();
  expect(shown.getByText("HELLO").getAttribute("data-skin")).toBe("base");
  expect(requested.some((file) => file.endsWith("render/skins/alt.tsx"))).toBe(
    false,
  );

  await act(async () => selectSkin("alt"));
  await settle();
  expect(
    requested.some((file) => file.endsWith("render/skins/alt.tsx")),
  ).toBe(true);
  expect(shown.getByText("HELLO:Alt badge")).toBeTruthy();

  fireEvent.click(shown.getByRole("button", { name: "Ping" }));
  expect(ping).toHaveBeenCalledOnce();

  await act(async () => selectSkin("default"));
  await settle();
  expect(shown.getByText("HELLO").getAttribute("data-skin")).toBe("base");
});
