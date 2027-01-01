// The framework's Vite plugin.
//
// It reads one root folder that holds `clients/`, `services/` and `components/`, and:
// - serves the client and service modules the runtime turns into the injected trees;
// - resolves a component folder import to its real render file and enhances that module;
// - in a component's style files, replaces the import of another component with that
//   component's escaped selector, so a style can write `${Navigation} { … }`;
// - wires a component folder's `handlers.ts` exports into the current render props;
// - resolves `@/…` to the root, for files inside the root;
// - writes one declaration per component folder, so TypeScript resolves folder imports
//   through `rootDirs`.
//
// The Vite compiler and the CommonJS tsserver plugin share the folder rules.
// The declaration generator (`write-types.ts`) runs directly in Node.

import { parse as parseMessage } from "@formatjs/icu-messageformat-parser";
import { Fiber, Queue, Schema, Stream } from "effect";
import MagicString from "magic-string";
import { createHash, randomUUID } from "node:crypto";
import type { Dirent } from "node:fs";
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import ts from "typescript";
import type {
  Alias as ViteAlias,
  ConfigEnv,
  EnvironmentModuleGraph,
  EnvironmentModuleNode,
  ESTree,
  Plugin,
  ResolvedConfig,
  Rolldown,
  UserConfig,
} from "vite";
import { parseAst, Visitor } from "vite";
// Vitest's types add `configureVitest` to Vite's plugin type when `vitest/config` is in the program.
import type {} from "vitest/config";
import type {
  CacheKeyIdGeneratorContext,
  VitestPluginContext,
} from "vitest/node";

import diagnostics from "#framework/shared/diagnostics.cjs";
import { Effect, runSync, trySync } from "#framework/shared/effect.ts";
import {
  augmentationFile,
  augment as augmentFramework,
  declarationFile,
  modulesDeclaration,
  peek,
} from "#framework/shared/environment/environment.ts";
import folders from "#framework/shared/folders.cjs";
import { storeOf } from "#framework/shared/session.cjs";
import { scanRoutes } from "#framework/shared/routes.ts";

import { enhance as enhanceAcl } from "./acl.ts";
import { enhance as enhanceActivity } from "./activity.ts";
import { readNames as readSelectedNames } from "./address.ts";
import { createAssetGroups } from "./assets.ts";
import {
  BURST_WINDOW,
  DECLARING_LAYERS,
  DEFAULT_RUNTIME,
  HEADER,
  ICU_QUERY,
  RENDER,
  TRANSFORMED_LAYERS,
  WATCH_KINDS,
} from "./constants.ts";
import { minifyCssTemplates } from "./css.ts";
import { writeDeclaration } from "./declarations.ts";
import { read as readEnvironment } from "./environment.ts";
import {
  isDefaultExport,
  reserve,
  runtimeExports,
  topLevelNames,
} from "./exports.ts";
import { enhance as enhanceFailure } from "./failure.ts";
import { prepare as prepareForms, render as renderForms } from "./forms.ts";
import {
  sourceOf as interimSourceOf,
  needs as needsInterim,
  readPrepared,
  select as selectMocks,
  view as viewInterim,
} from "./interim.ts";
import { isHook, isRouteHook } from "./markers.ts";
import { read as readMarkup } from "./markup.ts";
import { augment } from "./messages.ts";
import { locate, resolveTarget } from "./paths.ts";
import {
  CLIENTS_MARKER,
  provide as provideRoot,
  signatureOf,
} from "./providers.ts";
import { prepareRead } from "./reads.ts";
import { planRegistry } from "./registry.ts";
import { carry } from "./routes.ts";
import {
  enhanceOperations,
  enhanceService,
  enhanceStatechart,
  importAsync,
  operationsOf,
  pathOf as servicePathOf,
  provideRead,
} from "./services.ts";
import { declareState } from "./store.ts";
import {
  arrow,
  assignment,
  bindingOf,
  call,
  constant,
  dynamicImport,
  expose,
  factory,
  functionOf,
  identifier,
  importStatement,
  member,
  moduleAst,
  object,
  printer,
  property,
  publish,
  spread,
  statementOf,
  string,
} from "./syntax.ts";
import { enhance as enhanceTelemetry } from "./telemetry.ts";
import { buildTiatManifest, stampTiatMarkers, type TiatMarkers } from "./tiat.ts";
import type {
  Alias,
  BoundaryInputs,
  BurstPlan,
  Child,
  Classification,
  ComponentInputs,
  FrameworkPluginMode,
  HandlerMode,
  HandlerTracking,
  HotContext,
  LayerInputs,
  Options,
  ProvidedClient,
  TransformContext,
  Translations,
  UserOptions,
  WatchedServer,
  WatchEvent,
  WatchKind,
} from "./types.ts";

export const {
  checkNames,
  CODE,
  componentPath,
  declaredProps,
  featuresOf,
  findLayer,
  findServiceRoot,
  isComponentFolder: isFolder,
  isDirectory,
  listClients,
  listComponentFolders,
  listRenderSkins,
  listServices,
  listSkins,
  listTranslations,
  messagesOf,
  posix,
  problems,
  problemsIn,
  readsOf,
  selector,
} = folders;

/** One convention finding, as the build prints it. */
export const describeProblem = ({
  file,
  message,
}: {
  file: string;
  message: string;
}) => `${file} ${message}`;

export const catalogId = (file: string, compile: boolean) =>
  compile ? `${file}?${ICU_QUERY}` : file;

function classNameAst(className: string, props: ts.Expression) {
  const passed = property(props, "className");

  return factory.createConditionalExpression(
    factory.createLogicalAnd(
      factory.createStrictEquality(
        factory.createTypeOfExpression(passed),
        string("string"),
      ),
      passed,
    ),
    undefined,
    factory.createAdd(string(className + " "), passed),
    undefined,
    string(className),
  );
}

/** `import.meta.hot`: Vite's hot-update context under the dev server, `undefined` in a build. */
export const importMetaHot = () =>
  property(
    factory.createMetaProperty(ts.SyntaxKind.ImportKeyword, identifier("meta")),
    "hot",
  );

/**
 * A placeholder that waits for its folder's messages in the current locale, then shows them:
 * `function Name(input) { … useQuery(query(locale)) … }`. It shows nothing
 * until they arrive, or the messages its boundary kept (`input.kept`), and it does not
 * suspend. It reads them itself, so their arrival re-renders this placeholder only: React then leaves
 * the boundary and the content it waits for alone. A fallback that suspends, or a boundary that
 * re-renders while its content loads, makes React render that content on another lane and throw
 * the render away.
 */
export const pendingAst = (name: string, query: string, placeholder: string) =>
  functionOf(
    name,
    ["input"],
    [
      constant("locale", property(call(identifier("useLocale")), "locale")),
      constant(
        "loaded",
        call(
          identifier("useQuery"),
          call(identifier(query), identifier("locale")),
        ),
      ),
      constant(
        "messages",
        factory.createBinaryExpression(
          member("loaded", "data"),
          factory.createToken(ts.SyntaxKind.QuestionQuestionToken),
          member("input", "kept"),
        ),
      ),
      factory.createReturnStatement(
        factory.createConditionalExpression(
          identifier("messages"),
          undefined,
          provideAst(
            identifier("messages"),
            call(
              identifier("createElement"),
              identifier(placeholder),
              member("input", "props"),
            ),
          ),
          undefined,
          factory.createNull(),
        ),
      ),
    ],
    true,
  );

/**
 * A layer inside react-intl's `IntlProvider`, given the locale and only its folder's messages:
 * react-intl makes the `intl`, and `useIntl()` in the layer
 * returns it.
 */
export const provideAst = (loaded: ts.Expression, child: ts.Expression) =>
  call(
    identifier("createElement"),
    identifier("IntlProvider"),
    object(
      ["defaultLocale", "locale", "messages"].map(
        assignLoaded.bind(undefined, loaded),
      ),
    ),
    child,
  );

/**
 * An error layer that shows its folder's messages, inside their provider:
 * `function Name(input) { … useSuspenseQueries({ queries: [query(locale)] }) … }`. A translation
 * that fails to load resolves to the source's messages, so this read only waits, never fails.
 */
export const failureAst = (
  name: string,
  reader: string,
  fallback: string,
  compile = false,
) =>
  functionOf(
    name,
    ["input"],
    [
      constant(
        "locale",
        call(
          identifier("useDeferredValue"),
          property(call(identifier("useLocale")), "locale"),
        ),
      ),
      compile
        ? constant("messages", call(identifier(reader), identifier("locale")))
        : constant(
            factory.createArrayBindingPattern([
              factory.createBindingElement(undefined, undefined, "messages"),
            ]),
            call(
              identifier("useSuspenseQueries"),
              object([
                assignment(
                  "queries",
                  factory.createArrayLiteralExpression([
                    call(identifier(reader), identifier("locale")),
                  ]),
                ),
              ]),
            ),
          ),
      factory.createReturnStatement(
        provideAst(
          compile ? identifier("messages") : member("messages", "data"),
          call(
            identifier("createElement"),
            identifier(fallback),
            identifier("input"),
          ),
        ),
      ),
    ],
    true,
  );

/** `import.meta.hot?.data.spec` */
export const keptSpecAst = () =>
  factory.createPropertyAccessChain(
    factory.createPropertyAccessChain(
      importMetaHot(),
      factory.createToken(ts.SyntaxKind.QuestionDotToken),
      "data",
    ),
    undefined,
    "spec",
  );

/** `import.meta.hot.<method>(...args);` */
export const hotCallAst = (method: string, ...args: ts.Expression[]) =>
  factory.createExpressionStatement(
    call(property(importMetaHot(), method), ...args),
  );

/**
 * Development only. The folder's i18n file takes its own updates, so they do not reach the folder's
 * module, and the folder keeps its state. Every version of the file fills the
 * one `spec` object the first kept in `import.meta.hot.data`, which the folder's layers still
 * read, then has the query cache load that folder's messages again.
 */
export const hotSourceAst = (hasTranslations: boolean) =>
  factory.createIfStatement(
    importMetaHot(),
    factory.createBlock(
      [
        constant(
          "updated",
          factory.createStrictEquality(
            property(property(importMetaHot(), "data"), "spec"),
            identifier("spec"),
          ),
        ),
        factory.createExpressionStatement(
          factory.createAssignment(
            property(property(importMetaHot(), "data"), "spec"),
            identifier("spec"),
          ),
        ),
        hotCallAst("accept"),
        hotCallAst(
          "prune",
          call(
            member("remove", "bind"),
            identifier("undefined"),
            member("spec", "path"),
          ),
        ),
        factory.createIfStatement(
          identifier("updated"),
          factory.createExpressionStatement(
            call(identifier("refresh"), identifier("spec")),
          ),
        ),
        ...(hasTranslations
          ? [hotCallAst("dispose", identifier("stopFollowingMessages"))]
          : []),
      ],
      true,
    ),
  );

/** What a folder's i18n file adds, where it is, after its own source messages. */
export function i18nAst(
  className: string,
  translations: Translations,
  runtime: string,
  compile: boolean,
) {
  const hasTranslations = translations.length > 0;
  const loaders = translations.map(define.bind(undefined, compile));

  const fields = object([
    assignment("path", string(className)),
    assignment("i18n", object([assignment("default", identifier("source"))])),
    assignment("translations", object(translations.map(reference))),
  ]);

  const runtimeImports: ([string, string] | string)[] = [
    ...(hasTranslations ? ["followMessages"] : []),
    ["query", "prepare"],
    ...(compile
      ? [["useMessages", "usePreparedMessages"] satisfies [string, string]]
      : []),
    ["show", "prepareShown"],
    ["translate", "prepareTranslation"],
    ...(compile ? [] : ["remove", "refresh"]),
  ];

  return moduleAst([
    importStatement(path.join(path.dirname(runtime), "i18n.ts"), {
      named: runtimeImports,
    }),
    ...loaders,
    constant(
      "spec",
      compile
        ? fields
        : call(
            member("Object", "assign"),
            factory.createBinaryExpression(
              keptSpecAst(),
              ts.SyntaxKind.QuestionQuestionToken,
              object([]),
            ),
            fields,
          ),
    ),
    ...(compile ? [expose("spec", "spec")] : []),
    ...(hasTranslations
      ? compile
        ? [statementOf(call(identifier("followMessages"), identifier("spec")))]
        : [
            constant(
              "stopFollowingMessages",
              call(identifier("followMessages"), identifier("spec")),
            ),
          ]
      : []),
    functionOf(
      "query",
      ["locale"],
      [
        factory.createReturnStatement(
          call(identifier("prepare"), identifier("spec"), identifier("locale")),
        ),
      ],
      true,
    ),
    ...(compile
      ? [
          functionOf(
            "useMessages",
            ["locale"],
            [
              factory.createReturnStatement(
                call(
                  identifier("usePreparedMessages"),
                  identifier("spec"),
                  identifier("locale"),
                ),
              ),
            ],
            true,
          ),
        ]
      : []),
    functionOf(
      "show",
      ["locale"],
      [
        factory.createReturnStatement(
          call(
            identifier("prepareShown"),
            identifier("spec"),
            identifier("locale"),
          ),
        ),
      ],
      true,
    ),
    // The folder's `i18n` for a layer, formatted by the `intl` react-intl gives it.
    functionOf(
      "translate",
      ["intl"],
      [
        factory.createReturnStatement(
          call(
            identifier("prepareTranslation"),
            identifier("spec"),
            identifier("intl"),
          ),
        ),
      ],
      true,
    ),
    ...(compile
      ? []
      : [hotSourceAst(hasTranslations), ...hotTranslationsAst(translations)]),
  ]);
}

/** The names `i18nAst` adds to a folder's i18n file. */
export const i18nNames = (translations: Translations) => [
  "source",
  "followMessages",
  "stopFollowingMessages",
  "prepare",
  "usePreparedMessages",
  "prepareShown",
  "prepareTranslation",
  "remove",
  "refresh",
  "spec",
  "updated",
  "query",
  "useMessages",
  "show",
  "translate",
  ...translations.flatMap(listTranslationNames),
];

/**
 * Gives a folder's i18n file, where it is, what its folder reads its messages with: its default
 * export kept as `source`, precompiled in a build, then the
 * loaders of its translations, `query`, `show` and `translate`.
 */
export function enhanceI18n({
  className,
  code,
  compile,
  file,
  root,
  runtime,
  translations,
}: {
  className: string;
  code: string;
  compile: boolean;
  file: string;
  root: string;
  runtime: string;
  translations: Translations;
}) {
  const exported = parseAst(code, { lang: "ts" }, file).body.find(
    isDefaultStatement,
  );

  if (!exported || exported.type !== "ExportDefaultDeclaration")
    throw new Error(
      `${file}: expected the folder's source messages as a default export`,
    );

  const taken = new Set(topLevelNames(code, file));

  for (const name of i18nNames(translations))
    if (taken.has(name))
      throw new Error(
        `${file}: ${name} is the framework's name in an i18n file; give yours another name`,
      );

  const edits = new MagicString(code);

  if (compile) precompileLiterals(edits, root, file, code);

  edits.overwrite(
    exported.start,
    exported.declaration.start,
    "const source = ",
  );
  edits.appendLeft(
    exported.end,
    (code[exported.end - 1] === ";" ? "" : ";") + "\nexport default source;",
  );
  edits.append(
    "\n" +
      printer.printFile(i18nAst(className, translations, runtime, compile)),
  );

  return {
    code: edits.toString(),
    map: edits.generateMap({ hires: true, source: file }),
  };
}

/** `if (import.meta.hot) import.meta.hot.accept([file], refresh);` */
export const acceptAst = (file: string, refresh: string) =>
  factory.createIfStatement(
    importMetaHot(),
    factory.createExpressionStatement(
      call(
        property(importMetaHot(), "accept"),
        factory.createArrayLiteralExpression([string(file)]),
        identifier(refresh),
      ),
    ),
  );

/** `spec.<key>[locale] = value;`, or `spec.<key> = value;` without a locale. */
export const setSpecAst = (
  key: string,
  value: ts.Expression,
  locale?: string,
) =>
  factory.createExpressionStatement(
    factory.createAssignment(
      locale === undefined
        ? member("spec", key)
        : factory.createElementAccessExpression(
            member("spec", key),
            string(locale),
          ),
      value,
    ),
  );

/**
 * Development only: the folder's i18n file takes the updates of its translations itself, so they do
 * not reach the folder's module and the folder keeps its state. It puts the new messages into the
 * same `spec` and has the query cache load that folder's messages again.
 */
export const hotTranslationsAst = (
  translations: Translations,
): ts.Statement[] => {
  const updated = factory.createElementAccessExpression(
    identifier("modules"),
    0,
  );

  const reload = factory.createExpressionStatement(
    call(identifier("refresh"), identifier("spec")),
  );

  return translations.flatMap(
    refreshTranslation.bind(undefined, updated, reload),
  );
};

export const define = (
  compile: boolean,
  { file }: Translations[number],
  index: number,
) =>
  functionOf(
    `load${index}`,
    [],
    [factory.createReturnStatement(dynamicImport(catalogId(file, compile)))],
    true,
  );

export const resolve = ({ file }: Translations[number]) => string(file);

export const reference = ({ locale }: Translations[number], index: number) =>
  assignment(string(locale), identifier(`load${index}`));

export function isMessageTable(
  value: unknown,
): value is Record<string, string> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.values(value).every(isMessage)
  );
}

/** Replaces each ICU message literal of a source catalog with its parsed form, for a build. */
export function precompileLiterals(
  edits: MagicString,
  root: string,
  file: string,
  code: string,
) {
  const { issues, literals } = messagesOf(root, file, code);

  if (issues.length)
    throw new Error(
      issues.map(describeConflict.bind(undefined, file)).join("\n"),
    );

  for (const { end, start, text } of literals)
    edits.overwrite(start, end, JSON.stringify(compactMessage(text)));
}

function compileCatalog(root: string, file: string, code: string) {
  if (file.endsWith(".json")) {
    const source: unknown = JSON.parse(code);

    if (!isMessageTable(source))
      throw new Error(`${file}: expected message strings`);

    const catalog = Object.fromEntries(Object.entries(source).map(parseEntry));

    const literal = ts.parseJsonText(file, JSON.stringify(catalog))
      .statements[0]?.expression;

    if (!literal) throw new Error(`${file}: expected a message catalog`);

    return { code: printer.printFile(moduleAst([publish(literal)])) };
  }

  const edits = new MagicString(code);

  precompileLiterals(edits, root, file, code);

  return {
    code: edits.toString(),
    map: edits.generateMap({ hires: true, source: file }),
  };
}

function readStyleScope(file: string): ComponentInputs["styleScope"] {
  const ast = parseAst(readFileSync(file, "utf8"), { lang: "ts" }, file);

  for (const statement of ast.body) {
    if (
      statement.type !== "ExportNamedDeclaration" ||
      statement.declaration?.type !== "VariableDeclaration"
    )
      continue;

    const scope = statement.declaration.declarations.find(declaresScope);

    if (!scope) continue;

    const { init } = scope;

    if (
      statement.declaration.kind === "const" &&
      init?.type === "Literal" &&
      (init.value === "component" || init.value === "global")
    )
      return init.value;

    throw new Error(
      `${file}: export a constant style scope of "component" or "global"`,
    );
  }

  return "component";
}

/** The rules a style or skin installs: wrapped in its component's selector, unless the style is global. */
export const styleRulesAst = (className: string, source: ts.Expression) =>
  factory.createTemplateExpression(
    factory.createTemplateHead(`${selector(className)} {\n`),
    [factory.createTemplateSpan(source, factory.createTemplateTail("\n}"))],
  );

/** The runtime installs one sheet for each folder and skin. */
export const installRulesAst = (
  className: string,
  layer: "skin" | "style",
  rules: ts.Expression,
  skin: ts.Expression = string("default"),
) =>
  call(
    identifier("installRules"),
    object([
      assignment("path", string(className)),
      ...(layer === "skin" ? [assignment("skin", skin)] : []),
      assignment("rules", rules),
    ]),
  );

export const installStyleAst = (
  className: string,
  layer: "skin" | "style",
  scope: ComponentInputs["styleScope"],
) => {
  const source = call(member(layer, "default"));

  return installRulesAst(
    className,
    layer,
    layer === "style" && scope === "global"
      ? source
      : styleRulesAst(className, source),
  );
};

export const readSkinFile = ({ file }: { file: null | string }) => file;

export const readSkinReads = ({ reads }: { reads: readonly string[] }) => reads;

export const readsEverySource = ({ reads }: { reads: readonly string[] }) =>
  reads.includes("*");

export const readsHandlersOrAll = ({ reads }: { reads: readonly string[] }) =>
  reads.includes("handlers") || reads.includes("*");

export const readSkinHandlers = (
  marker: "failed" | "pending",
  { file, reads }: { file: null | string; reads: readonly string[] },
) => readTrackedHandlers(file, reads, marker);

export const formWatchFiles = ({
  defaults,
  schema,
}: {
  defaults: string;
  schema: string;
}) => [schema, defaults];

/** Dynamic render skin loaders and the loaded folder's selection listener. */
export const renderSkinsAst = ({
  className,
  compile,
  renderSkins = [],
}: Pick<ComponentInputs, "className" | "compile" | "renderSkins">) => {
  const statements: ts.Statement[] = [];
  const loaders: ts.ObjectLiteralElementLike[] = [];

  for (const [position, { file, name }] of renderSkins.entries()) {
    if (!file) continue;

    const loader = `loadRenderSkin${position}`;

    statements.push(
      functionOf(
        loader,
        [],
        [factory.createReturnStatement(dynamicImport(file))],
      ),
    );
    loaders.push(assignment(string(name), identifier(loader)));
  }

  if (compile) {
    statements.push(
      constant("renderSkins", object(loaders)),
      statementOf(
        call(
          identifier("followRenderSkins"),
          string(className),
          identifier("renderSkins"),
        ),
      ),
    );

    return statements;
  }

  statements.push(
    constant("renderSkins", object(loaders)),
    constant(
      "stopFollowingRenderSkin",
      call(
        identifier("followRenderSkins"),
        string(className),
        identifier("renderSkins"),
      ),
    ),
    factory.createIfStatement(
      importMetaHot(),
      factory.createExpressionStatement(
        call(
          property(importMetaHot(), "dispose"),
          identifier("stopFollowingRenderSkin"),
        ),
      ),
    ),
  );

  for (const [position, { file, name }] of renderSkins.entries()) {
    if (!file) continue;

    const refresh = `refreshRenderSkin${position}`;

    statements.push(
      functionOf(
        refresh,
        ["modules"],
        [
          factory.createIfStatement(
            factory.createElementAccessExpression(identifier("modules"), 0),
            statementOf(
              call(
                identifier("refreshRenderSkin"),
                string(className),
                identifier("renderSkins"),
                string(name),
                factory.createElementAccessExpression(identifier("modules"), 0),
              ),
            ),
          ),
        ],
      ),
      acceptAst(file, refresh),
    );
  }

  return statements;
};

/** Dynamic skin loaders and the loaded folder's selection listener. */
export const skinsAst = ({
  className,
  compile,
  skins,
}: Pick<ComponentInputs, "className" | "compile" | "skins">) => {
  const statements: ts.Statement[] = [];
  const loaders: ts.ObjectLiteralElementLike[] = [];

  for (const [position, { file, name }] of skins.entries()) {
    if (!file) continue;

    const loader = `loadSkin${position}`;
    statements.push(
      functionOf(
        loader,
        [],
        [factory.createReturnStatement(dynamicImport(file))],
      ),
    );
    loaders.push(assignment(string(name), identifier(loader)));
  }

  if (compile) {
    statements.push(
      constant("skins", object(loaders)),
      statementOf(
        call(
          identifier("followSkins"),
          string(className),
          string(selector(className)),
          identifier("skins"),
        ),
      ),
    );

    return statements;
  }

  statements.push(
    constant("skins", object(loaders)),
    constant(
      "stopFollowingSkin",
      call(
        identifier("followSkins"),
        string(className),
        string(selector(className)),
        identifier("skins"),
      ),
    ),
    factory.createIfStatement(
      importMetaHot(),
      factory.createExpressionStatement(
        call(
          property(importMetaHot(), "dispose"),
          identifier("stopFollowingSkin"),
        ),
      ),
    ),
  );

  for (const [position, { file, name }] of skins.entries()) {
    if (!file) continue;

    const refresh = `refreshSkin${position}`;

    statements.push(
      functionOf(
        refresh,
        ["modules"],
        [
          factory.createIfStatement(
            factory.createElementAccessExpression(identifier("modules"), 0),
            statementOf(
              call(
                identifier("refreshSkin"),
                string(className),
                string(selector(className)),
                identifier("skins"),
                string(name),
                factory.createElementAccessExpression(identifier("modules"), 0),
              ),
            ),
          ),
        ],
      ),
      acceptAst(file, refresh),
    );
  }

  return statements;
};

/** A style accepts its own updates without replacing its component. */
export const hotStyleAst = (className: string) => {
  const next = identifier("next");
  const source = call(property(next, "default"));

  const rules = factory.createConditionalExpression(
    factory.createStrictEquality(property(next, "scope"), string("global")),
    undefined,
    source,
    undefined,
    styleRulesAst(className, source),
  );

  return [
    functionOf(
      "refreshStyle",
      ["next"],
      [
        factory.createIfStatement(
          next,
          statementOf(installRulesAst(className, "style", rules)),
        ),
      ],
      true,
    ),
    factory.createIfStatement(
      importMetaHot(),
      statementOf(
        call(property(importMetaHot(), "accept"), identifier("refreshStyle")),
      ),
    ),
  ];
};

/** The component folder whose style or named skin a file declares. */
export const styleOwnerOf = (options: Options, file: string) => {
  const parent = path.dirname(file);

  const styleFolder =
    path.basename(parent) === "style" ? path.dirname(parent) : parent;

  if (
    findLayer(styleFolder, "style") === file &&
    isComponentFolder(options, styleFolder)
  )
    return { dir: styleFolder, layer: "style" as const, skin: undefined };

  const skinsDirectory =
    path.basename(parent) === "skins" ? parent : path.dirname(parent);

  const directory = path.dirname(path.dirname(skinsDirectory));

  if (
    path.basename(skinsDirectory) !== "skins" ||
    !isComponentFolder(options, directory)
  )
    return undefined;

  for (const { file: candidate, name } of listSkins(directory))
    if (candidate === file)
      return { dir: directory, layer: "skin" as const, skin: name };

  return undefined;
};

export const importForEffects = (file: string) => importStatement(file);

export const collectName = (names: string[], { name }: { name: string }) => {
  names.push(name);
};

export const rename = (
  aliases: readonly { local: string; name: string }[],
  context: ts.TransformationContext,
  node: ts.Node,
): ts.Node => {
  if (ts.isImportSpecifier(node)) {
    const alias = aliases.find(hasName.bind(undefined, node.name.text));

    return alias && alias.local !== node.name.text
      ? factory.updateImportSpecifier(
          node,
          node.isTypeOnly,
          node.propertyName ?? node.name,
          identifier(alias.local),
        )
      : node;
  }

  if (ts.isIdentifier(node)) {
    if (
      (ts.isPropertyAccessExpression(node.parent) &&
        node.parent.name === node) ||
      (ts.isPropertyAssignment(node.parent) && node.parent.name === node)
    )
      return node;

    const alias = aliases.find(hasName.bind(undefined, node.text));

    return alias ? identifier(alias.local) : node;
  }

  if (ts.isShorthandPropertyAssignment(node)) {
    const alias = aliases.find(hasName.bind(undefined, node.name.text));

    return alias ? assignment(node.name, identifier(alias.local)) : node;
  }

  return ts.visitEachChild(
    node,
    rename.bind(undefined, aliases, context),
    context,
  );
};

export const hasName = (name: string, alias: { name: string }) =>
  alias.name === name;

export const aliasName = (names: readonly string[], name: string) => ({
  local: reserve(names, name),
  name,
});

export const renameIn = (
  aliases: readonly { local: string; name: string }[],
  context: ts.TransformationContext,
) => renameModule.bind(undefined, aliases, context);

export const renameModule = (
  aliases: readonly { local: string; name: string }[],
  context: ts.TransformationContext,
  source: ts.SourceFile,
) =>
  ts.visitEachChild(source, rename.bind(undefined, aliases, context), context);

/** Keep authored exports and bindings while the folder's boundaries join its render module. */
export const enhanceComponent = (
  code: string,
  file: string,
  generated: string,
) => {
  const names: string[] = [];

  const ast = parseAst(code, { lang: "tsx" }, file);
  new Visitor({ Identifier: collectName.bind(undefined, names) }).visit(ast);

  const aliases = [...topLevelNames(generated, "generated.ts"), RENDER].map(
    aliasName.bind(undefined, names),
  );

  const source = ts.createSourceFile(
    "generated.ts",
    generated,
    ts.ScriptTarget.Latest,
    true,
  );

  const renamed = ts.transform(source, [renameIn.bind(undefined, aliases)]);
  const [module] = renamed.transformed;
  const exported = ast.body.find(isExportAssignment);

  if (!exported || !module)
    throw new Error(`${file}: expected the render's default export`);

  const edits = new MagicString(code);
  const render = aliases.find(hasName.bind(undefined, RENDER));
  edits.overwrite(
    exported.start,
    exported.declaration.start,
    `const ${render?.local} = `,
  );
  edits.append("\n" + printer.printFile(module));
  renamed.dispose();

  return edits.toString();
};

export const isExportAssignment = (
  statement: ESTree.Program["body"][number],
): statement is ESTree.ExportDefaultDeclaration =>
  statement.type === "ExportDefaultDeclaration";

/** Unconditional markup selects children; authored imports keep their hook order stable. */
export const childrenOf = (
  options: Pick<Options, "root">,
  file: string,
): Child[] => {
  const children: Child[] = [];
  const source = readFileSync(file, "utf8");
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const names = new Set(readMarkup(ast));

  for (const statement of ast.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      statement.importClause?.isTypeOnly ||
      !statement.importClause?.name ||
      !names.has(statement.importClause.name.text) ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    )
      continue;

    const directory = resolveTarget(
      options,
      statement.moduleSpecifier.text,
      file,
    );

    if (!directory || !folders.isComponentFolder(options.root, directory))
      continue;
    const features = featuresOf(options.root, directory);
    const render = features.render.file;

    if (render && !children.some(hasRender.bind(undefined, render)))
      children.push({
        read: features.async.callable ? features.async.file : null,
        render,
      });
  }

  return children.filter(hasQueries);
};

export const hasRender = (render: string, child: Child) =>
  child.render === render;

export const hasQueries = ({ read, render }: Child) =>
  read && !findLayer(path.dirname(render), "acl");

export const importChild = (
  imports: ts.Statement[],
  child: Child,
  position: number,
) =>
  imports.push(
    importStatement(child.read ?? child.render, {
      named: [["framework:read", `useChildRead${position}`]],
    }),
  );

/** The options of a read that a committed owner holds: the folder's own read and its children's reads. */
export const holdChildren = (children: Child[]) => children.flatMap(holdChild);

/** Children start their local reads while their parent's static content renders. */
export const holdChild = (_child: Child, position: number) => [
  constant(`hold${position}`, call(identifier(`useChildRead${position}`))),
  statementOf(
    call(identifier("usePrefetchQuery"), identifier(`hold${position}`)),
  ),
];

export const nameHold = (_child: Child, position: number) => `hold${position}`;

export const holdOwn = (early: boolean) =>
  early ? [constant("holdOwn", call(identifier("useRead")))] : [];

/** One enabled observer for each held read, beside the folder's boundaries. */
export const holders = (names: string[]) => names.map(holder);

export const holder = (name: string) =>
  call(
    identifier("createElement"),
    identifier("Hold"),
    object([assignment("options", identifier(name))]),
  );

export const findModules = (
  graph: Pick<EnvironmentModuleGraph, "getModuleById">,
  directory: string,
  layer: string,
) => {
  const file = findLayer(directory, layer);
  const module = file ? graph.getModuleById(file) : undefined;

  return module ? [module] : [];
};

export const isSimpleMessageFolder = ({
  aclFile,
  activityFile,
  children,
  compile,
  failureFile,
  fallbacks,
  i18n,
  read,
  telemetryListenFile,
}: Pick<
  ComponentInputs,
  | "aclFile"
  | "activityFile"
  | "children"
  | "compile"
  | "failureFile"
  | "fallbacks"
  | "i18n"
  | "read"
  | "telemetryListenFile"
>) =>
  Boolean(
    compile &&
    i18n &&
    !read &&
    !aclFile &&
    !activityFile &&
    !telemetryListenFile &&
    !failureFile &&
    !fallbacks &&
    !children.length,
  );

function componentModuleAst(input: ComponentInputs) {
  const {
    children,
    className,
    error,
    fallbacks,
    interim,
    options,
    placeholder,
    skins,
    style,
    styleScope,
  } = input;

  const canInterim = input.canInterim ?? true;
  const lazy = input.lazy;
  const renderSkins = input.renderSkins ?? [];
  const hasRenderSkins = renderSkins.length > 0;
  const skinReady = input.compile && skins.length > 0;
  const simpleMessageFolder = isSimpleMessageFolder(input);

  const lazyError =
    input.lazyError ??
    Boolean(
      error && (placeholder || folders.isSplitRoute(options.root, input.dir)),
    );

  const outer = Boolean(
    input.aclFile ||
    input.activityFile ||
    input.telemetryListenFile ||
    input.failureFile ||
    fallbacks ||
    input.i18n ||
    lazy ||
    children.length,
  );

  const imports: ts.Statement[] = simpleMessageFolder
    ? [
        importStatement("react", {
          named: [
            "memo",
            ...(skinReady || hasRenderSkins ? ["createElement"] : []),
          ],
        }),
        importStatement(
          path.join(path.dirname(options.runtime), "message-folder.tsx"),
          { named: [canInterim ? "MessageFolder" : "StaticMessageFolder"] },
        ),
      ]
    : outer
      ? [
          importStatement("react", {
            named: [
              "memo",
              ...(lazyError ? ["lazy"] : []),
              "createElement",
              "Suspense",
              ...(input.i18n ? ["useDeferredValue"] : []),
              ...(children.length ||
              input.activityFile ||
              input.telemetryListenFile ||
              input.failureFile ||
              (lazy && input.read && input.asyncFile)
                ? ["Fragment"]
                : []),
            ],
          }),
        ]
      : skinReady || hasRenderSkins
        ? [importStatement("react", { named: ["createElement"] })]
        : [];

  if (input.activityFile)
    imports.push(
      importStatement(input.activityFile, {
        named: [["framework:activity", "FrameworkActivityListener"]],
      }),
    );

  if (input.telemetryListenFile)
    imports.push(
      importStatement(input.telemetryListenFile, {
        named: [["framework:telemetry-listener", "FrameworkTelemetryListener"]],
      }),
    );

  if (input.failureFile)
    imports.push(
      importStatement(input.failureFile, {
        named: [["framework:failure", "FrameworkFailureListener"]],
      }),
    );

  if (children.length || (lazy && input.read && input.asyncFile))
    imports.push(
      importStatement(path.join(path.dirname(options.runtime), "prefetch.ts"), {
        named: ["Hold"],
      }),
    );

  if (input.aclFile) {
    const named: [string, string][] = [
      [
        input.errorAccess ? "framework:error-acl" : "framework:acl",
        "ProvideAccess",
      ],
    ];

    if (canInterim)
      named.push(["framework:interim-acl", "ProvideInterimAccess"]);

    imports.push(importStatement(input.aclFile, { named }));
  }

  if (input.aclFile && error)
    imports.push(
      importStatement(path.join(path.dirname(options.runtime), "acl.ts"), {
        named: ["Acl", "REFUSED"],
      }),
    );

  if (lazy && input.read && input.asyncFile)
    imports.push(
      path.basename(path.dirname(input.dir)) === "routes"
        ? importStatement(
            path.join(path.dirname(options.runtime), "route.ts"),
            {
              named: ["RouteData"],
            },
          )
        : importStatement(input.asyncFile, {
            named: [["framework:data", "RouteData"]],
          }),
    );

  if (style)
    imports.push(
      importStatement(path.join(path.dirname(options.runtime), "style.ts"), {
        named: [["install", "installRules"]],
      }),
    );

  if (skins.length || hasRenderSkins)
    imports.push(
      importStatement(path.join(path.dirname(options.runtime), "skins.ts"), {
        named: [
          ...(skins.length
            ? [
                "followSkins",
                ...(input.compile ? ["useSkinReady"] : ["refreshSkin"]),
              ]
            : []),
          ...(hasRenderSkins
            ? [
                "followRenderSkins",
                "useRenderSkin",
                ...(input.compile ? [] : ["refreshRenderSkin"]),
              ]
            : []),
        ],
      }),
      ...(skins.length ? skinsAst(input) : []),
      ...(hasRenderSkins ? renderSkinsAst(input) : []),
    );

  children.forEach(importChild.bind(undefined, imports));

  if (placeholder)
    imports.push(
      importStatement(placeholder, {
        defaultName: interim ? "AuthoredPlaceholder" : "Placeholder",
      }),
    );

  if (outer && canInterim && !simpleMessageFolder) {
    const named: ([string, string] | string)[] = ["useInterim"];

    if (interim) named.push(["Interim", "InterimContext"]);

    imports.push(
      importStatement(path.join(path.dirname(options.runtime), "interim.ts"), {
        named,
      }),
    );
  }

  if (interim && input.asyncFile)
    imports.push(
      importStatement(input.asyncFile, {
        named: [["framework:interim", "useInterimRead"]],
      }),
    );

  if (error) {
    imports.push(
      importStatement(
        path.join(path.dirname(options.runtime), "boundary.tsx"),
        {
          defaultName: "ErrorBoundary",
        },
      ),
      importStatement(path.join(path.dirname(options.runtime), "errors.ts"), {
        named: ["toError", "partOf"],
      }),
      ...(lazyError
        ? input.aclFile && folders.isSplitRoute(options.root, input.dir)
          ? [
              functionOf(
                "selectErrorFallback",
                ["module"],
                [
                  factory.createReturnStatement(
                    object([
                      assignment(
                        "default",
                        factory.createElementAccessExpression(
                          identifier("module"),
                          string("framework:error"),
                        ),
                      ),
                    ]),
                  ),
                ],
              ),
              functionOf(
                "loadErrorFallback",
                [],
                [
                  factory.createReturnStatement(
                    call(
                      property(dynamicImport(error), "then"),
                      identifier("selectErrorFallback"),
                    ),
                  ),
                ],
              ),
              constant(
                "ErrorFallback",
                call(identifier("lazy"), identifier("loadErrorFallback")),
              ),
            ]
          : [
              constant(
                "ErrorFallback",
                call(identifier("lazy"), arrow(dynamicImport(error))),
              ),
            ]
        : [importStatement(error, { defaultName: "ErrorFallback" })]),
    );
  }

  if (input.i18n)
    imports.push(
      ...(simpleMessageFolder
        ? []
        : [
            importStatement(
              path.join(path.dirname(options.runtime), "i18n.ts"),
              { named: ["useLocale"] },
            ),
            importStatement("react-intl", { named: ["IntlProvider"] }),
          ]),
      importStatement(input.i18n, {
        named: [
          ...(simpleMessageFolder
            ? [["spec", "messagesSpec"] satisfies [string, string]]
            : input.compile
              ? ["useMessages"]
              : []),
          ...(!input.compile || input.placeholderMessages ? ["query"] : []),
          ...(input.placeholderMessages ? ["show"] : []),
        ],
      }),
    );

  const tanstack = simpleMessageFolder
    ? []
    : [
        ...(input.compile
          ? lazy && input.read
            ? ["useSuspenseQueries"]
            : []
          : input.i18n || lazy
            ? ["useSuspenseQueries"]
            : []),
        ...(children.length ? ["usePrefetchQuery"] : []),
        ...(input.placeholderMessages ? ["useQuery"] : []),
        ...(error ? ["useQueryErrorResetBoundary"] : []),
      ];

  if (tanstack.length)
    imports.push(importStatement("@tanstack/react-query", { named: tanstack }));

  if (input.read && input.asyncFile)
    imports.push(
      importStatement(input.asyncFile, {
        named: [["framework:read", "useRead"]],
      }),
    );

  if (style)
    imports.push(
      importStatement(style, { namespace: "style" }),
      statementOf(installStyleAst(className, "style", styleScope)),
    );

  return moduleAst(imports);
}

export function describeLayer(
  {
    names,
    propsFile,
    sources,
    stateFile,
  }: Pick<LayerInputs, "names" | "propsFile" | "sources" | "stateFile">,
  layer = "render",
) {
  return {
    acl: names.includes("acl"),
    className: names.includes("*") || names.includes("className"),
    locale: sources.length > 0,
    prepare:
      propsFile && isRouteHook(readFileSync(propsFile, "utf8"), propsFile)
        ? "usePropsFile"
        : "propsFile",
    state: Boolean(stateFile) && layer === "render",
  };
}

function inlineLayerAst(
  {
    className,
    dir,
    emptyHandlers,
    handlers,
    i18n,
    names: bindings,
    options,
    propsFile,
    shortcutsFile,
    sources,
    stateFile,
  }: LayerInputs,
  alias: Alias,
  layer = "render",
  shownFailures: readonly string[] = [],
) {
  const local = (name: string) => identifier(alias(name));

  const declaration = (name: string, value: ts.Expression) =>
    constant(alias(name), value);

  const named = (file: string, names: string[]) =>
    importStatement(file, {
      named: names.map(describeAlias.bind(undefined, alias)),
    });

  const values = (names: string[]) =>
    names.map(assignLocal.bind(undefined, local));

  const setup: ts.Statement[] = [];

  const decisions = describeLayer(
    { names: bindings, propsFile, sources, stateFile },
    layer,
  );

  const usesAcl = decisions.acl;

  if (usesAcl)
    setup.push(
      named(path.join(path.dirname(options.runtime), "acl.ts"), ["useAcl"]),
    );

  // A layer that reads `i18n`, `intl` or `locale` takes react-intl's `intl` from the nearest
  // `IntlProvider`: its folder's, with only that folder's messages.
  const usesLocale = decisions.locale;

  const usesClassName = decisions.className;

  if (usesLocale) setup.push(named("react-intl", ["useIntl"]));

  // The folder's flow, a draft of the state layer: its render reads it as `state`.
  const charted = decisions.state;

  if (stateFile && charted) setup.push(named(stateFile, ["useStatechart"]));

  const prepare = decisions.prepare;

  if (propsFile)
    setup.push(importStatement(propsFile, { defaultName: alias(prepare) }));

  if (handlers)
    setup.push(
      importStatement(handlers, {
        named: [["createHandlers", alias("useCreateHandlers")]],
      }),
    );

  if (shortcutsFile && layer === "render")
    setup.push(
      importStatement(shortcutsFile, {
        defaultName: alias("declareShortcuts"),
      }),
      importStatement("react", {
        named: [
          ["createElement", alias("createShortcutElement")],
          ["Fragment", alias("ShortcutFragment")],
        ],
      }),
      importStatement(
        path.join(path.dirname(options.runtime), "shortcut-loader.tsx"),
        { defaultName: alias("ShortcutRegistration") },
      ),
    );

  if (i18n) setup.push(named(i18n, ["translate"]));

  const forms = prepareForms({ dir, names: bindings, options }, alias);
  setup.push(...forms.setup);

  const props = local("incomingProps");

  const body: ts.Statement[] = usesClassName
    ? [declaration("className", classNameAst(className, props))]
    : [];

  body.push(...forms.body);

  if (usesAcl) body.push(declaration("acl", call(local("useAcl"))));

  const classes = [
    ...(usesClassName ? ["className"] : []),
    ...(usesAcl ? ["acl"] : []),
  ];

  const language = [
    ...(sources.includes("intl") ? ["intl"] : []),
    ...(sources.includes("locale") ? ["locale"] : []),
  ];

  const messages = i18n ? values(["i18n"]) : [];

  if (usesLocale) body.push(declaration("intl", call(local("useIntl"))));

  if (sources.includes("locale"))
    body.push(declaration("locale", property(local("intl"), "locale")));

  if (i18n)
    body.push(declaration("i18n", call(local("translate"), local("intl"))));

  const given = object([
    spread(props),
    ...forms.values,
    ...values([...classes, ...language]),
    ...(propsFile ? [] : messages),
  ]);

  // The props layer shapes the values first; the flow, the handlers and the render all take its
  // output.
  const prepared = propsFile
    ? object([
        ...forms.values,
        ...values([...classes, ...language]),
        spread(call(local(prepare), given)),
        ...messages,
      ])
    : given;

  const opaque = bindings.includes("*");
  const readsState = bindings.includes("state");

  const layered = (names: string[]) =>
    object([
      spread(local("prepared")),
      ...values([
        ...(charted && (readsState || opaque) ? ["state"] : []),
        ...names,
      ]),
    ]);

  if (!handlers && !emptyHandlers && !charted && !shortcutsFile)
    return { body, forms: forms.render, props, setup, value: prepared };

  body.push(declaration("prepared", prepared));

  if (charted)
    body.push(
      declaration("state", call(local("useStatechart"), local("prepared"))),
    );

  if (!handlers && !emptyHandlers && !shortcutsFile)
    return { body, forms: forms.render, props, setup, value: layered([]) };

  if (handlers)
    body.push(
      declaration(
        "handled",
        call(
          local("useCreateHandlers"),
          layered([]),
          ts.factory.createArrayLiteralExpression(shownFailures.map(string)),
        ),
      ),
      declaration("handlers", property(local("handled"), "handlers")),
      declaration("pending", property(local("handled"), "pending")),
      declaration("failed", property(local("handled"), "failed")),
    );
  else
    body.push(
      declaration("handlers", object([])),
      declaration("pending", object([])),
      declaration("failed", object([])),
    );

  if (shortcutsFile && layer === "render") {
    body.push(
      declaration(
        "shortcuts",
        call(
          local("createShortcutElement"),
          local("ShortcutRegistration"),
          object([
            assignment("path", string(className)),
            assignment(
              "shortcuts",
              call(local("declareShortcuts"), layered(["handlers", "pending"])),
            ),
            assignment(
              "handlers",
              charted
                ? object([
                    spread(property(local("state"), "events")),
                    spread(local("handlers")),
                  ])
                : local("handlers"),
            ),
          ]),
        ),
      ),
    );
    forms.render = {
      after: `${forms.render?.after ?? ""}, ${alias("shortcuts")})`,
      before: `${alias("createShortcutElement")}(${alias("ShortcutFragment")}, null, ${forms.render?.before ?? ""}`,
    };
  }

  const output = local("prepared");

  const ownsHandlers = (value: ts.Expression) =>
    call(
      property(member("globalThis", "Object"), "hasOwn"),
      value,
      string("handlers"),
    );

  body.push(
    factory.createIfStatement(
      factory.createLogicalAnd(
        property(
          property(
            factory.createMetaProperty(
              ts.SyntaxKind.ImportKeyword,
              identifier("meta"),
            ),
            "env",
          ),
          "DEV",
        ),
        factory.createParenthesizedExpression(
          factory.createLogicalOr(ownsHandlers(props), ownsHandlers(output)),
        ),
      ),
      factory.createThrowStatement(
        factory.createNewExpression(member("globalThis", "Error"), undefined, [
          string(className + ": handlers is reserved for handlers.ts"),
        ]),
      ),
    ),
  );

  return {
    body,
    forms: forms.render,
    props,
    setup,
    value: layered([
      ...(opaque || bindings.includes("handlers") ? ["handlers"] : []),
      ...(opaque || bindings.includes("pending") ? ["pending"] : []),
      ...(opaque || bindings.includes("failed") ? ["failed"] : []),
    ]),
  };
}

function boundaryAst(
  ast: ts.SourceFile,
  {
    aclFile,
    activityFile,
    canInterim = true,
    children,
    className,
    compile,
    error,
    errorAccess,
    errorMessages,
    failureFile,
    fallbacks,
    i18n,
    interim,
    lazy,
    lazyError,
    placeholder,
    placeholderMessages,
    read,
    renderSkins,
    skins,
    telemetryListenFile,
  }: BoundaryInputs,
) {
  const statements = [...ast.statements];

  const hasRenderSkins = Boolean(renderSkins?.length);
  const renderedComponent = hasRenderSkins ? "FrameworkRenderSkin" : RENDER;

  if (hasRenderSkins)
    statements.push(
      functionOf(
        "FrameworkRenderSkin",
        ["props"],
        [
          constant(
            "Component",
            call(
              identifier("useRenderSkin"),
              string(className),
              identifier("renderSkins"),
              identifier(RENDER),
            ),
          ),
          factory.createReturnStatement(
            call(
              identifier("createElement"),
              identifier("Component"),
              identifier("props"),
            ),
          ),
        ],
        true,
      ),
    );

  const skinReady = compile && Boolean(skins?.length);

  const waitForSkin = () =>
    statementOf(
      call(
        identifier("useSkinReady"),
        string(className),
        string(selector(className)),
        identifier("skins"),
      ),
    );

  const withSkin = (component: ts.Expression) => {
    if (!skinReady) return component;

    statements.push(
      constant("SkinContent", component),
      functionOf(
        "SkinFolder",
        ["props"],
        [
          waitForSkin(),
          factory.createReturnStatement(
            call(
              identifier("createElement"),
              identifier("SkinContent"),
              identifier("props"),
            ),
          ),
        ],
        true,
      ),
    );

    return identifier("SkinFolder");
  };

  if (
    isSimpleMessageFolder({
      aclFile,
      activityFile,
      children,
      compile,
      failureFile,
      fallbacks,
      i18n,
      read,
      telemetryListenFile,
    })
  ) {
    const wrapped = withSkin(
      call(
        identifier("memo"),
        call(
          property(
            identifier(canInterim ? "MessageFolder" : "StaticMessageFolder"),
            "bind",
          ),
          identifier("undefined"),
          identifier(renderedComponent),
          identifier("messagesSpec"),
        ),
      ),
    );

    statements.push(
      ...(errorAccess
        ? [
            constant("FrameworkMessages", wrapped),
            expose("FrameworkMessages", "framework:error"),
            publish(identifier("FrameworkMessages")),
          ]
        : [publish(wrapped)]),
    );

    return moduleAst(statements);
  }

  const reads = Boolean(i18n);

  // The consumer render stays in this module; suspending queries wait for its internals.
  const component = reads || lazy ? "Folder" : renderedComponent;
  const early = lazy && read;

  if (reads || lazy) {
    const queryList = [
      ...(early ? [identifier("read")] : []),
      ...(!compile && i18n
        ? [call(identifier("query"), identifier("locale"))]
        : []),
    ];

    const queries = queryList.length
      ? call(
          identifier("useSuspenseQueries"),
          object([
            assignment(
              "queries",
              factory.createArrayLiteralExpression(queryList),
            ),
          ]),
        )
      : null;

    const names = [
      ...(early ? [bindingOf("answer")] : []),
      ...(!compile && i18n ? [bindingOf("messages")] : []),
    ];

    const rendered = call(
      identifier("createElement"),
      identifier(renderedComponent),
      identifier("props"),
    );

    const provided = early
      ? call(
          identifier("createElement"),
          identifier("RouteData"),
          object([assignment("value", member("answer", "data"))]),
          rendered,
        )
      : rendered;

    statements.push(
      functionOf(
        "Folder",
        ["props"],
        [
          ...(i18n
            ? [
                constant(
                  "locale",
                  call(
                    identifier("useDeferredValue"),
                    property(call(identifier("useLocale")), "locale"),
                  ),
                ),
              ]
            : []),
          ...(early ? [constant("read", call(identifier("useRead")))] : []),
          ...(queries
            ? [
                names.some(ts.isBindingElement)
                  ? constant(factory.createArrayBindingPattern(names), queries)
                  : statementOf(queries),
              ]
            : []),
          ...(compile && i18n
            ? [
                constant(
                  "messages",
                  call(identifier("useMessages"), identifier("locale")),
                ),
              ]
            : []),
          factory.createReturnStatement(
            i18n
              ? provideAst(
                  compile ? identifier("messages") : member("messages", "data"),
                  provided,
                )
              : provided,
          ),
        ],
        true,
      ),
    );
  }

  const outer = Boolean(
    aclFile ||
    activityFile ||
    telemetryListenFile ||
    failureFile ||
    fallbacks ||
    reads ||
    lazy ||
    children.length,
  );

  if (outer && canInterim) {
    const interimFallback = Boolean(placeholder && read && !interim);

    const mocked = call(
      identifier("createElement"),
      identifier(interimFallback ? "Placeholder" : renderedComponent),
      identifier("props"),
    );

    const provided =
      read && interim
        ? call(
            identifier("createElement"),
            identifier("RouteData"),
            object([assignment("value", call(identifier("useInterimRead")))]),
            mocked,
          )
        : mocked;

    statements.push(
      functionOf(
        "InterimFolder",
        ["props"],
        [
          ...(i18n
            ? [
                constant(
                  "locale",
                  call(
                    identifier("useDeferredValue"),
                    property(call(identifier("useLocale")), "locale"),
                  ),
                ),
                compile
                  ? constant(
                      "messages",
                      call(identifier("useMessages"), identifier("locale")),
                    )
                  : constant(
                      "messages",
                      factory.createElementAccessExpression(
                        call(
                          identifier("useSuspenseQueries"),
                          object([
                            assignment(
                              "queries",
                              factory.createArrayLiteralExpression([
                                call(identifier("query"), identifier("locale")),
                              ]),
                            ),
                          ]),
                        ),
                        0,
                      ),
                    ),
              ]
            : []),
          ...(read && !interim && !placeholder
            ? [
                factory.createThrowStatement(
                  call(
                    identifier("Error"),
                    string(
                      "Interim content needs mocks for every read operation",
                    ),
                  ),
                ),
              ]
            : []),
          factory.createReturnStatement(
            aclFile
              ? call(
                  identifier("createElement"),
                  identifier("ProvideInterimAccess"),
                  factory.createNull(),
                  i18n
                    ? provideAst(
                        compile
                          ? identifier("messages")
                          : member("messages", "data"),
                        provided,
                      )
                    : provided,
                )
              : i18n
                ? provideAst(
                    compile
                      ? identifier("messages")
                      : member("messages", "data"),
                    provided,
                  )
                : provided,
          ),
        ],
        true,
      ),
    );

    if (interim)
      statements.push(
        functionOf(
          "RenderInterim",
          ["props"],
          [
            factory.createReturnStatement(
              call(
                identifier("createElement"),
                identifier("InterimContext"),
                object([assignment("value", factory.createTrue())]),
                call(
                  identifier("createElement"),
                  identifier("InterimFolder"),
                  identifier("props"),
                ),
              ),
            ),
          ],
          true,
        ),
        functionOf(
          "Placeholder",
          ["props"],
          [
            factory.createReturnStatement(
              call(
                identifier("createElement"),
                identifier(
                  placeholder ? "AuthoredPlaceholder" : "RenderInterim",
                ),
                object([
                  spread(identifier("props")),
                  assignment(
                    "Render",
                    call(
                      property(identifier("RenderInterim"), "bind"),
                      identifier("undefined"),
                      identifier("props"),
                    ),
                  ),
                ]),
              ),
            ),
          ],
          true,
        ),
      );
  }

  if (
    !aclFile &&
    !activityFile &&
    !telemetryListenFile &&
    !failureFile &&
    !fallbacks &&
    !reads &&
    !lazy &&
    !children.length
  ) {
    const published = withSkin(identifier(component));

    statements.push(
      ...(errorAccess
        ? [
            constant("FrameworkError", published),
            expose("FrameworkError", "framework:error"),
            publish(identifier("FrameworkError")),
          ]
        : [publish(published)]),
    );

    return moduleAst(statements);
  }

  const withPlaceholder = (child: ts.CallExpression) =>
    placeholder || interim || reads || lazy
      ? call(
          identifier("createElement"),
          identifier("Suspense"),
          object([
            assignment(
              "fallback",
              !placeholder && !interim
                ? factory.createNull()
                : placeholderMessages
                  ? identifier("pending")
                  : call(
                      identifier("createElement"),
                      identifier("Placeholder"),
                      identifier("props"),
                    ),
            ),
          ]),
          child,
        )
      : child;

  const content = withPlaceholder(
    call(
      identifier("createElement"),
      identifier(component),
      identifier("props"),
    ),
  );

  const fallbackRenderArgs = factory.createObjectBindingPattern(
    ["error", "resetErrorBoundary"].map(bindError),
  );

  // An error layer that shows its folder's messages is rendered inside their provider.
  if (errorMessages)
    statements.push(
      failureAst(
        "Failure",
        compile ? "useMessages" : "query",
        "ErrorFallback",
        compile,
      ),
    );

  const errorFallback = call(
    identifier("createElement"),
    identifier(errorMessages ? "Failure" : "ErrorFallback"),
    object([
      spread(identifier("props")),
      assignment("error", call(identifier("toError"), identifier("error"))),
      assignment("part", call(identifier("partOf"), identifier("error"))),
      assignment("resetErrorBoundary", identifier("resetErrorBoundary")),
    ]),
  );

  const withErrorFallback = (fallback: ts.CallExpression, hasPending = true) =>
    hasPending && (placeholder || interim || reads || lazy)
      ? withPlaceholder(fallback)
      : lazyError || placeholder || interim || reads || lazy
        ? call(
            identifier("createElement"),
            identifier("Suspense"),
            object([assignment("fallback", factory.createNull())]),
            fallback,
          )
        : fallback;

  const withError = (
    content: ts.CallExpression,
    fallback = errorFallback,
    hasPending = true,
  ) =>
    error
      ? call(
          identifier("createElement"),
          identifier("ErrorBoundary"),
          object([
            assignment("folder", string(className)),
            assignment("onReset", identifier("reset")),
            assignment(
              "fallbackRender",
              arrow(withErrorFallback(fallback, hasPending), [
                factory.createParameterDeclaration(
                  undefined,
                  undefined,
                  fallbackRenderArgs,
                ),
              ]),
            ),
          ]),
          content,
        )
      : content;

  const inner = withError(content);

  // The boundary stays mounted across a switch, so its query keeps the messages the placeholder
  // showed while a new locale's load. Its query does not re-render it when
  // messages arrive (`show`). With none shown yet, the placeholder waits for its messages.
  const shownMessages = placeholderMessages
    ? [
        constant("locale", property(call(identifier("useLocale")), "locale")),
        constant(
          "shown",
          call(
            identifier("useQuery"),
            call(identifier("show"), identifier("locale")),
          ),
        ),
        // The wait stops here: an empty area below the shell until the messages arrive, instead of
        // the next boundary up. The placeholder reads them itself
        // and is handed the messages this boundary kept.
        constant(
          "pending",
          call(
            identifier("createElement"),
            identifier("Pending"),
            object([
              assignment("kept", member("shown", "data")),
              assignment("props", identifier("props")),
            ]),
          ),
        ),
      ]
    : [];

  const hold = [...(early ? ["holdOwn"] : []), ...children.map(nameHold)];

  if (placeholderMessages)
    statements.push(pendingAst("Pending", "query", "Placeholder"));

  const telemetryListeners = telemetryListenFile
    ? [
        call(
          identifier("createElement"),
          identifier("FrameworkTelemetryListener"),
        ),
      ]
    : [];

  const folderListeners = !aclFile
    ? [
        ...telemetryListeners,
        ...(failureFile
          ? [
              call(
                identifier("createElement"),
                identifier("FrameworkFailureListener"),
              ),
            ]
          : []),
        ...(activityFile
          ? [
              call(
                identifier("createElement"),
                identifier("FrameworkActivityListener"),
              ),
            ]
          : []),
      ]
    : [];

  const aclListeners = [
    ...telemetryListeners,
    ...(failureFile
      ? [
          call(
            identifier("createElement"),
            identifier("FrameworkFailureListener"),
          ),
        ]
      : []),
    ...(activityFile
      ? [
          call(
            identifier("createElement"),
            identifier("FrameworkActivityListener"),
          ),
        ]
      : []),
  ];

  statements.push(
    functionOf(
      "WithBoundaries",
      ["props"],
      [
        ...(skinReady ? [waitForSkin()] : []),
        ...(error
          ? [
              constant(
                "reset",
                property(
                  call(identifier("useQueryErrorResetBoundary")),
                  "reset",
                ),
              ),
            ]
          : []),
        ...holdOwn(Boolean(early)),
        ...holdChildren(children),
        ...shownMessages,
        factory.createReturnStatement(
          hold.length || folderListeners.length
            ? call(
                identifier("createElement"),
                identifier("Fragment"),
                factory.createNull(),
                ...folderListeners,
                ...holders(hold),
                inner,
              )
            : inner,
        ),
      ],
      true,
    ),
    ...(errorAccess ? [expose("WithBoundaries", "framework:error")] : []),
    ...(aclFile
      ? [
          functionOf(
            "ProvideFolder",
            ["props"],
            [
              ...(error
                ? [
                    constant(
                      "reset",
                      property(
                        call(identifier("useQueryErrorResetBoundary")),
                        "reset",
                      ),
                    ),
                  ]
                : []),
              factory.createReturnStatement(
                aclListeners.length
                  ? call(
                      identifier("createElement"),
                      identifier("Fragment"),
                      factory.createNull(),
                      ...aclListeners,
                      withError(
                        call(
                          identifier("createElement"),
                          identifier("Suspense"),
                          object([
                            assignment("fallback", factory.createNull()),
                          ]),
                          call(
                            identifier("createElement"),
                            identifier("ProvideAccess"),
                            factory.createNull(),
                            call(
                              identifier("createElement"),
                              identifier("WithBoundaries"),
                              identifier("props"),
                            ),
                          ),
                        ),
                        call(
                          identifier("createElement"),
                          identifier("Acl"),
                          object([assignment("value", identifier("REFUSED"))]),
                          errorFallback,
                        ),
                        false,
                      ),
                    )
                  : withError(
                      call(
                        identifier("createElement"),
                        identifier("Suspense"),
                        object([assignment("fallback", factory.createNull())]),
                        call(
                          identifier("createElement"),
                          identifier("ProvideAccess"),
                          factory.createNull(),
                          call(
                            identifier("createElement"),
                            identifier("WithBoundaries"),
                            identifier("props"),
                          ),
                        ),
                      ),
                      call(
                        identifier("createElement"),
                        identifier("Acl"),
                        object([assignment("value", identifier("REFUSED"))]),
                        errorFallback,
                      ),
                      false,
                    ),
              ),
            ],
            true,
          ),
        ]
      : []),
    ...(canInterim
      ? [
          functionOf(
            "SelectContent",
            ["props"],
            [
              factory.createReturnStatement(
                call(
                  identifier("createElement"),
                  factory.createConditionalExpression(
                    call(identifier("useInterim")),
                    undefined,
                    identifier("InterimFolder"),
                    undefined,
                    identifier(aclFile ? "ProvideFolder" : "WithBoundaries"),
                  ),
                  identifier("props"),
                ),
              ),
            ],
            true,
          ),
          publish(call(identifier("memo"), identifier("SelectContent"))),
        ]
      : [
          publish(
            call(
              identifier("memo"),
              identifier(aclFile ? "ProvideFolder" : "WithBoundaries"),
            ),
          ),
        ]),
  );

  return moduleAst(statements);
}

function folderInputsEffect(
  options: Options,
  dir: string,
  detected?: ReturnType<typeof featuresOf>,
) {
  return Effect.gen(readFolderInputs.bind(undefined, detected, options, dir));
}

function componentModuleEffect(
  options: Options,
  dir: string,
  layer = "render",
  classification?: Classification,
  compile = false,
) {
  return Effect.gen(
    buildComponentModule.bind(
      undefined,
      options,
      dir,
      layer,
      classification,
      compile,
    ),
  );
}

export function resolveOptions({
  cwd = process.cwd(),
  root,
  runtime = DEFAULT_RUNTIME,
  types = ".framework-types",
}: UserOptions): Options {
  return {
    cwd,
    root: path.resolve(cwd, root),
    runtime: path.resolve(cwd, runtime),
    types: path.resolve(cwd, types),
  };
}

export const isComponentFolder = (options: Options, dir: string) =>
  isFolder(options.root, dir);

/** The file a directory entry names, and the files below a folder, sorted. */
export const entryPath = (entry: Dirent) =>
  path.join(entry.parentPath, entry.name);

export const isFileEntry = (entry: Dirent) => entry.isFile();

export const filesOf = (entry: string): string[] =>
  statSync(entry).isDirectory()
    ? readdirSync(entry, { recursive: true, withFileTypes: true })
        .filter(isFileEntry)
        .map(entryPath)
        .sort()
    : [entry];

export const digestOf = (files: string[]) => {
  const hash = createHash("sha1");

  for (const file of files) {
    hash.update(file);
    hash.update(readFileSync(file));
  }

  return hash.digest("hex");
};

/**
 * The key Vitest's module cache adds for a transformed layer: the digest of every file the layer
 * reads, so a sibling layer that changes (props, handlers, ...) changes the key. The cache keys
 * on the file's own code only, so without this it kept the folder's module. A folder that
 * does not build bails out of the cache, so the failure is transformed again next time.
 */
export const cacheKeyOf = (
  options: Options,
  {
    environment,
    id,
  }: Partial<Pick<CacheKeyIdGeneratorContext, "environment">> &
    Pick<CacheKeyIdGeneratorContext, "id">,
) => {
  const [file = id] = id.split("?");
  const { dir, layer } = locate(file);

  if (!TRANSFORMED_LAYERS.has(layer) || !isComponentFolder(options, dir))
    return undefined;
  const context = environment?.pluginContainer;

  if (context && !readPrepared(context, interimSourceOf(options.runtime)))
    return false;

  try {
    const { code, dependencies } = runSync(
      componentModuleEffect(
        options,
        dir,
        layer,
        viewInterim(context, options.runtime),
      ),
    );

    return createHash("sha1")
      .update(digestOf(dependencies.flatMap(filesOf)))
      .update(code)
      .digest("hex");
  } catch {
    return false;
  }
};

/**
 * Writes `<types>/<folder's path from cwd>/index.d.ts` for every component folder. With
 * `rootDirs` that merge the types folder with the sources, TypeScript sees each declaration
 * inside its component folder, so `import Navigation from './components/navigation'` resolves.
 * A folder whose `props.ts` exports a type named `Props` is declared with it, so what a parent
 * passes is checked. Other folders accept children and a className. The arguments injected into a
 * component's own files are typed by the TypeScript plugin (../typescript/).
 * Unchanged files are not rewritten, and each file is renamed into place whole.
 */
/** Where a component folder's declaration is written. */
export const declarationPathOf = (options: Options, dir: string) =>
  path.join(options.types, path.relative(options.cwd, dir), "index.d.ts");

export const locateStateDeclaration = (options: Options) =>
  path.join(
    options.types,
    path.relative(options.cwd, options.root),
    "store",
    "state.d.ts",
  );

/** A render file identifies a component and must supply its callable layer. */
export const validateRender = ({
  callable,
  file,
}: ReturnType<typeof featuresOf>["render"]) => {
  if (file && !callable)
    diagnostics.requireCallable(
      readFileSync(file, "utf8"),
      file,
      "render",
      undefined,
    );
};

/** The declaration of one component folder: its `Props` when it declares them, children and a className otherwise. */
export const declarationOf = (options: Options, dir: string) => {
  validateRender(featuresOf(options.root, dir).render);
  const typed = declaredProps(dir);
  const render = findLayer(dir, "render");

  return [
    HEADER,
    dir === rootOf(options)
      ? "import type { ComponentProps, ComponentType, ReactNode } from 'react';"
      : typed
        ? "import type { ComponentType } from 'react';"
        : "import type { ComponentType, ReactNode } from 'react';",
    ...(dir === rootOf(options)
      ? [
          "import type { MemoryRouterOpts, RouteObject, RouterProviderProps } from 'framework';",
        ]
      : []),
    ...(typed
      ? [
          `import type { Props } from './${posix(path.relative(dir, typed)).replace(CODE, "")}';`,
        ]
      : []),
    "",
    `/** The component \`${componentPath(options.root, dir)}\`. */`,
    ...(typed
      ? [
          "declare const Component: ComponentType<Props & { className?: string }>;",
        ]
      : [
          "declare const Component: ComponentType<{ children?: ReactNode; className?: string }>;",
        ]),
    "export default Component;",
    ...(dir === rootOf(options)
      ? [
          'export declare const FrameworkRouter: ComponentType<{ createRouter: (routes: RouteObject[], options: Pick<MemoryRouterOpts, "getContext">) => RouterProviderProps["router"]; root: ComponentProps<typeof Component> }>;',
          "export declare const FrameworkProviders: ComponentType<{ children?: ReactNode }>;",
          "export declare const FrameworkLayout: typeof Component;",
          "export declare const FrameworkRoot: typeof Component;",
        ]
      : []),
    ...(render
      ? [
          `export * from './${posix(path.relative(dir, render)).replace(CODE, "")}';`,
        ]
      : []),
    "",
    ...augment(options.root, dir),
  ].join("\n");
};

export const storeDeclarationOf = (options: Options) => {
  const store = runSync(trySync(storeOf.bind(undefined, options.root)));

  return store ? { state: declareState(store) } : undefined;
};

export function writeTypes(options: Options) {
  const expected = new Map<string, string>(
    listComponentFolders(options.root).map(
      describeDeclaration.bind(undefined, options),
    ),
  );

  const store = storeDeclarationOf(options);
  const hasStore = Boolean(store);

  expected.set(
    augmentationFile(options.cwd),
    augmentFramework(options.cwd, options.root, hasStore),
  );

  const modulesFile = path.join(options.types, "modules.d.ts");
  const modules = modulesDeclaration(options.cwd) ?? peek(modulesFile) ?? HEADER;
  const testingAuto = 'declare module "framework/testing/auto";';
  expected.set(
    modulesFile,
    modules.includes(testingAuto)
      ? modules
      : `${modules.trimEnd()}\n${testingAuto}\n`,
  );

  if (store) {
    expected.set(locateStateDeclaration(options), store.state);
  }

  for (const file of listDeclarations(options.types))
    if (file !== declarationFile(options.cwd) && !expected.has(file))
      rmSync(file, { force: true });

  for (const [file, source] of expected) writeDeclaration(file, source);
  removeEmptyFolders(options.types);
}

/** A listed entry's path, from the listing itself, with no `stat` that another writer's rename can fail. */
export const pathOfEntry = (entry: Dirent) =>
  path.join(entry.parentPath, entry.name);

export const isDeclarationEntry = (entry: Dirent) =>
  entry.isFile() && entry.name.endsWith(".d.ts");

export const isFolderEntry = (entry: Dirent) => entry.isDirectory();

/**
 * Every declaration below `dir`, from one recursive listing with Node's typed entries. Another
 * writer's temporary file can vanish while this runs, so nothing here reads a file's status.
 */
export const listDeclarations = (dir: string) =>
  isDirectory(dir)
    ? readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter(isDeclarationEntry)
        .map(pathOfEntry)
    : [];

/** Removes the folders below `dir` that hold no file, so a removed component leaves no folder behind. */
export const removeEmptyFolders = (dir: string) => {
  for (const entry of readdirSync(dir, { withFileTypes: true }).filter(
    isFolderEntry,
  )) {
    const child = pathOfEntry(entry);

    removeEmptyFolders(child);

    if (readdirSync(child).length === 0) rmSync(child, { recursive: true });
  }
};

/**
 * Rewrites the declarations of the given folders alone, from their files as they are now: a
 * component gets its declaration, any other folder loses its own, and a folder that no longer
 * exists loses everything declared below it.
 */
export const writeTypesIn = (options: Options, dirs: readonly string[]) => {
  for (const dir of dirs) {
    if (!isDirectory(dir))
      rmSync(path.join(options.types, path.relative(options.cwd, dir)), {
        force: true,
        recursive: true,
      });
    else if (isComponentFolder(options, dir))
      writeDeclaration(
        declarationPathOf(options, dir),
        declarationOf(options, dir),
      );
    else rmSync(declarationPathOf(options, dir), { force: true });
  }
};

/** Rewrites the session's declaration, or removes it when no slice is left. */
export const writeSessionDeclaration = (options: Options) => {
  const store = storeDeclarationOf(options);

  if (store) {
    writeDeclaration(locateStateDeclaration(options), store.state);
  } else {
    rmSync(locateStateDeclaration(options), { force: true });
  }

  writeDeclaration(
    augmentationFile(options.cwd),
    augmentFramework(options.cwd, options.root, Boolean(store)),
  );
};

export const collectDirectReturns = (
  node: ESTree.Statement | null | undefined,
  found: ESTree.ReturnStatement[],
) => {
  if (!node) return;

  switch (node.type) {
    case "BlockStatement":
      for (const item of node.body) collectDirectReturns(item, found);
      break;
    case "DoWhileStatement":
    case "ForInStatement":
    case "ForOfStatement":
    case "ForStatement":
    case "LabeledStatement":
    case "WhileStatement":
      collectDirectReturns(node.body, found);
      break;
    case "IfStatement":
      collectDirectReturns(node.consequent, found);
      collectDirectReturns(node.alternate, found);
      break;
    case "ReturnStatement":
      found.push(node);
      break;
    case "SwitchStatement":
      for (const entry of node.cases)
        for (const item of entry.consequent) collectDirectReturns(item, found);
      break;
    case "TryStatement":
      collectDirectReturns(node.block, found);

      if (node.handler) collectDirectReturns(node.handler.body, found);

      collectDirectReturns(node.finalizer, found);
      break;
    default:
      break;
  }
};

/**
 * Adds generated props to the consumer's own function and binds it to the folder's name, which React
 * Compiler needs in every build; in dev it also gets a display name for Fast Refresh.
 */
export function transformComponentIdentity(
  code: string,
  id: string,
  componentPathValue: string,
  layer = "render",
  identify = true,
  bindings?: LayerInputs,
  effects: readonly string[] = [],
  skin?: string,
) {
  const ast = parseAst(
    code,
    { lang: /[jt]sx$/.test(id) ? "tsx" : "ts", preserveParens: true },
    id,
  );

  const target = ast.body.find(isDefaultExport);

  if (!target) return null;

  const { declaration } = target;
  const edits = new MagicString(code);

  edits.prepend(printer.printFile(moduleAst(effects.map(importForEffects))));
  const used = new Set<string>();

  new Visitor({
    Identifier: collectIdentifier.bind(undefined, used),
    JSXIdentifier: collectJsxIdentifier.bind(undefined, used),
  }).visit(ast);

  const reserve = (name: string) => {
    let local = `${name}_`;

    for (let suffix = 2; used.has(local); suffix++) local = `${name}_${suffix}`;
    used.add(local);

    return local;
  };

  const fn = declaration;

  if (bindings) {
    const param = fn.params[0];
    const name = param?.type === "AssignmentPattern" ? param.left : param;

    if (
      name &&
      name.type !== "ArrayPattern" &&
      name.type !== "Identifier" &&
      name.type !== "ObjectPattern"
    )
      throw new Error(
        `${id}: the render must take its props as a parameter or destructure them.`,
      );
    const allocated = new Map<string, string>();

    const alias = (name: string) => {
      const known = allocated.get(name);

      if (known !== undefined) return known;
      const local = reserve(name);

      allocated.set(name, local);

      return local;
    };

    const selectedFailures = readSelectedNames(name, "failed");

    const shownFailures =
      bindings.names.includes("failed") && !selectedFailures.length
        ? ["*"]
        : selectedFailures;

    const plan = inlineLayerAst(bindings, alias, layer, shownFailures);

    const top = ast.body.find(hasNoDirective);

    edits.appendLeft(top?.start ?? 0, printer.printFile(moduleAst(plan.setup)));

    const pattern = name
      ? code.slice(name.start, name.typeAnnotation?.start ?? name.end)
      : "{}";

    const value = printer.printNode(
      ts.EmitHint.Expression,
      plan.value,
      moduleAst([]),
    );

    const telemetry = layer === "render" && bindings.telemetryDescribeFile;
    const telemetryInput = telemetry ? reserve("telemetryInput") : undefined;
    const scope = telemetry ? reserve("FrameworkTelemetryScope") : undefined;

    const describe = telemetry
      ? reserve("frameworkTelemetryDescribe")
      : undefined;

    const create = telemetry ? reserve("createTelemetryElement") : undefined;

    if (telemetry)
      edits.prepend(
        `import { TelemetryScope as ${scope} } from ${JSON.stringify(path.join(path.dirname(bindings.options.runtime), "telemetry-scope.tsx"))};\nimport { "framework:telemetry-describe" as ${describe} } from ${JSON.stringify(telemetry)};\nimport { createElement as ${create} } from "react";\n`,
      );
    const inject = `\n${printer.printFile(moduleAst(plan.body))}${telemetry ? `const ${telemetryInput} = ${value};\n` : ""}const ${pattern} = ${telemetry ? telemetryInput : value};\n`;

    const wrapPrefix = telemetry
      ? `${create}(${scope}, { describe: ${describe}, folder: ${JSON.stringify(componentPathValue)}, input: ${telemetryInput} }, `
      : "";

    const parameter = plan.props.text;

    if (param) edits.overwrite(param.start, param.end, parameter);
    else
      edits.appendLeft(
        code.indexOf("(", fn.typeParameters?.end ?? fn.start) + 1,
        parameter,
      );
    const body = fn.body;

    if (body.type === "BlockStatement") {
      const first = body.body.find(hasNoDirective2);

      edits.appendLeft(first?.start ?? body.end - 1, inject);

      if (telemetry) {
        const returns: ESTree.ReturnStatement[] = [];

        collectDirectReturns(body, returns);

        for (const statement of returns)
          if (statement.argument) {
            edits.appendLeft(statement.argument.start, `${wrapPrefix}(`);
            edits.appendLeft(statement.argument.end, "))");
          }
      }
    } else if (telemetry) {
      // The parser keeps parentheses, so the body's range covers them and `return` takes it whole.
      edits.appendLeft(body.start, `{${inject}return ${wrapPrefix}(`);
      edits.appendLeft(body.end, `));\n}`);
    } else {
      // The parser keeps parentheses, so the body's range covers them and `return` takes it whole.
      edits.appendLeft(body.start, `{${inject}return `);
      edits.appendLeft(body.end, `;\n}`);
    }

    renderForms(edits, code, body, plan.forms);
  }

  // React Compiler compiles a function it can tell is a component: one bound to a component's name,
  // or one passed to `memo` under that name. So the layer's function is bound to the folder's name in
  // every build, and the render's memo wraps that name.
  const identityLabel = skin
    ? `${layer}_skin_${skin.replaceAll(/[^\w$]/g, "_")}`
    : layer;

  const identity = reserve(
    `Framework_${componentPathValue.replaceAll(/[^\w$]/g, "_")}_${identityLabel}`,
  );

  const memo = layer === "render" ? reserve("memo") : undefined;

  if (memo) edits.prepend(`import { memo as ${memo} } from "react";\n`);

  const description = identify
    ? `\n${identity}.displayName = ${JSON.stringify(`${componentPathValue} (${skin ? `render/skins/${skin}` : layer})`)};`
    : "";

  edits.overwrite(target.start, declaration.start, `const ${identity} = `);
  edits.appendLeft(
    target.end,
    `${description}\nexport default ${memo ? `${memo}(${identity})` : identity};\n`,
  );

  return edits.hasChanged()
    ? {
        code: edits.toString(),
        map: edits.generateMap({ hires: true, source: id }),
      }
    : null;
}

/** The named exports of a handlers.ts that have runtime declarations: each exported name and the local binding behind it. */
export function handlerBindings(code: string, file: string) {
  const bindings = runtimeExports(code, file);

  for (const reserved of ["createHandlers", "given"])
    if (bindings.flat().includes(reserved))
      throw new Error(
        `${file}: ${reserved} is the framework's name in a handlers file; give the handler another name`,
      );

  return bindings;
}

export const isRestElement = (
  entry: ESTree.ObjectPattern["properties"][number],
) => entry.type === "RestElement";

export const isPatternProperty = (
  entry: ESTree.ObjectPattern["properties"][number],
): entry is Extract<
  ESTree.ObjectPattern["properties"][number],
  { type: "Property" }
> => entry.type === "Property";

export const hasPatternKey = (
  marker: string,
  entry: Extract<
    ESTree.ObjectPattern["properties"][number],
    { type: "Property" }
  >,
) =>
  (entry.key.type === "Identifier" && entry.key.name === marker) ||
  (entry.key.type === "Literal" && entry.key.value === marker);

export const hasWildcardPattern = (
  pattern: Parameters<typeof readSelectedNames>[0],
  marker: string,
): boolean => {
  if (pattern?.type === "AssignmentPattern")
    return hasWildcardPattern(pattern.left, marker);

  if (pattern?.type !== "ObjectPattern") return true;

  const member = pattern.properties
    .filter(isPatternProperty)
    .find(hasPatternKey.bind(undefined, marker));

  if (!member) return true;

  if (member.value.type !== "ObjectPattern") return true;

  return member.value.properties.some(isRestElement);
};

export const readTrackedHandlers = (
  file: null | string,
  reads: readonly string[],
  marker: "failed" | "pending",
): string[] => {
  if (!file || !reads.includes(marker)) return [];

  const source = readFileSync(file, "utf8");

  const ast = parseAst(
    source,
    { lang: /[jt]sx$/.test(file) ? "tsx" : "ts" },
    file,
  );

  const exported = ast.body.find(isDefaultExport);

  if (!exported) return ["*"];

  const pattern = exported.declaration.params[0];

  if (
    !pattern ||
    pattern.type === "RestElement" ||
    pattern.type === "TSParameterProperty"
  )
    return ["*"];

  if (hasWildcardPattern(pattern, marker)) return ["*"];

  const selected = readSelectedNames(pattern, marker);

  return selected.length ? selected : ["*"];
};

export const handlerTrackingOf = (
  features: ReturnType<typeof featuresOf>,
): HandlerTracking => ({
  failed: [
    ...readTrackedHandlers(
      features.render.file,
      features.render.reads,
      "failed",
    ),
    ...features.renderSkins.flatMap(readSkinHandlers.bind(undefined, "failed")),
    ...readTrackedHandlers(
      features.shortcuts.file,
      features.shortcuts.reads,
      "failed",
    ),
  ],
  pending: [
    ...readTrackedHandlers(
      features.render.file,
      features.render.reads,
      "pending",
    ),
    ...features.renderSkins.flatMap(
      readSkinHandlers.bind(undefined, "pending"),
    ),
    ...readTrackedHandlers(
      features.shortcuts.file,
      features.shortcuts.reads,
      "pending",
    ),
  ],
});

export const handlerMode = (
  charted: boolean,
  tracking: HandlerTracking | undefined,
  name: string,
): HandlerMode => {
  if (charted) return "guard";

  if (!tracking) return "full";

  if (tracking.failed.includes("*") || tracking.failed.includes(name))
    return "full";

  if (tracking.pending.includes("*") || tracking.pending.includes(name))
    return "pending";

  return "guard";
};

export const handlerModeOf = (
  charted: boolean,
  tracking: HandlerTracking | undefined,
  [name]: [string, string],
): HandlerMode => handlerMode(charted, tracking, name);

export const handlerRuntimeImport = (
  modes: ReadonlySet<HandlerMode>,
  handlersRuntime: string,
  guardRuntime: string,
) => {
  const specifiers: string[] = [];

  if (modes.has("guard")) specifiers.push("guard as guardFrameworkHandler");

  if (modes.has("full")) specifiers.push("useHandler as useFrameworkHandler");

  if (modes.has("pending"))
    specifiers.push("usePendingHandler as useFrameworkPendingHandler");

  const target = modes.has("full") ? handlersRuntime : guardRuntime;

  return `import { ${specifiers.join(", ")} } from ${JSON.stringify(target)};`;
};

/**
 * Gives a handlers file, where it is, the function its folder's render calls: each handler factory,
 * called with the current render's values.
 */
export function enhanceHandlers(
  code: string,
  file: string,
  source = code,
  folder?: string,
  tracking?: HandlerTracking,
) {
  const operations = operationsOf(source, file, "every");
  const names = operations?.names ?? [];

  const bindings = handlerBindings(code, file);
  const edits = new MagicString(code);

  if (!bindings.length)
    return { code, map: edits.generateMap({ hires: true, source: file }) };

  const directory =
    path.basename(path.dirname(file)) === "handlers"
      ? path.dirname(path.dirname(file))
      : path.dirname(file);

  const charted = Boolean(findLayer(directory, "state"));

  const handlersRuntime = path.resolve(
    import.meta.dirname,
    "../runtime/handlers.ts",
  );

  const guardRuntime = path.resolve(
    import.meta.dirname,
    "../runtime/handler-guard.ts",
  );

  const modes = new Set(
    bindings.map(handlerModeOf.bind(undefined, charted, tracking)),
  );

  edits.append(
    `\n${handlerRuntimeImport(modes, handlersRuntime, guardRuntime)}\n${names.map(importAsync.bind(undefined, operations?.file ?? "")).join("\n")}\nexport function useCreateHandlers(given, shownFailures = []) {\n${bindings.map(prepareHandler.bind(undefined, source, file, charted, folder, tracking)).join("\n")}\n  return { handlers: { ${bindings.map(handlerEntry).join(", ")} }, pending: { ${bindings.map(pendingEntry).join(", ")} }, failed: { ${bindings.map(failedEntry).join(", ")} } };\n}\nexport const createHandlers = useCreateHandlers;\n`,
  );

  return {
    code: edits.toString(),
    map: edits.generateMap({ hires: true, source: file }),
  };
}

/** Whether a file lies below the source root. */
export const isInsideRoot = (options: Options, file: string) =>
  file.startsWith(options.root + path.sep);

/** A folder and each of its parents, up to the source root. */
export const ancestorsOf = (options: Options, dir: string): readonly string[] =>
  isInsideRoot(options, dir)
    ? [dir, ...ancestorsOf(options, path.dirname(dir))]
    : [];

export const isServiceFile = (file: string, { index }: { index: string }) =>
  index === file;

/** The app's configuration file, whose `env` an earlier client receives (temporary). */
export function configurationFile(options: Options) {
  return (
    findLayer(path.join(options.root, "components", "root"), "config") ??
    findLayer(options.root, "environment")
  );
}

/** Root's folder, where the framework's providers go. */
export const rootOf = (options: Options) =>
  path.join(options.root, "components", "root");

export const isClientsMarker = (line: string) =>
  line.startsWith(CLIENTS_MARKER);

export const FRAMEWORK_OPTIMIZE_EXCLUDE = [
  "framework",
  "framework/flags",
  "framework/session",
  "framework/testing",
  "framework/testing/setup",
  "framework/ui",
  "@everything-dies/death-by-a-thousand-cuts",
  "@everything-dies/dbatc",
  "@everything-dies/dba1000c",
];

export const FRAMEWORK_SSR_NO_EXTERNAL: (string | RegExp)[] = [
  "framework",
  /^framework\//,
  /^@everything-dies\/(?:death-by-a-thousand-cuts|dbatc|dba1000c)(?:\/(?:flags|session|testing(?:\/setup)?|ui))?$/,
];

const escapeRegExp = (value: string) =>
  value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

export const createFrameworkAliases = (
  runtime: string = DEFAULT_RUNTIME,
): ViteAlias[] => {
  const resolvedRuntime = path.resolve(runtime);
  const runtimeDir = path.dirname(resolvedRuntime);
  const extension = path.extname(resolvedRuntime) || ".ts";

  return [
    { find: /^framework$/, replacement: resolvedRuntime },
    ...[...RUNTIME_SUBPATHS.entries()].map(([subpath, entry]) => ({
      find: new RegExp(`^framework/${escapeRegExp(subpath)}$`),
      replacement: path.join(runtimeDir, entry.replace(/\.[^.]+$/, extension)),
    })),
  ];
};

/** The app's own copies: the framework asks for them as peers. */
export const FRAMEWORK_OPTIMIZE_PEERS = [
  "react",
  "react-dom",
  "react-dom/client",
  "react/jsx-runtime",
];

/** The framework's own dependencies that its browser runtime or the plugin's generated code uses. */
export const FRAMEWORK_OPTIMIZE_DEPENDENCIES = [
  "@everything-dies/paso-inferior",
  "@formatjs/icu-messageformat-parser",
  "@hookform/resolvers/effect-ts",
  "@openfeature/react-sdk",
  "@openfeature/web-sdk",
  "@reduxjs/toolkit",
  "@tanstack/query-core",
  "@tanstack/react-hotkeys",
  "@tanstack/react-query",
  "@xstate/react",
  "effect",
  "effect/Formatter",
  "effect/Schema",
  "react-aria-components",
  "react-aria/FocusScope",
  "react-aria/PortalProvider",
  "react-error-boundary",
  "react-hook-form",
  "react-intl",
  "react-redux",
  "react-router",
  "react-router/dom",
  "redux-persist",
  "redux-persist/lib/storage/index.js",
  "rxjs",
  "xstate",
];

/**
 * Vite resolves each name of a nested include from the package before it, so an app needs no hoisted
 * copy of the dependency. The app may have the framework under a short alias: Vite passes over a
 * name that it does not find.
 */
export const nest = (name: string) =>
  `@everything-dies/dbatc > @everything-dies/dba1000c > @everything-dies/death-by-a-thousand-cuts > ${name}`;

/**
 * Vite discovers no dependency of an excluded package in `node_modules`. Without these includes, the
 * browser gets CommonJS files as they are (React, `redux-persist/lib/storage`, and
 * `use-sync-external-store` through React Redux and XState) and the page stops. The list names the ES
 * modules too: an app that imports React Router, for example, must share one copy with the runtime.
 */
export const preBundle = ({ optimizeDeps }: UserConfig) => ({
  // A host that turns discovery off, such as the transforms check, pre-bundles nothing: it would
  // write over the cache of a dev server running in the same folder.
  optimizeDeps: {
    exclude: FRAMEWORK_OPTIMIZE_EXCLUDE,
    ...(optimizeDeps?.noDiscovery
      ? {}
      : {
          include: [
            ...FRAMEWORK_OPTIMIZE_PEERS,
            ...FRAMEWORK_OPTIMIZE_DEPENDENCIES.map(nest),
          ],
        }),
  },
});

export const configureFramework = (
  options: Pick<Options, "cwd" | "root" | "runtime">,
  config: UserConfig,
  env?: ConfigEnv,
): UserConfig => {
  const alias = createFrameworkAliases(options.runtime);
  const configured: UserConfig = {
    ...preBundle(config),
    resolve: { alias },
    ssr: {
      noExternal: FRAMEWORK_SSR_NO_EXTERNAL,
    },
  };

  if (env?.command !== "build") return configured;

  const require = createRequire(
    path.resolve(options.cwd, config.root ?? ".", "package.json"),
  );
  const replacement = "@formatjs/icu-messageformat-parser/no-parser.js";
  try {
    require.resolve(replacement);
    alias.push({ find: /^@formatjs\/icu-messageformat-parser$/, replacement });
  } catch {
    // Older parser packages can lack the no-parser entry point.
  }

  return {
    ...configured,
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: createAssetGroups(options.root),
          },
        },
      },
    },
  };
};

/** The folder an edited file belongs to. */
export const locateEvent = (event: WatchEvent) => locate(event.file).dir;

export const namesClients = (options: Options, file: string) => {
  const owner = locate(file).dir;

  return (
    Boolean(findServiceRoot(options.root, file)) ||
    (isComponentFolder(options, owner) &&
      (findLayer(owner, "activity") === file ||
        findLayer(owner, "async") === file ||
        findLayer(owner, "failure") === file ||
        findLayer(owner, "handlers") === file ||
        findLayer(owner, "state") === file ||
        findLayer(owner, "telemetry") === file))
  );
};

/** The clients Root holds: the ones the services read, as the registry's analysis finds them. */
export const providedClients = (options: Options): ProvidedClient[] =>
  planRegistry(options.root).clients.filter(isUsedClient).map(provideClient);

export const isUsedClient = ({ used }: { used: boolean }) => used;

export const provideClient = (
  client: ReturnType<typeof listClients>[number],
): ProvidedClient => ({
  file: client.index,
  hook: isHook(readFileSync(client.index, "utf8"), client.index),
  name: Schema.decodeUnknownSync(Schema.String)(folders.clientName(client)),
});

/** Whether an authored module's enhancement depends on a folder plan, including inherited reads. */
export const isPlanLayer = (options: Options, id: string) => {
  const file = id.split("?", 1)[0] ?? id;
  const { dir: directory, layer } = locate(file);

  if (
    !CODE.test(file) ||
    !["error", "i18n", "placeholder", "render"].includes(layer) ||
    !isComponentFolder(options, directory)
  )
    return false;
  const features = featuresOf(options.root, directory);

  return [
    features.error.file,
    features.i18n.file,
    features.placeholder.file,
    features.render.file,
    ...features.renderSkins.map(readSkinFile),
  ].includes(file);
};

/** Whether an edit changes the wiring itself: a slice of the session, or the configuration file. */
export const isWiring = (options: Options, file: string) =>
  file.startsWith(path.join(options.root, "store", "slices") + path.sep) ||
  file === configurationFile(options);

/** Whether a failure is a file or folder that went away while it was read. */
export const isMissingFile = (error: Error) =>
  "code" in error && error.code === "ENOENT";

/**
 * Whether a loaded folder's files now read other sources than its compiled module follows. A
 * folder that loses a file while it is read counts as changed, so it is compiled and checked again.
 */
export const isReread = (
  options: Options,
  readsSeen: ReadonlyMap<string, string>,
  dir: string,
) =>
  readsSeen.has(dir) &&
  runSync(
    trySync(compareFeatures.bind(undefined, options, dir, readsSeen)).pipe(
      Effect.catchIf(isMissingFile, succeedReread),
    ),
  );

/** Whether an event names a folder rather than a file. */
export const isFolderEvent = (event: WatchEvent) =>
  event.kind === "addDir" || event.kind === "unlinkDir";

/** The folders an event can change: the folder it names or holds, and every folder above it. */
export const foldersOf = (options: Options, event: WatchEvent) =>
  ancestorsOf(
    options,
    isFolderEvent(event) ? event.file : path.dirname(event.file),
  );

/** Whether a file declares what a parent passes: a props or types layer, as a file or a folder. */
export const isDeclaringFile = (file: string) => {
  const name = path.basename(file).replace(CODE, "");

  return (
    DECLARING_LAYERS.has(name) ||
    (name === "index" &&
      DECLARING_LAYERS.has(path.basename(path.dirname(file))))
  );
};

/** Whether a file is, or holds, a slice of the session. */
export const isSessionFile = (options: Options, file: string) => {
  const slices = path.join(options.root, "store", "slices");

  return file === slices || file.startsWith(slices + path.sep);
};

/**
 * What a burst of file events asks for, read from the events alone. Adding or removing a file below
 * the root can change a folder's layers, whether a folder is a component, or the clients and
 * services; so can an edit to a session slice or the configuration. Each such change re-declares
 * and re-checks only the folders it can alter: the one it is in and those above it. What a parent
 * passes is declared from props.ts, so its edits rewrite those folders' declarations. What a
 * component's files read decides what it subscribes to, so an edit that changes it compiles the
 * folder's module again.
 */
export const planBurst = (
  options: Options,
  readsSeen: ReadonlyMap<string, string>,
  events: readonly WatchEvent[],
): BurstPlan => {
  const inside = events.filter(isVisibleEvent.bind(undefined, options));

  const moved = inside.filter(isMoved);

  const changed = inside.filter(isChanged);

  const rewired = changed.filter(changesWiring.bind(undefined, options));

  const edited = changed.filter(changesCode.bind(undefined, options));

  const reads = [...new Set(edited.map(locateEvent))].filter(
    isReread.bind(undefined, options, readsSeen),
  );

  const readFolders = new Set(reads);

  const reread = edited.filter(isReadEvent.bind(undefined, readFolders));

  const structural = [...moved, ...rewired, ...reread];

  return {
    declared: [
      ...new Set(
        edited.filter(declaresFile).flatMap(foldersOf.bind(undefined, options)),
      ),
    ],
    folders: [
      ...new Set(structural.flatMap(foldersOf.bind(undefined, options))),
    ].sort(),
    reads,
    session: structural.some(changesSession.bind(undefined, options)),
    structural: [...new Set(structural.map(readEventFile))],
  };
};

/** The authored modules whose enhancement depends on the folder's detected features. */
export const enhancedFilesOf = (options: Options, directory: string) => {
  if (!isComponentFolder(options, directory)) return [];
  const features = featuresOf(options.root, directory);

  return [
    features.render.file,
    ...features.renderSkins.map(readSkinFile),
    features.placeholder.file,
    features.error.file,
    features.i18n.file,
  ].filter(isFile);
};

export const isFile = (file: null | string): file is string => file !== null;

/** A changed layer invalidates its folder's layers and the ancestor route layouts. */
export const staleRendersOf = (options: Options, file: string) => [
  ...new Set([
    ...enhancedFilesOf(
      options,
      ancestorsOf(options, locate(file).dir).find(
        isComponentFolder.bind(undefined, options),
      ) ?? locate(file).dir,
    ),
    ...(path.basename(file).replace(CODE, "") === "index"
      ? enhancedFilesOf(options, path.dirname(path.dirname(file)))
      : []),
    ...ancestorsOf(options, path.dirname(file))
      .filter(isRoutesFolder)
      .flatMap(readLayoutFiles.bind(undefined, options)),
  ]),
];

export const isRoutesFolder = (directory: string) =>
  path.basename(directory) === "routes";

export const readLayoutFiles = (options: Options, directory: string) =>
  enhancedFilesOf(options, path.dirname(directory));

/** Drops the modules of folders whose reads changed, so they compile again with what they read now. */
export const forgetReads = (server: WatchedServer, dirs: readonly string[]) => {
  for (const environment of Object.values(server.environments))
    for (const dir of dirs) {
      const files = [
        findLayer(dir, "render"),
        ...listRenderSkins(dir).map(readSkinFile),
      ].filter(isFile);

      for (const file of files) {
        const generated = environment.moduleGraph.getModuleById(file);

        if (generated) environment.moduleGraph.invalidateModule(generated);
      }
    }
};

/** Re-declares one folder and reports what the conventions find wrong in its own files. */
export const recheck = (
  server: WatchedServer,
  options: Options,
  dir: string,
) => {
  writeTypesIn(options, [dir]);

  for (const problem of problemsIn(options.root, [dir]))
    server.config.logger.warn(`[framework] ${problem.file} ${problem.message}`);
};

/** Reports a folder skipped because a file went away while it was read; the deletion's own event brings it back. */
export const reportSkipped = (server: WatchedServer, dir: string) =>
  Effect.sync(logSkipped.bind(undefined, server, dir));

/** Runs a task for each folder on its own, so one folder that loses a file midway does not stop the others. */
export const eachFolder = (
  server: WatchedServer,
  dirs: readonly string[],
  task: (dir: string) => void,
) =>
  Effect.forEach(dirs, processFolder.bind(undefined, task, server), {
    discard: true,
  });

/** A route read that appears or disappears changes the inherited read of its readless descendants. */
export const inheritsChangedRead = (
  options: Options,
  files: readonly string[],
  id: string,
) => {
  const { dir } = locate(id.split("?", 1)[0] ?? id);

  return (
    files.some(changesRouteRead.bind(undefined, dir)) &&
    isPlanLayer(options, id)
  );
};

export const changesRouteRead = (directory: string, file: string) => {
  const nested =
    path.basename(file).replace(CODE, "") === "index" &&
    path.basename(path.dirname(file)) === "async";

  const { dir, layer } = nested
    ? { dir: path.dirname(path.dirname(file)), layer: "async" }
    : locate(file);

  return (
    layer === "async" &&
    path.basename(path.dirname(dir)) === "routes" &&
    directory.startsWith(dir + path.sep)
  );
};

/** Vite soft-invalidates static importers, but generated child contracts need their transforms again. */
export const invalidate = (
  graph: WatchedServer["environments"][string]["moduleGraph"],
  module: EnvironmentModuleNode,
  seen = new Set<EnvironmentModuleNode>(),
) => {
  if (seen.has(module)) return;
  seen.add(module);
  graph.invalidateModule(module);

  for (const importer of module.importers) invalidate(graph, importer, seen);
};

/** Drops affected layers and their Vite importers before the page requests their new contracts. */
export const reload = (
  server: WatchedServer,
  options: Options,
  files: readonly string[],
) => {
  const renders = [
    ...new Set(files.flatMap(staleRendersOf.bind(undefined, options))),
  ];

  for (const environment of Object.values(server.environments)) {
    const graph = environment.moduleGraph;
    const seen = new Set<EnvironmentModuleNode>();

    for (const render of [...files, ...renders])
      for (const stale of graph.getModulesByFile(render) ?? [])
        invalidate(graph, stale, seen);

    for (const [id, generated] of graph.idToModuleMap)
      if (inheritsChangedRead(options, files, id))
        invalidate(graph, generated, seen);
  }

  if (files.some(isOutsideSession.bind(undefined, options)))
    for (const environment of Object.values(server.environments))
      environment.hot.send({ type: "full-reload" });
};

export const isOutsideSession = (options: Options, file: string) =>
  !isSessionFile(options, file);

/** Applies one burst's plan: the work grows with what changed, not with the project. */
export const applyBurst = (
  server: WatchedServer,
  options: Options,
  plan: BurstPlan,
) =>
  trySync(forgetReads.bind(undefined, server, plan.reads)).pipe(
    Effect.andThen(
      plan.structural.length > 0
        ? eachFolder(
            server,
            plan.folders,
            recheck.bind(undefined, server, options),
          ).pipe(
            Effect.andThen(
              plan.session
                ? trySync(writeSessionDeclaration.bind(undefined, options))
                : Effect.void,
            ),
            Effect.andThen(
              trySync(reload.bind(undefined, server, options, plan.structural)),
            ),
          )
        : eachFolder(
            server,
            plan.declared,
            writeFolderTypes.bind(undefined, options),
          ),
    ),
  );

/** Reports a burst that failed for another reason than a file going away; the next burst starts afresh. */
export const reportFailure = (server: WatchedServer) =>
  handleFailure.bind(undefined, server);

/** Handles one burst. A failure is reported, and the watcher goes on. */
export const refreshBurst = (
  server: WatchedServer,
  options: Options,
  readsSeen: ReadonlyMap<string, string>,
) => processEvents.bind(undefined, options, readsSeen, server);

/** Subscribes to every followed kind of file event, offering each to the queue as a value. */
export const listen = (
  watcher: WatchedServer["watcher"],
  events: Queue.Queue<WatchEvent>,
) => WATCH_KINDS.map(listenKind.bind(undefined, events, watcher));

/** Removes the listeners `listen` added. */
export const unlisten = (
  watcher: WatchedServer["watcher"],
  listeners: ReturnType<typeof listen>,
) => {
  for (const { kind, listener } of listeners) watcher.off(kind, listener);
};

/**
 * Follows the source root. The listeners are added at once, so no event is missed while the
 * stream starts; events are grouped into bursts, and each burst is handled once, however many
 * events it holds. The listeners go when the stream is interrupted.
 */
export const watch = (
  server: WatchedServer,
  options: Options,
  readsSeen: ReadonlyMap<string, string>,
) => {
  const events = Effect.runSync(Queue.unbounded<WatchEvent>());
  const listeners = listen(server.watcher, events);

  return Stream.fromQueue(events).pipe(
    Stream.groupedWithin(Number.POSITIVE_INFINITY, BURST_WINDOW),
    Stream.runForEach(refreshBurst(server, options, readsSeen)),
    Effect.ensuring(
      Effect.sync(unlisten.bind(undefined, server.watcher, listeners)).pipe(
        Effect.andThen(Queue.shutdown(events)),
      ),
    ),
  );
};

/**
 * A fallback binds the class and language names its parameter reads.
 */
export const fallbackBindings = (
  folder: Pick<
    LayerInputs,
    "className" | "dir" | "i18n" | "options" | "translations"
  >,
  reads: readonly string[],
  isBuild: boolean,
  names: readonly string[],
): LayerInputs | undefined =>
  reads.length ||
  names.includes("forms") ||
  names.includes("acl") ||
  names.includes("*") ||
  names.includes("className")
    ? {
        ...folder,
        compileMessages: isBuild,
        i18n: reads.includes("i18n") ? folder.i18n : null,
        names,
        sources: reads,
      }
    : undefined;

export const RUNTIME_SUBPATHS = new Map<string, string>([
  ["ui", "ui.ts"],
  ["session", "session.ts"],
  ["flags", "snapshot-flags.ts"],
  ["testing", "testing.ts"],
  ["testing/setup", "testing-setup.ts"],
]);

/** Resolves `framework/<subpath>` even when a Vite host aliases only `framework` as a prefix. */
export const resolveRuntimeSubpath = (runtime: string, source: string) => {
  if (source === "framework") return runtime;

  const prefix = source.startsWith("framework/")
    ? "framework/"
    : source.startsWith(`${runtime}/`)
      ? `${runtime}/`
      : undefined;

  if (!prefix) return null;
  const entry = RUNTIME_SUBPATHS.get(source.slice(prefix.length));
  if (!entry) return null;

  const extension = path.extname(runtime);
  const target = extension ? entry.replace(/\.[^.]+$/, extension) : entry;

  return path.join(path.dirname(runtime), target);
};

export function createFrameworkPlugin(
  userOptions: UserOptions,
  { skipChecks = false, staticScan = false }: FrameworkPluginMode = {},
) {
  const options = resolveOptions(userOptions);
  const tiatEnabled = Boolean(userOptions.tiat || process.env.TIAT_BRIDGE === "1");
  const tiatOptions = typeof userOptions.tiat === "object" ? userOptions.tiat : {};
  const tiatBuildId = tiatOptions.buildId || (tiatEnabled ? randomUUID() : "");
  const markers = new Map<string, TiatMarkers>();
  const routePatterns = () => {
    const routes = scanRoutes(options.root);
    const pattern = (folder: string): string => {
      const route = routes.find(entry => entry.folder === folder);
      if (!route) return "";
      const parent = pattern(route.owner);
      return route.name === "index" ? parent || "/" : `${parent}/${route.name}`;
    };
    return Object.fromEntries(routes.map(route => [route.folder, pattern(route.folder)]));
  };
  const tiatDeclarations = () => {
    const folders = listComponentFolders(options.root);
    const services = listServices(options.root);
    return {
      folders: [...folders.map(dir => componentPath(options.root, dir)), ...services.map(service => `services/${servicePathOf(service)}`)],
      sources: [
        ...folders.flatMap(dir => {
          const file = findLayer(dir, "handlers");
          return file ? runtimeExports(readFileSync(file, "utf8"), file).map(([name]) => `handlers.${name}`) : [];
        }),
        ...services.flatMap(service => runtimeExports(readFileSync(service.index, "utf8"), service.index).map(([name]) => `services/${servicePathOf(service)}.${name}`)),
      ],
    };
  };
  const isInside = (file: string) => file.startsWith(options.root + path.sep);

  const target = resolveTarget.bind(undefined, options);

  let isBuild = false;
  let cachedServices: ReturnType<typeof listServices> | undefined;

  const servicesOf = () =>
    isBuild || staticScan
      ? (cachedServices ??= listServices(options.root))
      : listServices(options.root);

  /** The sources each component folder's files read, as last written into its module. */
  const readsSeen = new Map<string, string>();
  /** Each running dev server's file-event stream, interrupted when that server closes. */
  const watching = new Set<Fiber.Fiber<void>>();

  return {
    buildStart() {
      cachedServices = undefined;
      markers.clear();

      if (skipChecks) return;

      for (const { index } of servicesOf()) {
        const source = ts.createSourceFile(
          index,
          readFileSync(index, "utf8"),
          ts.ScriptTarget.Latest,
          true,
        );

        const issue = diagnostics
          .collect(source, options.root)
          .find(isServiceIssue);

        if (issue) this.error(diagnostics.toVite(issue));
      }

      writeTypes(options);
      const unlisted = checkNames(options.root);

      // A language or skin outside the app's one list stops the build.
      if (unlisted.length) this.error(unlisted.map(describeProblem).join("\n"));

      for (const problem of problems(options.root))
        this.warn(describeProblem(problem));
    },
    closeServer: closeServers.bind(undefined, watching),

    config(this: void, config: UserConfig, env?: ConfigEnv): UserConfig {
      const declared = tiatEnabled ? tiatDeclarations() : { folders: [], sources: [] };
      return { ...configureFramework(options, config, env), define: {
        __DBATC_TIAT_BRIDGE__: JSON.stringify(tiatEnabled),
        __DBATC_TIAT_BUILD_ID__: JSON.stringify(tiatBuildId),
        __DBATC_TIAT_ROUTES__: JSON.stringify(tiatEnabled ? routePatterns() : {}),
        __DBATC_TIAT_FOLDERS__: JSON.stringify(declared.folders),
        __DBATC_TIAT_SOURCES__: JSON.stringify(declared.sources),
      } };
    },
    transformIndexHtml(this: void) {
      return tiatEnabled ? [{ tag: "meta", attrs: { name: "recorder-build", content: tiatBuildId }, injectTo: "head" as const }] : [];
    },
    generateBundle() {
      if (!tiatEnabled) return;
      let app = tiatOptions.app;
      if (!app) {
        try {
          const name: unknown = JSON.parse(readFileSync(path.join(options.cwd, "package.json"), "utf8")).name;
          if (typeof name === "string") app = name;
        } catch { /* A missing or invalid package name uses the default. */ }
      }
      const manifest = buildTiatManifest(tiatBuildId, app, routePatterns(), markers.values());
      this.emitFile({ type: "asset", fileName: tiatOptions.manifestFile ?? "recorder-manifest.json", source: JSON.stringify(manifest, null, 2) });
    },
    configResolved(
      this: void,
      config: Pick<ResolvedConfig, "command"> & {
        build?: Pick<ResolvedConfig["build"], "watch">;
      },
    ) {
      isBuild = config.command === "build";
    },

    configureServer: configureWatch.bind(
      undefined,
      options,
      watching,
      readsSeen,
    ),

    configureVitest(
      context: Pick<VitestPluginContext, "defineCacheKeyGenerator">,
    ) {
      context.defineCacheKeyGenerator(cacheKeyOf.bind(undefined, options));
    },

    enforce: "pre",

    // Edits can change the bindings or stylesheet scope compiled into the folder's module.
    hotUpdate(this: HotContext, { file }: { file: string }) {
      if (!isInside(file) || !CODE.test(file)) return;

      const owner = locate(file).dir;

      const affected =
        findLayer(owner, "async") === file
          ? ["state", "handlers"].flatMap(
              findModules.bind(undefined, this.environment.moduleGraph, owner),
            )
          : [];

      for (const module of affected)
        this.environment.moduleGraph.invalidateModule(module);

      // A service that starts or stops reading a client changes what Root holds: Root is built again.
      if (namesClients(options, file)) {
        const root = this.environment.moduleGraph.getModuleById(
          findLayer(rootOf(options), "render") ?? "",
        );

        const built = root?.transformResult?.code
          .split("\n")
          .find(isClientsMarker)
          ?.slice(CLIENTS_MARKER.length);

        if (
          root &&
          built !== undefined &&
          built !== signatureOf(providedClients(options))
        ) {
          this.environment.moduleGraph.invalidateModule(root);
          this.environment.hot.send({ type: "full-reload" });

          return affected;
        }
      }

      // A service: the reads that name it keep the answers its old code gave, and a flow's machine
      // keeps its old operations, so the page loads again.
      if (findServiceRoot(options.root, file)) {
        this.environment.hot.send({ type: "full-reload" });

        return [];
      }

      const { dir, skin } = locate(file);

      if (!isComponentFolder(options, dir)) return;

      // An edit that changes what the folder declares or reads is the burst's: it declares the folder
      // again, drops the renders compiled for the old features and reloads the page. Nothing here asks
      // the page to load the folder's module first, or the burst would find it already recorded with
      // the new features and leave the renders stale.
      if (isReread(options, readsSeen, dir)) return affected;

      const generated = this.environment.moduleGraph.getModuleById(
        findLayer(dir, "render") ?? "",
      );

      if (!skin && generated)
        this.environment.moduleGraph.invalidateModule(generated);

      if (!skin)
        for (const entry of listRenderSkins(dir)) {
          const skinModule = entry.file
            ? this.environment.moduleGraph.getModuleById(entry.file)
            : undefined;

          if (skinModule)
            this.environment.moduleGraph.invalidateModule(skinModule);
        }

      if (
        findLayer(dir, "render") === file ||
        findLayer(dir, "shortcuts") === file ||
        Boolean(skin)
      ) {
        const handlers = this.environment.moduleGraph.getModuleById(
          findLayer(dir, "handlers") ?? "",
        );

        if (handlers) this.environment.moduleGraph.invalidateModule(handlers);
      }

      // A read's file or a flow's: the answer the query cache keeps was read with the code the edit
      // replaces, the folder's `read` part and its render still hold that code, and a flow's machine is
      // built once per mount, so the page loads again rather than keep them stale.
      if (
        findLayer(dir, "async") === file ||
        findLayer(dir, "state") === file
      ) {
        this.environment.hot.send({ type: "full-reload" });

        return affected;
      }
    },

    load(this: Pick<Rolldown.PluginContext, "addWatchFile">, id: string) {
      const [file = id, query] = id.split("?");

      // Vite's filesystem loader rejects colons in source paths on some platforms.
      if (
        !query &&
        isInside(file) &&
        /\/routes\/:([A-Za-z_]\w*)\//.test(posix(file)) &&
        CODE.test(file) &&
        existsSync(file)
      ) {
        this.addWatchFile(file);

        return readFileSync(file, "utf8");
      }

      return null;
    },

    name: "framework",

    async resolveId(
      this: Pick<Rolldown.PluginContext, "resolve">,
      source: string,
      importer?: string,
    ) {
      const subpath = resolveRuntimeSubpath(options.runtime, source);

      if (subpath) return subpath;

      if (!importer || importer.startsWith("\0")) return null;
      const file = importer.split("?", 1)[0] ?? importer;

      // Inside the root, \`@/…\` and relative imports; outside it (an app's own shell), relative
      // imports, so a page can import a component folder.
      if (
        !isInside(file) &&
        (source.startsWith("@/") ||
          file.includes(`${path.sep}node_modules${path.sep}`))
      )
        return null;
      const resolved = target(source, file);

      if (!resolved) return null;

      if (isComponentFolder(options, resolved))
        return findLayer(resolved, "render");

      if (source.startsWith("@/"))
        return this.resolve(resolved, importer, { skipSelf: true });

      return null;
    },

    transform(
      this: Classification &
        Pick<Rolldown.TransformPluginContext, "error"> &
        TransformContext,
      code: string,
      id: string,
    ) {
      const [file = id, query] = id.split("?");

      if (!isInside(file)) return null;

      if (isBuild && query === ICU_QUERY)
        return runSync(
          trySync(compileCatalog.bind(undefined, options.root, file, code)),
        );

      if (!CODE.test(file)) return null;
      const relative = posix(path.relative(options.root, file));

      // A folder's handlers and i18n files gain, where they are, what the folder reads of them.
      const layerOwner = locate(file).dir;

      // A service file gains, where it is, its hook.
      if (!query && findServiceRoot(options.root, file)) {
        const services = servicesOf();
        const service = services.find(isServiceFile.bind(undefined, file));

        const source = ts.createSourceFile(
          file,
          code,
          ts.ScriptTarget.Latest,
          true,
        );

        const issue = diagnostics.collect(source, options.root)[0];

        if (issue) this.error(diagnostics.toVite(issue));

        if (service)
          return enhanceService({
            code,
            file,
            root: options.root,
            runtime: options.runtime,
            service,
            services,
          });
      }

      const features = isComponentFolder(options, layerOwner)
        ? featuresOf(options.root, layerOwner)
        : undefined;

      if (features) {
        if (!query && features.acl.file === file)
          return enhanceAcl(
            code,
            file,
            options.runtime,
            servicesOf(),
            options.root,
          );

        if (!query && features.activity.file === file)
          return enhanceActivity(
            code,
            file,
            componentPath(options.root, layerOwner),
            options.runtime,
            servicesOf(),
          );

        if (!query && features.telemetry.file === file)
          return enhanceTelemetry(
            code,
            file,
            componentPath(options.root, layerOwner),
            options.runtime,
            servicesOf(),
          );

        if (!query && features.failure.file === file)
          return enhanceFailure(
            code,
            file,
            componentPath(options.root, layerOwner),
            options.runtime,
            servicesOf(),
          );

        if (features.handlers.file === file) {
          if (features.async.file) this.addWatchFile(features.async.file);

          if (features.render.file) this.addWatchFile(features.render.file);

          for (const skin of features.renderSkins)
            if (skin.file) this.addWatchFile(skin.file);

          if (features.shortcuts.file)
            this.addWatchFile(features.shortcuts.file);

          return enhanceHandlers(
            code,
            file,
            readFileSync(file, "utf8"),
            componentPath(options.root, layerOwner),
            handlerTrackingOf(features),
          );
        }

        if (!query && features.async.file === file) {
          const services = servicesOf();

          if (features.async.callable) {
            for (const selection of selectMocks(code, file, services))
              this.addWatchFile(selection.file);
            const mocks = findLayer(layerOwner, "mocks");

            if (mocks) this.addWatchFile(mocks);
          }

          const operations = enhanceOperations(
            code,
            file,
            services,
            options.runtime,
            options.root,
          );

          const read = features.async.callable
            ? prepareRead({
                classification: viewInterim(this, options.runtime),
                className: componentPath(options.root, layerOwner),
                code: operations.code,
                file,
                root: options.root,
                runtime: options.runtime,
                services,
              })
            : operations;

          return features.async.callable &&
            path.basename(path.dirname(layerOwner)) !== "routes"
            ? provideRead(read.code, file)
            : read;
        }

        if (!query && features.state.file === file && features.state.callable) {
          if (features.async.file) this.addWatchFile(features.async.file);

          return enhanceStatechart({
            className: componentPath(options.root, layerOwner),
            code,
            file,
            root: options.root,
            runtime: options.runtime,
            services: servicesOf(),
          });
        }

        if (!query && features.i18n.file === file && features.i18n.declared) {
          const translations = features.translations;

          for (const translation of translations)
            this.addWatchFile(translation.file);

          return enhanceI18n({
            className: componentPath(options.root, layerOwner),
            code,
            compile: isBuild,
            file,
            root: options.root,
            runtime: options.runtime,
            translations,
          });
        }
      }

      // Attach dev-only identities to anonymous component layers before React's refresh transform.
      const { dir, layer, skin } = locate(file);

      if (TRANSFORMED_LAYERS.has(layer) && isComponentFolder(options, dir)) {
        if (tiatEnabled && !query && layer === "render" && !skin && path.basename(file) === "render.tsx" && features) {
          const handlerFile = features.handlers.file;
          const stamped = stampTiatMarkers(code, {
            folder: componentPath(options.root, dir),
            handlers: handlerFile ? runtimeExports(readFileSync(handlerFile, "utf8"), handlerFile).map(([name]) => name) : [],
            forms: features.forms.map(form => form.name),
          });
          markers.set(file, stamped);
          code = stamped.code;
        }
        const program = Effect.gen(
          transformLayer.bind(
            undefined,
            options,
            dir,
            features,
            layer,
            isBuild,
            code,
            file,
            skin,
          ),
        );

        const transformed = runSync(program);

        if (skin) {
          if (transformed && features) {
            const watch = [
              features.props.file,
              features.async.file,
              features.handlers.file,
              features.state.file,
              features.acl.file,
              features.shortcuts.file,
              features.i18n.file,
              features.telemetry.file,
              ...features.forms.flatMap(formWatchFiles),
            ];

            for (const dependency of watch)
              if (dependency && dependency !== file)
                this.addWatchFile(dependency);
          }

          return transformed;
        }

        if (
          !transformed ||
          (layer !== "render" &&
            !(
              layer === "error" &&
              features?.route.split &&
              features.error.callable
            ))
        )
          return transformed;

        const classification = viewInterim(this, options.runtime);

        const module = runSync(
          componentModuleEffect(options, dir, layer, classification, isBuild),
        );

        // The sibling layers the module reads are its dependencies in dev and tests too, so the
        // watcher hears about a change to one. The module itself and its folder are not.
        for (const dependency of module.dependencies)
          if (dependency !== dir && dependency !== file)
            this.addWatchFile(dependency);

        readsSeen.set(dir, module.featuresSignature);

        const generated =
          dir === rootOf(options)
            ? provideRoot(
                options.runtime,
                module.code,
                providedClients(options),
                configurationFile(options),
                options.root,
                readEnvironment.call(this, options.cwd),
                options.types,
                classification,
              )
            : layer === "render"
              ? carry(options.root, dir, module.code)
              : module.code;

        return {
          code: enhanceComponent(transformed.code, file, generated),
          map: transformed.map,
        };
      }

      // In a component's style layer, an imported component becomes its selector.
      // Read with the same parser as the renders: one way of reading source.
      if (
        !/(^|\/)style\//.test(relative) &&
        !(
          path.basename(file).replace(CODE, "") === "style" &&
          isComponentFolder(options, dir)
        )
      )
        return null;
      const edits = new MagicString(code);
      const parsed = parseAst(code, { lang: "ts" }, id);

      for (const node of parsed.body) {
        if (node.type !== "ImportDeclaration") continue;
        const resolved = target(String(node.source.value), file);

        if (!resolved || !isComponentFolder(options, resolved)) continue;

        const named = node.specifiers.filter(isNamedSpecifier);

        const specifier = node.specifiers[0];

        if (named.length || !specifier) {
          this.error(
            `${relative}: a style imports a component only by its default name, as in \`import Navigation from '${node.source.value}'\`; a component has nothing else to import.`,
          );
        }

        const name = specifier.local.name;
        edits.overwrite(
          node.start,
          node.end,
          `const ${name} = ${JSON.stringify(selector(componentPath(options.root, resolved)))};`,
        );
      }

      if (isBuild) minifyCssTemplates(edits, parsed, file);

      const owner = isBuild ? undefined : styleOwnerOf(options, file);

      if (owner && owner.layer === "style")
        edits.append(
          "\n" +
            printer.printFile(
              moduleAst([
                importStatement(
                  path.join(path.dirname(options.runtime), "style.ts"),
                  {
                    named: [["install", "installRules"]],
                  },
                ),
                ...hotStyleAst(componentPath(options.root, owner.dir)),
              ]),
            ),
        );

      return edits.hasChanged()
        ? {
            code: edits.toString(),
            map: edits.generateMap({ hires: true, source: id }),
          }
        : null;
    },
  } satisfies Plugin;
}

export default function framework(userOptions: UserOptions) {
  return createFrameworkPlugin(userOptions);
}

export {
  boundaryAst,
  classNameAst,
  compileCatalog,
  componentModuleAst,
  componentModuleEffect,
  folderInputsEffect,
  inlineLayerAst,
  readStyleScope,
};

export const formatHandlerBinding = (
  mode: HandlerMode,
  name: string,
  local: string,
  inline: string,
  folderLit: string,
) => {
  if (mode === "full")
    return [
      `  const [handler_${name}, pending_${name}, failed_${name}] = useFrameworkHandler(${local}(injected_${name}), false, ${inline}, ${folderLit}, ${JSON.stringify(name)});`,
    ];

  if (mode === "pending")
    return [
      `  const [handler_${name}, pending_${name}] = useFrameworkPendingHandler(${local}(injected_${name}), ${folderLit}, ${JSON.stringify(name)});`,
      `  const failed_${name} = null;`,
    ];

  return [
    `  const handler_${name} = guardFrameworkHandler.bind(undefined, ${folderLit}, ${inline}, ${JSON.stringify(`handlers.${name}`)}, ${local}(injected_${name}));`,
    `  const pending_${name} = false;`,
    `  const failed_${name} = null;`,
  ];
};

export const prepareHandler = (
  code: string,
  file: string,
  charted: boolean,
  folder: string | undefined,
  tracking: HandlerTracking | undefined,
  [name, local]: [string, string],
) => {
  const operations = operationsOf(code, file, { name })?.names ?? [];
  const inline = `inline_${name}`;
  const folderLit = folder ? JSON.stringify(folder) : "undefined";
  const folderArg = folder ? `, ${folderLit}` : "";
  const mode = handlerMode(charted, tracking, name);
  const binding = formatHandlerBinding(mode, name, local, inline, folderLit);

  return [
    `  const ${inline} = shownFailures.includes("*") || shownFailures.includes(${JSON.stringify(name)});`,
    ...operations.map(
      prepareHandlerOperation.bind(undefined, name, inline, folderArg),
    ),
    `  const injected_${name} = { ...given${operations.length ? `, async: { ${operations.map(handlerOperationEntry.bind(undefined, name)).join(", ")} }` : ""} };`,
    ...binding,
  ].join("\n");
};

export const prepareHandlerOperation = (
  handler: string,
  inline: string,
  folderArg: string,
  name: string,
) =>
  `  const frameworkAsync_${handler}_${name} = useAsync_${name}(${inline}${folderArg});`;

export const handlerOperationEntry = (handler: string, name: string) =>
  `${JSON.stringify(name)}: frameworkAsync_${handler}_${name}`;

export const failedEntry = ([name]: [string, string]) =>
  `${JSON.stringify(name)}: failed_${name}`;

export const handlerEntry = ([name]: [string, string]) =>
  `${JSON.stringify(name)}: handler_${name}`;

export const pendingEntry = ([name]: [string, string]) =>
  `${JSON.stringify(name)}: pending_${name}`;

export const isServiceIssue = (
  issue: ReturnType<typeof diagnostics.collect>[number],
) =>
  issue.rule === "framework/service-conflict" ||
  issue.rule === "framework/service-scope";

export function assignLoaded(loaded: ts.Expression, name: string) {
  return assignment(name, property(loaded, name));
}

export function listTranslationNames(
  _translation: { file: string; locale: string },
  index: number,
) {
  return [`load${index}`, `refreshTranslation${index}`];
}

export function isDefaultStatement(
  statement: ESTree.Directive | ESTree.Statement,
) {
  return statement.type === "ExportDefaultDeclaration";
}

export function refreshTranslation(
  updated: ts.ElementAccessExpression,
  reload: ts.ExpressionStatement,
  { file: translation, locale }: { file: string; locale: string },
  index: number,
) {
  return [
    functionOf(
      `refreshTranslation${index}`,
      ["modules"],
      [
        setSpecAst(
          "translations",
          call(
            property(member("Promise", "resolve"), "bind"),
            identifier("Promise"),
            updated,
          ),
          locale,
        ),
        reload,
      ],
      true,
    ),
    acceptAst(translation, `refreshTranslation${index}`),
  ];
}

export function isMessage(message: unknown): message is string {
  return typeof message === "string";
}

export function describeConflict(
  file: string,
  { line, message }: { line: number; message: string },
) {
  return `${file}:${line} ${message}`;
}

export const PLAIN_ICU_SYNTAX = /[{'<#]/;

/** Keeps plain literal ICU messages as compact strings; preserves AST arrays whenever ICU syntax is present. */
export function compactMessage(
  message: string,
): ReturnType<typeof parseMessage> | string {
  const parsed = parseMessage(message);

  if (parsed.length === 0) return "";

  const [single] = parsed;

  if (
    parsed.length === 1 &&
    single?.type === 0 &&
    !PLAIN_ICU_SYNTAX.test(single.value)
  )
    return single.value;

  return parsed;
}

export function parseEntry([key, message]: [string, string]): [
  string,
  ReturnType<typeof compactMessage>,
] {
  return [key, compactMessage(message)];
}

export function declaresScope({ id }: ESTree.VariableDeclarator) {
  return id.type === "Identifier" && id.name === "scope";
}

export function describeAlias(alias: Alias, name: string): [string, string] {
  return [name, alias(name)];
}

export function assignLocal(
  local: (name: string) => ts.Identifier,
  name: string,
) {
  return assignment(name, local(name));
}

export function bindError(name: string) {
  return factory.createBindingElement(
    undefined,
    undefined,
    identifier(name),
    undefined,
  );
}

export function* readFolderInputs(
  detected: ReturnType<typeof featuresOf> | undefined,
  options: Options,
  directory: string,
) {
  const layers = yield* trySync(
    inspectFolderInputs.bind(undefined, detected, options, directory),
  );

  const className = componentPath(options.root, directory);

  return {
    ...layers,
    className,
    dir: directory,
    names: [
      ...layers.features.render.reads,
      ...layers.features.renderSkins.flatMap(readSkinReads),
      ...layers.features.telemetry.reads,
      ...(layers.features.shortcuts.callable
        ? layers.features.shortcuts.reads
        : []),
      ...(layers.features.props.callable ? layers.features.props.reads : []),
      ...(layers.features.handlers.callable
        ? layers.features.handlers.reads
        : []),
      ...(layers.features.state.callable ? layers.features.state.reads : []),
    ],
    options,
    // A render that names nothing gets the language only where its folder's i18n file provides it.
    sources:
      layers.features.render.reads.includes("*") ||
      layers.features.renderSkins.some(readsEverySource)
        ? folders.SOURCES.filter(
            folders.isProvided.bind(undefined, layers.features),
          )
        : layers.reads.all,
    telemetryDescribeFile: layers.features.telemetry.hasDescribe
      ? layers.features.telemetry.file
      : null,
  };
}

export function inspectFolderInputs(
  detected: ReturnType<typeof featuresOf> | undefined,
  options: Options,
  directory: string,
) {
  const features = detected ?? featuresOf(options.root, directory);
  validateRender(features.render);
  const reads = readsOf(options.root, directory, true, features);

  return {
    aclFile: features.acl.callable ? features.acl.file : null,
    asyncFile: features.async.file,
    emptyHandlers: Boolean(
      features.handlers.file &&
      !features.handlers.callable &&
      (features.render.reads.includes("handlers") ||
        features.render.reads.includes("*") ||
        features.renderSkins.some(readsHandlersOrAll)),
    ),
    features,
    handlers: features.handlers.callable ? features.handlers.file : null,
    handlersFile: features.handlers.file,
    i18n: features.i18n.declared ? features.i18n.file : null,
    props: features.props.file,
    propsFile:
      features.props.callable && features.props.file
        ? features.props.file
        : undefined,
    read: features.async.callable,
    reads,
    renderSkins: features.renderSkins,
    shortcutsFile: features.shortcuts.callable ? features.shortcuts.file : null,
    skins: features.skins,
    state: features.state.file,
    stateFile: features.state.callable ? features.state.file : null,
    translations: features.translations,
  };
}

export function* buildComponentModule(
  options: Options,
  directory: string,
  layer: string,
  classification?: Classification,
  compile = false,
) {
  const bindings = yield* folderInputsEffect(options, directory);

  return yield* trySync(
    inspectComponentModule.bind(
      undefined,
      bindings,
      directory,
      layer,
      options,
      classification,
      compile,
    ),
  );
}

export const readsAccessName = (name: string) => name === "acl" || name === "*";

export const readsSkinAcl = ({ reads }: { reads: readonly string[] }) =>
  reads.some(readsAccessName);

export const folderReadsAcl = (root: string, directory: string) => {
  const folder = featuresOf(root, directory);

  return (
    folder.acl.callable ||
    folder.render.reads.some(readsAccessName) ||
    folder.renderSkins.some(readsSkinAcl) ||
    folder.props.reads.some(readsAccessName) ||
    folder.handlers.reads.some(readsAccessName) ||
    folder.state.reads.some(readsAccessName)
  );
};

export const subtreeReadsAcl = (
  options: Options,
  file: string,
  seen: Set<string> = new Set(),
): boolean => {
  if (seen.has(file)) return false;

  seen.add(file);

  for (const child of childrenOf(options, file)) {
    const childDir = path.dirname(child.render);

    if (
      folderReadsAcl(options.root, childDir) ||
      subtreeReadsAcl(options, child.render, seen)
    )
      return true;
  }

  return false;
};

export function inspectComponentModule(
  bindings: Effect.Success<ReturnType<typeof folderInputsEffect>>,
  directory: string,
  layer: string,
  options: Options,
  classification?: Classification,
  compile = false,
) {
  const {
    asyncFile,
    features,
    handlersFile,
    i18n,
    props,
    reads,
    translations,
  } = bindings;

  const render = features.render.file;

  if (!render) throw new Error(`${directory}: expected a render layer`);

  const errorFile = features.error.file;
  const placeholderFile = features.placeholder.file;
  const isError = layer === "error";
  const error = !isError && features.error.callable ? errorFile : null;

  const activityFile =
    !isError &&
    bindings.className !== "components/root" &&
    features.activity.callable
      ? features.activity.file
      : null;

  const telemetryDescribeFile =
    !isError && features.telemetry.hasDescribe ? features.telemetry.file : null;

  const telemetryListenFile =
    !isError &&
    bindings.className !== "components/root" &&
    features.telemetry.hasListen
      ? features.telemetry.file
      : null;

  const failureFile =
    !isError &&
    bindings.className !== "components/root" &&
    features.failure.callable
      ? features.failure.file
      : null;

  const placeholder =
    !isError && features.placeholder.callable ? placeholderFile : null;

  const styleScope =
    features.style.declared && features.style.file
      ? readStyleScope(features.style.file)
      : "component";

  // Both render and lazy error modules install component-scoped appearance on first load;
  // global styles install only when the route's render module loads.
  const ownsStyle = !isError || styleScope !== "global";

  const { skins } = bindings;
  const renderSkins = isError ? [] : bindings.renderSkins;

  const style =
    ownsStyle && features.style.declared ? features.style.file : null;

  const interim = Boolean(
    !isError &&
    bindings.read &&
    asyncFile &&
    needsInterim(options.root, asyncFile, classification),
  );

  const canInterim = Boolean(
    !compile ||
    interim ||
    !classification?.isReached ||
    ancestorsOf(options, directory).some(classification.isReached),
  );

  const errorNeedsAcl = Boolean(
    isError &&
    bindings.aclFile &&
    (reads.names.error?.some(readsAccessName) ||
      (errorFile && subtreeReadsAcl(options, errorFile))),
  );

  const input = {
    ...bindings,
    aclFile: isError && !errorNeedsAcl ? null : bindings.aclFile,
    activityFile,
    canInterim,
    children: isError ? [] : childrenOf(options, render),
    compile,
    error,
    errorAccess: Boolean(isError && bindings.aclFile),
    errorMessages: Boolean(
      i18n && error && reads.byLayer.error?.includes("i18n"),
    ),
    failureFile,
    fallbacks: Boolean(placeholder || error || interim),
    i18n,
    interim,
    lazy: Boolean((!isError && features.async.callable) || i18n),
    lazyError: Boolean(
      error && (placeholder || folders.isSplitRoute(options.root, directory)),
    ),
    placeholder,
    placeholderMessages: Boolean(
      i18n &&
      (interim || (placeholder && reads.byLayer.placeholder?.includes("i18n"))),
    ),
    read: !isError && bindings.read,
    renderSkins,
    skins,
    style,
    styleScope,
    telemetryDescribeFile,
    telemetryListenFile,
  };

  const ast = boundaryAst(componentModuleAst(input), input);

  const dependencies = [
    directory,
    render,
    props,
    asyncFile,
    handlersFile,
    bindings.state,
    bindings.aclFile,
    features.activity.file,
    features.telemetry.file,
    features.failure.file,
    features.i18n.file,
    placeholderFile,
    errorFile,
    ...skins.map(readSkinFile),
    ...renderSkins.map(readSkinFile),
    features.style.file,
    ...translations.map(readTranslationFile),
  ].filter(isPresent);

  return {
    code: printer.printFile(ast),
    dependencies,
    featuresSignature: JSON.stringify(features),
  };
}

export function readTranslationFile({
  file,
}: {
  file: string;
  locale: string;
}) {
  return file;
}

export function isPresent(file: null | string) {
  return file !== null;
}

export function describeDeclaration(
  options: Options,
  directory: string,
): [string, string] {
  return [
    declarationPathOf(options, directory),
    declarationOf(options, directory),
  ];
}

export function collectIdentifier(
  used: Set<string>,
  {
    name,
  }:
    | ESTree.BindingIdentifier
    | ESTree.IdentifierName
    | ESTree.IdentifierReference
    | ESTree.LabelIdentifier
    | ESTree.TSIndexSignatureName
    | ESTree.TSThisParameter,
) {
  used.add(name);
}

export function collectJsxIdentifier(
  used: Set<string>,
  { name }: ESTree.JSXIdentifier,
) {
  used.add(name);
}

export function hasNoDirective(statement: ESTree.Directive | ESTree.Statement) {
  return !("directive" in statement && statement.directive);
}

export function hasNoDirective2(
  statement: ESTree.Directive | ESTree.Statement,
) {
  return !("directive" in statement && statement.directive);
}

export function compareFeatures(
  options: Options,
  directory: string,
  readsSeen: ReadonlyMap<string, string>,
) {
  return (
    JSON.stringify(featuresOf(options.root, directory)) !==
    readsSeen.get(directory)
  );
}

export function succeedReread() {
  return Effect.succeed(true);
}

export function isVisibleEvent(options: Options, event: WatchEvent) {
  return (
    isInsideRoot(options, event.file) &&
    !path.basename(event.file).startsWith(".")
  );
}

export function isMoved(event: WatchEvent) {
  return event.kind !== "change";
}

export function isChanged(event: WatchEvent) {
  return event.kind === "change";
}

export function changesWiring(options: Options, event: WatchEvent) {
  return isWiring(options, event.file);
}

export function changesCode(options: Options, event: WatchEvent) {
  return !isWiring(options, event.file) && CODE.test(event.file);
}

export function isReadEvent(readFolders: Set<string>, event: WatchEvent) {
  return readFolders.has(locateEvent(event));
}

export function declaresFile(event: WatchEvent) {
  return isDeclaringFile(event.file);
}

export function changesSession(options: Options, event: WatchEvent) {
  return isSessionFile(options, event.file);
}

export function readEventFile(event: WatchEvent) {
  return event.file;
}

export function logSkipped(server: WatchedServer, directory: string) {
  return server.config.logger.info(
    `[framework] ${path.basename(directory)} changed while it was read; its next file event checks it again`,
  );
}

export function processFolder(
  task: (directory: string) => void,
  server: WatchedServer,
  directory: string,
) {
  return trySync(task.bind(undefined, directory)).pipe(
    Effect.catchIf(
      isMissingFile,
      reportSkipped.bind(undefined, server, directory),
    ),
  );
}

export function writeFolderTypes(options: Options, directory: string) {
  return writeTypesIn(options, [directory]);
}

export function handleFailure(server: WatchedServer, error: Error) {
  return Effect.sync(logFailure.bind(undefined, server, error));
}

export function logFailure(server: WatchedServer, error: Error) {
  return server.config.logger.error(
    `[framework] ${error.message}; the next file event rebuilds`,
  );
}

export function processEvents(
  options: Options,
  readsSeen: ReadonlyMap<string, string>,
  server: WatchedServer,
  events: readonly WatchEvent[],
) {
  return trySync(planBurst.bind(undefined, options, readsSeen, events)).pipe(
    Effect.flatMap(applyBurst.bind(undefined, server, options)),
    Effect.catch(reportFailure(server)),
  );
}

export function listenKind(
  events: Queue.Queue<WatchEvent, never>,
  watcher: {
    add(path: string): void;
    off(event: WatchKind, listener: (file: string) => void): void;
    on(event: WatchKind, listener: (file: string) => void): void;
  },
  kind: WatchKind,
) {
  const listener = offerEvent.bind(undefined, events, kind);

  watcher.on(kind, listener);

  return { kind, listener };
}

export function* transformLayer(
  options: Options,
  directory: string,
  features: ReturnType<typeof featuresOf> | undefined,
  layer: string,
  isBuild: boolean,
  code: string,
  file: string,
  skin?: string,
) {
  const plan = yield* folderInputsEffect(options, directory, features);

  const { className, handlers, i18n, reads, translations } = plan;

  const needsBindings =
    plan.telemetryDescribeFile ||
    plan.names.includes("acl") ||
    plan.names.includes("forms") ||
    reads.all.length ||
    reads.names.render?.some(readsStyle) ||
    plan.propsFile ||
    handlers ||
    plan.emptyHandlers ||
    plan.shortcutsFile ||
    // A flow alone also needs the render's bindings.
    plan.stateFile;

  const bindings =
    layer === "render"
      ? needsBindings
        ? {
            ...plan,
            compileMessages: isBuild,
            i18n: reads.all.includes("i18n") ? i18n : null,
          }
        : undefined
      : fallbackBindings(
          {
            className,
            dir: directory,
            i18n,
            options,
            translations,
          },
          reads.byLayer[layer] ?? [],
          isBuild,
          reads.names[layer] ?? [],
        );

  return yield* trySync(
    transformIdentity.bind(
      undefined,
      code,
      file,
      className,
      layer,
      isBuild,
      bindings,
      reads,
      skin,
    ),
  );
}

export function readsStyle(name: string) {
  return name === "*" || name === "className";
}

export function transformIdentity(
  code: string,
  file: string,
  className: string,
  layer: string,
  isBuild: boolean,
  bindings: LayerInputs | undefined,
  reads: ReturnType<typeof readsOf>,
  skin?: string,
) {
  return transformComponentIdentity(
    code,
    file,
    className,
    layer,
    !isBuild,
    bindings,
    layer === "render" && !skin ? reads.effects : [],
    skin,
  );
}

export function isNamedSpecifier(specifier: ESTree.ImportDeclarationSpecifier) {
  return specifier.type !== "ImportDefaultSpecifier";
}

export function closeServers(watching: Set<Fiber.Fiber<void>>) {
  const fibers = [...watching];
  watching.clear();

  return Effect.runPromise(Fiber.interruptAll(fibers));
}

export function configureWatch(
  options: Options,
  watching: Set<Fiber.Fiber<void>>,
  readsSeen: Map<string, string>,
  server: WatchedServer,
) {
  // File events are handled in bursts, so a checkout rebuilds once.
  server.watcher.add(options.root);
  watching.add(Effect.runFork(watch(server, options, readsSeen)));
}

export function offerEvent(
  events: Queue.Queue<WatchEvent>,
  kind: WatchKind,
  file: string,
) {
  return Queue.offerUnsafe(events, { file, kind });
}
