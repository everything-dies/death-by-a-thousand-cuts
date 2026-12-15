import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";

import { usesSearch } from "./search-routes.ts";

export const removeDirectory = (root: string) =>
  rmSync(root, { force: true, recursive: true });

export const createTree = (t: TestContext, files: Record<string, string>) => {
  const root = realpathSync(
    mkdtempSync(path.join(tmpdir(), "framework-search-")),
  );

  t.after(removeDirectory.bind(undefined, root));

  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(root, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  }

  return root;
};

export const verifySearchDetection = (t: TestContext) => {
  const root = createTree(t, {
    "components/dynamic/helpers/child.ts":
      'import { useSearchParams } from "react-router"; export const read = () => useSearchParams();',
    "components/dynamic/render.tsx":
      'export const load = () => import("./helpers/child"); export default () => null;',
    "components/marker/render.tsx":
      "export default ({ search }: { search: unknown }) => Boolean(search);",
    "components/pathname/render.tsx":
      "export default ({ routes: { location: { pathname } } }: { routes: { location: { pathname: string } } }) => pathname;",
    "components/plain/render.tsx": "export default () => null;",
    "components/query/render.tsx":
      "export default ({ routes: { location: { search } } }: { routes: { location: { search: string } } }) => search;",
  });

  assert.equal(usesSearch(root, path.join(root, "components/plain")), false);
  assert.equal(usesSearch(root, path.join(root, "components/pathname")), false);
  assert.equal(usesSearch(root, path.join(root, "components/marker")), true);
  assert.equal(usesSearch(root, path.join(root, "components/query")), true);
  assert.equal(usesSearch(root, path.join(root, "components/dynamic")), true);
};

await test(
  "usesSearch distinguishes search reads from pathname-only location reads",
  verifySearchDetection,
);
