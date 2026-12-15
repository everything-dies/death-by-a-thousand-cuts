import folders from "./dist/framework/shared/folders.cjs";

export default folders;
export const layerOf: typeof folders.layerOf;
export const listComponentFolders: typeof folders.listComponentFolders;
export const findLayer: typeof folders.findLayer;
export const listSkins: typeof folders.listSkins;
export const listRenderSkins: typeof folders.listRenderSkins;
export const findRenderSkinOwner: typeof folders.findRenderSkinOwner;
export { scanRoutes } from "./dist/framework/shared/routes.js";
export type { ScannedRoute } from "./dist/framework/shared/types.js";
