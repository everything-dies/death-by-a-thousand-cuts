import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import ts from "typescript";

import type { ScannedRoute } from "#framework/shared/types.ts";

import { locate, substitute, titleOf } from "./stories.ts";
import { hasChildComponents } from "./titles.ts";
import type { Difference, Element, Entry, Observation } from "./types.ts";

export type { Difference, Element, Entry, Observation } from "./types.ts";

export const properties = [
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "color",
  "background-color",
  "display",
  "gap",
  "padding",
  "margin",
  "border",
];

// WAI-ARIA 1.2 distinguishes states from properties such as aria-label.
export const ariaStates = [
  "aria-busy",
  "aria-checked",
  "aria-current",
  "aria-disabled",
  "aria-expanded",
  "aria-grabbed",
  "aria-hidden",
  "aria-invalid",
  "aria-pressed",
  "aria-selected",
];

export const isCanonical = ({ tags, type }: Entry) =>
  type === "story" && tags.includes("canonical");

export const matches = (
  folder: string,
  allFolders: readonly string[],
  { title }: Entry,
) => titleOf(folder, hasChildComponents(folder, allFolders)) === title;

export const address = (routes: ScannedRoute[], route: ScannedRoute) =>
  substitute(locate(routes, route));

export const isNested = (node: ts.Node): boolean => {
  const parent = node.parent;

  return Boolean(parent && (ts.isJsxElement(parent) || isNested(parent)));
};

export const usesClassName = (node: ts.Node): boolean =>
  (ts.isIdentifier(node) && node.text === "className") ||
  Boolean(ts.forEachChild(node, usesClassName));

export const hasClassName = (attribute: ts.JsxAttributeLike) =>
  ts.isJsxAttribute(attribute) &&
  attribute.name.getText() === "className" &&
  attribute.initializer &&
  usesClassName(attribute.initializer);

export const visitRoots = (roots: string[], node: ts.Node): void => {
  if (
    (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
    node.attributes.properties.some(hasClassName)
  ) {
    const element = ts.isJsxOpeningElement(node) ? node.parent : node;

    if (!isNested(element)) roots.push(node.tagName.getText());
  }

  ts.forEachChild(node, visitRoots.bind(undefined, roots));
};

export const readRoots = (file: string): string[] => {
  const roots: string[] = [];
  visitRoots(
    roots,
    ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    ),
  );

  return roots;
};

/** This function runs in the browser and receives all its inputs through Playwright. */
export const measure = ({
  ariaStates,
  folders,
  outlines,
  properties,
  scopes,
}: {
  ariaStates: string[];
  folders: string[];
  outlines: Record<string, string[]>;
  properties: string[];
  scopes: string[];
}) => {
  const elements: Element[] = [];

  for (const folder of folders) {
    const roots = Array.from(document.getElementsByClassName(folder));
    const root = roots[0];

    if (!root) continue;

    const pending = [{ element: root, position: "0" }];
    const expected = outlines[folder] ?? [];

    for (const [index, candidate] of roots.slice(1).entries()) {
      const tag = expected[index + 1];

      if (
        !tag ||
        candidate.parentElement !== root.parentElement ||
        (tag === tag.toLowerCase() && tag !== candidate.localName)
      )
        break;

      pending.push({ element: candidate, position: String(index + 1) });
    }

    const ariaStateSet = new Set(ariaStates);

    for (const { element, position } of pending) {
      const style = getComputedStyle(element);
      const values: Record<string, string> = {};
      const state: Record<string, string> = {};

      for (const property of properties)
        values[property] = style.getPropertyValue(property);

      for (const { name, value } of Array.from(element.attributes))
        if (name.startsWith("data-") || ariaStateSet.has(name))
          state[name] = value;

      const parentDisplay =
        !position.includes(".") && element.parentElement
          ? getComputedStyle(element.parentElement).display
          : undefined;

      elements.push({
        folder,
        parentDisplay,
        position,
        state,
        tag: element.localName,
        values,
      });

      for (const [index, child] of Array.from(element.children).entries()) {
        const owners = Array.from(child.classList).filter(
          scopes.includes.bind(scopes),
        );

        if (owners.length && !owners.includes(folder)) continue;

        pending.push({ element: child, position: `${position}.${index}` });
      }
    }
  }

  return elements;
};

export const wait = async () => {
  if (!window.__framework?.idle) return false;

  await window.__framework?.idle?.();
  await document.fonts.ready;

  return true;
};

export const read = async (
  page: Page,
  address: string,
  folders: string[],
  scopes: string[],
  outlines: Record<string, string[]>,
): Promise<Observation> => {
  try {
    await page.goto(address);

    if (address.includes("/iframe.html?"))
      await page.locator("body.sb-show-main").waitFor({ timeout: 15_000 });
    await page.waitForFunction(wait, undefined, { timeout: 15_000 });

    return {
      address,
      elements: await page.evaluate(measure, {
        ariaStates,
        folders,
        outlines,
        properties,
        scopes,
      }),
    };
  } catch (error) {
    return { address, elements: [], error: String(error) };
  }
};

export const find = (folder: string, { elements }: Observation) =>
  elements.some(hasFolder.bind(undefined, folder));

export const hasFolder = (folder: string, element: Element) =>
  element.folder === folder;

// CSS Display Level 3 §2.7. Computed display uses the legacy spelling where available.
export const blockify = (display: string) => {
  if (
    display === "inline" ||
    display === "inline-block" ||
    display === "inline flow" ||
    display === "inline flow-root" ||
    display.startsWith("table-") ||
    display.startsWith("ruby-")
  )
    return "block";

  if (
    display === "inline-list-item" ||
    display === "inline list-item" ||
    display === "inline flow list-item"
  )
    return "list-item";

  if (display === "ruby" || display === "inline ruby") return "block ruby";

  if (display.startsWith("inline-")) return display.slice("inline-".length);

  if (display.startsWith("inline "))
    return `block ${display.slice("inline ".length)}`;

  return display;
};

export const isLayoutContainer = (display: string | undefined) =>
  display?.split(/[ -]/).some(isLayout);

export const isLayout = (keyword: string) =>
  keyword === "flex" || keyword === "grid";

export const compare = (page: Element, story: Element) => {
  if (!isDeepStrictEqual(page.state, story.state))
    return [
      {
        kind: "content",
        page: JSON.stringify(page.state),
        position: page.position,
        property: "state",
        story: JSON.stringify(story.state),
      } satisfies Difference,
    ];

  const differences: Difference[] = [];
  const { parentDisplay, position } = page;
  const root = !position.includes(".");

  for (const property of properties) {
    const original = page.values[property] ?? "";
    const rendered = story.values[property] ?? "";

    if (original === rendered) continue;

    const context =
      root &&
      (property === "margin" ||
        (property === "display" &&
          isLayoutContainer(parentDisplay) &&
          blockify(original) === blockify(rendered)));

    differences.push({
      kind: context ? "context" : "style",
      page: original,
      position,
      property,
      story: rendered,
    });
  }

  return differences;
};

export const readPosition = ({ position }: Element) => position;

export const hasPosition = (position: string, element: Element) =>
  element.position === position;

export const describe = (
  folder: string,
  pages: Observation[],
  story: Observation | undefined,
) => {
  const page = pages.find(find.bind(undefined, folder));
  const element = page?.elements.find(hasFolder.bind(undefined, folder));
  const shown = story?.elements.find(hasFolder.bind(undefined, folder));

  const differences: Difference[] = [];

  const expected =
    page?.elements.filter(hasFolder.bind(undefined, folder)) ?? [];

  const actual =
    story?.elements.filter(hasFolder.bind(undefined, folder)) ?? [];

  const positions = new Set([
    ...expected.map(readPosition),
    ...actual.map(readPosition),
  ]);

  for (const position of positions) {
    const original = expected.find(hasPosition.bind(undefined, position));
    const rendered = actual.find(hasPosition.bind(undefined, position));

    if (!original || !rendered || original.tag !== rendered.tag)
      differences.push({
        kind: "content",
        page: original?.tag ?? "missing",
        position,
        property: "element",
        story: rendered?.tag ?? "missing",
      });
    else differences.push(...compare(original, rendered));
  }

  return {
    differences,
    folder,
    page: page?.address,
    status: !story
      ? "no canonical story"
      : story.error
        ? "story error"
        : !element
          ? "not on a page"
          : !shown
            ? "not in story"
            : differences.length
              ? "different"
              : "equal",
    story: story?.address,
    storyError: story?.error,
  };
};

export const isStyle = ({ kind }: Difference) => kind === "style";

export const fails = ({ differences, status }: ReturnType<typeof describe>) =>
  status === "no canonical story" ||
  status === "story error" ||
  status === "not in story" ||
  differences.some(isStyle);

export const hasError = ({ error }: Observation) => Boolean(error);
