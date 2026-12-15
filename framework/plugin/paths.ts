import path from "node:path";

import folders from "#framework/shared/folders.cjs";

import type { Options } from "./types.ts";

export const { CODE, findLayer } = folders;

export const resolveTarget = (
  options: Pick<Options, "root">,
  source: string,
  importer: string,
) => {
  if (source.startsWith("@/")) return path.join(options.root, source.slice(2));

  if (source.startsWith("."))
    return path.resolve(path.dirname(importer), source);

  return null;
};

/** Whether a file can change which clients the services read: a service, or a folder's async, handlers or state layer. */
/**
 * The folder a file belongs to, and the layer it holds there: `<layer>.<ext>`, or `<layer>/index.<ext>`
 * once the layer is a folder, as `findLayer` reads it.
 */
export const locate = (
  file: string,
): { dir: string; layer: string; skin?: string } => {
  const name = path.basename(file).replace(CODE, "");
  const parent = path.dirname(file);
  const above = path.dirname(parent);
  const layer = path.basename(parent);

  if (
    CODE.test(file) &&
    layer === "skins" &&
    path.basename(above) === "render"
  )
    return { dir: path.dirname(above), layer: "render", skin: name };

  if (
    CODE.test(file) &&
    name === "index" &&
    path.basename(above) === "skins" &&
    path.basename(path.dirname(above)) === "render"
  )
    return {
      dir: path.dirname(path.dirname(above)),
      layer: "render",
      skin: layer,
    };

  return name === "index" && findLayer(above, layer) === file
    ? { dir: above, layer }
    : { dir: parent, layer: name };
};
