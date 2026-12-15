import path from "node:path";
import typescript from "typescript";
import type { Plugin, Rolldown } from "vite";

import diagnostics from "#framework/shared/diagnostics.cjs";
import folders from "#framework/shared/folders.cjs";

/** Validate authored positions before marker transforms insert imports and bindings. */
export default ({ root }: { root: string }): Plugin => {
  const resolved = path.resolve(root);

  function check(
    this: Rolldown.TransformPluginContext,
    code: string,
    id: string,
  ) {
    const [file = id, query] = id.split("?");

    if (
      query ||
      !file.startsWith(resolved + path.sep) ||
      !folders.CODE.test(file)
    )
      return;

    const source = typescript.createSourceFile(
      file,
      code,
      typescript.ScriptTarget.Latest,
      true,
    );

    const [issue] = diagnostics.collect(source, resolved);

    if (issue) this.error(diagnostics.toVite(issue));
  }

  return {
    enforce: "pre",
    name: "framework:diagnostics",
    transform: { handler: check, order: "pre" },
  };
};
