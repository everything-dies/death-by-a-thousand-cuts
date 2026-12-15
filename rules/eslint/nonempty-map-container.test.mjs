import { RuleTester } from "eslint";
import { describe, it } from "node:test";
import tseslint from "typescript-eslint";

import rule from "./nonempty-map-container.mjs";

RuleTester.describe = describe;

RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: { parser: tseslint.parser },
});

tester.run("nonempty-map-container", rule, {
  invalid: [
    "<ul>{rows.map(item)}</ul>",
    "rows.length && <ul>{rows.map(item)}</ul>",
    "rows.length && rows.length > 0 && <ul>{rows.map(item)}</ul>",
    "!!other.length && <ul>{rows.map(item)}</ul>",
    "<ul>{!!rows.length && rows.map(item)}</ul>",
    "<ul><>{rows.map(item)}</></ul>",
    "<ul>{[...rows].map(item)}</ul>",
    "!!getRows().length && <ul>{getRows().map(item)}</ul>",
    "(Boolean) => Boolean(rows.length) && <ul>{rows.map(item)}</ul>",
  ].map((code) => ({
    code,
    errors: [{ messageId: "missingGuard" }],
    filename: "render.tsx",
  })),
  valid: [
    "!!figures.length && <dl>{figures.map(figure => <div />)}</dl>",
    "rows.length > 0 && <section><ul>{rows.map(item)}</ul></section>",
    "Boolean(group.rows.length) && <ul>{group.rows.map(item)}</ul>",
    "rows.length ? <ul>{rows.map(item)}</ul> : null",
    "!rows.length ? null : <ul>{rows.map(item)}</ul>",
    "<ul>{[1, 2].map(item)}</ul>",
    "<>{rows.map(item)}</>",
    "<List items={rows.map(item)} />",
  ].map((code) => ({ code, filename: "render.tsx" })),
});
