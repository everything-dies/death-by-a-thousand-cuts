import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import ts from "typescript";

import { prepare } from "#framework/plugin/forms.ts";

export function verifyFactory() {
  const root = mkdtempSync(path.join(os.tmpdir(), "form-defaults-"));
  const directory = path.join(root, "forms/product");
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    path.join(directory, "index.ts"),
    "export default ({ routes: { data } }) => ({ title: data.title });",
  );
  writeFileSync(path.join(directory, "schema.ts"), "export default schema;");

  try {
    const result = prepare(
      {
        dir: root,
        names: ["forms"],
        options: {
          cwd: root,
          root,
          runtime: path.resolve("framework/runtime/index.ts"),
          types: path.join(root, "types"),
        },
      },
      (name) => name,
    );

    const source = ts.createSourceFile(
      "render.tsx",
      "",
      ts.ScriptTarget.Latest,
    );

    const code = result.body
      .map((statement) =>
        ts
          .createPrinter()
          .printNode(ts.EmitHint.Unspecified, statement, source),
      )
      .join("\n");

    expect(code).toContain("const formRead_product = useFormData(FormData);");
    expect(code).toContain("initializeForm(formDefaults_product");
    expect(code).toContain("data: formRead_product");
    expect(code).toContain("defaultValues: formValues_product");
    expect(code).toContain("formValues_product");
    expect(result.values).toHaveLength(1);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

test(
  "the form compiler evaluates a defaults factory against caller properties and the folder read",
  verifyFactory,
);
