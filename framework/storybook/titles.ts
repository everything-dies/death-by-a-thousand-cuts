import type { FolderGroup } from "./types.ts";

export const isSplatTitleCollision = (segment: string) =>
  segment === "splat" || /^(?:literal-)+splat$/.test(segment);

/**
 * A Storybook title segment: `*` sanitizes to an empty ID in Storybook's sidebar (`titleToPath`),
 * so catch-all folders use `splat` and literal `splat` siblings add a `literal-` prefix to avoid
 * collisions. `labels.ts` restores `*` and `splat` for display in the sidebar.
 */
export const titleSegment = (segment: string) =>
  segment === "*"
    ? "splat"
    : isSplatTitleCollision(segment)
      ? `literal-${segment}`
      : segment;

export const isGlue = (segment: string, index: number, segments: string[]) =>
  index > 0 &&
  index < segments.length - 1 &&
  (segment === "components" || segment === "routes" || segment.startsWith(":"));

export const stripGlue = (segments: string[]) => segments.filter(isKeptSegment);

export const isKeptSegment = (
  segment: string,
  index: number,
  segments: string[],
) => !isGlue(segment, index, segments);

/**
 * Caps depth inside a taxonomy group (`Primitives`, `Compositions`, `Pages`) to at most two
 * levels (`Domain/Leaf`) so navigating to any component requires at most one sidebar unfold.
 */
export const collapseDepth = (segments: string[]): string[] => {
  if (segments.length <= 2) return segments;

  const [domain, ...tail] = segments;

  return [domain ?? "", tail.join("-")];
};

export const isRouteFolder = (folder: string) => {
  const parts = folder.split("/");

  return parts.length >= 4 && parts.at(-2) === "routes";
};

export const isShellContainer = (folder: string) =>
  folder === "components/root" || folder === "components/app";

export const isChildComponentOf = (parent: string, candidate: string) =>
  candidate.startsWith(`${parent}/components/`);

export const hasChildComponents = (
  folder: string,
  allFolders: readonly string[],
) => allFolders.some(isChildComponentOf.bind(undefined, folder));

/**
 * Classifies every discovered component folder into the Primitives / Compositions / Pages
 * taxonomy (adopted from Figma Simple Design System's Primitives and Compositions model,
 * extended with Pages for route folders):
 * - Pages: route folders (direct children of a `routes/` directory).
 * - Compositions: app/root shells and components that compose child `components/`.
 * - Primitives: irreducible leaf components with no child `components/`.
 */
export const folderGroup = (
  folder: string,
  hasChildren = false,
): FolderGroup => {
  if (isRouteFolder(folder)) return "Pages";

  if (isShellContainer(folder) || hasChildren) return "Compositions";

  return "Primitives";
};

/**
 * Maps a component folder path (such as `components/app/routes/products/components/create-link`)
 * to a shallow, human-oriented Storybook title grouped by `Primitives`, `Compositions`, or `Pages`
 * without structural `/components/` or `/routes/` directory noise while preserving collision safety.
 */
export const titleOf = (folder: string, hasChildren = false) => {
  const parts = folder.split("/").map(titleSegment);

  if (parts[0] !== "components") return parts.join("/");

  const group = folderGroup(folder, hasChildren);
  const rest = parts.slice(1);

  if (rest[0] === "app" && rest[1] === "routes" && rest.length > 2)
    return [group, ...collapseDepth(stripGlue(rest.slice(2)))].join("/");

  if (rest[0] === "app" && rest[1] === "components" && rest.length > 2)
    return [group, ...collapseDepth(stripGlue(rest.slice(2)))].join("/");

  if (rest[0] === "app") return `${group}/app`;

  if (rest[0] === "root" && rest.length > 2)
    return [group, ...collapseDepth(stripGlue(rest.slice(2)))].join("/");

  if (rest[0] === "root") return `${group}/root`;

  return [group, ...collapseDepth(stripGlue(rest))].join("/");
};

export const displaySegment = (label: string | undefined) =>
  label === "splat"
    ? "*"
    : label && /^(?:literal-)+splat$/.test(label)
      ? label.slice("literal-".length)
      : label;

export const splitWord = (_match: string, left: string, right: string) =>
  `${left} ${right.toLowerCase()}`;

export const humanizeSegment = (segment: string | undefined) => {
  const shown = displaySegment(segment);

  if (!shown) return shown;

  if (shown === "*" || shown.startsWith(":")) return shown;

  const spaced = shown
    .replaceAll(/([a-z0-9])([A-Z])(?=[a-z])/g, splitWord)
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll("-", " ")
    .replaceAll(".", " · ");

  return `${spaced.charAt(0).toUpperCase()}${spaced.slice(1)}`;
};

export const humanizeStoryName = (name: string | undefined) => {
  if (!name) return name;

  if (name === "index") return "Default";

  return humanizeSegment(name);
};

export const displayTitle = (title: string) =>
  title.split("/").map(humanizeSegment).join(" / ");

export const LEGACY_STORY_PATH =
  /^\/(story|docs)\/((?:components|shell)-[^/?#]+)$/;

export const stripLegacyGlue = (id: string) =>
  id.replaceAll(/-(?:components|routes)(?=-)/g, "");

/** Maps pre-redesign `components-*` and `shell-*` Storybook `?path=` values to current taxonomy IDs. */
export const migrateLegacyPath = (value: string): string | undefined => {
  const match = LEGACY_STORY_PATH.exec(value);

  if (!match) return undefined;

  const [, mode, id] = match;

  if (!mode || !id) return undefined;

  const separator = id.indexOf("--");
  const titlePart = separator === -1 ? id : id.slice(0, separator);
  const storyPart = separator === -1 ? "" : id.slice(separator);

  let next: string;

  if (titlePart === "components-app" || titlePart === "shell-app")
    next = "compositions-app";
  else if (titlePart === "components-root" || titlePart === "shell-root")
    next = "compositions-root";
  else if (titlePart.startsWith("components-app-routes-")) {
    const tail = titlePart.slice("components-app-routes-".length);

    next = tail.includes("-components-")
      ? `primitives-${stripLegacyGlue(tail)}`
      : `pages-${stripLegacyGlue(tail)}`;
  } else if (titlePart.startsWith("components-app-components-"))
    next = `compositions-${stripLegacyGlue(titlePart.slice("components-app-components-".length))}`;
  else if (titlePart.startsWith("components-root-"))
    next = `compositions-root-${stripLegacyGlue(titlePart.slice("components-root-".length))}`;
  else if (titlePart.startsWith("shell-"))
    next = `compositions-${titlePart.slice("shell-".length)}`;
  else
    next = `primitives-${stripLegacyGlue(titlePart.slice("components-".length))}`;

  return next === titlePart ? undefined : `/${mode}/${next}${storyPart}`;
};
