import { RuleTester } from "eslint";
import { describe, it } from "node:test";
import tseslint from "typescript-eslint";

import rule from "./no-direct-css-import.mjs";

RuleTester.describe = describe;

RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: { parser: tseslint.parser },
});

tester.run("no-direct-css-import", rule, {
  invalid: [
    'import "./base.css";',
    'import style from "./base.css?inline";',
    'export { default as style } from "./base.css";',
    'export * from "./base.css";',
    'import("./base.css");',
    "import(`./${name}.css`);",
    'const style = require("./base.css");',
    'import style = require("./base.css");',
    'import.meta.glob(["./*.ts", "./*.css"]);',
  ].map((code) => ({
    code,
    errors: [{ messageId: "directCss" }],
    filename: "module.ts",
  })),
  valid: [
    'import style from "./style.ts";',
    'import "./css-helpers";',
    'export const style = "body { margin: 0 }";',
    'const url = "./base.css";',
    'import.meta.glob(["./**/*", "!./*.css"]);',
    'import "./asset.svg?label=base.css";',
  ],
});
