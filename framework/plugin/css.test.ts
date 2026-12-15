import MagicString from "magic-string";
import assert from "node:assert/strict";
import test from "node:test";
import { parseAst } from "vite";

import { minifyCssTemplates, minifyTemplate } from "./css.ts";

export const verifyScopedMinification = () => {
  const result = minifyTemplate(
    [
      `
  /* Header rules */
  & {
    color: #ffffff;
    margin: 0px 0px;
  }
  > h3 {
    font-size: 16px;
  }
  @keyframes drift {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
`,
    ],
    "sample.ts",
    false,
  );

  assert.ok(result);
  assert.equal(result.length, 1);
  assert.doesNotMatch(result[0] ?? "", /Header rules/u);
  assert.match(result[0] ?? "", /&\{color:#fff;margin:0\}/u);
  assert.match(
    result[0] ?? "",
    /@keyframes drift\{0%\{opacity:0\}to\{opacity:1\}\}/u,
  );
};

export const verifyInterpolations = () => {
  const ruleHole = minifyTemplate(
    ["\n  ", "\n  & { color: #000000; }\n"],
    "dark.ts",
    false,
  );

  assert.deepEqual(ruleHole, ["", "&{color:#000}"]);

  const selectorHole = minifyTemplate(
    ["\n  ", " > a { padding: 0px 4px; }\n"],
    "child.ts",
    false,
  );

  assert.ok(selectorHole);
  assert.equal(selectorHole.length, 2);
  assert.match(selectorHole[1] ?? "", />a\{padding:0 4px\}/u);

  const valueHole = minifyTemplate(["\n  & { gap: ", "; }\n"], "gap.ts", false);

  assert.deepEqual(valueHole, ["&{gap:", "}"]);
};

export const verifyGlobalScope = () => {
  const source = [
    'import { css } from "framework";',
    'export const scope = "global";',
    "export default () => css`",
    "  /* view transition */",
    "  ::view-transition { pointer-events: none; }",
    "  @keyframes leave { to { opacity: 0; } }",
    "`;",
  ].join("\n");

  const edits = new MagicString(source);
  minifyCssTemplates(edits, parseAst(source, { lang: "ts" }), "app-style.ts");
  const output = edits.toString();

  assert.doesNotMatch(output, /view transition/u);
  assert.match(output, /::view-transition\{pointer-events:none\}/u);
  assert.match(output, /@keyframes leave\{to\{opacity:0\}\}/u);
};

await test(
  "Lightning CSS minifies scoped css templates and hoisted keyframes",
  verifyScopedMinification,
);

await test(
  "Lightning CSS preserves rule, selector, and value template interpolations",
  verifyInterpolations,
);

await test(
  "Lightning CSS minifies global style modules directly",
  verifyGlobalScope,
);
