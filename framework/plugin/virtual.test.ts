import assert from "node:assert/strict";
import { realpathSync, symlinkSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";
import { build } from "vite";
import type { Rolldown } from "vite";

import core from "./core.ts";
import framework from "./index.ts";
import { rootOf } from "./fixture.ts";

export const identifiers: string[] = [];

// Vite owns these two modules. The framework creates no virtual modules.
export const VITE_MODULES = [
  "\0vite/modulepreload-polyfill.js",
  "\0vite/preload-helper.js",
];

export const ALLOWED: string[] = [];

export function collect(this: Pick<Rolldown.PluginContext, "getModuleIds">) {
  identifiers.push(...this.getModuleIds());
}

export const isVirtual = (identifier: string) =>
  (identifier.startsWith("\0") || identifier.startsWith("virtual:")) &&
  !VITE_MODULES.includes(identifier);

export const isStage = (identifier: string) =>
  /\/stage(?:\/index)?\.[jt]sx?(?:\?|$)/.test(identifier);

export const classify = (identifier: string) =>
  isVirtual(identifier) ? [identifier.replace(/^\0/, "")] : [];

const runtime = path.resolve(import.meta.dirname, "../runtime/index.ts");

const makeBuild = async (context: TestContext) => {
  const root = realpathSync(
    rootOf(context, {
      "index.html":
        '<html><head></head><body><script type="module" src="/src/main.tsx"></script></body></html>',
      "src/main.tsx":
        'import Root from "./components/root/render.tsx"; import { createRoot } from "react-dom/client"; createRoot(document.body).render(<Root />);',
      "src/components/root/render.tsx":
        'import App from "../app/render.tsx"; export default () => <App />;',
      "src/components/app/render.tsx":
        "export default ({ routes: { outlet } }) => outlet;",
      "src/components/app/routes/index/render.tsx":
        'import Report from "../report/render.tsx"; export default () => <Report />;',
      "src/components/app/routes/report/render.tsx":
        'export default () => <button onClick={() => import("axios").then(console.log)}>Report</button>;',
      "src/components/app/routes/report/async.ts":
        "export default async ({ services: { rates } }) => rates.read();",
      "src/components/app/routes/stock/render.tsx":
        'export default () => <button onClick={() => import("@tanstack/react-hotkeys").then(console.log)}>Stock</button>;',
      "src/components/app/routes/stock/async.ts":
        "export default async () => 1;",
      "src/services/rates/index.ts":
        "export const read = ({ clients: { rates, countries } }) => async () => [rates, countries];",
      "src/clients/rates/index.ts":
        'export default () => ({ baseUrl: "https://rates.example/" });',
      "src/clients/countries/index.ts":
        'export default () => ({ baseUrl: "https://countries.example/" });',
    }),
  );
  symlinkSync(path.resolve("node_modules"), path.join(root, "node_modules"));
  const result = await build({
    base: "/repository/",
    build: { minify: false, reportCompressedSize: false, write: false },
    configFile: false,
    logLevel: "silent",
    plugins: [
      core({ root: path.join(root, "src"), runtime }),
      framework({ cwd: root, root: "src", runtime }),
      { buildEnd: collect, name: "collect-resolved-modules" },
    ],
    resolve: { alias: { framework: runtime } },
    root,
  });

  assert.ok(!Array.isArray(result) && "output" in result);
  return result.output;
};

export const verify = () => {
  assert.equal(identifiers.some(isStage), false, "stages stay outside the app");

  for (const identifier of identifiers)
    assert.doesNotMatch(
      identifier,
      /\/fixtures\.[jt]s$|\/helpers\/examples\.[jt]s$/,
    );
  assert.deepEqual(
    [...new Set(identifiers.flatMap(classify))].sort(),
    ALLOWED,
    "the framework creates no virtual modules beyond those owned by Vite",
  );
};

export const isChunk = (
  output: Rolldown.OutputAsset | Rolldown.OutputChunk,
): output is Rolldown.OutputChunk => output.type === "chunk";

export const hasModule = (
  suffix: string,
  { moduleIds }: Rolldown.OutputChunk,
) => moduleIds.some(endsWith.bind(undefined, suffix));

export const endsWith = (suffix: string, value: string) =>
  value.endsWith(suffix);

export const matches = (
  fileName: string,
  chunk: Pick<Rolldown.OutputChunk, "fileName">,
) => chunk.fileName === fileName;

export const visit = (
  chunks: Rolldown.OutputChunk[],
  visited: Set<string>,
  fileName: string,
) => {
  if (visited.has(fileName)) return;

  const chunk = chunks.find(matches.bind(undefined, fileName));

  if (!chunk) throw new Error(`Missing build chunk: ${fileName}`);

  visited.add(fileName);
  chunk.imports.forEach(visit.bind(undefined, chunks, visited));
};

export const isHotkeys = (file: string) =>
  /\/node_modules\/@tanstack\/(?:react-)?hotkeys\//.test(file);

export const hasHotkeys = ({ moduleIds }: Rolldown.OutputChunk) =>
  moduleIds.some(isHotkeys);

export const verifyDeferred = (
  output: (Rolldown.OutputAsset | Rolldown.OutputChunk)[],
) => {
  const chunks = output.filter(isChunk);

  const report = chunks.find(hasModule.bind(undefined, "/report/render.tsx"));

  const parser = chunks.find(hasModule.bind(undefined, "/axios/lib/axios.js"));

  if (!report || !parser)
    throw new Error("Report or Axios is missing from the build");

  const initial = new Set<string>();
  visit(chunks, initial, report.fileName);

  for (const chunk of chunks) {
    if (chunk.isEntry) visit(chunks, initial, chunk.fileName);
  }

  for (const chunk of chunks) {
    if (initial.has(chunk.fileName))
      assert.equal(
        hasHotkeys(chunk),
        false,
        `${chunk.fileName} loads hotkeys at startup`,
      );
  }

  assert.ok(chunks.some(hasHotkeys), "hotkeys remain in deferred chunks");
  assert.equal(initial.has(parser.fileName), false);
  assert.ok(report.dynamicImports.includes(parser.fileName));
};

export const readHtml = (
  output: (Rolldown.OutputAsset | Rolldown.OutputChunk)[],
  name: string,
) => {
  const asset = output.find(matches.bind(undefined, name));
  assert.ok(asset?.type === "asset", `${name} exists`);

  return String(asset.source);
};

export const verifyPages = (
  output: (Rolldown.OutputAsset | Rolldown.OutputChunk)[],
) => {
  const chunks = output.filter(isChunk);
  const report = chunks.find(hasModule.bind(undefined, "/report/render.tsx"));

  const stockLoader = chunks.find(
    hasModule.bind(undefined, "/routes/components/app/routes/stock/loader.js"),
  );

  assert.ok(report);
  assert.ok(stockLoader);

  const initial = new Set<string>();
  visit(chunks, initial, report.fileName);
  const html = readHtml(output, "report.html");
  const stock = readHtml(output, "stock.html");

  for (const file of initial) {
    if (chunks.find(matches.bind(undefined, file))?.isEntry) continue;
    assert.ok(html.includes(`href="/repository/${file}"`), file);
  }

  assert.equal((html.match(/rel="preconnect"/g) ?? []).length, 2);
  assert.ok(
    html.includes('rel="preconnect" crossorigin href="https://rates.example"'),
  );
  assert.ok(
    html.includes(
      'rel="preconnect" crossorigin href="https://countries.example"',
    ),
  );
  assert.ok(stock.includes(`href="/repository/${stockLoader.fileName}"`));
  assert.ok(!stock.includes(`href="/repository/${report.fileName}"`));
  assert.ok(!stock.includes('rel="preconnect"'));
};

await test("the framework build keeps route HTML isolated and preserves deferred imports", async (context) => {
  const output = await makeBuild(context);
  await context.test("no extra virtual modules", verify);
  await context.test("route chunks defer Axios and hotkeys", () =>
    verifyDeferred(output),
  );
  await context.test(
    "route documents preload their own chunks and origins",
    () => verifyPages(output),
  );
});
