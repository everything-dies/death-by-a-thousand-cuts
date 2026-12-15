import { transformSync } from "@babel/core";
import compiler from "babel-plugin-react-compiler";
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";
import { parseAst } from "vite";

import { hasDefaultExport, runtimeExports } from "./exports.ts";
import { compileRender, put, rootOf } from "./fixture.ts";
import framework, {
  featuresOf,
  resolveOptions,
  transformComponentIdentity,
} from "./index.ts";

await test("anonymous rendered layers get a stable identity for React Fast Refresh", () => {
  for (const layer of ["render", "placeholder", "error"]) {
    const source =
      "export default ({ className }) => <main className={className} />;";

    const result = transformComponentIdentity(
      source,
      `/app/src/components/app/${layer}.tsx`,
      "components/app",
      layer,
    );

    assert.ok(result);
    assert.match(
      result.code,
      new RegExp(`const Framework_components_app_${layer}_ =`),
    );
    assert.ok(
      result.code.includes(
        layer === "render"
          ? "export default memo_(Framework_components_app_render_);"
          : `export default Framework_components_app_${layer}_;`,
      ),
    );
  }
});

await test("production output names the render for React Compiler, without development-only metadata", () => {
  const source =
    "export default ({ className }) => <section className={className} />;";

  const result = transformComponentIdentity(
    source,
    "/app/src/components/app/render.tsx",
    "components/app",
    "render",
    false,
  );

  assert.ok(result);
  assert.match(result.code, /const Framework_components_app_render_ = \(/);
  assert.match(
    result.code,
    /export default memo_\(Framework_components_app_render_\);/,
  );
  assert.doesNotMatch(result.code, /displayName/);
});

// React Compiler compiles only a function it can tell is a component. A render
// exported as `memo_((props) => …)`, or as an unnamed arrow, was left as it was.
await test("React Compiler compiles every layer the framework names, in dev and in production", () => {
  const source =
    "export default ({ items }) => <ul>{items.map((item) => <li key={item}>{item}</li>)}</ul>;";

  for (const layer of ["render", "placeholder", "error"])
    for (const identify of [true, false]) {
      const result = transformComponentIdentity(
        source,
        `/app/src/components/app/${layer}.tsx`,
        "components/app",
        layer,
        identify,
      );

      assert.ok(result);

      const compiled = transformSync(result.code, {
        babelrc: false,
        configFile: false,
        filename: `/app/src/components/app/${layer}.tsx`,
        parserOpts: { plugins: ["jsx", "typescript"] },
        plugins: [compiler],
      });

      assert.match(
        compiled?.code ?? "",
        /\b_c\(\d+\)/,
        `${layer}, ${identify ? "dev" : "production"}`,
      );
    }
});

await test("generated bindings use suffixes and avoid consumer names", () => {
  const file = "/app/src/components/app/render.tsx";

  const source = String.raw`
export const Framework_components_app_render_ = 1;
export const incomingPr\u006fps_ = 2;
export default ({ className, i18n }) => {
  const useLocale_ = "consumer";
  const useLocale_2 = "also consumer";
  return <main className={className} aria-busy={false}>{useLocale_}{useLocale_2}{incomingProps_}{i18n.title}</main>;
};`;

  const result = transformComponentIdentity(
    source,
    file,
    "components/app",
    "render",
    true,
    {
      className: "components/app",
      compileMessages: false,
      dir: "/app/src/components/app",
      i18n: "/app/src/components/app/i18n.ts",
      names: ["className", "i18n"],
      options: resolveOptions({
        root: "/app/src",
        runtime: "/framework/runtime/index.ts",
      }),
      sources: ["i18n"],
      translations: [],
    },
  );

  assert.ok(result);
  // The layer takes react-intl's own `intl` from its folder's provider; nothing is handed to it.
  assert.match(
    result.code,
    /const Framework_components_app_render_2 = \(incomingProps_2\) =>/,
  );
  assert.match(
    result.code,
    /import \{ useIntl as useIntl_ \} from "react-intl";/,
  );
  assert.doesNotMatch(
    result.code,
    /useLocale as|useSuspenseQuer|useDeferredValue|currentLocale|words/,
  );
  assert.match(result.code, /aria-busy=\{false\}/);
  assert.match(result.code, /const intl_ = useIntl_\(\)/);
  assert.doesNotMatch(result.code, /const locale_ = intl_\.locale/);
  assert.match(result.code, /const i18n_ = translate_\(intl_\)/);
  assert.match(result.code, /const \{ className, i18n \} =/);
  assert.match(result.code, /className: className_/);
  assert.match(result.code, /i18n: i18n_/);
  assert.match(
    result.code,
    /\{useLocale_\}\{useLocale_2\}\{incomingProps_\}\{i18n.title\}/,
  );
  assert.match(
    result.code,
    /export default memo_\(Framework_components_app_render_2\);/,
  );
});

// The slop scan of 2026-11-30: the parser keeps an arrow body's parentheses, so the
// generated block takes the whole body, parenthesized or not.
await test("a layer's expression body, in parentheses or not, ends up inside the generated block", () => {
  const sources = [
    "export default ({ className, i18n }) => (\n  <main className={className}>{i18n.title}</main>\n);\n",
    "export default ({ className, i18n }) => <main className={className}>{i18n.title}</main>;\n",
  ];

  for (const source of sources) {
    const result = transformComponentIdentity(
      source,
      "/app/src/components/app/render.tsx",
      "components/app",
      "render",
      true,
      {
        className: "components/app",
        compileMessages: false,
        dir: "/app/src/components/app",
        i18n: "/app/src/components/app/i18n.ts",
        names: ["className", "i18n"],
        options: resolveOptions({
          root: "/app/src",
          runtime: "/framework/runtime/index.ts",
        }),
        sources: ["i18n"],
        translations: [],
      },
    );

    assert.ok(result);
    assert.doesNotThrow(() => parseAst(result.code, { lang: "tsx" }), source);
    assert.match(result.code, /return \(?\s*<main className=\{className\}>/);
  }
});

export const checkExports = (context: TestContext) => {
  const root = rootOf(context);
  const file = path.join(root, "components/app/async.ts");

  const refused = [
    "export default function read({ services }) { return services; }",
    "const read = ({ services }) => services; export default read;",
    "const read = ({ services }) => services; export { read as default };",
    "export default (({ services }) => services);",
    "export function read({ services }) { return services; }",
    "export async function read({ services }) { return services; }",
    "export let read = ({ services }) => services;",
    "export var read = ({ services }) => services;",
    "const read = ({ services }) => services; export { read };",
    'export { read } from "./other";',
  ];

  for (const source of refused) {
    put(root, ["components/app/async.ts", source]);
    assert.equal(
      featuresOf(root, path.dirname(file)).async.callable,
      false,
      source,
    );
    assert.equal(hasDefaultExport(source, file), false, source);
    assert.equal(
      transformComponentIdentity(source, file, "components/app"),
      null,
      source,
    );
    assert.deepEqual(runtimeExports(source, file), [], source);
  }

  const source =
    "export default async ({ services }) => services.read(); export const save = ({ services }) => services.save(); export type Result = string;";

  put(root, ["components/app/async.ts", source]);
  assert.equal(featuresOf(root, path.dirname(file)).async.callable, true);
  assert.equal(hasDefaultExport(source, file), true);
  assert.deepEqual(runtimeExports(source, file), [["save", "save"]]);
};

await test(
  "planning and transforms read only default arrows and named constants",
  checkExports,
);

export const checkShortcuts = (context: TestContext) => {
  const root = rootOf(context, {
    "components/probe/handlers.ts":
      "export const next = () => () => undefined;",
    "components/probe/i18n.ts": 'export default { next: "Next page" };',
    "components/probe/render.tsx": "export default () => null;",
    "components/probe/shortcuts.ts":
      'export default ({ handlers: { next }, i18n: { next: label } }) => ({ "]": { label, run: next } });',
  });

  const plugin = framework({
    cwd: root,
    root,
    runtime: path.resolve(import.meta.dirname, "../runtime/index.ts"),
  });

  const output = compileRender(plugin, path.join(root, "components/probe"));

  assert.ok(output);
  assert.equal(
    output.match(/createShortcutElement_\(ShortcutRegistration_/g)?.length,
    1,
  );
  assert.ok(
    output.indexOf("const handled_") < output.indexOf("const shortcuts_"),
  );
  assert.doesNotMatch(output, /@tanstack\/react-hotkeys/);
  assert.match(output, /translate_\(intl_\)/);
  assert.match(output, /declareShortcuts_/);
};

await test(
  "folder discovery wires shortcuts after handlers even when render reads nothing",
  checkShortcuts,
);
