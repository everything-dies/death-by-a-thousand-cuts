import folders from "./dist/framework/shared/folders.cjs";

export default folders;
export const {
  layerOf,
  listComponentFolders,
  findLayer,
  listSkins,
  listRenderSkins,
  findRenderSkinOwner,
} = folders;
export { scanRoutes } from "./dist/framework/shared/routes.js";
