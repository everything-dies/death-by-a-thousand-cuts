import { Predicate } from "effect";
import { readFileSync } from "node:fs";
import path from "node:path";
import typescript from "typescript";
import type { Plugin, Rolldown } from "vite";

import { SOURCE_LOCALE } from "#framework/runtime/constants";
import folders from "#framework/shared/folders.cjs";
import { scanRoutes } from "#framework/shared/routes.ts";
import type { ScannedRoute } from "#framework/shared/types.ts";

import { readI18nAsset, readSkinAsset } from "./assets.ts";
import { locate } from "./paths.ts";
import { prefixOf } from "./registry.ts";
import {
  demandsIn,
  pathOf,
  readOperationNames,
  servicesNamed,
} from "./services.ts";
import type { ServiceDemand as Demand, Injected, Service } from "./types.ts";

export const isChunk = (
  output: Rolldown.OutputAsset | Rolldown.OutputChunk,
): output is Rolldown.OutputChunk => output.type === "chunk";

export const isTop = ({ name, owner }: ScannedRoute) =>
  owner === "components/app" && !name.startsWith(":");

export const readNavigateTarget = (node: typescript.Node): null | string => {
  if (
    (typescript.isJsxSelfClosingElement(node) ||
      typescript.isJsxOpeningElement(node)) &&
    node.tagName.getText() === "Navigate"
  ) {
    for (const property of node.attributes.properties) {
      if (
        typescript.isJsxAttribute(property) &&
        property.name.getText() === "to" &&
        property.initializer
      ) {
        if (typescript.isStringLiteral(property.initializer))
          return property.initializer.text;

        if (
          typescript.isJsxExpression(property.initializer) &&
          property.initializer.expression &&
          (typescript.isStringLiteral(property.initializer.expression) ||
            typescript.isNoSubstitutionTemplateLiteral(
              property.initializer.expression,
            ))
        )
          return property.initializer.expression.text;
      }
    }
  }

  for (const child of node.getChildren()) {
    const found = readNavigateTarget(child);

    if (found) return found;
  }

  return null;
};

export const readRedirect = (render: null | string): null | string => {
  if (!render) return null;

  const source = typescript.createSourceFile(
    render,
    readFileSync(render, "utf8"),
    typescript.ScriptTarget.Latest,
    true,
    typescript.ScriptKind.TSX,
  );

  const target = readNavigateTarget(source);

  if (!target) return null;

  const trimmed = target.replace(/^\/+/u, "").replace(/\/+$/u, "");

  return trimmed && !trimmed.includes("/") ? trimmed : null;
};

export const matchesRouteName = (
  name: string,
  plan: ReturnType<typeof describe>,
) => plan.route.name === name;

export const resolveTarget = (
  plans: ReturnType<typeof describe>[],
  plan: ReturnType<typeof describe>,
) => {
  const seen = new Set<string>([plan.route.name]);
  const chain: ReturnType<typeof describe>[] = [plan];

  while (true) {
    const current = chain.at(-1);
    const nextName = current ? readRedirect(current.render) : null;

    if (!nextName || seen.has(nextName)) return chain;

    const next = plans.find(matchesRouteName.bind(undefined, nextName));

    if (!next) return chain;

    seen.add(nextName);
    chain.push(next);
  }
};

export const readOwnReads = (
  root: string,
  chunks: Rolldown.OutputChunk[],
  visited: Set<string>,
  target: ReturnType<typeof describe>,
) =>
  chunks
    .filter(isVisited.bind(undefined, visited))
    .flatMap(readModules)
    .filter(isOwnRead.bind(undefined, path.join(root, target.route.folder)));

export const describe = (root: string, route: ScannedRoute) => ({
  render: folders.findLayer(path.join(root, route.folder), "render"),
  route,
});

export const contains = (
  plan: ReturnType<typeof describe>,
  identifier: string,
) =>
  identifier === plan.render ||
  identifier.endsWith(`/routes/${plan.route.folder}/loader.js`);

export const matches = (
  plan: ReturnType<typeof describe>,
  { moduleIds }: Rolldown.OutputChunk,
) => moduleIds.some(contains.bind(undefined, plan));

export const visit = (
  bundle: Rolldown.OutputBundle,
  visited: Set<string>,
  file: string,
) => {
  const chunk = bundle[file];

  if (!chunk || chunk.type !== "chunk" || visited.has(file)) return;

  visited.add(file);
  chunk.imports.forEach(visit.bind(undefined, bundle, visited));
};

export const readFileName = ({ fileName }: Rolldown.OutputChunk) => fileName;

export const readModules = ({ moduleIds }: Rolldown.OutputChunk) => moduleIds;

export const isOwnRead = (directory: string, file: string) =>
  file.startsWith(directory + path.sep) &&
  !path.relative(directory, file).split(path.sep).includes("routes") &&
  folders.findLayer(locate(file).dir, "async") === file;

export const reaches = (requested: readonly Demand[], keys: string[]) =>
  requested.some(overlaps.bind(undefined, keys));

export const overlaps = (keys: string[], demand: Demand) =>
  prefixOf(keys, demand) || prefixOf(demand, keys);

export const collect = (
  root: string,
  services: Service[],
  ancestors: string[],
  file: string,
  injected: Injected,
): string[] => {
  const key = `${file}:${JSON.stringify(injected)}`;

  if (ancestors.includes(key)) return [];

  const code = readFileSync(file, "utf8");
  const demands = demandsIn(code, file, injected);

  const clients = folders
    .listClients(root)
    .filter(readsClient.bind(undefined, demands));

  const names = servicesNamed(code, file, services, injected);

  return [
    ...clients.map(readIndex),
    ...services
      .filter(isNamed.bind(undefined, names))
      .flatMap(
        follow.bind(undefined, root, services, [...ancestors, key], demands),
      ),
  ];
};

export const readIndex = ({ index }: { index: string }) => index;

export const readsClient = (
  demands: Demand[],
  { folder }: { folder: string },
) => reaches(demands, ["clients", ...folder.split("/").map(folders.camelCase)]);

export const isNamed = (names: string[], service: Service) =>
  names.includes(pathOf(service));

export const follow = (
  root: string,
  services: Service[],
  ancestors: string[],
  demands: Demand[],
  service: Service,
) => {
  const keys = ["services", ...service.segments.map(folders.camelCase)];

  return readOperationNames(readFileSync(service.index, "utf8"), service.index)
    .filter(isRequested.bind(undefined, demands, keys))
    .flatMap(
      readOperation.bind(undefined, root, services, ancestors, service.index),
    );
};

export const isRequested = (demands: Demand[], keys: string[], name: string) =>
  reaches(demands, name === "default" ? keys : [...keys, name]);

export const readOperation = (
  root: string,
  services: Service[],
  ancestors: string[],
  file: string,
  name: string,
) => collect(root, services, ancestors, file, { name });

// shortcut: only static baseUrl values are supported, add metadata when clients need dynamic origins.
export const read = (
  checker: typescript.TypeChecker,
  node: typescript.Node,
): string[] => {
  if (
    (typescript.isPropertyAssignment(node) ||
      typescript.isShorthandPropertyAssignment(node)) &&
    node.name.getText() === "baseUrl"
  ) {
    const symbol = typescript.isShorthandPropertyAssignment(node)
      ? checker.getShorthandAssignmentValueSymbol(node)
      : undefined;

    const type = symbol
      ? checker.getTypeOfSymbolAtLocation(symbol, node)
      : checker.getTypeAtLocation(
          typescript.isPropertyAssignment(node) ? node.initializer : node.name,
        );

    const address = type.isStringLiteral() ? URL.parse(type.value) : null;

    return address && ["http:", "https:"].includes(address.protocol)
      ? [address.origin]
      : [];
  }

  return node.getChildren().flatMap(read.bind(undefined, checker));
};

export const readOrigins = (
  program: typescript.Program,
  checker: typescript.TypeChecker,
  file: string,
) => {
  const source = program.getSourceFile(file);

  return source ? read(checker, source) : [];
};

export const escape = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");

export const preload = (base: string, html: string, file: string) => {
  const address = escape(
    `${base === "./" || base === "" ? "./" : base}${file}`,
  );

  return html.includes(`href="${address}"`) || html.includes(`src="${address}"`)
    ? []
    : [`<link rel="modulepreload" crossorigin href="${address}">`];
};

export const preconnect = (own: string | undefined, origin: string) =>
  origin === own
    ? []
    : [`<link rel="preconnect" crossorigin href="${escape(origin)}">`];

export const isEntryChunk = ({ isEntry }: Rolldown.OutputChunk) => isEntry;

export const readDynamicImports = (
  bundle: Rolldown.OutputBundle,
  file: string,
) => {
  const chunk = bundle[file];

  return chunk?.type === "chunk" ? chunk.dynamicImports : [];
};

export const firstOptionOf = (directory: string, fallback: string): string => {
  const options: null | { names?: unknown } = folders.readOptions(directory);

  const first: unknown = Array.isArray(options?.names)
    ? options.names[0]
    : undefined;

  return Predicate.isString(first) && first.length ? first : fallback;
};

export const initialSkinOf = (root: string): string =>
  firstOptionOf(path.join(root, "store/slices/settings/style/skin"), "default");

export const initialLocaleOf = (root: string): string =>
  firstOptionOf(
    path.join(root, "store/slices/settings/i18n/locale"),
    SOURCE_LOCALE,
  );

export const hasSkinName = (target: string, { name }: { name: string }) =>
  name === target;

export const hasTranslationLocale = (
  target: string,
  { locale }: { locale: string },
) => locale === target;

export const isInitialSkinModule = (
  root: string,
  rootPosix: string,
  initialSkin: string,
  id: string,
) => {
  const asset = readSkinAsset(rootPosix, id);

  if (!asset) return false;

  const available =
    asset.kind === "render"
      ? folders.listRenderSkins(path.join(root, asset.folder))
      : folders.listSkins(path.join(root, asset.folder));

  const expected = available.some(hasSkinName.bind(undefined, initialSkin))
    ? initialSkin
    : available.some(hasSkinName.bind(undefined, "default"))
      ? "default"
      : null;

  return asset.name === expected;
};

export const isInitialI18nModule = (
  root: string,
  rootPosix: string,
  initialLocale: string,
  id: string,
) => {
  if (initialLocale === SOURCE_LOCALE) return false;

  const asset = readI18nAsset(rootPosix, id);

  if (!asset) return false;

  const language = initialLocale.split("-")[0] ?? initialLocale;
  const translations = folders.listTranslations(path.join(root, asset.folder));

  const expected = translations.some(
    hasTranslationLocale.bind(undefined, initialLocale),
  )
    ? initialLocale
    : translations.some(hasTranslationLocale.bind(undefined, language))
      ? language
      : null;

  return asset.locale === expected;
};

export const isInitialAssetChunk = (
  bundle: Rolldown.OutputBundle,
  root: string,
  rootPosix: string,
  initialSkin: string,
  initialLocale: string,
  file: string,
) => {
  const chunk = bundle[file];

  if (chunk?.type !== "chunk" || !chunk.moduleIds.length) return false;

  return (
    chunk.moduleIds.every(
      isInitialSkinModule.bind(undefined, root, rootPosix, initialSkin),
    ) ||
    chunk.moduleIds.every(
      isInitialI18nModule.bind(undefined, root, rootPosix, initialLocale),
    )
  );
};

export function emit(
  this: Rolldown.PluginContext,
  source: string,
  _options: Rolldown.OutputOptions,
  bundle: Rolldown.OutputBundle,
) {
  const index = bundle["index.html"];

  if (index?.type !== "asset") return;

  const { base, root: directory, server } = this.environment.config;
  const root = path.resolve(directory, source);
  const rootPosix = `${folders.posix(root)}/`;
  const initialSkin = initialSkinOf(root);
  const initialLocale = initialLocaleOf(root);

  const plans = scanRoutes(root)
    .filter(isTop)
    .map(describe.bind(undefined, root));

  const chunks = Object.values(bundle).filter(isChunk);
  const entryVisited = new Set<string>();
  chunks
    .filter(isEntryChunk)
    .map(readFileName)
    .forEach(visit.bind(undefined, bundle, entryVisited));

  const services = folders.listServices(root);
  const files = folders.listClients(root).map(readIndex);

  const program = typescript.createProgram(files, {
    allowJs: true,
    module: typescript.ModuleKind.ESNext,
    moduleResolution: typescript.ModuleResolutionKind.Bundler,
    noLib: true,
    paths: { "@/*": [path.join(root, "*")] },
    types: [],
  });

  const checker = program.getTypeChecker();
  const html = String(index.source);
  const own = URL.parse(base)?.origin ?? URL.parse(server.origin ?? "")?.origin;

  for (const plan of plans) {
    const chain = resolveTarget(plans, plan);
    const visited = new Set<string>();

    for (const target of chain)
      chunks
        .filter(matches.bind(undefined, target))
        .map(readFileName)
        .forEach(visit.bind(undefined, bundle, visited));

    const active = new Set([...entryVisited, ...visited]);

    [...active]
      .flatMap(readDynamicImports.bind(undefined, bundle))
      .filter(
        isInitialAssetChunk.bind(
          undefined,
          bundle,
          root,
          rootPosix,
          initialSkin,
          initialLocale,
        ),
      )
      .forEach(visit.bind(undefined, bundle, visited));

    const reads = chain.flatMap(
      readOwnReads.bind(undefined, root, chunks, visited),
    );

    const clients = [
      ...new Set(reads.flatMap(collectRead.bind(undefined, root, services))),
    ];

    const origins = [
      ...new Set(
        clients.flatMap(readOrigins.bind(undefined, program, checker)),
      ),
    ];

    const links = [
      ...[...visited].flatMap(preload.bind(undefined, base, html)),
      ...origins.flatMap(preconnect.bind(undefined, own)),
    ];

    const content = links.length
      ? html.replace("</head>", `${links.join("\n")}\n</head>`)
      : html;

    if (plan.route.name === "index") index.source = content;
    else {
      const fileName = `${plan.route.name}.html`;

      if (bundle[fileName])
        this.error(
          `${fileName}: framework:pages cannot emit a document for ${plan.route.folder} because the output already exists.`,
        );

      this.emitFile({
        fileName,
        source: content,
        type: "asset",
      });
    }
  }
}

export const collectRead = (root: string, services: Service[], file: string) =>
  collect(root, services, [], file, "default");

export const isVisited = (
  visited: Set<string>,
  { fileName }: Rolldown.OutputChunk,
) => visited.has(fileName);

export const generate = (root: string) =>
  function (
    this: Rolldown.PluginContext,
    options: Rolldown.OutputOptions,
    bundle: Rolldown.OutputBundle,
  ) {
    return emit.call(this, root, options, bundle);
  };

export default ({ root }: { root: string }): Plugin => ({
  apply: "build",
  generateBundle: { handler: generate(root), order: "post" },
  name: "framework:pages",
});
