import { deepStrictEqual, strictEqual, throws } from "node:assert";
import { globSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import typescript from "typescript";

import eslint from "../../eslint.config.mjs";
import oxlint from "../../oxlint.config.ts";

const root = new URL("../../", import.meta.url);

const instruction =
  "Change the pinned list in the same commit, so that a review sees the change.";

// Each group gives every listed setting the same recorded reason and scope.
const pinned = {
  "eslint.config.mjs": [
    {
      files: ["**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}"],
      reason: "no recorded reason",
      rules: {
        "perfectionist/sort-jsx-props": "off",
        "perfectionist/sort-maps": "off",
        "perfectionist/sort-modules": "off",
        "perfectionist/sort-sets": "off",
      },
    },
  ],
  "oxlint.config.ts": [
    {
      reason:
        "Keep the existing array notation, single-line guards, and local helpers.",
      rules: {
        "@typescript-eslint/array-type": "off",
        curly: "off",
        "unicorn/consistent-function-scoping": "off",
      },
    },
    {
      reason:
        "React owns hook diagnostics in ESLint, including the transforms check.",
      rules: {
        "react/error-boundaries": "off",
        "react/exhaustive-deps": "off",
        "react/globals": "off",
        "react/immutability": "off",
        "react/incompatible-library": "off",
        "react/preserve-manual-memoization": "off",
        "react/purity": "off",
        "react/refs": "off",
        "react/rules-of-hooks": "off",
        "react/set-state-in-effect": "off",
        "react/set-state-in-render": "off",
        "react/static-components": "off",
        "react/unsupported-syntax": "off",
        "react/use-memo": "off",
      },
    },
    {
      reason:
        "ESLint also checks explicit any in tests, which the preset exempts.",
      rules: { "typescript/no-explicit-any": "off" },
    },
    {
      files: ["**/*.ts", "**/*.tsx", "**/*.mts", "**/*.cts"],
      reason: "no recorded reason",
      rules: {
        "constructor-super": "off",
        "getter-return": "off",
        "no-class-assign": "off",
        "no-const-assign": "off",
        "no-dupe-class-members": "off",
        "no-dupe-keys": "off",
        "no-func-assign": "off",
        "no-import-assign": "off",
        "no-new-native-nonconstructor": "off",
        "no-obj-calls": "off",
        "no-redeclare": "off",
        "no-setter-return": "off",
        "no-this-before-super": "off",
        "no-undef": "off",
        "no-unreachable": "off",
        "no-unsafe-negation": "off",
        "no-with": "off",
      },
    },
    {
      files: ["**/*.{ts,tsx,mts,cts}"],
      reason: "no recorded reason",
      rules: { "no-throw-literal": "off" },
    },
    {
      files: [
        "**/*.{test,spec,integration,e2e}.{ts,tsx,mts,cts}",
        "**/__tests__/**/*.{ts,tsx,mts,cts}",
      ],
      reason: "no recorded reason",
      rules: {
        "typescript/no-explicit-any": "off",
        "typescript/no-non-null-assertion": "off",
        "typescript/no-unsafe-argument": "off",
        "typescript/no-unsafe-assignment": "off",
        "typescript/no-unsafe-member-access": "off",
        "typescript/only-throw-error": "off",
        "typescript/unbound-method": "off",
      },
    },
    {
      files: ["**/*.{js,jsx,mjs,cjs}"],
      reason: "no recorded reason",
      rules: {
        "typescript/no-unsafe-argument": "off",
        "typescript/no-unsafe-assignment": "off",
        "typescript/no-unsafe-call": "off",
        "typescript/no-unsafe-member-access": "off",
        "typescript/no-unsafe-return": "off",
      },
    },
    {
      files: [
        "src/clients/**/index.ts",
        "src/components/**/{acl,activity,async,error,failure,handlers,i18n,placeholder,props,render,shortcuts,state,telemetry}.{ts,tsx}",
        "src/components/**/{acl,activity,async,error,failure,handlers,i18n,placeholder,props,render,shortcuts,state,telemetry}/index.{ts,tsx}",
        "src/services/**/index.ts",
        "src/store/slices/**/{index,reducers}.ts",
        "src/store/slices/**/reducers/index.ts",
      ],
      reason:
        "The framework typecheck runs these rules on the layers with their injected types.",
      rules: {
        "typescript/no-unsafe-argument": "off",
        "typescript/no-unsafe-assignment": "off",
        "typescript/no-unsafe-call": "off",
        "typescript/no-unsafe-member-access": "off",
        "typescript/no-unsafe-return": "off",
      },
    },
    {
      files: [
        "src/components/**/{error,placeholder,render}.tsx",
        "src/components/**/{error,placeholder,render}/index.tsx",
      ],
      reason:
        "The compiler names anonymous layer exports for React Fast Refresh.",
      rules: { "react/display-name": "off" },
    },
    {
      files: ["**/*.cjs"],
      reason:
        "tsserver loads the compiler's CommonJS entrypoints with require.",
      rules: { "@typescript-eslint/no-require-imports": "off" },
    },
    {
      files: ["**/*.test.{cjs,mjs}"],
      reason: "node:test tracks the promises returned when registering tests.",
      rules: { "typescript/no-floating-promises": "off" },
    },
    {
      files: [
        "framework/**/write-*.{mjs,ts}",
        "framework/typescript/check.cjs",
        "perf/*.mjs",
      ],
      reason: "no recorded reason",
      rules: { "no-console": "off" },
    },
    {
      files: ["src/main.tsx"],
      reason:
        "Keep development Web Vitals and the existing entrypoint scheduling.",
      rules: { "unicorn/prefer-top-level-await": "off" },
    },
    {
      files: ["src/components/root/placeholder.tsx"],
      reason: "The startup status is a paragraph in the document.",
      rules: { "jsx-a11y/prefer-tag-over-role": "off" },
    },
    {
      files: ["framework/runtime/i18n.ts", "framework/typescript/index.cjs"],
      reason: "Inspect exports at the framework's dynamic module boundaries.",
      rules: { "@nkzw/no-instanceof": "off" },
    },
    {
      files: [
        "framework/runtime/__tests__/compiled-folder.test.tsx",
        "framework/runtime/__tests__/constant-functions.test.ts",
      ],
      reason:
        "These tests exercise generated modules and dynamic service injection.",
      rules: { "typescript/no-unsafe-call": "off" },
    },
    {
      files: ["framework/runtime/__tests__/compiled-folder.test.tsx"],
      reason: "no recorded reason",
      rules: {
        "import/no-namespace": "off",
        "typescript/no-implied-eval": "off",
      },
    },
    {
      files: ["framework/runtime/testing.ts"],
      reason:
        "A test gives an operation only what its destructuring reads, as the framework's hooks do.",
      rules: { "typescript/no-unsafe-type-assertion": "off" },
    },
    {
      files: ["framework/runtime/virtual.d.ts"],
      reason: "Inline type queries keep these declarations ambient.",
      rules: { "typescript/consistent-type-imports": "off" },
    },
  ],
};

const nodeOptions = {
  allowUnreachableCode: undefined,
  allowUnusedLabels: undefined,
  alwaysStrict: true,
  checkJs: false,
  exactOptionalPropertyTypes: false,
  forceConsistentCasingInFileNames: true,
  isolatedDeclarations: false,
  isolatedModules: true,
  noCheck: false,
  noFallthroughCasesInSwitch: false,
  noImplicitAny: true,
  noImplicitOverride: false,
  noImplicitReturns: false,
  noImplicitThis: true,
  noPropertyAccessFromIndexSignature: false,
  noStrictGenericChecks: false,
  noUncheckedIndexedAccess: true,
  noUncheckedSideEffectImports: false,
  noUnusedLocals: true,
  noUnusedParameters: true,
  skipDefaultLibCheck: false,
  skipLibCheck: false,
  strict: true,
  strictBindCallApply: true,
  strictBuiltinIteratorReturn: true,
  strictFunctionTypes: true,
  strictNullChecks: true,
  strictPropertyInitialization: true,
  suppressExcessPropertyErrors: false,
  suppressImplicitAnyIndexErrors: false,
  useUnknownInCatchVariables: true,
};

const pinnedOptions = {
  "tsconfig.javascript.json": {
    options: {
      ...nodeOptions,
      checkJs: true,
      noImplicitAny: false,
      useUnknownInCatchVariables: false,
    },
    // Reason for noImplicitAny and useUnknownInCatchVariables.
    reason:
      "They carry no annotations yet, so implicit any (parameters, and caught errors) is allowed here.",
  },
  "tsconfig.json": {
    options: { ...nodeOptions, noFallthroughCasesInSwitch: true },
  },
  "tsconfig.node.json": { options: nodeOptions },
};

export const compare = (first, second) =>
  JSON.stringify(first).localeCompare(JSON.stringify(second));

export const collect = (blocks) => {
  const settings = [];

  for (const {
    excludedFiles = [],
    files = [],
    ignores = [],
    rules = {},
  } of blocks)
    for (const [rule, value] of Object.entries(rules)) {
      const severity = Array.isArray(value) ? value[0] : value;

      if ([0, 1, "off", "warn"].includes(severity))
        settings.push({ excludedFiles, files, ignores, rule, value });
    }

  return settings.sort(compare);
};

export const collectOptions = (options) => {
  const settings = {};

  for (const { defaultValueDescription, name } of typescript.optionDeclarations)
    if (Object.hasOwn(nodeOptions, name))
      settings[name] =
        typescript.computedOptions[name]?.computeValue(options) ??
        options[name] ??
        defaultValueDescription;

  return settings;
};

export const checkRules = () => {
  for (const [filename, blocks] of Object.entries({
    "eslint.config.mjs": eslint,
    "oxlint.config.ts": [oxlint, ...(oxlint.overrides ?? [])],
  }))
    deepStrictEqual(
      collect(blocks),
      collect(pinned[filename]),
      `${filename}: disabled or warning rule settings changed. ${instruction}`,
    );
};

export const verifyOptions = (filename, options, expected) =>
  deepStrictEqual(
    collectOptions(options),
    expected,
    `${filename}: Compiler strictness settings changed. ${instruction}`,
  );

export const checkOptions = () => {
  const filenames = globSync("tsconfig*.json", { cwd: root }).sort();

  deepStrictEqual(
    filenames,
    Object.keys(pinnedOptions).sort(),
    `Compiler strictness settings changed. ${instruction}`,
  );

  for (const filename of filenames) {
    const path = fileURLToPath(new URL(filename, root));

    const { config: configuration, error } = typescript.readConfigFile(
      path,
      typescript.sys.readFile.bind(typescript.sys),
    );

    strictEqual(error, undefined, `${filename}: invalid configuration`);

    const { errors, options } = typescript.parseJsonConfigFileContent(
      configuration,
      typescript.sys,
      fileURLToPath(root),
      undefined,
      path,
    );

    deepStrictEqual(errors, [], `${filename}: invalid configuration`);
    verifyOptions(filename, options, pinnedOptions[filename].options);
  }
};

export const checkCollectors = () => {
  deepStrictEqual(
    collect([
      {
        excludedFiles: ["excluded.ts"],
        files: ["**/*.ts"],
        ignores: ["ignored.ts"],
        rules: {
          disabled: 0,
          enabled: "error",
          enabledNumber: 2,
          enabledOptions: ["error", {}],
          warning: ["warn", { allow: true }],
          warningNumber: 1,
        },
      },
    ]),
    [
      {
        excludedFiles: ["excluded.ts"],
        files: ["**/*.ts"],
        ignores: ["ignored.ts"],
        rule: "disabled",
        value: 0,
      },
      {
        excludedFiles: ["excluded.ts"],
        files: ["**/*.ts"],
        ignores: ["ignored.ts"],
        rule: "warning",
        value: ["warn", { allow: true }],
      },
      {
        excludedFiles: ["excluded.ts"],
        files: ["**/*.ts"],
        ignores: ["ignored.ts"],
        rule: "warningNumber",
        value: 1,
      },
    ],
  );

  const strict = collectOptions({
    noImplicitAny: false,
    noUncheckedIndexedAccess: true,
    skipLibCheck: true,
    strict: true,
    target: typescript.ScriptTarget.ES2023,
  });

  strictEqual(strict.noImplicitAny, false);
  strictEqual(strict.noUncheckedIndexedAccess, true);
  strictEqual(strict.skipLibCheck, true);
  strictEqual(strict.strictNullChecks, true);
  strictEqual(Object.hasOwn(strict, "target"), false);
  strictEqual(collectOptions({}).strict, false);

  throws(
    verifyOptions.bind(
      undefined,
      "tsconfig.example.json",
      {},
      collectOptions({ strict: true }),
    ),
    /Change the pinned list in the same commit, so that a review sees the change\.[\s\S]*strict: false/u,
  );
};

test("disabled and warning lint rules match the pinned list", checkRules);

test("effective compiler checks match the pinned list", checkOptions);

test("collectors preserve weak settings, options, and scopes", checkCollectors);
