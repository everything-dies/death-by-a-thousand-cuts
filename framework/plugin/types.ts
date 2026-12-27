import type typescript from "typescript";
import type {
  DevEnvironment,
  EnvironmentModuleGraph,
  EnvironmentModuleNode,
  ESTree,
  ResolvedConfig,
  Rolldown,
  ViteDevServer,
} from "vite";

import type folders from "#framework/shared/folders.cjs";
import type { storeOf } from "#framework/shared/session.cjs";
import type { Diagnostic, ScannedRoute } from "#framework/shared/types.ts";

import type { listRenderSkins, listSkins, listTranslations } from "./index.ts";
import type { planRegistry } from "./registry.ts";

export type UserOptions = {
  cwd?: string;
  root: string;
  runtime?: string;
  types?: string;
  tiat?: boolean | { buildId?: string; manifestFile?: string; app?: string };
};

export type FrameworkPluginMode = {
  skipChecks?: boolean;
  staticScan?: boolean;
};

export type Options = Required<Omit<UserOptions, "tiat">>;

export type ImportBindings = {
  defaultName?: string;
  named?: ([string, string?] | string)[];
  namespace?: string;
};

export type Alias = (name: string) => string;

export type HandlerMode = "full" | "guard" | "pending";

export type HandlerTracking = {
  failed: readonly string[];
  pending: readonly string[];
};

export type Translations = ReturnType<typeof listTranslations>;

export type LayerInputs = {
  /** The folder's async file, whose read the render runs. */
  asyncFile?: null | string;
  className: string;
  compileMessages: boolean;
  dir: string;
  emptyHandlers?: boolean;
  handlers?: null | string;
  i18n: null | string;
  names: readonly string[];
  options: Options;
  propsFile?: string;
  read?: boolean;
  shortcutsFile?: null | string;
  skins?: ReturnType<typeof listSkins>;
  sources: readonly string[];
  /** The folder's state file, whose statechart the render reads as `state` (a draft). */
  stateFile?: null | string;
  telemetryDescribeFile?: null | string;
  translations: Translations;
};

export type Child = {
  read: null | string;
  render: string;
};

export type ComponentInputs = {
  aclFile?: null | string;
  activityFile?: null | string;
  /** The folder's async file, whose read `Folder` waits for before the render runs. */
  asyncFile?: null | string;
  canInterim?: boolean;
  children: Child[];
  className: string;
  compile?: boolean;
  dir: string;
  error: null | string;
  errorAccess?: boolean;
  /** The error layer shows the folder's messages, so it is rendered inside their provider. */
  errorMessages: boolean;
  failureFile?: null | string;
  fallbacks: boolean;
  i18n: null | string;
  interim?: boolean;
  /** The folder loads its internals through suspending queries on first demand. */
  lazy: boolean;
  lazyError?: boolean;
  options: Options;
  placeholder: null | string;
  /** The placeholder shows the folder's messages, so its boundary reads them for it. */
  placeholderMessages: boolean;
  read: boolean;
  renderSkins?: ReturnType<typeof listRenderSkins>;
  skins: ReturnType<typeof listSkins>;
  style: null | string;
  styleScope: "component" | "global";
  telemetryDescribeFile?: null | string;
  telemetryListenFile?: null | string;
};

export type BoundaryInputs = Pick<
  ComponentInputs,
  | "aclFile"
  | "activityFile"
  | "canInterim"
  | "children"
  | "className"
  | "compile"
  | "error"
  | "errorAccess"
  | "errorMessages"
  | "failureFile"
  | "fallbacks"
  | "i18n"
  | "interim"
  | "lazy"
  | "lazyError"
  | "placeholder"
  | "placeholderMessages"
  | "read"
  | "renderSkins"
  | "skins"
  | "telemetryDescribeFile"
  | "telemetryListenFile"
>;

/** A kind of file event the watcher reports. */
export type WatchKind = "add" | "addDir" | "change" | "unlink" | "unlinkDir";

/** One file event, kept as a value so a burst of them is read at once. */
export type WatchEvent = { readonly file: string; readonly kind: WatchKind };

/** What one burst of file events asks the dev server to do. */
export type BurstPlan = {
  /** The folders whose declarations an edit to a props or types layer changes. */
  readonly declared: readonly string[];
  /** The folders a structural change can alter: each changed file's folder and every folder above it. */
  readonly folders: readonly string[];
  /** The loaded folders whose files now read other sources, so their modules compile again. */
  readonly reads: readonly string[];
  /** Whether a slice of the session came, went or changed, so its declaration is rewritten. */
  readonly session: boolean;
  /** The files whose change alters the folder plan, so the generated modules are dropped and the page reloads. */
  readonly structural: readonly string[];
};

/** The parts of the dev server that the file-event handling reads and writes. */
/** What the plugin's `hotUpdate` reads of Vite's hot-update context: the client environment's channel and module graph. */
export type HotContext = {
  environment: {
    hot: { send(payload: { type: "full-reload" }): void };
    moduleGraph: Pick<
      EnvironmentModuleGraph,
      "getModuleById" | "invalidateModule"
    >;
  };
};

export type WatchedServer = {
  config: {
    logger: {
      error(message: string): void;
      info(message: string): void;
      warn(message: string): void;
    };
  };
  environments: Record<
    string,
    {
      hot: { send(payload: { type: "full-reload" }): void };
      moduleGraph: Pick<
        EnvironmentModuleGraph,
        | "getModuleById"
        | "getModulesByFile"
        | "idToModuleMap"
        | "invalidateModule"
      >;
    }
  >;
  watcher: {
    add(path: string): void;
    off(event: WatchKind, listener: (file: string) => void): void;
    on(event: WatchKind, listener: (file: string) => void): void;
  };
};

export type Service = { index: string; segments: string[] };

/** Which exports receive the injection: a layer's default export, or every service operation. */
export type Injected = "default" | "every" | { name: string };

/** A path the injection is read at: `["services", "rates", "weekly"]`; `[]` for the whole injection. */
export type ServiceDemand = readonly string[];

export type Write = { index: number; operation: string };

export type RegistryDemand = { file: string; path: readonly string[] };

export type FlagOptions = { root: string; runtime?: string };

export type DeadFinding = {
  confidence: "certain" | "review";
  evidence: string;
  kind: string;
  new: boolean;
  path: string;
  source: "framework" | "knip";
};

export type DeadRead = { path: string[] };

export type Mount = { directory: string; uncertain: boolean };

export type DeadService = ReturnType<typeof planRegistry>["services"][number];

export type Mock = { file: string; operation: string; variation: string };

export type Slice = NonNullable<ReturnType<typeof storeOf>>;

export type SessionOptions = { root: string; runtime?: string };

export type Change = {
  file: string;
  modules: EnvironmentModuleNode[];
  server: {
    environments: {
      client: {
        moduleGraph: ViteDevServer["environments"][string]["moduleGraph"];
      };
    };
  };
  type: "create" | "delete" | "update";
};

export type CoreOptions = {
  root?: string;
  runtime?: string;
  /** Element id of a consumer `<style>` tag the prepaint script is injected after; defaults to just before `</head>`. */
  prepaintAnchor?: string;
  /** Custom property carrying the consumer's per-route hue, such as a CSS variable name; hue restoration is off when unset. */
  prepaintHueProperty?: string;
  sessionStorageKey?: string;
};

export type InterimPlanned = {
  complete: boolean;
  directory: string;
  file: string;
  live: boolean;
};

export type InterimContext = Pick<
  Rolldown.PluginContext,
  "addWatchFile" | "getModuleIds" | "getModuleInfo" | "load"
> & {
  readonly environment: {
    readonly config: Pick<ResolvedConfig, "command">;
    readonly moduleGraph?: DevEnvironment["moduleGraph"];
  };
};

export type Decision = { file: string; interim: boolean; live: boolean };

export type Prepared = {
  reached: ReadonlySet<string>;
  reads: readonly Decision[];
};

/** A client Root holds: its file, whether it is a hook once its markers are replaced, and its dotted name. */
export type ProvidedClient = { file: string; hook: boolean; name: string };

/** A client's place in the tree: its name's segments, and the local that holds it. */
export type Placed = { segments: readonly string[]; value: string };

export type ReadOptions = { root: string; runtime?: string };

export type InputBinding = { local: string; node: ESTree.Node; path: string[] };

export type InputMember = ESTree.ObjectPattern["properties"][number];

// The AST nodes this file reads: ESTree, from Vite's own parser.
export type Pattern = ESTree.ObjectPattern;

export type MarkerMember = Pattern["properties"][number];

export type Property = Extract<MarkerMember, { type: "Property" }>;

export type MarkerBinding = Property["value"];

export type Callable = ESTree.ArrowFunctionExpression;

export type Statement = ESTree.Program["body"][number];

export type MarkerRead = { local: string; path: readonly string[] };

/** What one function's markers became: what its body declares, and what the module imports. */
export type Marked = {
  readonly environment: boolean;
  readonly memoized: boolean;
  readonly reads: ReadonlyArray<MarkerRead>;
};

export type MarkerOptions = { root: string; runtime?: string };

/** What these hooks read of Vite's resolved configuration. */
export type Configuration = Pick<ResolvedConfig, "command" | "mode" | "root">;

/** Vite's plugin context, as far as these hooks read it: Vite hands each hook its environment's configuration. */
export type EnvironmentContext = {
  readonly environment: { readonly config: Configuration };
};

export type Server = {
  config: Pick<ResolvedConfig, "root"> & {
    logger: Pick<ResolvedConfig["logger"], "error">;
  };
  environments: {
    client: {
      moduleGraph: Pick<
        ViteDevServer["environments"]["client"]["moduleGraph"],
        "getModuleById"
      >;
      reloadModule: ViteDevServer["environments"]["client"]["reloadModule"];
    };
  };
};

export type EnvironmentOptions = { root: string };

export type TransformContext = Pick<
  Rolldown.TransformPluginContext,
  "addWatchFile"
> & {
  readonly environment: { readonly config: Pick<ResolvedConfig, "mode"> };
};

export type RouteDataOptions = { root: string; runtime?: string };

export type Position = {
  column: number;
  length: number;
  line: number;
  start: number;
};

export type Input = {
  binding: string;
  callable: string;
  flag?: { hook: string; name: string; type: string };
  local: string;
  owner: string;
  path: string[];
  position: Position;
  reason: string;
};

export type File = {
  diagnostics: Diagnostic[];
  failure: null | string;
  file: string;
  inputs: Input[];
  layer: string;
  query: null | { binding: string; owner: string };
  registrations: { binding: string; local: string; position: Position }[];
};

export type ExplainContext = {
  code: string;
  directory: string;
  features: ReturnType<typeof folders.featuresOf>;
  file: string;
  layer: string;
  options: Options;
  plan: LayerInputs;
  source: typescript.SourceFile;
};

export type Selection = Pick<Input, "binding" | "flag" | "owner" | "reason">;

export type Replacement = readonly [before: string, after: string];

/** What the generator needs to know about a route, read from its folder once. */
export type RoutePlanned = {
  access: string[];
  error: null | string;
  flags: boolean;
  index: number;
  reads: string[];
  render: null | string;
  route: ScannedRoute;
  search: boolean;
  split: boolean;
};

export type Classification = Partial<
  Pick<Rolldown.PluginContext, "getModuleInfo">
> & {
  describeRead?: (
    file: string,
  ) => undefined | { interim: boolean; live: boolean };
  readonly environment?: {
    readonly config?: Partial<Pick<ResolvedConfig, "command">>;
  };
  isReached?: (directory: string) => boolean;
};

export type TransformedOptions = { cwd: string; root: string; runtime: string };

/** One piece of produced code: a transformed source file. */
export type Output = { code: string; name: string };

export type TransformedFinding = {
  line: number;
  message: string;
  name: string;
  rule: null | string;
};

export type Hooks = DevEnvironment["pluginContainer"];

export type PrepaintCanvas = {
  bg?: string;
  c?: string;
  h?: string;
  r?: Record<string, string>;
};

export type PrepaintSkin = PrepaintCanvas & {
  m?: Record<string, PrepaintCanvas>;
};

export type RawSkinCanvas = PrepaintSkin & {
  base?: string;
};

export type PrepaintConfig = {
  b: string;
  d: string;
  k: string;
  m?: string;
  p?: string;
  s: Record<string, PrepaintSkin>;
};
