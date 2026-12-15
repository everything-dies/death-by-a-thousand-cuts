const path = require("node:path");

const exportsOf = require("./exports.cjs");
const folders = require("./folders.cjs");
const markers = require("./marker-shape.cjs");

/** @type {typeof import("typescript")} */
const typescript = folders.typescriptFor(__dirname);

/** @param {import("typescript").SourceFile} source @param {string} root @param {string} layer
 * @param {import("./types.ts").CreateDiagnostic} create
 * @param {import("./types.ts").Diagnostic[]} issues
 */
const check = (source, root, layer, create, issues) => {
  if (
    ![
      "async",
      "error",
      "handlers",
      "placeholder",
      "props",
      "render",
      "state",
    ].includes(layer)
  )
    return;

  const declared = folders.readParameters(
    path.relative(root, path.dirname(source.fileName)),
  );

  for (const callable of exportsOf.read(
    typescript,
    source,
    layer === "handlers",
  )) {
    const binding = markers.read(callable, "params");

    if (
      !binding ||
      !typescript.isObjectBindingPattern(binding.name) ||
      binding.initializer
    )
      continue;

    for (const element of binding.name.elements) {
      if (!markers.isExplicit(element)) continue;
      const key = element.propertyName ?? element.name;
      const name = markers.readKey(source, key);

      if (!declared.includes(name))
        issues.push(
          create(
            source,
            key,
            "framework/route-parameter",
            `params.${name} has no :${name} route folder above this ${layer === "async" ? "read" : "layer"}.`,
            `Remove params.${name}, or place this layer below routes/:${name}.`,
          ),
        );
    }
  }
};

module.exports = { check, typescript };
