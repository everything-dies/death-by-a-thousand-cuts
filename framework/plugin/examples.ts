import { transformSync } from "@babel/core";
import type { NodePath, types } from "@babel/core";
import path from "node:path";
import type { Plugin } from "vite";

export const contains = (owner: NodePath, reference: NodePath) =>
  reference.getAncestry().includes(owner);

export const owns = (owner: NodePath, reference: NodePath) =>
  contains(owner, reference) ||
  (reference.isExportNamedDeclaration() && contains(reference, owner));

export const collect = (
  program: NodePath<types.Program>,
  names: Set<string>,
  reference: NodePath<types.Identifier | types.JSXIdentifier>,
) => {
  const name = reference.node.name;

  if (
    program.scope.hasOwnBinding(name) &&
    reference.scope.getBinding(name) === program.scope.getOwnBinding(name)
  )
    names.add(name);
};

/** Remove the example's unused dependencies through Babel's lexical bindings. */
export const remove = (program: NodePath<types.Program>, name: string) => {
  program.scope.crawl();
  const binding = program.scope.getOwnBinding(name);

  if (
    !binding ||
    binding.constantViolations.length ||
    !binding.referencePaths.every(owns.bind(undefined, binding.path))
  )
    return;

  const dependencies = new Set<string>();
  binding.path.traverse({
    ReferencedIdentifier: collect.bind(undefined, program, dependencies),
  });
  const parent = binding.path.parentPath;

  if (parent?.isImportDeclaration() && parent.node.specifiers.length === 1)
    parent.remove();
  else binding.path.remove();

  for (const dependency of dependencies) remove(program, dependency);
};

export const strip = (program: NodePath<types.Program>) => {
  const binding = program.scope.getOwnBinding("examples");

  if (binding?.path.parentPath?.parentPath?.isExportNamedDeclaration())
    remove(program, "examples");
};

export const rewrite = () => ({ visitor: { Program: strip } });

export const keeps = ({ name }: Pick<Plugin, "name">) =>
  name === "framework:stories" || name === "vitest:config";

export const applies: NonNullable<Plugin["applyToEnvironment"]> = (
  environment,
) => !environment.getTopLevelConfig().plugins.some(keeps);

export function transform(root: string, code: string, file: string) {
  if (
    !file.startsWith(`${root}${path.sep}components${path.sep}`) ||
    !/[/\\]props(?:[/\\]index)?\.[jt]sx?$/.test(file) ||
    !code.includes("examples")
  )
    return null;

  const output = transformSync(code, {
    babelrc: false,
    configFile: false,
    filename: file,
    parserOpts: {
      plugins: /[jt]sx$/.test(file) ? ["typescript", "jsx"] : ["typescript"],
    },
    plugins: [rewrite],
    sourceMaps: true,
  });

  if (!output || output.code === undefined || output.code === null)
    throw new Error(`${file}: could not remove story examples`);

  return { code: output.code, map: output.map };
}

export default (options: { root: string }): Plugin => ({
  applyToEnvironment: applies,
  enforce: "pre",
  name: "framework:examples",
  transform: transform.bind(undefined, path.resolve(options.root)),
});
