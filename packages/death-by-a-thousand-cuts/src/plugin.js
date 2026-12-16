import { fileURLToPath } from "node:url";

export {
  createFrameworkAliases,
  default,
  transformComponentIdentity,
} from "./dist/framework/plugin/index.js";
export { default as core } from "./dist/framework/plugin/core.js";
export { compileRender, rootOf } from "./dist/framework/plugin/fixture.js";
export {
  readOperationNames,
  programOf,
} from "./dist/framework/plugin/services.js";
export { find, prepare } from "./dist/framework/plugin/interim.js";
export { prepareRead } from "./dist/framework/plugin/reads.js";
export {
  default as deadEntries,
  createKnipConfig,
} from "./dist/framework/plugin/dead-entries.js";
export { run } from "./dist/framework/cli/index.js";

export const runtime = fileURLToPath(
  new URL("./dist/framework/runtime/index.js", import.meta.url),
);

export { CORE_RUNTIME_PATTERN, RENDER } from "./dist/framework/plugin/constants.js";
