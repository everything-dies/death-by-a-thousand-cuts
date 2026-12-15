const exportsOf = require("./exports.cjs");
const { typescriptFor } = require("./folders.cjs");

/** @type {typeof import("typescript")} */
const typescript = typescriptFor(__dirname);

const readKey = exportsOf.readKey.bind(undefined, typescript);

const isNamed = exportsOf.matchesKey.bind(undefined, typescript);

/** @param {import("typescript").ArrowFunction} callable @param {string} name */
const read = (callable, name) => {
  const pattern = callable.parameters[0]?.name;

  return pattern && typescript.isObjectBindingPattern(pattern)
    ? pattern.elements.find(
        isNamed.bind(undefined, callable.getSourceFile(), name),
      )
    : undefined;
};

/** @param {import("typescript").BindingElement} element */
const isExplicit = (element) =>
  !element.dotDotDotToken &&
  (!element.propertyName ||
    !typescript.isComputedPropertyName(element.propertyName));

/** @param {import("typescript").SourceFile} source @param {string} layer
 * @param {import("./types.ts").CreateDiagnostic} create
 * @param {import("./types.ts").Diagnostic[]} issues
 */
const check = (source, layer, create, issues) => {
  const markers = [
    "flags",
    "params",
    "search",
    ...(layer === "async" || layer === "state" ? ["acl"] : []),
    ...(layer === "state" ? ["forms"] : []),
  ];

  for (const callable of exportsOf.read(
    typescript,
    source,
    ["async", "handlers", "state"].includes(layer),
  ))
    for (const marker of markers) {
      const binding = read(callable, marker);

      if (!binding) continue;

      const invalid =
        !typescript.isObjectBindingPattern(binding.name) || binding.initializer;

      const children = typescript.isObjectBindingPattern(binding.name)
        ? binding.name.elements
        : [];

      const malformed = children.filter(isMalformed);

      if (invalid)
        issues.push(
          create(
            source,
            binding.propertyName ?? binding.name,
            "framework/marker-shape",
            `destructure ${marker} by name.`,
            `Use ${marker}: { name }, with the names this layer reads.`,
          ),
        );
      else
        for (const element of malformed)
          issues.push(
            create(
              source,
              element.propertyName ?? element,
              "framework/marker-shape",
              `destructure ${marker} by name without rest or computed keys.`,
              `Replace this binding with an explicit name, such as ${marker}: { name }.`,
            ),
          );
    }
};

const isMalformed = (element) => !isExplicit(element);

module.exports = {
  check,
  isExplicit,
  isMalformed,
  isNamed,
  read,
  readKey,
  typescript,
};
