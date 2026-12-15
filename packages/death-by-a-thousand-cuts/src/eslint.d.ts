import noForbiddenHooks from "./dist/framework/shared/no-forbidden-hooks.mjs";
import destructureLayerInputs from "./dist/rules/eslint/destructure-layer-inputs.mjs";
import exportModuleDeclarations from "./dist/rules/eslint/export-module-declarations.mjs";
import noDefaultExportInNamedLayers from "./dist/rules/eslint/no-default-export-in-named-layers.mjs";
import noDirectCssImport from "./dist/rules/eslint/no-direct-css-import.mjs";
import noI18nInProps from "./dist/rules/eslint/no-i18n-in-props.mjs";
import nonemptyMapContainer from "./dist/rules/eslint/nonempty-map-container.mjs";
import serviceOperations from "./dist/rules/eslint/service-operations.mjs";
import sortJsxProps from "./dist/rules/eslint/sort-jsx-props.mjs";
import typesInTypesFile from "./dist/rules/eslint/types-in-types-file.mjs";

export default noForbiddenHooks;
export {
  noForbiddenHooks,
  destructureLayerInputs,
  exportModuleDeclarations,
  noDefaultExportInNamedLayers,
  noDirectCssImport,
  noI18nInProps,
  nonemptyMapContainer,
  serviceOperations,
  sortJsxProps,
  typesInTypesFile,
};

export declare const rules: {
  "no-forbidden-hooks": typeof noForbiddenHooks;
  "destructure-layer-inputs": typeof destructureLayerInputs;
  "export-module-declarations": typeof exportModuleDeclarations;
  "no-default-export-in-named-layers": typeof noDefaultExportInNamedLayers;
  "no-direct-css-import": typeof noDirectCssImport;
  "no-i18n-in-props": typeof noI18nInProps;
  "nonempty-map-container": typeof nonemptyMapContainer;
  "service-operations": typeof serviceOperations;
  "sort-jsx-props": typeof sortJsxProps;
  "types-in-types-file": typeof typesInTypesFile;
};
