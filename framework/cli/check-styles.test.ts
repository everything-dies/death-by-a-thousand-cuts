import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { inspect, matches, readSubjects } from "./check-styles.ts";

await test("subjects use the last compound, including classes and attributes", () => {
  const [subject] = readSubjects(
    'section > .amount[data-kind="total"]:hover::before',
  );

  assert.ok(subject);
  assert.equal(
    matches(subject, {
      attributes: { class: "amount", "data-kind": "total" },
      tag: "div",
    }),
    true,
  );
  assert.equal(matches(subject, { attributes: {}, tag: "section" }), false);
  assert.equal(
    matches(subject, { attributes: { class: "amount" }, tag: "div" }),
    false,
  );
});

await test("styles and skins report child subjects but allow the parent's own markup", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "check-styles-"));
  const parent = path.join(root, "components/parent");
  const child = path.join(parent, "components/child");
  const skin = path.join(parent, "style/skins/default");
  mkdirSync(child, { recursive: true });
  mkdirSync(skin, { recursive: true });
  writeFileSync(
    path.join(parent, "render.tsx"),
    "export default () => <section><p /></section>",
  );
  writeFileSync(
    path.join(child, "render.tsx"),
    'export default () => <dl><dt className="label" /><dd /><p /></dl>',
  );
  writeFileSync(
    path.join(parent, "style.ts"),
    'import { css } from "framework"; export default () => css`@keyframes pulse { 0% { opacity: 0; } 100% { opacity: 1; } } dl { dt { color: red; } } p { margin: 0; }`;',
  );
  writeFileSync(
    path.join(skin, "index.ts"),
    'import { css } from "framework"; export default () => css`.label { color: blue; }`;',
  );

  try {
    const violations = await inspect(root);
    assert.deepEqual(
      violations.map(({ rule }) => rule),
      ["dl", "dl { dt }", ".label"],
    );
    assert.ok(
      violations.every(
        ({ descendant, folder }) => folder === parent && descendant === child,
      ),
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

await test("functional subjects use their selector identities", () => {
  const [subject] = readSubjects(":is(dt, .label):not(.muted)");
  assert.ok(subject);
  assert.equal(matches(subject, { attributes: {}, tag: "dt" }), true);
  assert.equal(
    matches(subject, { attributes: { class: "label" }, tag: "div" }),
    true,
  );
  assert.equal(
    matches(subject, { attributes: { class: "muted" }, tag: "dt" }),
    false,
  );
});
