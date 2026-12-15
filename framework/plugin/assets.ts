import { Predicate } from "effect";
import path from "node:path";
import type { Rolldown } from "vite";

import folders from "#framework/shared/folders.cjs";

export const SKIN_ASSET = /\/style\/skins\/([^/]+?)(?:\/index)?\.[cm]?[jt]sx?$/;

export const RENDER_SKIN_ASSET =
  /\/render\/skins\/([^/]+?)(?:\/index)?\.[cm]?[jt]sx?$/;

export const I18N_ASSET = /\/i18n\/([^/]+)\.json$/;

export const LAYER_SUFFIX =
  /\/(?:acl|async|error|handlers|i18n|placeholder|props|render|shortcuts|state|style)(?:\/index)?\.[jt]sx?$/;

export const stripQuery = (id: string) =>
  folders.posix(id.split("?", 1)[0] ?? id);

export const readSkinAsset = (rootPosix: string, id: string) => {
  const file = stripQuery(id);

  if (!file.startsWith(rootPosix)) return null;

  const relative = file.slice(rootPosix.length);
  const styleMatch = relative.match(SKIN_ASSET);
  const match = styleMatch ?? relative.match(RENDER_SKIN_ASSET);

  if (!match?.[1]) return null;

  return {
    folder: relative.slice(0, relative.length - match[0].length),
    kind: styleMatch ? ("style" as const) : ("render" as const),
    name: match[1],
  };
};

export const readI18nAsset = (rootPosix: string, id: string) => {
  const file = stripQuery(id);

  if (!file.startsWith(rootPosix)) return null;

  const relative = file.slice(rootPosix.length);
  const match = relative.match(I18N_ASSET);

  if (!match?.[1]) return null;

  return {
    folder: relative.slice(0, relative.length - match[0].length),
    locale: folders.normalizeLocale(match[1]),
    slug: match[1].toLowerCase(),
  };
};

export const folderOfModule = (rootPosix: string, id: string) => {
  const file = stripQuery(id);

  if (!file.startsWith(rootPosix)) return null;

  const relative = file.slice(rootPosix.length);
  const skin =
    relative.match(SKIN_ASSET) ?? relative.match(RENDER_SKIN_ASSET);

  if (skin) return relative.slice(0, relative.length - skin[0].length);

  const translation = relative.match(I18N_ASSET);

  if (translation)
    return relative.slice(0, relative.length - translation[0].length);

  const layer = relative.match(LAYER_SUFFIX);

  return layer
    ? relative.slice(0, relative.length - layer[0].length)
    : path.posix.dirname(relative);
};

export const slugOf = (folder: string) =>
  folder
    .replace(/^components\//u, "")
    .replaceAll(/[^a-zA-Z0-9_-]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "") || "app";

export const scopeOf = (
  rootPosix: string,
  moduleId: string,
  context: Rolldown.ChunkingContext,
) => {
  const ownFolder = folderOfModule(rootPosix, moduleId) ?? "shared";
  const info = context.getModuleInfo(moduleId);

  if (!info) return slugOf(ownFolder);

  const pending = [...info.importers, ...info.dynamicImporters];
  const visited = new Set<string>();
  const roots = new Set<string>();

  while (pending.length) {
    const current = pending.pop();

    if (!current || visited.has(current)) continue;

    visited.add(current);
    const currentInfo = context.getModuleInfo(current);

    if (!currentInfo) continue;

    if (currentInfo.isEntry) return "shell";

    if (currentInfo.importers.length === 0) {
      const folder = folderOfModule(rootPosix, current);

      if (folder) roots.add(folder);

      continue;
    }

    for (const importer of currentInfo.importers) pending.push(importer);
  }

  if (roots.size === 1) {
    const [single] = roots;

    if (single) return slugOf(single);
  }

  return slugOf(ownFolder);
};

export const isSkinModule = (rootPosix: string, id: string) =>
  Boolean(readSkinAsset(rootPosix, id));

export const isI18nModule = (rootPosix: string, id: string) =>
  Boolean(readI18nAsset(rootPosix, id));

export const initialSkinOf = (root: string): string => {
  const options: null | { names?: unknown } = folders.readOptions(
    path.join(root, "store/slices/settings/style/skin"),
  );

  const first: unknown = Array.isArray(options?.names)
    ? options.names[0]
    : undefined;

  return Predicate.isString(first) && first.length ? first : "default";
};

export const hasSkinName = (target: string, { name }: { name: string }) =>
  name === target;

export const effectiveSkinBucket = (
  root: string,
  initialSkin: string,
  folder: string,
  skinName: string,
  kind: "render" | "style" = "style",
) => {
  if (skinName !== "default" || initialSkin === "default") return skinName;

  const available =
    kind === "render"
      ? folders.listRenderSkins(path.join(root, folder))
      : folders.listSkins(path.join(root, folder));

  return available.some(hasSkinName.bind(undefined, initialSkin))
    ? skinName
    : initialSkin;
};

export const nameSkinChunk = (
  root: string,
  rootPosix: string,
  initialSkin: string,
  moduleId: string,
  context: Rolldown.ChunkingContext,
) => {
  const asset = readSkinAsset(rootPosix, moduleId);

  if (!asset) return null;

  const bucket = effectiveSkinBucket(
    root,
    initialSkin,
    asset.folder,
    asset.name,
    asset.kind,
  );

  return `skin-${scopeOf(rootPosix, moduleId, context)}-${slugOf(bucket)}`;
};

export const nameI18nChunk = (
  rootPosix: string,
  moduleId: string,
  context: Rolldown.ChunkingContext,
) => {
  const asset = readI18nAsset(rootPosix, moduleId);

  if (!asset) return null;

  return `i18n-${scopeOf(rootPosix, moduleId, context)}-${slugOf(asset.slug)}`;
};

export const createAssetGroups = (
  root: string,
): Rolldown.CodeSplittingGroup[] => {
  const rootPosix = `${folders.posix(root)}/`;
  const initialSkin = initialSkinOf(root);

  return [
    {
      debugName: "framework:skins",
      includeDependenciesRecursively: false,
      name: nameSkinChunk.bind(undefined, root, rootPosix, initialSkin),
      priority: 10,
      test: isSkinModule.bind(undefined, rootPosix),
    },
    {
      debugName: "framework:i18n",
      includeDependenciesRecursively: false,
      name: nameI18nChunk.bind(undefined, rootPosix),
      priority: 10,
      test: isI18nModule.bind(undefined, rootPosix),
    },
  ];
};
