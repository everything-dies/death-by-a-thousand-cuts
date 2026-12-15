// Types the arguments the framework injects:
// TypeScript sees each layer file with a type annotation inserted on the first parameter of
// the functions the framework calls. The source on disk never changes. The annotation is
// inserted inside one line, so every other line keeps its position.
//
// Shared by the tsserver plugin (index.cjs, for editors) and the command-line check (check.cjs).
//
// | File                                   | Functions annotated                   | Type                       |
// |----------------------------------------|---------------------------------------|----------------------------|
// | `components/…/render`                  | the default export                    | `RenderProps`, or `PreparedProps<props.ts>` |
// | `components/…/props`                   | the default export                    | `RenderProps`, with the file's own `Props` as what a parent passes |
// | `components/…/async`                   | the default and named exports                    | `ReadInjection<…>` for the default, `AsyncInjection<…>` for named exports |
// | `components/…/placeholder`, `…/error`  | the default export                    | `PlaceholderProps`, `ErrorProps` |
// | `services/**/index`                    | the default and every named export    | `Injection<…>`             |
// | `clients/*/index`                      | the default export                    | `ClientInjection`          |
//
// `Injection` and `AsyncInjection` carry this app's clients and services, written as a type
// from the folders: `{ rest: ReturnType<typeof import("…/clients/rest/index").default> }`, and
// `ServiceNode<typeof import("…/services/single-file/index")>` for each service.
const path = require("node:path");

const exportsOf = require("#framework/shared/exports.cjs");
const flags = require("#framework/shared/flags.cjs");
const folders = require("#framework/shared/folders.cjs");

const session = require("./session.cjs");

const {
  declaredEvents,
  declaredProps,
  declaresType,
  findLayer,
  findRenderSkinOwner,
  isComponentFolder,
  listClients,
  listServices,
} = folders;

const readsHandlers = (skin) =>
  skin.reads.includes("handlers") || skin.reads.includes("*");

const quote = (value) => JSON.stringify(value);

const LAYERS = new Set([
  "acl",
  "activity",
  "telemetry",
  "render",
  "props",
  "async",
  "failure",
  "placeholder",
  "error",
  "handlers",
  "shortcuts",
  "i18n",
  "state",
]);

/**
 * @param {typeof import('typescript')} ts
 * @param {{ cache?: boolean, root: string, runtime?: string }} options `root`: the framework's root folder, absolute.
 */
function createTransformer(ts, { cache = false, root, runtime = "framework" }) {
  const types = `import(${JSON.stringify(runtime)})`;

  const moduleType = (file) =>
    `typeof import(${JSON.stringify(folders.posix(folders.stripExtension(file)))})`;

  let cachedClients;
  let cachedServices;
  let cachedFlags;
  const cachedTrees = new Map();

  const readClients = () =>
    cache ? (cachedClients ??= listClients(root)) : listClients(root);

  const readServices = () =>
    cache ? (cachedServices ??= listServices(root)) : listServices(root);

  const readFlags = () => {
    if (!cache) return flags.locate(root);

    if (cachedFlags === undefined) cachedFlags = flags.locate(root) ?? null;

    return cachedFlags;
  };

  /** What the framework calls in this file, or null when it calls nothing. */
  function kind(fileName) {
    const file = path.normalize(fileName);

    if (
      !file.startsWith(root + path.sep) ||
      file.includes(`${path.sep}node_modules${path.sep}`) ||
      !folders.CODE.test(file)
    )
      return null;
    const parts = folders.posix(path.relative(root, file)).split("/");
    const base = folders.stripExtension(parts.at(-1));

    if (parts[0] === "store" && parts[1] === "slices") {
      if (
        base !== "reducers" &&
        !(base === "index" && parts.at(-2) === "reducers")
      )
        return null;

      const slice = session.find(root, file);

      return slice ? { name: "session", slice } : null;
    }

    // A client may sit in a group, `clients/rest/axios/index.ts`, but not inside another client.
    if (
      parts[0] === "clients" &&
      parts.length >= 3 &&
      base === "index" &&
      parts.slice(2, -1).every(hasNoIndex.bind(undefined, root, parts))
    )
      return { name: "client" };

    if (
      folders.findServiceRoot(root, file) &&
      parts.length >= 3 &&
      base === "index"
    )
      return { name: "service" };

    if (
      folders.findServiceRoot(root, file) &&
      parts.length >= 3 &&
      base === "writes"
    )
      return { name: "writes" };

    if (parts[0] !== "components") return null;

    const skinOwner = findRenderSkinOwner(root, file);

    if (skinOwner) {
      const skin =
        base === "index" && parts.at(-2) !== "skins" ? parts.at(-2) : base;

      return { dir: skinOwner, name: "render", skin };
    }

    if (parts.at(-3) === "forms" && base === "options") {
      const schema = findLayer(path.dirname(file), "schema");

      return schema ? { name: "form-options", schema } : null;
    }

    if (parts.at(-3) === "forms" && base === "index") {
      const dir = path.dirname(path.dirname(path.dirname(file)));

      return isComponentFolder(root, dir)
        ? { dir, name: "form-defaults" }
        : null;
    }

    // A layer is `<layer>.<ext>` in a component folder, or `<layer>/index.<ext>`.
    const candidates = [
      { dir: path.dirname(file), layer: base },
      {
        dir: path.dirname(path.dirname(file)),
        folder: true,
        layer: path.basename(path.dirname(file)),
      },
    ];

    for (const { dir, folder, layer } of candidates) {
      if (folder && base !== "index") continue;

      if (LAYERS.has(layer) && isComponentFolder(root, dir))
        return { dir, name: layer };
    }

    return null;
  }

  function trees(fileName) {
    const dir = path.dirname(fileName);

    if (cache && cachedTrees.has(dir)) return cachedTrees.get(dir);

    // `[name, module]` and `[path, module]` entries; the runtime's types build the trees from
    // them, so hovers show the clients and operations, not this text.
    const entry = (name, file) =>
      `[${JSON.stringify(name)}, ${moduleType(file)}]`;

    const union = (entries) => (entries.length ? entries.join(" | ") : "never");

    const clients = readClients().map(describeClient.bind(undefined, entry));

    const services = folders
      .visibleServices(readServices(), fileName)
      .map(describeService.bind(undefined, entry));

    const value = {
      clients: `${types}.Clients<${union(clients)}>`,
      services: `${types}.ServiceTree<${union(services)}>`,
    };

    value.signature = String(hash(value.clients + value.services));

    if (cache) cachedTrees.set(dir, value);

    return value;
  }

  const typeImport = (file) =>
    `import(${JSON.stringify(folders.posix(folders.stripExtension(file)))})`;

  /** Whether a client's default export destructures a marker, `environment` or `session`. */
  function usesMarkers(text, fileName) {
    const source = ts.createSourceFile(
      fileName,
      text,
      ts.ScriptTarget.Latest,
      true,
    );

    const parameter = exportsOf.readDefault(ts, source)?.parameters[0];

    return Boolean(
      parameter &&
      ts.isObjectBindingPattern(parameter.name) &&
      parameter.name.elements.some(readsEnvironment.bind(undefined, source)),
    );
  }

  const parametersOf = (directory) =>
    folders
      .readParameters(folders.componentPath(root, directory))
      .map(quote)
      .join(" | ") || "never";

  const describeForm = ({ defaults, name, schema }) => {
    const issues = schemaIssues(ts, schema);

    return `${JSON.stringify(name)}: ${types}.FormFromSchema<typeof ${typeImport(schema)}.default, typeof ${typeImport(defaults)}.default${issues.length ? `, ${issues.map(quote).join(" | ")}` : ""}>`;
  };

  const describeForms = (directory) => {
    const forms = folders.listForms(directory);

    return forms.length
      ? ` & { forms: { ${forms.map(describeForm).join("; ")} } }`
      : "";
  };

  const describe = (features, directory, fallback = false) => {
    const { outlet } = features.route;

    const read =
      fallback && features.async.callable ? null : features.route.read;

    const own =
      !fallback && features.async.callable ? features.async.file : null;

    const parameters = parametersOf(directory);

    return `${types}.RouteProps<${read ? moduleType(read) : "undefined"}, ${outlet}${parameters === "never" ? "" : `, ${parameters}`}>${own ? ` & ${types}.OwnData<${moduleType(own)}>` : ""}${describeForms(directory)}`;
  };

  function annotation(found, text, fileName) {
    const type = annotateLayer(found, text, fileName);
    const definitions = readFlags();

    return definitions &&
      [
        "acl",
        "async",
        "error",
        "handlers",
        "placeholder",
        "props",
        "render",
        "shortcuts",
      ].includes(found.name)
      ? `${type} & { flags: ${types}.FlagValues<${moduleType(definitions)}.definitions> }`
      : type;
  }

  function annotateLayer(found, text, fileName) {
    const { clients, services } = trees(fileName);

    if (found.name === "acl") return `${types}.AclInjection<${services}>`;

    if (found.name === "activity")
      return `${types}.ActivityInjection<${services}>`;

    if (found.name === "failure")
      return `${types}.FailureInjection<${services}>`;

    if (found.name === "async")
      return `${types}.AsyncInjection<${clients}, ${services}>`;

    if (found.name === "client")
      return usesMarkers(text, fileName)
        ? `${types}.ClientMarkers`
        : `${types}.ClientInjection`;

    if (found.name === "service")
      return `${types}.Injection<${clients}, ${services}>`;
    const features = folders.featuresOf(root, found.dir);

    switch (found.name) {
      case "error":
      case "placeholder": {
        // A fallback stands in the component's place, so it receives what the component's parent passed.
        const i18n = features.i18n.declared ? features.i18n.file : null;
        const passed = declaredProps(found.dir);
        const name = found.name === "error" ? "ErrorProps" : "PlaceholderProps";

        const parameters = passed
          ? [
              i18n ? moduleType(i18n) : "undefined",
              `${typeImport(passed)}.Props`,
            ]
          : i18n
            ? [moduleType(i18n)]
            : [];

        if (i18n) {
          if (!passed) parameters.push("unknown");

          parameters.push(
            JSON.stringify(folders.posix(path.relative(root, found.dir))),
          );
        }

        return `${types}.${name}${parameters.length ? `<${parameters.join(", ")}>` : ""} & ${describe(features, found.dir, true)}`;
      }

      case "handlers":
      case "props":
      case "render":
      case "shortcuts": {
        // The render receives its messages directly, even when props.ts shapes its other values.
        const shaping = features.props.callable ? features.props.file : null;

        const handlers =
          features.handlers.callable ||
          features.render.reads.includes("handlers") ||
          features.render.reads.includes("*") ||
          features.renderSkins.some(readsHandlers)
            ? features.handlers.file
            : null;

        const handlerType = handlers
          ? features.handlers.callable
            ? moduleType(handlers)
            : "{}"
          : "undefined";

        const layers = [];
        const parameters = parametersOf(found.dir);

        if (parameters !== "never") layers.push(`parameters: ${parameters}`);
        const route = features.route.read;

        if (route) layers.push(`route: ${moduleType(route)}`);

        if (features.route.outlet) layers.push("outlet: true");
        const state = features.state.callable ? features.state.file : null;

        // The props layer runs before the flow, which takes its output.
        if (state && found.name !== "props") {
          layers.push(`state: ${moduleType(state)}`);
          // The folder's types.ts declares what each event carries.
          const events = declaredEvents(found.dir);

          if (events) layers.push(`events: ${typeImport(events)}.Events`);
        }

        if (["render", "shortcuts"].includes(found.name) && handlers)
          layers.push(`handlers: ${handlerType}`);

        const i18n =
          found.name === "props" || !features.i18n.declared
            ? null
            : features.i18n.file;

        if (i18n) layers.push(`i18n: ${moduleType(i18n)}`);
        // A component can declare the props its parent passes.
        const passed = declaredProps(found.dir);

        if (passed) layers.push(`passed: ${typeImport(passed)}.Props`);

        if (i18n)
          layers.push(
            `path: ${JSON.stringify(folders.posix(path.relative(root, found.dir)))}`,
          );
        const folder = `{ ${layers.join("; ")} }`;
        const own = features.async.callable ? features.async.file : null;
        const ownData = own ? ` & ${types}.OwnData<${moduleType(own)}>` : "";

        const render = `${types}.RenderProps<${folder}>${ownData}${describeForms(found.dir)}`;

        if (["render", "shortcuts"].includes(found.name) && shaping)
          return `${types}.PreparedProps<${moduleType(shaping)}, ${handlerType}, ${render}> & ${types}.Access${state ? ` & ${types}.ChartedProps<${folder}>` : ""} & ${describe(features, found.dir)}`;

        return found.name === "handlers"
          ? `${types}.HandlerArgs<${folder}, ${clients}, ${services}, ${shaping ? moduleType(shaping) : "undefined"}, ${features.async.file ? moduleType(features.async.file) : "undefined"}>${ownData}${describeForms(found.dir)}`
          : render;
      }

      default:
        return null;
    }
  }

  /**
   * An arrow function's one parameter written without parentheses (`services => …`), or nothing.
   * Annotations on it need parentheses around it: `services: T => …` is not TypeScript.
   */
  const bareParameter = (fn, source) =>
    ts.isArrowFunction(fn) &&
    !fn.getChildren(source).some(isOpenParenthesis.bind(undefined, ts))
      ? bareSpan(fn.parameters[0], source)
      : undefined;

  /** @param {import("typescript").ParameterDeclaration | undefined} parameter @param {import("typescript").SourceFile} source */
  const bareSpan = (parameter, source) =>
    parameter
      ? { end: parameter.end, start: parameter.getStart(source) }
      : undefined;

  /** The return type of the arrow functions of a layer, where the framework fixes it. */
  const returnTypes = {
    acl: "boolean",
    activity: `${types}.ActivityHandler `,
    failure: `${types}.FailureHandler `,
    shortcuts: `${types}.Shortcuts `,
  };

  /** Where annotations go: after the first parameter's name of each function the framework calls. */
  function points(text, fileName, found) {
    if (found.name === "form-options") {
      const source = ts.createSourceFile(
        fileName,
        text,
        ts.ScriptTarget.Latest,
        true,
      );

      const expression = source.statements.find(
        ts.isExportAssignment,
      )?.expression;

      const schema = `typeof ${typeImport(found.schema)}.default`;

      return expression
        ? [
            {
              at: expression.end,
              inserted: ` satisfies ${types}.FormOptions<(${schema})["Encoded"], (${schema})["Type"]>`,
            },
          ]
        : [];
    }

    if (found.name === "form-defaults") {
      const source = ts.createSourceFile(
        fileName,
        text,
        ts.ScriptTarget.Latest,
        true,
      );

      const fn = exportsOf.readDefault(ts, source);
      const parameter = fn?.parameters[0];

      if (!fn || !parameter || parameter.type || parameter.dotDotDotToken)
        return [];

      const features = folders.featuresOf(root, found.dir);
      const read = features.route.read;

      if (!read) return [];

      const readsRoutes =
        ts.isObjectBindingPattern(parameter.name) &&
        parameter.name.elements.some(
          exportsOf.matchesKey.bind(undefined, ts, source, "routes"),
        );

      const value = `${types}.ReadResult<${moduleType(read)}>`;

      return [
        {
          at: (parameter.questionToken ?? parameter.name).end,
          bare: bareParameter(fn, source),
          type: readsRoutes
            ? `{ routes: { data: ${value} } }`
            : `{ data: ${value} }`,
        },
      ];
    }

    if (found.name === "session")
      return session.check(ts, text, fileName, found.slice);

    if (found.name === "writes") return writePoints(text, fileName);

    if (found.name === "i18n") return [];

    if (found.name === "state") return statePoints(text, fileName, found);

    if (found.name === "telemetry")
      return telemetryPoints(text, fileName, found);

    const named = ["async", "handlers", "service"].includes(found.name);

    const source = ts.createSourceFile(
      fileName,
      text,
      ts.ScriptTarget.Latest,
      true,
    );

    const functions = exportsOf.read(ts, source, named);

    const extra =
      found.name === "activity" ? activityMatchPoints(source, types) : [];

    return [
      ...extra,
      ...functions.flatMap(
        readReturn.bind(
          undefined,
          returnTypes,
          found,
          ts,
          source,
          bareParameter,
          types,
          trees,
          fileName,
          root,
        ),
      ),
    ];
  }

  function telemetryPoints(text, fileName, found) {
    const source = ts.createSourceFile(
      fileName,
      text,
      ts.ScriptTarget.Latest,
      true,
    );

    const result = [];

    for (const statement of source.statements) {
      if (
        !ts.isVariableStatement(statement) ||
        !statement.modifiers?.some(isExportKeyword)
      )
        continue;

      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue;
        const name = declaration.name.text;

        if (name === "match" && !declaration.type && declaration.initializer)
          result.push({
            at: declaration.name.end,
            type: `${types}.TelemetryFilter`,
          });
        const fn = declaration.initializer;

        if (
          !["describe", "listen"].includes(name) ||
          !fn ||
          !ts.isArrowFunction(fn)
        )
          continue;
        const parameter = fn.parameters[0];

        if (parameter && !parameter.type && !parameter.dotDotDotToken)
          result.push({
            at: (parameter.questionToken ?? parameter.name).end,
            bare: bareParameter(fn, source),
            type:
              name === "listen"
                ? `${types}.TelemetryInjection<${trees(fileName).services}>`
                : annotateLayer({ ...found, name: "render" }, text, fileName),
          });

        if (!fn.type)
          result.push({
            at: fn.equalsGreaterThanToken.getStart(source),
            type:
              name === "listen"
                ? `${types}.TelemetryHandler `
                : `${types}.TelemetryDescriptor | null | undefined `,
          });
      }
    }

    return result;
  }

  /** Types `export const match = ...` in an activity layer as `ActivityFilter` when unannotated. */
  function isExportKeyword(modifier) {
    return modifier.kind === ts.SyntaxKind.ExportKeyword;
  }

  function activityMatchPoints(source, typesNamespace) {
    const result = [];

    for (const statement of source.statements) {
      if (
        !ts.isVariableStatement(statement) ||
        !statement.modifiers?.some(isExportKeyword)
      )
        continue;

      for (const declaration of statement.declarationList.declarations)
        if (
          ts.isIdentifier(declaration.name) &&
          declaration.name.text === "match" &&
          !declaration.type &&
          declaration.initializer
        )
          result.push({
            at: declaration.name.end,
            type: `${typesNamespace}.ActivityFilter`,
          });
    }

    return result;
  }

  /**
   * A state file's functions, each with what it receives (a draft of the state layer): the default
   * export the services and the prepared props, `context` the prepared props
   * the component first rendered with, and every other export, a check, a change or an input,
   * XState's context and event and the prepared props.
   */
  function statePoints(text, fileName, found) {
    const source = ts.createSourceFile(
      fileName,
      text,
      ts.ScriptTarget.Latest,
      true,
    );

    const { clients, services } = trees(fileName);
    const self = moduleType(fileName);
    const result = [];
    // The flow takes the folder's prepared props: the props layer's output, when it has one.
    const folder = [];
    const features = folders.featuresOf(root, found.dir);
    const route = features.route.read;

    if (route) folder.push(`route: ${moduleType(route)}`);
    const i18n = features.i18n.declared ? features.i18n.file : null;

    if (i18n)
      folder.push(
        `i18n: ${moduleType(i18n)}`,
        `path: ${JSON.stringify(folders.posix(path.relative(root, found.dir)))}`,
      );
    const passed = declaredProps(found.dir);

    if (passed) folder.push(`passed: ${typeImport(passed)}.Props`);

    const shaping = features.props.callable ? features.props.file : null;

    const prepared = `${types}.FolderProps<${shaping ? moduleType(shaping) : "undefined"}, { ${folder.join("; ")} }>${describeForms(found.dir)}`;

    const annotate = (fn, type) => {
      const parameter = fn.parameters[0];

      if (parameter && !parameter.type && !parameter.dotDotDotToken)
        result.push({
          at: (parameter.questionToken ?? parameter.name).end,
          bare: bareParameter(fn, source),
          type,
        });
    };

    // The exported functions by name, and the chart: the default export.
    const functions = new Map();
    const charts = [];

    for (const statement of source.statements) {
      if (exportsOf.isDefault(ts, statement)) charts.push(statement.expression);
      else if (exportsOf.isNamed(ts, statement))
        for (const declaration of statement.declarationList.declarations)
          if (
            declaration.initializer &&
            ts.isArrowFunction(declaration.initializer)
          )
            functions.set(
              declaration.name.getText(source),
              declaration.initializer,
            );
    }

    const declaration = declaredEvents(found.dir);

    const events = declaration
      ? `${typeImport(declaration)}.Events`
      : "undefined";

    const received = receivedEvents(charts, events, functions);
    const flagDefs = flags.locate(root);

    const flagType = flagDefs
      ? `${types}.FlagValues<${moduleType(flagDefs)}.definitions>`
      : undefined;

    for (const chart of charts)
      annotate(
        chart,
        `${types}.StateInjection<${clients}, ${services}, ${prepared}, ${features.async.file ? moduleType(features.async.file) : "undefined"}> & ${describe(features, found.dir)}${flagType ? ` & { flags: ${flagType} }` : ""}`,
      );

    for (const [name, fn] of functions) {
      const eventType = received.has(name)
        ? [...received.get(name)].join(" | ")
        : `${types}.StateEvent`;

      if (name === "guard") {
        annotate(
          fn,
          `${types}.NavigationGuardInput<${types}.StateContext<${self}>, ${prepared}>`,
        );
        continue;
      }

      annotate(
        fn,
        name === "context"
          ? `${types}.StateStart<${prepared}>`
          : `${types}.StateArgs<${self}, ${prepared}${received.has(name) || flagType ? `, ${eventType}` : ""}${flagType ? `, ${flagType}` : ""}>`,
      );
    }

    return result;
  }

  /** A property's name as written, when it is an identifier or a string. */
  const keyOf = (property) =>
    ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)
      ? property.name.text
      : undefined;

  /** Whether an identifier refers to something, rather than naming a property. */
  const isReference = (node) =>
    !(
      (ts.isPropertyAssignment(node.parent) && node.parent.name === node) ||
      (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)
    );

  const unwrapExpression = (node) =>
    node &&
    (ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node))
      ? unwrapExpression(node.expression)
      : node;

  const returnedObject = (chart) => {
    if (!ts.isArrowFunction(chart)) return undefined;
    const body = unwrapExpression(chart.body);

    if (body && ts.isObjectLiteralExpression(body)) return body;

    if (body && ts.isBlock(body))
      for (const statement of body.statements)
        if (ts.isReturnStatement(statement) && statement.expression) {
          const returned = unwrapExpression(statement.expression);

          if (returned && ts.isObjectLiteralExpression(returned))
            return returned;
        }

    return undefined;
  };

  const propertyNamed = (object, name) => {
    for (const property of object.properties)
      if (ts.isPropertyAssignment(property) && keyOf(property) === name)
        return property.initializer;

    return undefined;
  };

  const extractTargets = (transition) => {
    const value = unwrapExpression(transition);

    if (!value) return [];

    if (ts.isStringLiteralLike(value)) return [value.text];

    if (ts.isArrayLiteralExpression(value))
      return value.elements.flatMap(extractTargets);

    if (ts.isObjectLiteralExpression(value)) {
      const target = propertyNamed(value, "target");

      return target ? extractTargets(target) : [];
    }

    return [];
  };

  const buildStateNode = (ast, parent, name) => {
    const typeProp = propertyNamed(ast, "type");
    const initialProp = propertyNamed(ast, "initial");
    const statesProp = propertyNamed(ast, "states");
    const statesObject = unwrapExpression(statesProp);

    const node = {
      ast,
      incoming: new Set(),
      initial:
        initialProp && ts.isStringLiteralLike(unwrapExpression(initialProp))
          ? unwrapExpression(initialProp).text
          : undefined,
      isParallel:
        typeProp &&
        ts.isStringLiteralLike(unwrapExpression(typeProp)) &&
        unwrapExpression(typeProp).text === "parallel",
      name,
      parent,
      states: new Map(),
    };

    if (statesObject && ts.isObjectLiteralExpression(statesObject))
      populateChildStates(node, statesObject);

    return node;
  };

  const populateChildStates = (parent, object) => {
    let first;

    for (const property of object.properties) {
      if (!ts.isPropertyAssignment(property)) continue;
      const name = keyOf(property);
      const childAst = unwrapExpression(property.initializer);

      if (
        name === undefined ||
        !childAst ||
        !ts.isObjectLiteralExpression(childAst)
      )
        continue;

      first ??= name;
      parent.states.set(name, buildStateNode(childAst, parent, name));
    }

    if (!parent.isParallel && parent.initial === undefined)
      parent.initial = first;
  };

  const resolveStateTarget = (sourceState, targetText, rootNode) => {
    if (!targetText || targetText.startsWith("#")) return undefined;

    const relative = targetText.startsWith(".");
    const segments = (relative ? targetText.slice(1) : targetText).split(".");
    let current = relative ? sourceState : (sourceState.parent ?? rootNode);

    for (const segment of segments) {
      current = current?.states.get(segment);

      if (!current) return undefined;
    }

    return current;
  };

  const addIncoming = (target, entries) => {
    let changed = false;

    for (const entry of entries)
      if (!target.incoming.has(entry)) {
        target.incoming.add(entry);
        changed = true;
      }

    return changed;
  };

  const collectAllStates = (node, list = []) => {
    for (const child of node.states.values()) {
      list.push(child);
      collectAllStates(child, list);
    }

    return list;
  };

  /**
   * The events each of a flow's functions receives, by name: a check or a
   * change a transition names receives that transition's event (`on`'s as the folder's `Events`
   * declares it, `onDone`'s and `onError`'s as XState sends them), and a state's `entry`,
   * `always`, and `invoke.input` receive the narrowed union of events that can enter that state.
   */
  function receivedEvents(charts, events, functions) {
    // The event types of each reference a transition or state hook makes, by the reference's node.
    const transitions = new Map();
    const received = new Map();

    const record = (reference, eventTypes) => {
      const existing = transitions.get(reference) ?? [];

      transitions.set(reference, [...existing, ...eventTypes]);
    };

    const mark = (transition, eventTypes) => {
      const options = ts.isArrayLiteralExpression(transition)
        ? transition.elements
        : [transition];

      for (const option of options)
        if (ts.isObjectLiteralExpression(option))
          for (const property of option.properties)
            if (
              ts.isPropertyAssignment(property) &&
              ["actions", "guard"].includes(keyOf(property))
            )
              for (const reference of ts.isArrayLiteralExpression(
                property.initializer,
              )
                ? property.initializer.elements
                : [property.initializer])
                record(reference, eventTypes);
    };

    const propagateChart = (chart) => {
      const rootObject = returnedObject(chart);

      if (!rootObject) return;

      const rootNode = {
        ast: rootObject,
        incoming: new Set([`${types}.StateEvent`]),
        initial: undefined,
        isParallel: false,
        name: "",
        parent: undefined,
        states: new Map(),
      };

      populateChildStates(rootNode, rootObject);
      const states = collectAllStates(rootNode);

      for (const state of states) {
        const onProp = unwrapExpression(propertyNamed(state.ast, "on"));

        if (onProp && ts.isObjectLiteralExpression(onProp))
          for (const event of onProp.properties)
            if (ts.isPropertyAssignment(event) && keyOf(event) !== undefined) {
              const eventType = `${types}.Received<${events}, ${JSON.stringify(keyOf(event))}>`;

              for (const target of extractTargets(event.initializer)) {
                const resolved = resolveStateTarget(state, target, rootNode);

                if (resolved) resolved.incoming.add(eventType);
              }
            }

        const invokeProp = unwrapExpression(propertyNamed(state.ast, "invoke"));

        if (invokeProp && ts.isObjectLiteralExpression(invokeProp)) {
          const onDone = propertyNamed(invokeProp, "onDone");

          if (onDone)
            for (const target of extractTargets(onDone)) {
              const resolved = resolveStateTarget(state, target, rootNode);

              if (resolved) resolved.incoming.add(`${types}.StateDone`);
            }

          const onError = propertyNamed(invokeProp, "onError");

          if (onError)
            for (const target of extractTargets(onError)) {
              const resolved = resolveStateTarget(state, target, rootNode);

              if (resolved) resolved.incoming.add(`${types}.StateError`);
            }
        }
      }

      let grew = true;

      while (grew) {
        grew = false;

        for (const node of [rootNode, ...states]) {
          if (node.isParallel) {
            for (const child of node.states.values())
              if (addIncoming(child, node.incoming)) grew = true;
          } else if (node.initial && node.states.has(node.initial)) {
            if (addIncoming(node.states.get(node.initial), node.incoming))
              grew = true;
          }

          if (node === rootNode) continue;
          const alwaysProp = propertyNamed(node.ast, "always");

          if (alwaysProp)
            for (const target of extractTargets(alwaysProp)) {
              const resolved = resolveStateTarget(node, target, rootNode);

              if (resolved && addIncoming(resolved, node.incoming)) grew = true;
            }
        }
      }

      for (const state of states) {
        if (!state.incoming.size) continue;
        const incomingTypes = [...state.incoming];
        const entryProp = propertyNamed(state.ast, "entry");

        if (entryProp)
          for (const reference of ts.isArrayLiteralExpression(entryProp)
            ? entryProp.elements
            : [entryProp])
            record(reference, incomingTypes);

        const alwaysProp = propertyNamed(state.ast, "always");

        if (alwaysProp) mark(alwaysProp, incomingTypes);

        const invokeProp = unwrapExpression(propertyNamed(state.ast, "invoke"));

        if (invokeProp && ts.isObjectLiteralExpression(invokeProp)) {
          const inputProp = propertyNamed(invokeProp, "input");

          if (inputProp) record(inputProp, incomingTypes);
        }
      }
    };

    const visit = (node) => {
      if (ts.isPropertyAssignment(node)) {
        const key = keyOf(node);

        if (key === "on" && ts.isObjectLiteralExpression(node.initializer))
          for (const event of node.initializer.properties)
            if (ts.isPropertyAssignment(event) && keyOf(event) !== undefined)
              mark(event.initializer, [
                `${types}.Received<${events}, ${JSON.stringify(keyOf(event))}>`,
              ]);

        if (key === "onDone") mark(node.initializer, [`${types}.StateDone`]);

        if (key === "onError") mark(node.initializer, [`${types}.StateError`]);
      }

      if (
        ts.isIdentifier(node) &&
        functions.has(node.text) &&
        isReference(node)
      )
        received.set(
          node.text,
          new Set([
            ...(received.get(node.text) ?? []),
            ...(transitions.get(node) ?? [`${types}.StateEvent`]),
          ]),
        );

      ts.forEachChild(node, visit);
    };

    for (const chart of charts) {
      propagateChart(chart);
      visit(chart);
    }

    return received;
  }

  /**
   * Checks every write declaration's optimistic updaters against the write operation's parameters
   * and each read operation's result without changing the runtime `writes.ts` syntax.
   */
  function writePoints(text, fileName) {
    const source = ts.createSourceFile(
      fileName,
      text,
      ts.ScriptTarget.Latest,
      true,
    );

    const exported =
      exportsOf.readNamed(ts, source, "writes") ??
      exportsOf.readDefault(ts, source);

    if (!exported) return [];
    const body = unwrapExpression(exported.body);

    const array =
      body && ts.isArrayLiteralExpression(body)
        ? body
        : body && ts.isBlock(body)
          ? returnedArray(body)
          : undefined;

    if (!array) return [];
    const result = [];

    for (const element of array.elements) {
      if (!ts.isObjectLiteralExpression(element)) continue;
      const writeProp = propertyNamed(element, "operation");

      if (!writeProp || !ts.isIdentifier(writeProp)) continue;
      const writeOp = writeProp.text;

      result.push({
        at: element.end,
        inserted: ` satisfies ${types}.WriteEntry<typeof ${writeOp}>`,
      });

      const readsProp = unwrapExpression(propertyNamed(element, "reads"));

      if (!readsProp || !ts.isArrayLiteralExpression(readsProp)) continue;

      for (const readElement of readsProp.elements) {
        if (!ts.isObjectLiteralExpression(readElement)) continue;
        const readProp = propertyNamed(readElement, "operation");

        if (!readProp || !ts.isIdentifier(readProp)) continue;

        result.push({
          at: readElement.end,
          inserted: ` satisfies ${types}.WriteReadEntry<typeof ${writeOp}, typeof ${readProp.text}>`,
        });
      }
    }

    return result;
  }

  const returnedArray = (block) => {
    for (const statement of block.statements)
      if (ts.isReturnStatement(statement) && statement.expression) {
        const returned = unwrapExpression(statement.expression);

        if (returned && ts.isArrayLiteralExpression(returned)) return returned;
      }

    return undefined;
  };

  return {
    /** Whether the framework injects into this file. */
    isLayer: isLayer.bind(undefined, kind),

    /** Changes when the annotation's text would change for reasons outside the file. */
    signature: describeSignature.bind(undefined, ts, kind, trees, root),

    /**
     * The file as TypeScript should see it, and where text was inserted: `[{ at, length }]`,
     * `at` in the original text, in order. `createMapping` turns positions between the two.
     * @param {string} fileName @param {string} text
     */
    transform: transformSource.bind(undefined, kind, points, annotation),
  };
}

/**
 * Positions between a file's original text and the text TypeScript sees. A position inside an
 * inserted annotation maps to where the annotation was inserted.
 */
function createMapping(insertions) {
  return {
    /** A position in the text TypeScript sees, in the original. */
    toOriginal: toOriginal.bind(undefined, insertions),
    /** An original position, in the text TypeScript sees. */
    toSeen: toSeen.bind(undefined, insertions),
  };
}

function hash(text) {
  let value = 0;

  for (let index = 0; index < text.length; index += 1)
    value = (value * 31 + text.charCodeAt(index)) | 0;

  return value >>> 0;
}

module.exports = {
  addEdit,
  addLength,
  compareEdits,
  comparePoints,
  compareStrings,
  createMapping,
  createTransformer,
  declaredEvents,
  declaredProps,
  declaresType,
  describeClient,
  describeFormSignature,
  describeService,
  describeSignature,
  findLayer,
  hash,
  hasNoIndex,
  insertEdit,
  isAfter,
  isComponentFolder,
  isLayer,
  isOpenParenthesis,
  LAYERS,
  listClients,
  listServices,
  mapOriginal,
  quote,
  readReturn,
  readsEnvironment,
  schemaIssues,
  toOriginal,
  toSeen,
  transformSource,
};

function hasNoIndex(root, parts, _entry, position) {
  return !findLayer(path.join(root, ...parts.slice(0, position + 2)), "index");
}

function describeClient(entry, client) {
  return entry(folders.clientName(client), client.index);
}

function describeService(entry, service) {
  return entry(
    service.segments.map(folders.camelCase).join("."),
    service.index,
  );
}

function readsEnvironment(source, element) {
  return ["environment", "session"].includes(
    (element.propertyName ?? element.name).getText(source),
  );
}

function isOpenParenthesis(typescript, child) {
  return child.kind === typescript.SyntaxKind.OpenParenToken;
}

function readReturn(
  returnTypes,
  found,
  typescript,
  source,
  bareParameter,
  types,
  trees,
  fileName,
  root,
  callable,
) {
  const parameter = callable.parameters[0];

  const returned =
    Object.hasOwn(returnTypes, found.name) &&
    !callable.type &&
    typescript.isArrowFunction(callable)
      ? [
          {
            at: callable.equalsGreaterThanToken.getStart(source),
            type: returnTypes[found.name],
          },
        ]
      : [];

  if (!parameter || parameter.type || parameter.dotDotDotToken) return returned;

  return [
    ...returned,
    {
      at: (parameter.questionToken ?? parameter.name).end,
      bare: bareParameter(callable, source),
      type:
        found.name === "async" &&
        callable === exportsOf.readDefault(typescript, source)
          ? `${types}.ReadInjection<${trees(fileName).clients}, ${trees(fileName).services}, ${folders.readParameters(folders.componentPath(root, found.dir)).map(quote).join(" | ") || "never"}>`
          : undefined,
    },
  ];
}

function isLayer(kind, fileName) {
  return kind(fileName) !== null;
}

function describeSignature(typescript, kind, trees, root, fileName) {
  const found = kind(fileName);

  if (!found) return "";

  if (found.slice) return session.describeState(found.slice);

  const passed = found.dir ? declaredProps(found.dir) : null;
  const events = found.dir ? declaredEvents(found.dir) : null;

  const issues = found.dir
    ? folders
        .listForms(found.dir)
        .map(describeFormSignature.bind(undefined, typescript))
        .join(",")
    : "";

  return `${trees(fileName).signature}:${passed ?? ""}:${events ?? ""}:${issues}:${found.dir ? JSON.stringify(folders.featuresOf(root, found.dir)) : ""}`;
}

function describeFormSignature(typescript, form) {
  return `${form.name}=${schemaIssues(typescript, form.schema).join("|")}`;
}

/** Collects string literal `{ message: "..." }` and `{ issue: "..." }` keys declared in a form schema. */
function schemaIssues(typescript, file) {
  const text = typescript.sys.readFile(file);

  if (text === undefined) return [];

  const source = typescript.createSourceFile(
    file,
    text,
    typescript.ScriptTarget.Latest,
    true,
  );

  const found = new Set();

  const visit = (node) => {
    if (
      typescript.isPropertyAssignment(node) &&
      (typescript.isIdentifier(node.name) ||
        typescript.isStringLiteral(node.name)) &&
      (node.name.text === "message" || node.name.text === "issue") &&
      typescript.isStringLiteralLike(node.initializer) &&
      node.initializer.text.length > 0
    )
      found.add(node.initializer.text);

    typescript.forEachChild(node, visit);
  };

  visit(source);

  return [...found].sort(compareStrings);
}

function compareStrings(first, second) {
  return first.localeCompare(second);
}

/** @param {string} fileName @param {string} text */
function transformSource(kind, points, annotation, fileName, text) {
  const found = kind(fileName);

  if (!found) return { insertions: [], text };

  const foundPoints = points(text, fileName, found).sort(comparePoints);

  // What goes where. At one position: the parameter's annotation, then the parenthesis that
  // closes a bare parameter.
  const edits = new Map();

  const add = addEdit.bind(undefined, edits);

  for (const point of foundPoints) {
    if (point.inserted) {
      add(point.at, 0, point.inserted);
      continue;
    }

    const type = point.type ?? annotation(found, text, fileName);

    if (!type) continue;
    add(point.at, 0, `: ${type}`);

    if (point.bare) {
      add(point.bare.start, -1, "(");
      add(point.bare.end, 1, ")");
    }
  }

  const insertions = [];

  const { from, output } = [...edits.values()]
    .sort(compareEdits)
    .reduce(insertEdit.bind(undefined, text, insertions), {
      from: 0,
      output: "",
    });

  return { insertions, text: output + text.slice(from) };
}

/**
 * @param {string} text
 * @param {{ at: number, length: number }[]} insertions
 * @param {{ from: number, output: string }} previous
 * @param {{ at: number, inserted: string }} edit
 */
function insertEdit(text, insertions, { from, output }, { at, inserted }) {
  const last = insertions.at(-1);

  if (last && last.at === at) last.length += inserted.length;
  else insertions.push({ at, length: inserted.length });

  return { from: at, output: output + text.slice(from, at) + inserted };
}

function comparePoints(first, second) {
  return first.at - second.at;
}

function compareEdits(first, second) {
  return first.at - second.at || first.order - second.order;
}

/** @param {{ at: number, length: number }[]} insertions @param {number} position */
function toOriginal(insertions, position) {
  const { mapped, shift } = insertions.reduce(
    mapOriginal.bind(undefined, position),
    { mapped: null, shift: 0 },
  );

  return mapped ?? position - shift;
}

/**
 * @param {number} position
 * @param {{ mapped: null | number, shift: number }} previous
 * @param {{ at: number, length: number }} insertion
 * @returns {{ mapped: null | number, shift: number }}
 */
function mapOriginal(position, previous, { at, length }) {
  if (previous.mapped !== null) return previous;
  const start = at + previous.shift;

  if (position < start)
    return { mapped: position - previous.shift, shift: previous.shift };

  if (position < start + length) return { mapped: at, shift: previous.shift };

  return { mapped: null, shift: previous.shift + length };
}

/** @param {{ at: number, length: number }[]} insertions @param {number} position */
function toSeen(insertions, position) {
  const end = insertions.findIndex(isAfter.bind(undefined, position));
  const before = end === -1 ? insertions : insertions.slice(0, end);

  return position + before.reduce(addLength, 0);
}

/** @param {number} position @param {{ at: number }} insertion */
function isAfter(position, { at }) {
  return at > position;
}

/** @param {number} total @param {{ length: number }} insertion */
function addLength(total, { length }) {
  return total + length;
}

function addEdit(edits, position, order, inserted) {
  return edits.set(`${position}:${order}`, { at: position, inserted, order });
}
