import { readFileSync } from "node:fs";
import path from "node:path";
import typescript from "typescript";
import type { ESTree } from "vite";

import diagnostics from "#framework/shared/diagnostics.cjs";
import { runSync } from "#framework/shared/effect.ts";
import folders from "#framework/shared/folders.cjs";

import { describe as describeRead } from "./address.ts";
import { readDeclarations, read as readExports } from "./exports.ts";
import {
  find as findFlag,
  resolve as resolveFlag,
  select as selectFlags,
} from "./flags.ts";
import { collect as collectFields, select as selectForms } from "./forms.ts";
import { describeLayer, folderInputsEffect } from "./index.ts";
import { collect } from "./inputs.ts";
import { declareBinding, hasMarkers, parse, patternOf } from "./markers.ts";
import { locate } from "./paths.ts";
import {
  available,
  describe as describeRoutes,
  resolve as resolveRoute,
} from "./route-data.ts";
import {
  hookOf,
  isAsyncOperation,
  operationsOf,
  overlaps,
  readAsync,
  serviceNamed,
  servicesNamed,
} from "./services.ts";
import { locate as locateSession, treeOf } from "./session.ts";
import type {
  InputBinding as Binding,
  Callable,
  ExplainContext as Context,
  File,
  Input,
  Options,
  Position,
  Selection,
  Service,
} from "./types.ts";

export type {
  ExplainContext as Context,
  File,
  Input,
  Position,
  Selection,
} from "./types.ts";

/** Read saved source through the compiler's selectors, without Vite startup or declaration writes. */
export const read = (options: Options, file: string): File => {
  const code = readFileSync(file, "utf8");

  const source = typescript.createSourceFile(
    file,
    code,
    typescript.ScriptTarget.Latest,
    true,
  );

  const { dir: directory, layer } = locate(file);
  const issues = diagnostics.collect(source, options.root);
  const base = { diagnostics: issues, file, layer };

  if (
    !folders.isComponentFolder(options.root, directory) ||
    !folders.FUNCTION_LAYERS.includes(layer)
  )
    return {
      ...base,
      failure: null,
      inputs: [],
      query: null,
      registrations: [],
    };

  try {
    const features = folders.featuresOf(options.root, directory);

    const plan = {
      ...runSync(folderInputsEffect(options, directory, features)),
      compileMessages: false,
    };

    const context: Context = {
      code,
      directory,
      features,
      file,
      layer,
      options,
      plan,
      source,
    };

    const program = parse(code, file);

    const inputs = program.body
      .flatMap(readExports)
      .flatMap(inspect.bind(undefined, context, program));

    return {
      ...base,
      failure: null,
      inputs,
      query:
        layer === "async" && plan.read
          ? {
              binding: "useSuspenseQueries({ queries: [useRead()] })",
              owner: "@tanstack/react-query",
            }
          : null,
      registrations: collectFields(source).map(
        register.bind(undefined, source),
      ),
    };
  } catch (error) {
    return {
      ...base,
      failure: error instanceof Error ? error.message : String(error),
      inputs: [],
      query: null,
      registrations: [],
    };
  }
};

export const position = (
  source: typescript.SourceFile,
  start: number,
  end: number,
): Position => {
  const { character, line } = source.getLineAndCharacterOfPosition(start);

  return { column: character + 1, length: end - start, line: line + 1, start };
};

export const register = (
  source: typescript.SourceFile,
  selected: ReturnType<typeof collectFields>[number],
) => ({
  binding: selected.expression,
  local: selected.name ?? "unresolved",
  position: position(
    source,
    selected.marker.getStart(source),
    selected.marker.end,
  ),
});

export const inspect = (
  context: Context,
  program: ESTree.Program,
  callable: Callable,
) => {
  const name = identify(program, callable);

  if (
    name !== "default" &&
    !hasMarkers(callable) &&
    context.layer !== "handlers" &&
    !(context.layer === "async" && isAsyncOperation([name, name])) &&
    !(context.layer === "props" && findFlag(callable))
  )
    return [];
  const pattern = patternOf(callable);

  const route = describeRoutes(
    available(context.options.root, context.file),
    callable,
  );

  const definitions = selectFlags(context.options.root, callable);

  const named = servicesNamed(
    context.code,
    context.file,
    folders.listServices(context.options.root),
    name === "default" ? "default" : { name },
  );

  return collect(pattern).map(
    decide.bind(undefined, context, name, callable, route, definitions, named),
  );
};

export const identify = (program: ESTree.Program, callable: Callable) => {
  for (const statement of program.body)
    for (const declaration of readDeclarations(statement))
      if (declaration.init === callable && declaration.id.type === "Identifier")
        return declaration.id.name;

  return "default";
};

export const decide = (
  context: Context,
  name: string,
  callable: Callable,
  route: ReturnType<typeof describeRoutes>,
  definitions: ReturnType<typeof selectFlags>,
  named: string[],
  binding: Binding,
): Input => ({
  ...select(context, callable, route, definitions, named, binding),
  callable: name,
  local: binding.local,
  path: binding.path,
  position: position(context.source, binding.node.start, binding.node.end),
});

export const select = (
  context: Context,
  callable: Callable,
  route: ReturnType<typeof describeRoutes>,
  definitions: ReturnType<typeof selectFlags>,
  named: string[],
  binding: Binding,
): Selection => {
  const [marker, key] = binding.path;
  const { code, directory, features, file, layer, options } = context;
  const runtime = path.dirname(options.runtime);

  if (marker === "flags") {
    const definition = definitions.find(matches.bind(undefined, key));

    return definition
      ? {
          binding: `${resolveFlag(definition)}(${JSON.stringify(definition.name)}, ${definition.fallback})`,
          flag: {
            hook: resolveFlag(definition),
            name: definition.name,
            type: definition.type.toLowerCase(),
          },
          owner: path.join(options.root, "clients/flags/definitions.ts"),
          reason:
            "The declared fallback selects the flag value hook. Primitive hooks pass through the runtime adapter to @openfeature/react-sdk.",
        }
      : unresolved(
          "The flag has no selected definition. See the shared diagnostics.",
        );
  }

  if (marker === "params" || marker === "search") {
    const selected = layer === "async" ? describeRead(callable) : route;
    const names = marker === "params" ? selected.parameters : selected.search;

    return names.includes(key ?? "")
      ? {
          binding:
            marker === "params"
              ? `useParams()[${JSON.stringify(key)}]`
              : `useSearchParams()[0].get(${JSON.stringify(key)}) ?? undefined`,
          owner: "react-router",
          reason:
            marker === "params"
              ? `The route folders declare :${key}. React Router supplies the matched value.`
              : "React Router supplies the named search parameter.",
        }
      : unresolved("The compiler selects no explicit address key here.");
  }

  if (marker === "routes") {
    if (!route.keys.includes(key ?? ""))
      return unresolved("The route input is unavailable in this layer.");

    return {
      binding: invokeRoute(key ?? ""),
      owner: key === "data" ? (features.route.read ?? "react") : "react-router",
      reason:
        key === "data"
          ? "The nearest route read provides this data context."
          : "The compiler selects this React Router binding from the authored routes key.",
    };
  }

  if (marker === "session") {
    const tree = treeOf(options.root);
    const read = { local: binding.local, path: binding.path.slice(1) };

    return {
      binding: declareBinding(tree, read),
      owner:
        locateSession(tree, read.path)?.index ??
        locateSession(tree, read.path.slice(0, -1))?.index ??
        path.join(options.root, "store/slices"),
      reason:
        "The compiler selects the session path's selector, options or dispatched operation.",
    };
  }

  if (marker === "environment")
    return {
      binding: "useEnvironment()",
      owner: path.join(runtime, "environment.ts"),
      reason:
        "The environment marker reads the configured environment context.",
    };

  if (marker === "services") {
    const all = folders.listServices(options.root);

    const reached = named.filter(
      reaches.bind(undefined, all, file, binding.path.slice(1)),
    );

    return {
      binding:
        reached.map(invoke.bind(undefined, all, file)).join(", ") ||
        "No service selected",
      owner: reached.map(locateService.bind(undefined, all, file)).join(", "),
      reason:
        "The compiler follows this export's service demands and applies folder visibility.",
    };
  }

  if (marker === "acl" && layer === "acl") {
    const auth = serviceNamed(folders.listServices(options.root), file, "auth");

    return {
      binding: "useSuspenseQuery({ queryFn: permissions })",
      owner: auth.index,
      reason:
        "The access provider reads auth.permissions and passes its snapshot to the pure rule.",
    };
  }

  if (marker === "acl" && layer === "async")
    return {
      binding: describeRead(callable).acl
        ? "useAcl()"
        : "No access input selected",
      owner: path.join(runtime, "acl.ts"),
      reason: "The read receives the nearest access decision.",
    };

  if (marker === "async") {
    const operations = operationsOf(
      code,
      file,
      layer === "handlers" ? "every" : "default",
    );

    return {
      binding:
        operations?.names.map(readAsync).join(", ") ??
        "No async operation selected",
      owner: operations?.file ?? file,
      reason:
        "Named operations from the folder's async layer provide the forwarding functions.",
    };
  }

  const { plan } = context;
  const selected = describeLayer(plan);

  if (marker === "acl" && selected.acl)
    return {
      binding: "useAcl()",
      owner: path.join(runtime, "acl.ts"),
      reason:
        "The rendered layer provides the nearest access decision to the folder's inputs.",
    };

  if (marker === "forms") {
    const selectedForms = selectForms(directory, plan.names);

    return {
      binding: "createFormControl(defaultValues); bind(formControl)",
      owner: selectedForms.map(readDefaults).join(", "),
      reason:
        "The folder's schema and defaults select its React Hook Form control. Field markers use form.register(field.name).",
    };
  }

  if (marker === "className" && selected.className)
    return {
      binding: plan.className,
      owner: directory,
      reason:
        "The folder path supplies the component class, combined with incoming classes.",
    };

  if (marker === "state" && selected.state)
    return {
      binding: "useStatechart(prepared)",
      owner: plan.stateFile ?? file,
      reason:
        "The state layer provides the folder's XState snapshot and event sender.",
    };

  if (marker === "handlers" || marker === "pending" || marker === "failed")
    return {
      binding: plan.handlers ? `useCreateHandlers(prepared).${marker}` : "{}",
      owner: plan.handlers ?? file,
      reason:
        "The folder's handler factories supply callbacks and transition pending states.",
    };

  if (
    (marker === "i18n" || marker === "intl" || marker === "locale") &&
    selected.locale
  )
    return {
      binding: invokeLocale(marker),
      owner: plan.i18n ?? "react-intl",
      reason:
        "The nearest IntlProvider supplies the folder's messages and locale.",
    };

  return {
    binding: plan.propsFile
      ? `${selected.prepare}(incomingProps)`
      : "incomingProps",
    owner: plan.propsFile ?? "caller",
    reason: plan.propsFile
      ? "The props layer prepares this value before the render, handlers and state receive it."
      : "The caller provides this input without a marker replacement.",
  };
};

export const unresolved = (reason: string): Selection => ({
  binding: "unresolved",
  owner: "unresolved",
  reason,
});

export const invokeRoute = (key: string) => {
  if (key === "data") return "use(RouteData)";

  if (key === "outlet") return "createElement(Outlet)";

  return `${resolveRoute(key)}()`;
};

export const invokeLocale = (key: string) => {
  if (key === "i18n") return "translate(useIntl())";

  if (key === "locale") return "useIntl().locale";

  return "useIntl()";
};

export const matches = (
  name: string | undefined,
  definition: { name: string },
) => definition.name === name;

export const reaches = (
  all: Service[],
  file: string,
  keys: string[],
  name: string,
) => overlaps(keys, serviceNamed(all, file, name));

export const locateService = (all: Service[], file: string, name: string) =>
  serviceNamed(all, file, name).index;

export const invoke = (all: Service[], file: string, name: string) =>
  `${hookOf(serviceNamed(all, file, name))}()`;

export const readDefaults = ({ defaults }: { defaults: string }) => defaults;
