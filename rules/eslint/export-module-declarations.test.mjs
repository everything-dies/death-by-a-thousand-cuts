import { RuleTester } from "eslint";
import { describe, it } from "node:test";
import tseslint from "typescript-eslint";

import rule from "./export-module-declarations.mjs";

RuleTester.describe = describe;

RuleTester.it = it;

new RuleTester({ languageOptions: { parser: tseslint.parser } }).run(
  "export-module-declarations",
  rule,
  {
    invalid: [
      { code: "const render = () => null;", names: ["render"] },
      {
        code: "let { count: current, values: [first] } = initial;",
        names: ["current", "first"],
      },
      {
        code: "interface Props {}\nclass View {}\nfunction open() {}",
        names: ["Props", "View", "open"],
      },
      {
        code: 'const local = 1; export { local } from "./other";',
        names: ["local"],
      },
      { code: "const local = 1; export default { local };", names: ["local"] },
      { code: "class View {} export type { View };", names: ["View"] },
    ].map(({ code, names }) => ({
      code,
      errors: names.map((name) => ({
        data: { name },
        messageId: "missingExport",
      })),
      filename: "module.ts",
    })),
    valid: [
      'import { Root } from "./root"; export const render = () => Root;',
      "export function render() { function nested() {} return nested(); }",
      "export const { count: current, values: [first] } = initial;",
      "const root = { ready: true }; export default root satisfies Ready;",
      "const render = () => null; export { render as default };",
      "type Props = { active: boolean }; export { type Props };",
      "declare class Env {} export type { Env };",
      "interface Props {} export type { Props as ViewProps };",
      "export default function Root() {}",
      'import "framework"; declare module "framework" { interface Env {} }',
    ].map((code) => ({ code, filename: "module.ts" })),
  },
);

new RuleTester({
  languageOptions: { parser: tseslint.parser, sourceType: "commonjs" },
}).run("export-module-declarations for CommonJS", rule, {
  invalid: [
    {
      code: "const hidden = 1; module.exports = { hidden: 2 };",
      errors: [{ data: { name: "hidden" }, messageId: "missingExport" }],
      filename: "module.cjs",
    },
  ],
  valid: [
    'const { readFileSync } = require("node:fs"); const read = readFileSync; module.exports = { read };',
    "function init() {} module.exports = init;",
    "const value = true; exports.status = value;",
    "const value = true; module.exports.status = value;",
  ].map((code) => ({ code, filename: "module.cjs" })),
});
