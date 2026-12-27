import {
  MacroTransformError,
  transformSource,
} from "@everything-dies/paso-inferior/transform";
import type { ExternalFormConfig } from "@everything-dies/paso-inferior/transform";
import MagicString from "magic-string";
import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import type { Plugin, Rolldown } from "vite";

import diagnostics from "#framework/shared/diagnostics.cjs";
import bindings from "#framework/shared/field-binding.cjs";
import folders from "#framework/shared/folders.cjs";

import { reserve } from "./exports.ts";
import {
  assignment,
  call,
  constant,
  dynamicImport,
  functionOf,
  identifier,
  importStatement,
  member,
  object,
  printer,
  property,
} from "./syntax.ts";
import type { Alias, LayerInputs } from "./types.ts";

export const prepare = (
  { dir, names, options }: Pick<LayerInputs, "dir" | "names" | "options">,
  alias: Alias,
) => {
  const forms = select(dir, names);

  const setup: ts.Statement[] = forms.length
    ? [
        importStatement("@everything-dies/paso-inferior", {
          named: [["createFormControl", alias("createFormControl")]],
        }),
        importStatement("react", {
          named: [
            ["createElement", alias("createFormElement")],
            ["Fragment", alias("FormFragment")],
            ["useState", alias("useState")],
            ["useId", alias("useFormId")],
          ],
        }),
        importStatement(path.join(path.dirname(options.runtime), "forms.ts"), {
          named: [
            ["bind", alias("bindForm")],
            ["initialize", alias("initializeForm")],
            ["Mount", alias("MountForm")],
            ["resolve", alias("resolveForm")],
          ],
        }),
      ]
    : [];

  if (forms.some(hasFactory)) {
    const features = folders.featuresOf(options.root, dir);

    const ownContext =
      features.async.callable &&
      path.basename(path.dirname(dir)) !== "routes" &&
      features.async.file;

    setup.push(
      importStatement("react", { named: [["use", alias("useFormData")]] }),
      ownContext
        ? importStatement(ownContext, {
            named: [["framework:data", alias("FormData")]],
          })
        : importStatement(
            path.join(path.dirname(options.runtime), "route.ts"),
            {
              named: [["RouteData", alias("FormData")]],
            },
          ),
    );
  }

  const body: ts.Statement[] = [];
  const entries: ts.PropertyAssignment[] = [];
  const mounts: ts.Expression[] = [];

  for (const { defaults, name, options: formOptions, schema } of forms) {
    const identifierOfForm = alias(`formId_${name}`);
    const seed = alias(`formDefaults_${name}`);
    const values = alias(`formValues_${name}`);
    const factory = isFactory(defaults);
    const load = alias(`loadFormSchema_${name}`);
    const form = alias(`form_${name}`);
    const binding = alias(`formBinding_${name}`);
    const configuration = alias(`formOptions_${name}`);
    setup.push(
      importStatement(defaults, { defaultName: seed }),
      functionOf(
        load,
        [],
        [ts.factory.createReturnStatement(dynamicImport(schema))],
        true,
      ),
    );

    if (formOptions)
      setup.push(
        importStatement(formOptions, {
          defaultName: alias(`formChoices_${name}`),
        }),
      );

    if (factory) {
      const readData = alias(`formRead_${name}`);

      body.push(
        constant(
          readData,
          call(identifier(alias("useFormData")), identifier(alias("FormData"))),
        ),
        constant(
          values,
          call(
            identifier(alias("initializeForm")),
            identifier(seed),
            object([
              ts.factory.createSpreadAssignment(
                identifier(alias("incomingProps")),
              ),
              assignment("data", identifier(readData)),
              assignment(
                "routes",
                object([assignment("data", identifier(readData))]),
              ),
            ]),
          ),
        ),
      );
    }

    body.push(
      constant(identifierOfForm, call(identifier(alias("useFormId")))),
      constant(
        configuration,
        object([
          ...(formOptions
            ? [
                ts.factory.createSpreadAssignment(
                  identifier(alias(`formChoices_${name}`)),
                ),
              ]
            : []),
          assignment("defaultValues", identifier(factory ? values : seed)),
          assignment("shouldUnregister", ts.factory.createTrue()),
          assignment(
            "resolver",
            call(identifier(alias("resolveForm")), identifier(load)),
          ),
        ]),
      ),
      constant(
        ts.factory.createArrayBindingPattern([
          ts.factory.createBindingElement(undefined, undefined, form),
        ]),
        call(
          identifier(alias("useState")),
          call(
            member(alias("createFormControl"), "bind"),
            identifier("undefined"),
            identifier(configuration),
          ),
        ),
      ),
      constant(
        ts.factory.createArrayBindingPattern([
          ts.factory.createBindingElement(undefined, undefined, binding),
        ]),
        call(
          identifier(alias("useState")),
          call(
            member(alias("bindForm"), "bind"),
            identifier("undefined"),
            identifier(form),
            identifier(factory ? values : seed),
            identifier(identifierOfForm),
          ),
        ),
      ),
    );
    entries.push(assignment(name, identifier(binding)));
    mounts.push(
      call(
        identifier(alias("createFormElement")),
        identifier(alias("MountForm")),
        object([
          ts.factory.createSpreadAssignment(identifier(configuration)),
          assignment("formControl", member(form, "formControl")),
        ]),
      ),
    );
  }

  if (forms.length)
    body.push(
      constant(
        ts.factory.createArrayBindingPattern([
          ts.factory.createBindingElement(undefined, undefined, alias("forms")),
        ]),
        call(
          identifier(alias("useState")),
          call(
            property(identifier("Object"), "bind"),
            identifier("undefined"),
            object(entries),
          ),
        ),
      ),
    );

  return {
    body,
    render: forms.length
      ? {
          after: `, ${mounts.map(print).join(", ")})`,
          before: `${alias("createFormElement")}(${alias("FormFragment")}, null, `,
        }
      : undefined,
    setup,
    values: forms.length
      ? [assignment("forms", identifier(alias("forms")))]
      : [],
  };
};

export const select = (directory: string, names: readonly string[]) =>
  names.includes("forms") || names.includes("*")
    ? folders.listForms(directory)
    : [];

export const print = (expression: ts.Expression) =>
  printer.printNode(
    ts.EmitHint.Expression,
    expression,
    ts.createSourceFile("forms.ts", "", ts.ScriptTarget.Latest),
  );

export const render = (
  edits: MagicString,
  code: string,
  body: { end: number; start: number; type: string },
  wrapper: ReturnType<typeof prepare>["render"],
) => {
  if (!wrapper) return;

  if (body.type !== "BlockStatement") {
    edits.appendLeft(body.start, wrapper.before);
    edits.prependLeft(body.end, wrapper.after);

    return;
  }

  const source = ts.createSourceFile(
    "render.tsx",
    code.slice(body.start, body.end),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );

  ts.forEachChild(
    source,
    include.bind(undefined, edits, source, body.start, wrapper),
  );
};

export const include = (
  edits: MagicString,
  source: ts.SourceFile,
  offset: number,
  wrapper: NonNullable<ReturnType<typeof prepare>["render"]>,
  node: ts.Node,
): void => {
  if (ts.isFunctionLike(node)) return;

  if (ts.isReturnStatement(node)) {
    if (node.expression) {
      edits.appendLeft(
        offset + node.expression.getStart(source),
        wrapper.before,
      );
      edits.appendLeft(offset + node.expression.end, wrapper.after);
    } else
      edits.overwrite(
        offset + node.getStart(source),
        offset + node.end,
        `return ${wrapper.before}undefined${wrapper.after};`,
      );

    return;
  }

  ts.forEachChild(
    node,
    include.bind(undefined, edits, source, offset, wrapper),
  );
};

export const isMarker = (
  attribute: ts.JsxAttributeLike,
): attribute is ts.JsxAttribute =>
  ts.isJsxAttribute(attribute) && attribute.name.getText() === "field";

/** One native control's selected registration, also used by the emitter. */
export const describe = (source: ts.SourceFile, node: ts.Node) => {
  if (
    !(ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) ||
    !["input", "select", "textarea"].includes(node.tagName.getText(source))
  )
    return undefined;
  const marker = node.attributes.properties.find(isMarker);

  if (!marker) return undefined;
  const name = bindings.read(marker)?.text;

  return {
    expression: `tag="${node.tagName.getText(source)}" field={${name}}`,
    marker,
    name,
    node,
  };
};

export const collect = (
  source: ts.SourceFile,
  node: ts.Node = source,
): NonNullable<ReturnType<typeof describe>>[] => {
  const selected = describe(source, node);
  const children: NonNullable<ReturnType<typeof describe>>[] = [];
  ts.forEachChild(node, append.bind(undefined, source, children));

  return [...(selected ? [selected] : []), ...children];
};

export const append = (
  source: ts.SourceFile,
  selected: NonNullable<ReturnType<typeof describe>>[],
  node: ts.Node,
): void => {
  selected.push(...collect(source, node));
};

export const lower = (
  edits: MagicString,
  source: ts.SourceFile,
  control: string,
  node: ts.Node,
): void => {
  const selected = describe(source, node);

  if (selected) {
    edits.overwrite(
      selected.node.tagName.getStart(source),
      selected.node.tagName.end,
      control,
    );
    edits.appendLeft(selected.node.attributes.end, ` ${selected.expression}`);
    edits.remove(selected.marker.getStart(source), selected.marker.end);

    if (
      ts.isJsxOpeningElement(selected.node) &&
      ts.isJsxElement(selected.node.parent)
    ) {
      const closing = selected.node.parent.closingElement.tagName;
      edits.overwrite(closing.getStart(source), closing.end, control);
    }
  }

  ts.forEachChild(node, lower.bind(undefined, edits, source, control));
};

export const bindingPropertyName = (
  source: ts.SourceFile,
  element: ts.BindingElement,
): string | undefined => {
  if (element.dotDotDotToken) return undefined;

  if (!element.propertyName)
    return ts.isIdentifier(element.name) ? element.name.text : undefined;

  if (
    ts.isIdentifier(element.propertyName) ||
    ts.isStringLiteralLike(element.propertyName)
  )
    return element.propertyName.text;

  return element.propertyName.getText(source);
};

export const collectAliasEntries = (
  source: ts.SourceFile,
  pattern: ts.ObjectBindingPattern,
  prefix: string[],
  out: Record<string, string>,
): void => {
  for (const element of pattern.elements) {
    const key = bindingPropertyName(source, element);

    if (!key) continue;
    const next = [...prefix, key];

    if (ts.isIdentifier(element.name)) out[element.name.text] = next.join(".");
    else if (ts.isObjectBindingPattern(element.name))
      collectAliasEntries(source, element.name, next, out);
  }
};

export const describeExternalForm = (
  source: ts.SourceFile,
  element: ts.BindingElement,
): ExternalFormConfig[] => {
  if (element.dotDotDotToken) return [];

  if (ts.isIdentifier(element.name))
    return [
      {
        controlExpr: `${element.name.text}.control`,
        formId: element.name.text,
        nativeAttr: "bind",
        noHooks: true,
        preserveRuntimeRefs: true,
      },
    ];

  if (!ts.isObjectBindingPattern(element.name)) return [];

  let controlExpr: string | undefined;
  let fieldsRootId: string | undefined;
  let stateId: string | undefined;
  const fieldAliases: Record<string, string> = {};
  const stateAliases: Record<string, string> = {};

  for (const child of element.name.elements) {
    const key = bindingPropertyName(source, child);

    if (key === "control" && ts.isIdentifier(child.name))
      controlExpr = child.name.text;
    else if (key === "fields") {
      if (ts.isIdentifier(child.name)) fieldsRootId = child.name.text;
      else if (ts.isObjectBindingPattern(child.name))
        collectAliasEntries(source, child.name, [], fieldAliases);
    } else if (key === "state") {
      if (ts.isIdentifier(child.name)) stateId = child.name.text;
      else if (ts.isObjectBindingPattern(child.name))
        collectAliasEntries(source, child.name, [], stateAliases);
    }
  }

  if (controlExpr)
    return [
      {
        controlExpr,
        ...(Object.keys(fieldAliases).length ? { fieldAliases } : {}),
        ...(fieldsRootId ? { fieldsRootId } : {}),
        nativeAttr: "bind",
        noHooks: true,
        preserveRuntimeRefs: true,
        ...(Object.keys(stateAliases).length ? { stateAliases } : {}),
        ...(stateId ? { stateId } : {}),
      },
    ];

  return Object.entries(fieldAliases).map(createFieldExternalForm);
};

export const createFieldExternalForm = ([
  localName,
  dotPath,
]: [string, string]): ExternalFormConfig => ({
  controlExpr: `${localName}.form`,
  fieldAliases: { [localName]: dotPath },
  nativeAttr: "bind",
  noHooks: true,
  preserveRuntimeRefs: true,
});

export const unwrapExpression = (expression: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(expression) ||
  ts.isAsExpression(expression) ||
  ts.isSatisfiesExpression(expression)
    ? unwrapExpression(expression.expression)
    : expression;

export const extractExternalForms = (
  source: ts.SourceFile,
): ExternalFormConfig[] => {
  const raw = source.statements.find(ts.isExportAssignment)?.expression;

  if (!raw) return [];
  const declaration = unwrapExpression(raw);

  if (
    !(ts.isArrowFunction(declaration) || ts.isFunctionExpression(declaration))
  )
    return [];

  const firstParam = declaration.parameters[0]?.name;

  if (!firstParam || !ts.isObjectBindingPattern(firstParam)) return [];

  const formsBinding = firstParam.elements.find(
    matchesFormsKey.bind(undefined, source),
  );

  if (!formsBinding || !ts.isObjectBindingPattern(formsBinding.name)) return [];

  return formsBinding.name.elements.flatMap(
    describeExternalForm.bind(undefined, source),
  );
};

export const runPasoTransform = (
  code: string,
  id: string,
  externalForms: ExternalFormConfig[],
) => {
  try {
    return transformSource(code, {
      externalForms,
      filename: id,
      runtimeSource: "@everything-dies/paso-inferior",
    });
  } catch (cause) {
    if (cause instanceof MacroTransformError && cause.loc)
      throw Object.assign(cause, {
        id,
        loc: {
          column: cause.loc.start.column,
          file: id,
          line: cause.loc.start.line,
        },
      });
    throw cause;
  }
};

export const matchesFormsKey = (
  source: ts.SourceFile,
  element: ts.BindingElement,
) => bindingPropertyName(source, element) === "forms";

export const transform = (root: string, code: string, id: string) => {
  if (
    !id.startsWith(root + path.sep) ||
    !/\.[jt]sx$/.test(id) ||
    !(
      code.includes("field") ||
      code.includes("forms") ||
      code.includes("bind") ||
      code.includes("@everything-dies/paso-inferior")
    )
  )
    return null;

  const initialSource = ts.createSourceFile(
    id,
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );

  const issue = diagnostics.collect(initialSource, root).find(isFieldIssue);

  if (issue)
    throw Object.assign(
      new Error(diagnostics.describe(issue)),
      diagnostics.toVite(issue),
    );

  const externalForms = extractExternalForms(initialSource);
  const paso =
    externalForms.length || code.includes("@everything-dies/paso-inferior")
      ? runPasoTransform(code, id, externalForms)
      : { changed: false, code };

  const currentCode = paso.changed ? paso.code : code;

  const source = paso.changed
    ? ts.createSourceFile(
        id,
        currentCode,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      )
    : initialSource;

  const edits = new MagicString(currentCode);
  const control = reserve(currentCode.match(/\w+/g) ?? [], "FrameworkControl");
  lower(edits, source, control, source);

  if (edits.hasChanged())
    edits.prepend(
      `import { RenderControl as ${control} } from ${JSON.stringify(path.resolve(import.meta.dirname, "../runtime/forms.ts"))};\n`,
    );

  if (!edits.hasChanged() && !paso.changed) return null;

  return {
    code: edits.toString(),
    map: edits.generateMap({ hires: true, source: id }),
  };
};

export const isFieldIssue = (
  issue: ReturnType<typeof diagnostics.collect>[number],
) => issue.rule.startsWith("framework/field-");

export default ({ root }: { root: string }): Plugin => {
  function compile(
    this: Rolldown.TransformPluginContext,
    code: string,
    id: string,
  ) {
    try {
      return transform(path.resolve(root), code, id);
    } catch (cause) {
      if (cause instanceof Error) this.error(cause);
      throw cause;
    }
  }

  return { enforce: "pre", name: "framework:forms", transform: compile };
};

export const isFactory = (file: string) => {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );

  const declaration = source.statements.find(ts.isExportAssignment)?.expression;

  return Boolean(
    declaration &&
    (ts.isArrowFunction(declaration) || ts.isFunctionExpression(declaration)),
  );
};

export const hasFactory = ({ defaults }: { defaults: string }) =>
  isFactory(defaults);
