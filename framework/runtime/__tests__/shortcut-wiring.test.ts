import {
  resolveOptions,
  transformComponentIdentity,
} from "#framework/plugin/index.ts";

export function checkCall() {
  const result = transformComponentIdentity(
    "export default ({ className }) => <section className={className} />;",
    "/app/src/components/products/render.tsx",
    "components/products",
    "render",
    true,
    {
      className: "components/products",
      compileMessages: false,
      dir: "/app/src/components/products",
      handlers: "/app/src/components/products/handlers.ts",
      i18n: "/app/src/components/products/i18n.ts",
      names: ["className"],
      options: resolveOptions({
        root: "/app/src",
        runtime: "/app/framework/runtime/index.ts",
      }),
      shortcutsFile: "/app/src/components/products/shortcuts.ts",
      sources: ["i18n"],
      translations: [],
    },
  );

  if (!result) throw new Error("No transformed render");
  expect(result.code).not.toContain("@tanstack/react-hotkeys");
  expect(result.code).toContain("shortcut-loader.tsx");
  expect(
    result.code.match(/createShortcutElement_\(ShortcutRegistration_/g),
  ).toHaveLength(1);
  expect(result.code.indexOf("const handled_")).toBeLessThan(
    result.code.indexOf("const shortcuts_"),
  );
  expect(result.code).toMatch(
    /declareShortcuts_\(\{[\s\S]*handlers: handlers_[\s\S]*pending: pending_/,
  );
  expect(result.code).toContain('path: "components/products"');
  expect(result.code).toContain("ShortcutFragment_, null,");
  expect(result.code).toContain(", shortcuts_)");
}

test(
  "the compiler emits a deferred registration beside the view after wrapped handlers",
  checkCall,
);
