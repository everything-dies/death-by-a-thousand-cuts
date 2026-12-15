import { RuleTester } from "eslint";
import { describe, it } from "node:test";
import tseslint from "typescript-eslint";

import rule from "./no-default-export-in-named-layers.mjs";

RuleTester.describe = describe;

RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: { parser: tseslint.parser },
});

tester.run("no-default-export-in-named-layers", rule, {
  invalid: [
    "export default () => 1;",
    "export default function load() {}",
    "const load = () => 1; export { load as default };",
    'export { load as "default" } from "./load";',
    'export * as default from "./load";',
    "const load = () => 1; export = load;",
  ].map((code) => ({
    code,
    errors: [{ messageId: "namedOnly" }],
    filename: "module.ts",
  })),
  valid: [
    "export const load = () => 1;",
    'export { default as load } from "./load";',
    'export * from "./load";',
    "export type Name = string;",
  ],
});
