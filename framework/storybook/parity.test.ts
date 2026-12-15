import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  ariaStates,
  blockify,
  describe,
  fails,
  measure,
  readRoots,
} from "./parity.ts";
import type { Element, Observation } from "./parity.ts";

export const observe = (elements: Element[]): Observation => ({
  address: "/stock",
  elements,
});

export const render = (position: string, color: string): Element => ({
  folder: "figure",
  position,
  state: {},
  tag: "dt",
  values: { color },
});

await test("parity fails for a style difference at a matching descendant", () => {
  const page = observe([render("0", "black"), render("0.0", "blue")]);

  const story = observe([render("0.0", "red"), render("0", "black")]);
  const report = describe("figure", [page], story);
  assert.deepEqual(report.differences, [
    {
      kind: "style",
      page: "blue",
      position: "0.0",
      property: "color",
      story: "red",
    },
  ]);
  assert.ok(fails(report));
});

await test("unmatched tags and positions are content differences", () => {
  const page = observe([render("0", "black"), render("0.0", "blue")]);

  const story = observe([
    { ...render("0", "red"), tag: "dd" },
    render("0.1", "red"),
  ]);

  const report = describe("figure", [page], story);

  assert.deepEqual(report.differences, [
    {
      kind: "content",
      page: "dt",
      position: "0",
      property: "element",
      story: "dd",
    },
    {
      kind: "content",
      page: "dt",
      position: "0.0",
      property: "element",
      story: "missing",
    },
    {
      kind: "content",
      page: "missing",
      position: "0.1",
      property: "element",
      story: "dt",
    },
  ]);
  assert.ok(!fails(report));
  assert.ok(fails(describe("figure", [page], undefined)));
  assert.ok(
    fails(describe("figure", [page], { ...story, error: "navigation" })),
  );
});

await test("parity fails when the story omits its folder", () => {
  const page = observe([render("0", "black")]);
  const report = describe("figure", [page], observe([]));

  assert.equal(report.status, "not in story");
  assert.ok(fails(report));
});

await test("changed ARIA and data attributes make a content difference", () => {
  const original = {
    ...render("0", "white"),
    state: { "aria-pressed": "true", "data-hovered": "", "data-tone": "blue" },
  };

  for (const state of [
    { ...original.state, "aria-pressed": "false" },
    { ...original.state, "data-tone": "red" },
    { "aria-pressed": "true", "data-tone": "blue" },
  ]) {
    const story = observe([{ ...render("0", "red"), state }]);
    const report = describe("figure", [observe([original])], story);

    assert.deepEqual(report.differences, [
      {
        kind: "content",
        page: JSON.stringify(original.state),
        position: "0",
        property: "state",
        story: JSON.stringify(state),
      },
    ]);
    assert.ok(!fails(report));
  }
});

await test("equal state still requires equal styles regardless of attribute order", () => {
  const original = {
    ...render("0", "white"),
    state: { "aria-current": "page", "data-selected": "" },
  };

  const shown = {
    ...render("0", "red"),
    state: Object.fromEntries(Object.entries(original.state).reverse()),
  };

  const report = describe("figure", [observe([original])], observe([shown]));

  assert.deepEqual(report.differences, [
    {
      kind: "style",
      page: "white",
      position: "0",
      property: "color",
      story: "red",
    },
  ]);
  assert.ok(fails(report));
});

await test("only root margins and equivalent blockified displays are context", () => {
  const original = {
    ...render("1", "black"),
    parentDisplay: "inline-grid",
    values: { display: "flex", margin: "10px" },
  };

  const rendered = {
    ...original,
    values: { display: "inline-flex", margin: "0px" },
  };

  const story = observe([rendered]);
  const report = describe("figure", [observe([original])], story);

  assert.deepEqual(report.differences, [
    {
      kind: "context",
      page: "flex",
      position: "1",
      property: "display",
      story: "inline-flex",
    },
    {
      kind: "context",
      page: "10px",
      position: "1",
      property: "margin",
      story: "0px",
    },
  ]);
  assert.ok(!fails(report));
  assert.ok(
    fails(
      describe(
        "figure",
        [observe([{ ...original, parentDisplay: "block" }])],
        story,
      ),
    ),
  );
  assert.ok(
    fails(
      describe(
        "figure",
        [observe([{ ...original, values: { display: "grid" } }])],
        story,
      ),
    ),
  );
  assert.ok(
    fails(
      describe(
        "figure",
        [observe([{ ...original, position: "1.0" }])],
        observe([{ ...rendered, position: "1.0" }]),
      ),
    ),
  );
});

await test("blockification retains inner layout and leaves box suppression alone", () => {
  for (const [display, expected] of Object.entries({
    contents: "contents",
    "flow-root": "flow-root",
    inline: "block",
    "inline-block": "block",
    "inline-flex": "flex",
    "inline-grid": "grid",
    "inline-list-item": "list-item",
    "inline-table": "table",
    none: "none",
    "table-cell": "block",
  }))
    assert.equal(blockify(display), expected, display);
});

await test("measurement visits owned descendants and stops at another folder", () => {
  const documentBefore = Object.getOwnPropertyDescriptor(
    globalThis,
    "document",
  );

  const styleBefore = Object.getOwnPropertyDescriptor(
    globalThis,
    "getComputedStyle",
  );

  const label = {
    attributes: [
      { name: "aria-selected", value: "false" },
      { name: "aria-label", value: "Inventory" },
      { name: "data-selected", value: "" },
      { name: "id", value: "inventory" },
    ],
    children: [],
    classList: [],
    localName: "dt",
  };

  const child = { children: [label], classList: ["child"], localName: "div" };

  const root = {
    attributes: [{ name: "aria-busy", value: "true" }],
    children: [label, child],
    classList: ["figure"],
    localName: "dl",
    parentElement: { localName: "main" },
  };

  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { getElementsByClassName: () => [root] },
  });
  Object.defineProperty(globalThis, "getComputedStyle", {
    configurable: true,
    value: (element: { localName: string }) => ({
      display: element.localName === "main" ? "grid" : "block",
      getPropertyValue: () => "blue",
    }),
  });

  try {
    assert.deepEqual(
      measure({
        ariaStates,
        folders: ["figure"],
        outlines: { figure: ["dl"] },
        properties: ["color"],
        scopes: ["figure", "child"],
      }),
      [
        {
          folder: "figure",
          parentDisplay: "grid",
          position: "0",
          state: { "aria-busy": "true" },
          tag: "dl",
          values: { color: "blue" },
        },
        {
          folder: "figure",
          parentDisplay: undefined,
          position: "0.0",
          state: { "aria-selected": "false", "data-selected": "" },
          tag: "dt",
          values: { color: "blue" },
        },
      ],
    );
  } finally {
    if (documentBefore)
      Object.defineProperty(globalThis, "document", documentBefore);
    else Reflect.deleteProperty(globalThis, "document");

    if (styleBefore)
      Object.defineProperty(globalThis, "getComputedStyle", styleBefore);
    else Reflect.deleteProperty(globalThis, "getComputedStyle");
  }
});

await test("measurement includes fragment roots before the next repeated instance", () => {
  const documentBefore = Object.getOwnPropertyDescriptor(
    globalThis,
    "document",
  );

  const styleBefore = Object.getOwnPropertyDescriptor(
    globalThis,
    "getComputedStyle",
  );

  const parent = {};

  const status = {
    attributes: [],
    children: [],
    classList: ["pins"],
    localName: "p",
    parentElement: parent,
  };

  const markers = {
    attributes: [],
    children: [],
    classList: ["pins"],
    localName: "div",
    parentElement: parent,
  };

  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { getElementsByClassName: () => [status, markers, status] },
  });
  Object.defineProperty(globalThis, "getComputedStyle", {
    configurable: true,
    value: () => ({ getPropertyValue: () => "blue" }),
  });

  try {
    assert.deepEqual(
      measure({
        ariaStates,
        folders: ["pins"],
        outlines: { pins: ["p", "div"] },
        properties: ["color"],
        scopes: ["pins"],
      }).map(({ position, tag }) => ({ position, tag })),
      [
        { position: "0", tag: "p" },
        { position: "1", tag: "div" },
      ],
    );
  } finally {
    if (documentBefore)
      Object.defineProperty(globalThis, "document", documentBefore);
    else Reflect.deleteProperty(globalThis, "document");

    if (styleBefore)
      Object.defineProperty(globalThis, "getComputedStyle", styleBefore);
    else Reflect.deleteProperty(globalThis, "getComputedStyle");
  }
});

await test("render outlines keep repeated roots and exclude nested component scopes", () => {
  const folder = mkdtempSync(path.join(tmpdir(), "parity-outline-"));
  const file = path.join(folder, "render.tsx");
  writeFileSync(
    file,
    "export default ({ className }) => <><p className={className} /><p className={className}><span className={className} /></p></>;",
  );

  try {
    assert.deepEqual(readRoots(file), ["p", "p"]);
  } finally {
    rmSync(folder, { force: true, recursive: true });
  }
});
