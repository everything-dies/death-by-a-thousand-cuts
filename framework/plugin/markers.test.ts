import assert from "node:assert/strict";
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";
import { createServer, parseAst } from "vite";
import type { Rolldown } from "vite";

import folders from "#framework/shared/folders.cjs";

import { compileRender, put, rootOf } from "./fixture.ts";
import { transform as transformFields } from "./forms.ts";
import framework, { enhanceHandlers } from "./index.ts";
import interim, {
  affects,
  collect,
  isNeeded,
  needs,
  sourceOf,
  transformRender,
} from "./interim.ts";
import { mark, runTransform } from "./markers.ts";
import { transform as transformRoutes } from "./route-data.ts";
import { enhanceStatechart } from "./services.ts";
import { treeOf } from "./session.ts";
import { createEnvironment, lint } from "./transformed.ts";

await test("a session marker becomes a read of that path's selector", (context) => {
  const root = rootOf(context);

  const output = runTransform(
    root,
    [
      "export default ({",
      "  className,",
      "  session: {",
      "    settings: {",
      "      i18n: { locale },",
      "    },",
      "  },",
      "}) => {",
      "  return <div className={className} lang={locale} />;",
      "};",
    ].join("\n"),
    path.join(root, "components/root/render.tsx"),
  );

  assert.ok(output);
  assert.match(
    output.code,
    /import \{ useSelector as useSessionSelector \} from "react-redux";/,
  );
  assert.match(
    output.code,
    /import \{ "frameworkSlice" as sliceSettingsI18nLocale \} from ".*\/store\/slices\/settings\/i18n\/locale\/index\.ts";/,
  );
  assert.match(
    output.code,
    /const locale = useSessionSelector\(selectSettingsI18nLocale\);/,
  );
  assert.match(output.code, /export default \(\{ className \}\) =>/);
  assert.doesNotMatch(output.code, /useFrameworkMemo/);
});

await test("an environment marker becomes useEnvironment(), keeping the layer's destructuring", (context) => {
  const root = rootOf(context);

  const output = runTransform(
    root,
    "export default ({ className, environment: { POSTS_URL, ECHO_URL: echo } }) => <a href={POSTS_URL + echo} className={className} />;\n",
    path.join(root, "components/links/render.tsx"),
  );

  assert.ok(output);
  assert.match(
    output.code,
    /import \{ useEnvironment \} from ".*\/runtime\/environment\.ts";/,
  );
  assert.match(
    output.code,
    /const \{ POSTS_URL, ECHO_URL: echo \} = useEnvironment\(\);/,
  );
  assert.match(output.code, /export default \(\{ className \}\) =>/);
});

await test("a client's markers are replaced, and its instance is memoized on what they bring", (context) => {
  const root = rootOf(context);

  const output = runTransform(
    root,
    [
      'import axios from "axios";',
      "",
      "export default ({",
      "  environment: { POSTS_URL },",
      "  session: {",
      "    settings: {",
      "      i18n: { locale },",
      "    },",
      "  },",
      "}) =>",
      "  axios.create({",
      "    baseURL: POSTS_URL,",
      '    headers: { "Accept-Language": locale },',
      "  });",
    ].join("\n"),
    path.join(root, "clients/rest/axios/index.ts"),
  );

  assert.ok(output);
  assert.match(output.code, /const useRestAxiosClient = \(\{\}\) =>/);
  assert.match(output.code, /export default useRestAxiosClient;/);
  assert.match(
    output.code,
    /const \{ POSTS_URL \} = useEnvironment\(\);\nconst locale = useSessionSelector\(selectSettingsI18nLocale\);/,
  );
  assert.match(
    output.code,
    /return useFrameworkMemo\(\(\) => \(axios\.create\(/,
  );
  assert.match(output.code, /\), \[POSTS_URL, locale\]\);/);
  assert.match(
    output.code,
    /import \{ useMemo as useFrameworkMemo \} from "react";/,
  );
});

await test("a client with a block body keeps its statements inside the memo", (context) => {
  const root = rootOf(context);

  const output = mark(
    root,
    "export default ({ environment }) => {\n  const url = environment.ECHO_URL;\n\n  return new WebSocket(url);\n};\n",
    path.join(root, "clients/websocket/index.ts"),
    treeOf(root),
  );

  assert.ok(output);
  assert.match(
    output.code,
    /const environment = useEnvironment\(\);\nreturn useFrameworkMemo\(\(\) => \{\n {2}const url = environment\.ECHO_URL;/,
  );
  assert.match(output.code, /\}, \[environment\]\);\n\};/);
});

await test("the selection stops at the deepest name the layer gives", (context) => {
  const root = rootOf(context);

  const output = mark(
    root,
    "export default ({ session: { settings: { i18n } } }) => i18n.locale;\n",
    path.join(root, "components/root/render.tsx"),
    treeOf(root),
  );

  assert.ok(output);
  assert.match(
    output.code,
    /const i18n = useSessionSelector\(selectSettingsI18n\);/,
  );
});

await test("a session path that is not in the slices fails, naming it", (context) => {
  const root = rootOf(context);

  assert.throws(
    () =>
      runTransform(
        root,
        "export default ({ session: { settings: { i18n: { language } } } }) => language;\n",
        path.join(root, "components/root/render.tsx"),
      ),
    /session\.settings\.i18n\.language is not in src\/store\/slices/,
  );
});

await test("the whole session cannot be read: a layer names the paths it reads", (context) => {
  const root = rootOf(context);

  assert.throws(
    () =>
      runTransform(
        root,
        "export default ({ session }) => session.settings;\n",
        path.join(root, "components/root/render.tsx"),
      ),
    /session: destructure the paths a layer reads/,
  );
});

await test("files with no marker, and the slices themselves, are left alone", (context) => {
  const root = rootOf(context);

  assert.equal(
    runTransform(
      root,
      "export default ({ className }) => className;\n",
      path.join(root, "components/a/render.tsx"),
    ),
    null,
  );
  assert.equal(
    runTransform(
      root,
      "export default ({ env }) => env.apiUrl;\n",
      path.join(root, "clients/old/index.ts"),
    ),
    null,
  );
  assert.equal(
    runTransform(
      root,
      "export default ({ session }) => session;\n",
      path.join(root, "store/slices/settings/i18n/locale/index.ts"),
    ),
    null,
  );
});

/** A slice the store walk rejects: its initial value is not made synchronously. */
export const breakSlice = (root: string) => {
  const file = path.join(root, "store/slices/broken/index.ts");

  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, "export default async () => 1;\n");
};

// The design review: the store's tree is read only for a layer that reads
// `session`, so an unrelated slice cannot break a file that reads none.
await test("a layer that reads no session transforms even when an unrelated slice is invalid", (context) => {
  const root = rootOf(context);

  breakSlice(root);

  const environment = runTransform(
    root,
    "export default ({ environment: { API_URL } }) => API_URL;\n",
    path.join(root, "components/a/render.tsx"),
  );

  assert.ok(environment);
  assert.match(environment.code, /useEnvironment\(\)/);
  assert.equal(
    runTransform(
      root,
      'export const key = "example-session";\n',
      path.join(root, "components/b/constants.ts"),
    ),
    null,
  );
  assert.throws(
    () =>
      runTransform(
        root,
        "export default ({ session: { settings: { i18n: { locale } } } }) => locale;\n",
        path.join(root, "components/c/render.tsx"),
      ),
    /synchronous initial-state factory/,
  );
});

// The slop scan of 2026-11-30: the parser leaves an arrow body's parentheses
// out of its range unless told to keep them, so the generated block landed inside them.
await test("a layer whose arrow body is in parentheses still parses once its markers are replaced", (context) => {
  const root = rootOf(context);

  const layers: [file: string, code: string][] = [
    [
      "components/a/render.tsx",
      "export default ({ className, environment: { API_URL } }) => (\n  <a className={className} href={API_URL} />\n);\n",
    ],
    [
      "components/b/render.tsx",
      "export default ({ session: { settings: { i18n: { locale } } } }) => (\n  <p lang={locale} />\n);\n",
    ],
    [
      "components/c/render.tsx",
      "export default ({ environment: { API_URL } }) => (API_URL);\n",
    ],
    [
      "clients/d/index.ts",
      "export default ({ environment: { API_URL } }) => ({ API_URL });\n",
    ],
  ];

  for (const [file, code] of layers) {
    const output = runTransform(root, code, path.join(root, file));

    assert.ok(output, file);
    assert.doesNotThrow(
      () =>
        parseAst(output.code, { lang: file.endsWith(".tsx") ? "tsx" : "ts" }),
      file,
    );
  }
});

export const verifyRoutes = async (context: TestContext) => {
  const root = rootOf(context, {
    "components/app/routes/report/async.ts": "export default () => 1;",
    "components/app/routes/report/render.tsx": "export default () => null;",
  });

  const options = { root, runtime: path.join(root, "runtime/index.ts") };

  for (const layer of [
    "error",
    "handlers",
    "placeholder",
    "props",
    "render",
    "state",
  ]) {
    const directory = path.join(
      root,
      "components/app/routes/report/components/panel",
    );

    mkdirSync(directory, { recursive: true });
    writeFileSync(
      path.join(directory, "render.tsx"),
      "export default () => null;",
    );

    const source =
      layer === "handlers"
        ? "export const choose = ({ routes: { data: { report: { total } } } }) => () => total;"
        : "export default ({ routes: { data: { report: { total } } } }) => total;";

    const output = transformRoutes(
      options,
      source,
      path.join(directory, `${layer}.tsx`),
    );

    assert.ok(output, layer);
    assert.match(output.code, /routes: \{ data: useRouteData\(RouteData\) \}/);
    assert.doesNotThrow(parseAst.bind(undefined, output.code, { lang: "tsx" }));

    const handled =
      layer === "handlers"
        ? enhanceHandlers(output.code, path.join(directory, "handlers.ts")).code
        : output.code;

    const enhanced =
      layer === "state"
        ? enhanceStatechart({
            className: "components/app/routes/report",
            code: handled,
            file: path.join(directory, "state.ts"),
            runtime: options.runtime,
            services: [],
          }).code
        : handled;

    assert.deepEqual(
      await lint(process.cwd(), [
        { code: enhanced, name: `src/components/probe/${layer}.tsx` },
      ]),
      [],
      layer,
    );
  }
};

await test(
  "every component layer resolves its routes marker where it runs",
  verifyRoutes,
);

export const verifyOutlet = async (context: TestContext) => {
  const root = rootOf(context, {
    "components/app/render.tsx": "export default () => null;",
    "components/app/routes/layout/async.ts": "export default () => 1;",
    "components/app/routes/layout/render.tsx": "export default () => null;",
    "components/app/routes/layout/routes/index/render.tsx":
      "export default () => null;",
  });

  const options = { root, runtime: path.join(root, "runtime/index.ts") };

  for (const layer of [
    "error",
    "handlers",
    "placeholder",
    "props",
    "render",
    "state",
  ]) {
    const source =
      layer === "handlers"
        ? "export const choose = ({ routes: { outlet } }) => () => outlet;"
        : "export default ({ routes: { outlet } }) => outlet;";

    const output = transformRoutes(
      options,
      source,
      path.join(root, "components/app/routes/layout", `${layer}.tsx`),
    );

    assert.ok(output, layer);
    assert.match(
      output.code,
      /routes: \{ outlet: createRouteOutlet\(RouteOutlet\) \}/,
    );
    assert.doesNotMatch(output.code, /RouteData/);
    assert.doesNotThrow(parseAst.bind(undefined, output.code, { lang: "tsx" }));
  }

  const combined = transformRoutes(
    options,
    "export default ({ routes: { data, outlet } }) => { return [data, outlet]; };",
    path.join(root, "components/app/routes/layout/props.ts"),
  );

  assert.ok(combined);
  assert.match(
    combined.code,
    /data: useRouteData\(RouteData\), outlet: createRouteOutlet\(RouteOutlet\)/,
  );
  assert.doesNotThrow(parseAst.bind(undefined, combined.code));
};

await test(
  "layouts resolve routes.outlet in every layer, alone or with data",
  verifyOutlet,
);

export const verifyRouteFeatures = (context: TestContext) => {
  for (const read of [false, true])
    for (const outlet of [false, true]) {
      const root = rootOf(context, {
        "components/app/render.tsx": "export default () => null;",
        "components/app/routes/report/render.tsx": "export default () => null;",
      });

      if (read)
        put(root, [
          "components/app/routes/report/async.ts",
          "export default () => 1;",
        ]);

      if (outlet)
        put(root, [
          "components/app/routes/report/routes/index/render.tsx",
          "export default () => null;",
        ]);

      const directory = path.join(root, "components/app/routes/report");

      for (const binding of ["routes", "routes: { data, outlet }"]) {
        const output = transformRoutes(
          { root, runtime: path.join(root, "runtime/index.ts") },
          `export default ({ ${binding} }) => null;`,
          path.join(directory, "render.tsx"),
        );

        assert.ok(output);
        assert.equal(output.code.includes("useRouteData(RouteData)"), read);
        assert.equal(output.code.includes('from "react-router"'), outlet);
        assert.equal(output.code.includes('route.ts"'), read);
        assert.doesNotThrow(parseAst.bind(undefined, output.code));
      }
    }
};

await test(
  "an opaque routes marker receives only the folder's available routes",
  verifyRouteFeatures,
);

export const verifyNested = async (context: TestContext) => {
  // A route with a read, so `routes.data` is available to its props.ts (round 2's availability).
  const root = rootOf(context, {
    "components/app/render.tsx": "export default () => null;",
    "components/app/routes/report/async.ts":
      "export default () => Promise.resolve({ report: { total: 1 } });",
    "components/app/routes/report/render.tsx": "export default () => null;",
  });

  const options = { root, runtime: path.join(root, "runtime/index.ts") };

  const source =
    "export default ({ environment: { urls: { api } }, session: { settings: { i18n: { locale: language } } }, routes: { data: { report: { total } } } }) => [api, language, total];";

  const file = path.join(root, "components/app/routes/report/props.ts");
  const marked = runTransform(root, source, file);

  assert.ok(marked);
  assert.match(
    marked.code,
    /const \{ urls: \{ api \} \} = useEnvironment\(\);/,
  );
  assert.match(
    marked.code,
    /const language = useSessionSelector\(selectSettingsI18nLocale\);/,
  );
  const routed = transformRoutes(options, marked.code, file);

  assert.ok(routed);
  assert.match(routed.code, /routes: \{ data: useRouteData\(RouteData\) \}/);
  assert.doesNotThrow(parseAst.bind(undefined, routed.code));
  assert.deepEqual(
    await lint(process.cwd(), [
      { code: routed.code, name: "src/components/probe/props.ts" },
    ]),
    [],
  );
};

await test(
  "nested environment, session and route patterns compose in one signature",
  verifyNested,
);

export const verifyOwnRead = (context: TestContext) => {
  const root = rootOf(context, {
    "components/app/render.tsx": "export default () => null;",
    "components/app/routes/report/async.ts":
      "export default async () => ({ route: true });",
    "components/app/routes/report/components/panel/async.ts":
      "export default async () => [1, 2];",
    "components/app/routes/report/components/panel/render.tsx":
      "export default () => null;",
    "components/app/routes/report/render.tsx": "export default () => null;",
    "components/panel/async.ts": "export default async () => [1, 2];",
    "components/panel/render.tsx": "export default () => null;",
  });

  const options = { root, runtime: path.join(root, "runtime/index.ts") };

  for (const directory of [
    "components/panel",
    "components/app/routes/report/components/panel",
  ])
    for (const layer of ["render", "props", "state", "handlers"]) {
      const source =
        layer === "handlers"
          ? "export const choose = ({ routes: { data } }) => () => data;"
          : "export default ({ routes: { data } }) => data;";

      const output = transformRoutes(
        options,
        source,
        path.join(root, directory, `${layer}.ts`),
      );

      assert.ok(output);
      assert.match(output.code, /data: useRouteData\(RouteData\)/);
      assert.equal(
        folders.featuresOf(root, path.join(root, directory)).route.read,
        path.join(root, directory, "async.ts"),
      );
    }

  for (const directory of [
    "components/panel",
    "components/app/routes/report",
    "components/app/routes/report/components/panel",
  ])
    for (const layer of ["error", "placeholder"]) {
      const output = transformRoutes(
        options,
        "export default ({ routes }) => routes;",
        path.join(root, directory, `${layer}.tsx`),
      );

      assert.ok(output);
      assert.doesNotMatch(output.code, /useRouteData|framework:data|data:/);
    }

  put(root, [
    "components/panel/async.ts",
    "export const save = () => () => 1;",
  ]);

  const named = transformRoutes(
    options,
    "export default ({ routes: { data } }) => data;",
    path.join(root, "components/panel/render.tsx"),
  );

  assert.ok(named);
  assert.doesNotMatch(named.code, /useRouteData/);
};

await test(
  "a component's own promise read supplies routes.data with or without a route read",
  verifyOwnRead,
);

export const verifyRouteHooks = async (context: TestContext) => {
  const root = rootOf(context, {
    "components/dialog/render.tsx": "export default () => null;",
  });

  const options = { root, runtime: path.join(root, "runtime/index.ts") };

  for (const layer of ["handlers", "state"]) {
    const file = path.join(root, `components/dialog/${layer}.ts`);

    const source =
      layer === "handlers"
        ? 'import { useNavigate } from "react-router"; export const close = ({ routes: { navigate: useNavigate_, searchParams: [parameters, setParameters], location } }) => useNavigate_.bind(undefined, { pathname: "/catalogue", search: parameters.toString() });'
        : 'export default ({ routes: { navigate, searchParams: [parameters, setParameters], location } }) => ({ open: { exit: navigate.bind(undefined, "/catalogue") } });';

    const output = transformRoutes(options, source, file);
    assert.ok(output);
    assert.match(
      output.code,
      /import \{ useNavigate as useNavigate_* \} from "react-router"/,
    );
    assert.match(output.code, /"navigate": useNavigate_*\(\)/);
    assert.match(output.code, /"searchParams": useSearchParams\(\)/);
    assert.match(output.code, /"location": useLocation\(\)/);
    assert.equal(
      (output.code.match(/import \{ useNavigate as/g) ?? []).length,
      1,
    );

    const enhanced =
      layer === "handlers"
        ? enhanceHandlers(output.code, file).code
        : enhanceStatechart({
            className: "components/dialog",
            code: output.code,
            file,
            runtime: options.runtime,
            services: [],
          }).code;

    assert.deepEqual(
      await lint(process.cwd(), [
        { code: enhanced, name: `src/components/probe/${layer}.ts` },
      ]),
      [],
    );

    for (const key of ["missing", "link", "useNavigate", "Navigate", "href"]) {
      const refused =
        layer === "handlers"
          ? `export const close = ({ routes: { ${key} } }) => ${key};`
          : `export default ({ routes: { ${key} } }) => ({ open: {} });`;

      assert.throws(
        transformRoutes.bind(undefined, options, refused, file),
        new RegExp(`routes\\.${key} names no React Router hook`),
      );
    }
  }
};

await test(
  "route hooks use installed exports, preserve native values, and refuse other names",
  verifyRouteHooks,
);

export const verifyLayerAddress = async (context: TestContext) => {
  const root = rootOf(context, {
    "components/app/render.tsx": "export default () => null;",
    "components/app/routes/:name/render.tsx": "export default () => null;",
  });

  const options = { root, runtime: path.join(root, "runtime/index.ts") };

  for (const layer of [
    "error",
    "handlers",
    "placeholder",
    "props",
    "render",
    "state",
  ]) {
    const file = path.join(root, "components/app/routes/:name", `${layer}.tsx`);

    const source =
      layer === "handlers"
        ? "export const choose = ({ params: { name: person }, search: { days: period = '7' } }) => String.bind(undefined, person + period);"
        : "export default ({ params: { name: person }, search: { days: period = '7' } }) => ({ [person + period]: {} });";

    const output = transformRoutes(options, source, file);

    assert.ok(output, layer);
    assert.match(output.code, /frameworkParams\["name"\]/);
    assert.match(
      output.code,
      /frameworkSearchParams.get\("days"\) \?\? undefined/,
    );
    assert.doesNotMatch(output.code, /Object.fromEntries|\.get\("ignored"\)/);
    assert.doesNotThrow(parseAst.bind(undefined, output.code, { lang: "tsx" }));

    const handled =
      layer === "handlers"
        ? enhanceHandlers(output.code, file).code
        : output.code;

    const enhanced =
      layer === "state"
        ? enhanceStatechart({
            className: "components/app/routes/:name",
            code: handled,
            file,
            runtime: options.runtime,
            services: [],
          }).code
        : handled;

    assert.deepEqual(
      await lint(process.cwd(), [
        { code: enhanced, name: `src/components/probe/${layer}.tsx` },
      ]),
      [],
      layer,
    );

    for (const marker of [
      "params: { missing }",
      "search",
      "search: { ...remaining }",
      "search: { [key]: value }",
    ]) {
      const refused =
        layer === "handlers"
          ? `export const choose = ({ ${marker} }) => String;`
          : `export default ({ ${marker} }) => ({});`;

      assert.throws(
        transformRoutes.bind(undefined, options, refused, file),
        /params.missing has no :missing|destructure search by name/,
      );
    }
  }
};

await test(
  "every marker layer selects named address inputs and refuses invalid patterns",
  verifyLayerAddress,
);

export const verifyForms = (context: TestContext) => {
  const root = rootOf(context, {
    "components/session/forms/ignored/render.tsx": "export default () => null;",
    "components/session/forms/sign-in/index.ts":
      'export default { password: "", username: "" };',
    "components/session/forms/sign-in/schema.ts":
      'import { Schema } from "effect"; export default Schema.Struct({ password: Schema.NonEmptyString, username: Schema.NonEmptyString });',
    "components/session/render.tsx":
      "export default ({ forms: { signIn: { fields: { username } } } }) => <input field={username} />;",
  });

  // The incomplete folder is deliberately not a component.
  assert.deepEqual(folders.listComponentFolders(root), [
    path.join(root, "components/session"),
  ]);
  assert.equal(
    folders.isComponentFolder(
      root,
      path.join(root, "components/session/forms/ignored"),
    ),
    false,
  );
};

export const verifyFormCall = (context: TestContext) => {
  const root = rootOf(context, {
    "components/session/forms/sign-in/index.ts":
      'export default { username: "" };',
    "components/session/forms/sign-in/options.ts":
      'export default { mode: "onTouched" };',
    "components/session/forms/sign-in/schema.ts": "export default schema;",
    "components/session/render.tsx":
      "export default ({ forms: { signIn: { fields: { username } } } }) => <input field={username} />;",
  });

  const plugin = framework({
    cwd: root,
    root,
    runtime: path.resolve("framework/runtime/index.ts"),
  });

  const code = compileRender(plugin, path.join(root, "components/session"));
  assert.ok(code);
  assert.doesNotMatch(
    code,
    /^import (?!type\b).* from "(?:@hookform\/resolvers\/effect-ts|[^"\n]+\/schema\.ts)";/m,
  );
  assert.doesNotMatch(code, /useForm_/);
  assert.equal(code.match(/createFormControl_\.bind\(/g)?.length, 1);
  assert.match(
    code,
    /useState_\(createFormControl_\.bind\(undefined, formOptions_signIn_\)\)/,
  );
  assert.match(
    code,
    /\.\.\.formChoices_signIn_,\s+defaultValues: formDefaults_signIn_/,
  );
  assert.match(code, /resolver: resolveForm_\(loadFormSchema_signIn_\)/);
  assert.match(
    code,
    /export function loadFormSchema_signIn_\(\) \{\s+return import\("[^"\n]+\/forms\/sign-in\/schema\.ts"\);\s+\}/,
  );
  assert.match(code, /shouldUnregister: true/);
  assert.match(
    code,
    /\.\.\.formOptions_signIn_,\s+formControl: form_signIn_\.formControl/,
  );
  assert.match(code, /forms: forms_/);
};

export const verifyFieldMarker = () => {
  for (const tag of ["input", "select", "textarea"]) {
    const code = `export default () => <${tag} {...props} field={username} required />;`;
    const output = transformFields("/source", code, "/source/render.tsx");
    assert.ok(output);
    assert.doesNotMatch(output.code, new RegExp(`<${tag}[^>]*field=`));
    assert.match(output.code, /import \{ RenderControl as FrameworkControl \}/);
    assert.match(
      output.code,
      /required tag="(?:input|select|textarea)" field=\{username\}/,
    );
  }

  assert.equal(
    transformFields(
      "/source",
      "<FieldError field={username} />",
      "/source/render.tsx",
    ),
    null,
  );
};

export const lowerConflictingField = (attribute: string) =>
  transformFields(
    "/source",
    `<input field={username} ${attribute}={value} />`,
    "/source/render.tsx",
  );

export const verifyFieldConflict = () => {
  for (const attribute of ["name", "ref", "onChange", "onBlur"])
    assert.throws(
      lowerConflictingField.bind(undefined, attribute),
      new RegExp(`cannot set ${attribute}`),
    );
};

export const verifyFieldSpread = () => {
  for (const tag of ["input", "select", "textarea"]) {
    for (const attribute of ["name", "ref", "onChange", "onBlur"])
      for (const property of [
        `${attribute}: value`,
        `"${attribute}": value`,
        `["${attribute}"]: value`,
        attribute,
      ])
        for (const attributes of [
          `field={username} {...{ ${property} }}`,
          `{...{ ${property} }} field={username}`,
        ])
          assert.throws(
            transformFields.bind(
              undefined,
              "/source",
              `<${tag} ${attributes} />`,
              "/source/render.tsx",
            ),
            new RegExp(
              `\\[framework/field-conflict\\] A field control cannot set ${attribute}\\.`,
            ),
          );

    const output = transformFields(
      "/source",
      `<${tag} field={username} {...props} {...{ required: true, [name]: value }} />`,
      "/source/render.tsx",
    );

    assert.ok(output);
    assert.match(output.code, /\.\.\.props/);
    assert.match(
      output.code,
      /tag="(?:input|select|textarea)" field=\{username\}/,
    );
  }
};

export const verifyRepeatedField = () => {
  for (const tag of ["input", "select", "textarea"])
    for (const element of [
      `<${tag} field={first} field={second} />`,
      `<${tag} field={first} field={second}></${tag}>`,
    ])
      assert.throws(
        transformFields.bind(
          undefined,
          "/source",
          element,
          "/source/render.tsx",
        ),
        /\[framework\/field-binding\] A field control cannot repeat field\./,
      );
};

export const parenthesize = (expression: string) => `(${expression})`;

export const nest = (expression: string) =>
  `{ ...{ ...{ ...${expression} } } }`;

export const assertType = (expression: string) => `(${expression} as object)`;

export const satisfy = (expression: string) =>
  `(${expression} satisfies object)`;

export const assertNonNull = (expression: string) => `${expression}!`;

export const nestWrapped = (expression: string) =>
  parenthesize(
    `{ ...${assertNonNull(satisfy(assertType(parenthesize(nest(expression)))))}}`,
  );

export const verifyLiteralSpread = (wrap: (expression: string) => string) => {
  for (const tag of ["input", "select", "textarea"])
    for (const attribute of ["name", "ref", "onChange", "onBlur", "field"])
      for (const property of [
        `${attribute}: value`,
        `"${attribute}": value`,
        `["${attribute}"]: value`,
        attribute,
      ])
        for (const attributes of [
          `field={username} {...${wrap(`{ ${property} }`)}}`,
          `{...${wrap(`{ ${property} }`)}} field={username}`,
        ])
          assert.throws(
            transformFields.bind(
              undefined,
              "/source",
              `<${tag} ${attributes} />`,
              "/source/render.tsx",
            ),
            attribute === "field"
              ? /\[framework\/field-binding\] A field control cannot repeat field\./
              : new RegExp(
                  `\\[framework/field-conflict\\] A field control cannot set ${attribute}\\.`,
                ),
          );

  const output = transformFields(
    "/source",
    `<input field={username} {...${wrap("props")}} {...${wrap("{ ...props, required: true, [name]: value }")}} />`,
    "/source/render.tsx",
  );

  assert.ok(output);
  assert.match(
    output.code,
    /tag="(?:input|select|textarea)" field=\{username\}/,
  );
};

export const keep = (expression: string) => expression;

export const verifyPasoFormTransforms = async () => {
  const pure = transformFields(
    "/source",
    `export default (({ forms: { signIn } }) => (
      <form noValidate>
        <input bind={signIn.username} aria-invalid={!!signIn.username.error} />
        <signIn.role as={RolePicker} label="Role" />
        <output>{signIn.username.value}</output>
        <button disabled={signIn.isSubmitting} type="submit">Go</button>
      </form>
    ));`,
    "/source/render.tsx",
  );

  assert.ok(pure);
  assert.doesNotMatch(pure.code, /RenderControl/);
  assert.match(pure.code, /\.\.\.signIn\.control\.register\("username"\)/);
  assert.match(pure.code, /from "@everything-dies\/paso-inferior"/);
  assert.doesNotMatch(
    pure.code,
    /\buse(?:Form|Watch|FormState|FieldArray|Controller)\b/,
  );
  assert.deepEqual(
    await lint(process.cwd(), [
      { code: pure.code, name: "src/components/probe/render.tsx" },
    ]),
    [],
  );

  const mixed = transformFields(
    "/source",
    `import { FieldError } from "framework";
    export default ({ forms: { signIn } }) => {
      const { fields: { password } } = signIn;
      return (
        <form noValidate>
          <input bind={signIn.username} />
          <input field={password} type="password" />
          <FieldError field={password}>Required</FieldError>
        </form>
      );
    };`,
    "/source/render.tsx",
  );

  assert.ok(mixed);
  assert.match(mixed.code, /\.\.\.signIn\.control\.register\("username"\)/);
  assert.match(mixed.code, /tag="input" field=\{password\}/);
  assert.match(mixed.code, /<FieldError field=\{password\}>Required<\/FieldError>/);
  assert.deepEqual(
    await lint(process.cwd(), [
      { code: mixed.code, name: "src/components/probe/render.tsx" },
    ]),
    [],
  );

  assert.throws(
    transformFields.bind(
      undefined,
      "/source",
      "export default ({ forms: { signIn } }) => { const current = signIn.username.value; return <p>{current}</p>; };",
      "/source/render.tsx",
    ),
    (cause: unknown) =>
      cause instanceof Error &&
      cause.message.includes("[RHF_HOOKS_DISALLOWED]") &&
      "loc" in cause &&
      typeof cause.loc === "object" &&
      cause.loc !== null &&
      "line" in cause.loc,
  );

  assert.throws(
    transformFields.bind(
      undefined,
      "/source",
      "export default ({ forms: { signIn } }) => <div bind={signIn.username} />;",
      "/source/render.tsx",
    ),
    /\[RHF_INVALID_NATIVE_ELEMENT\]/,
  );

  assert.throws(
    transformFields.bind(
      undefined,
      "/source",
      "export default ({ key, forms: { signIn } }) => <input bind={signIn[key]} />;",
      "/source/render.tsx",
    ),
    /\[RHF_DYNAMIC_FIELD_PATH\]/,
  );
};

await test(
  "injected forms lower paso-inferior macros without hooks, compose with field controls, and report Vite locations on invalid usage",
  verifyPasoFormTransforms,
);

await test(
  "literal spreads reject a second field key and preserve current refusals",
  verifyLiteralSpread.bind(undefined, keep),
);

await test(
  "parenthesized literal spreads reject field conflicts",
  verifyLiteralSpread.bind(undefined, parenthesize),
);

await test(
  "nested literal spreads reject field conflicts at every depth",
  verifyLiteralSpread.bind(undefined, nest),
);

await test(
  "literal spreads with as assertions reject field conflicts",
  verifyLiteralSpread.bind(undefined, assertType),
);

await test(
  "literal spreads with satisfies reject field conflicts",
  verifyLiteralSpread.bind(undefined, satisfy),
);

await test(
  "literal spreads with non-null assertions reject field conflicts",
  verifyLiteralSpread.bind(undefined, assertNonNull),
);

await test(
  "nested literal spreads unwrap combined assertions and parentheses",
  verifyLiteralSpread.bind(undefined, nestWrapped),
);

await test("forms folders never become component folders", verifyForms);

await test(
  "a component generates one RHF call with its form defaults and schema",
  verifyFormCall,
);

await test(
  "native field markers append registration after consumer props",
  verifyFieldMarker,
);

await test(
  "a marked control rejects registration attributes",
  verifyFieldConflict,
);

await test(
  "field controls reject literal spread conflicts and allow identifier spreads",
  verifyFieldSpread,
);

await test("field controls reject a repeated marker", verifyRepeatedField);

export const verifyFlags = async (context: TestContext) => {
  const { transform } = await import("./flags.ts");
  const { enhance } = await import("./acl.ts");
  const { enhanceOperations } = await import("./services.ts");
  const { prepareRead } = await import("./reads.ts");

  const root = rootOf(context, {
    "clients/flags/definitions.ts":
      "export const fallbacks = { deletions: true, largeChangeAt: 50, stockCount: false };",
    "components/probe/render.tsx": "export default () => null;",
  });

  const runtime = path.resolve("framework/runtime/index.ts");

  const source =
    "export default ({ flags: { deletions: allowed, largeChangeAt } }) => allowed && largeChangeAt > 10;";

  const options = { root, runtime };

  for (const layer of ["render", "props", "error", "placeholder"]) {
    const output = transform(
      options,
      source,
      path.join(root, `components/probe/${layer}.tsx`),
    );

    assert.ok(output);
    assert.equal(
      output.code.match(/useBooleanFlagValue\("deletions", true\)/g)?.length,
      1,
    );
    assert.equal(
      output.code.match(/useNumberFlagValue\("largeChangeAt", 50\)/g)?.length,
      1,
    );
    assert.doesNotMatch(output.code, /useBooleanFlagValue\("stockCount"/);
    assert.match(output.code, /deletions: allowed/);
    parseAst(output.code, { lang: "ts" });
  }

  const routedFile = path.join(root, "components/probe/props.ts");

  const routed = transformRoutes(
    options,
    "export default ({ flags: { deletions }, routes: { location: { pathname } } }) => deletions && pathname;",
    routedFile,
  );

  assert.ok(routed);
  const combined = transform(options, routed.code, routedFile);

  assert.ok(combined);
  assert.match(combined.code, /useLocation\(\)/);
  assert.match(combined.code, /useBooleanFlagValue\("deletions", true\)/);
  assert.doesNotMatch(combined.code, /\(\{ flags:/);
  parseAst(combined.code, { lang: "ts" });

  const handler = transform(
    options,
    "export const submit = ({ flags: { stockCount } }) => () => stockCount;",
    path.join(root, "components/probe/handlers.ts"),
  );

  assert.ok(handler);
  assert.match(handler.code, /useRoute_submit/);
  assert.match(handler.code, /useBooleanFlagValue\("stockCount", false\)/);

  const acl = enhance(
    source,
    path.join(root, "components/probe/acl.ts"),
    runtime,
    [{ index: path.join(root, "services/auth/index.ts"), segments: ["auth"] }],
    root,
  );

  assert.match(acl.code, /const flags = .*useBooleanFlagValue/);
  assert.match(acl.code, /decideAccess\(\{ flags, acl: data \}\)/);

  const read = prepareRead({
    ...options,
    className: "components/probe",
    code: source,
    file: path.join(root, "components/probe/async.ts"),
    services: [],
  });

  assert.match(read.code, /const flags = .*useNumberFlagValue/);
  assert.match(read.code, /frameworkReadInjection = .*flags/);

  const operation = enhanceOperations(
    "export const submit = ({ flags: { stockCount } }) => async () => stockCount;",
    path.join(root, "components/probe/async.ts"),
    [],
    runtime,
    root,
  );

  assert.match(operation.code, /const flags = .*useBooleanFlagValue/);
  assert.match(operation.code, /\[flags.stockCount\]/);
  assert.deepEqual(
    await lint(process.cwd(), [
      { code: operation.code, name: "src/components/probe/async.ts" },
    ]),
    [],
  );

  const state = enhanceStatechart({
    ...options,
    className: "components/probe",
    code: 'export default ({ flags: { stockCount } }) => ({ idle: { on: { NEXT: stockCount ? "idle" : "idle" } } });',
    file: path.join(root, "components/probe/state.ts"),
    services: [],
  });

  assert.match(state.code, /const flags = .*useBooleanFlagValue/);
  assert.match(
    state.code,
    /states: useSourceStatechart.bind\(undefined, \{ flags,/,
  );

  const namedState = enhanceStatechart({
    ...options,
    className: "components/probe",
    code: 'export const check = ({ flags: { stockCount } }) => stockCount;\nexport default () => ({ idle: { on: { NEXT: { guard: check, target: "idle" } } } });',
    file: path.join(root, "components/probe/state.ts"),
    services: [],
  });

  assert.match(namedState.code, /const flags = .*useBooleanFlagValue/);
  assert.match(namedState.code, /useFrameworkStatechart\(\{ flags,/);
};

await test(
  "flag markers use one SDK hook per requested flag in every access layer",
  verifyFlags,
);

export const verifyReadOptions = async (context: TestContext) => {
  const { transform } = await import("./read-options.ts");
  const { prepareRead } = await import("./reads.ts");

  const root = rootOf(context, {
    "components/identity/async.ts":
      "export default () => Promise.resolve(null);",
    "components/identity/render.tsx": "export default () => null;",
    "components/other/async.ts":
      "export default ({ search: { name } }) => name;",
    "components/other/render.tsx": "export default () => null;",
  });

  const runtime = path.resolve("framework/runtime/index.ts");
  const file = path.join(root, "clients/flags/context.ts");

  const code =
    'import person from "@/components/identity/async"; import { identify as locate } from "framework"; export const options = locate(person);';

  const output = transform({ root, runtime }, code, file);

  assert.ok(output);
  assert.match(
    output.code,
    /import \{ "framework:query" as person \} from "@\/components\/identity\/async"/,
  );
  assert.match(output.code, /export const options = person/);
  assert.doesNotMatch(output.code, /locate\(person\)/);

  const prepared = prepareRead({
    className: "components/identity",
    code: "export default () => Promise.resolve(null);",
    file: path.join(root, "components/identity/async.ts"),
    root,
    runtime,
    services: [],
  });

  assert.match(
    prepared.code,
    /queryKey: \["framework", "read", "components\/identity"\]/,
  );
  assert.match(
    prepared.code,
    /export \{ frameworkReadOptions as "framework:query" \}/,
  );
  assert.match(prepared.code, /frameworkRead\(frameworkReadOptions.queryKey,/);
  assert.throws(
    () =>
      transform(
        { root, runtime },
        code.replace("identity/async", "other/async"),
        file,
      ),
    /identify needs a direct import of a read without address, flag or access inputs/,
  );
  assert.equal(
    transform({ root, runtime }, "export const identify = 1;", file),
    null,
  );
};

await test(
  "read identity uses the imported folder's own options and rejects contextual inputs",
  verifyReadOptions,
);

export const verifyOperationOptions = async (context: TestContext) => {
  const { transform } = await import("./read-options.ts");
  const { operationKey } = await import("./services.ts");

  const root = rootOf(context, {
    "services/auth/index.ts":
      "export const profile = () => async (signal?: AbortSignal) => null; export const watch = () => async (signal: AbortSignal) => null; export const update = () => async (name: string) => name; export const mixed = () => async (name: string, signal: AbortSignal) => name; export const permissions = () => () => null; export const signOut = () => () => null;",
    "services/status/index.ts": "export default () => async () => null;",
  });

  const runtime = path.resolve("framework/runtime/index.ts");
  const file = path.join(root, "clients/flags/context.ts");

  const key = [
    ...operationKey(
      root,
      { index: path.join(root, "services/auth/index.ts"), segments: ["auth"] },
      "profile",
    ),
    [],
  ];

  for (const [imported, reference] of [
    ['import { profile } from "@/services/auth";', "profile"],
    ['import { profile, signOut } from "@/services/auth";', "profile"],
    ['import { signOut, profile } from "@/services/auth";', "profile"],
    ['import { signOut, profile as person } from "@/services/auth";', "person"],
    [
      'import { profile as person } from "../../services/auth/index.ts";',
      "person",
    ],
    ['import * as auth from "@/services/auth";', "auth.profile"],
  ]) {
    const output = transform(
      { root, runtime },
      `${imported} import { identify as locate } from "framework"; export const options = locate(${reference});`,
      file,
    );

    assert.ok(output);
    assert.ok(output.code.includes(JSON.stringify({ queryKey: key })));
    assert.doesNotMatch(output.code, /locate\(/);
    assert.doesNotMatch(output.code, /queryFn|virtual:/);
  }

  const status = transform(
    { root, runtime },
    'import status from "@/services/status"; import { identify } from "framework"; export const options = identify(status);',
    file,
  );

  assert.ok(status?.code.includes('"default",[]]'));

  const watch = transform(
    { root, runtime },
    'import { watch } from "@/services/auth"; import { identify } from "framework"; export const options = identify(watch);',
    file,
  );

  assert.ok(watch?.code.includes('"watch",[]]'));

  for (const operation of ["update", "mixed", "permissions", "missing"]) {
    assert.throws(
      () =>
        transform(
          { root, runtime },
          `import { ${operation} } from "@/services/auth"; import { identify } from "framework"; export const options = identify(${operation});`,
          file,
        ),
      /identify needs a direct import of an asynchronous service operation without parameters/,
    );
  }
};

await test(
  "operation identity uses the shared key and rejects operations without an exact parameterless entry",
  verifyOperationOptions,
);

export const verifyLiveRender = () => {
  const root = path.resolve("src");
  const runtime = path.resolve("framework/runtime/index.ts");
  const file = path.join(root, "components/app/routes/report/render.tsx");

  assert.equal(
    transformRender(
      { root, runtime },
      "export default ({ title }) => <article>{title}</article>;",
      file,
    ),
    null,
  );
  assert.equal(
    transformRender(
      { root, runtime },
      "export default () => <article>Hello</article>;",
      path.join(root, "components/audit-plain/render.tsx"),
    ),
    null,
  );
};

await test(
  "the live Report and an unrelated render do not read interim context",
  verifyLiveRender,
);

export const verifyInterimReach = (context: TestContext) => {
  const root = rootOf(context, {
    "components/catalog/async.ts":
      "export default ({ services: { catalog: { read } } }) => read();",
    "components/catalog/render.tsx":
      'import Child from "../child"; export default () => <Child />;',
    "components/child/render.tsx":
      'import Leaf from "../leaf"; export default () => <Leaf />;',
    "components/leaf/render.tsx": "export default () => <p>Leaf</p>;",
    "components/static/async.ts":
      "export default ({ services: { catalog: { read } } }) => read();",
    "components/static/placeholder.tsx": "export default () => <p>Loading</p>;",
    "components/static/render.tsx": "export default () => <p>Live</p>;",
    "services/catalog/index.ts":
      'export const read = () => async () => "live";',
    "services/catalog/mocks.ts":
      'export default { read: { typical: "interim" } };',
  });

  const runtime = path.resolve("framework/runtime/index.ts");

  for (const folder of ["catalog", "child", "leaf"]) {
    const file = path.join(root, "components", folder, "render.tsx");

    const output = transformRender(
      { root, runtime },
      readFileSync(file, "utf8"),
      file,
    );

    assert.ok(output);
    assert.match(output.code, /useInterimAttributes\(\)/);
    assert.match(output.code, /\{\.\.\.interimAttributes\}/);
  }

  const file = path.join(root, "components/static/render.tsx");

  assert.equal(
    transformRender({ root, runtime }, readFileSync(file, "utf8"), file),
    null,
  );
};

await test(
  "only interim roots and their transitive render imports receive interim attributes",
  verifyInterimReach,
);

await test("live reads do not start an interim render while finite reads do", (context) => {
  const root = rootOf(context, {
    "components/finite/async.ts":
      "export default ({ services: { catalog: { read } } }) => read();",
    "components/finite/render.tsx":
      'import Live from "../live"; export default () => <Live />;',
    "components/live/async.ts":
      "export default ({ services: { catalog: { watch } } }) => watch();",
    "components/live/placeholder.tsx":
      "export default ({ Render }) => <Render />;",
    "components/live/render.tsx": "export default () => <p>Live</p>;",
    "services/catalog/index.ts":
      'export const read = () => async () => "finite"; export const watch = () => async function* () { yield "live"; };',
    "services/catalog/mocks.ts":
      'export default { read: { typical: "finite" }, watch: { typical: "live" } };',
  });

  const services = folders.listServices(root);
  const finite = path.join(root, "components/finite");
  const live = path.join(root, "components/live");

  assert.equal(isNeeded(root, finite, services), true);
  assert.equal(isNeeded(root, live, services), false);
  assert.equal(collect(root).has(finite), true);
});

export const prepareReach = (context: TestContext) =>
  rootOf(context, {
    "components/catalog/async.ts":
      "export default ({ services: { catalog: { read } } }) => read();",
    "components/catalog/render.tsx":
      'import Child from "../child"; import Added from "../added"; import type Ignored from "../ignored"; export default () => <Child />;',
    "components/child/render/index.tsx":
      'import Catalog from "@/components/catalog"; export default () => <Catalog />;',
    "components/ignored/render.tsx": "export default () => <p>Ignored</p>;",
    "components/isolated/render.tsx":
      'import Other from "../other"; export default () => <Other />;',
    "components/other/render.tsx":
      'import Isolated from "../isolated"; export default () => <Isolated />;',
    "components/static/async.ts":
      "export default ({ services: { catalog: { read } } }) => read();",
    "components/static/placeholder.tsx": "export default () => <p>Loading</p>;",
    "components/static/render.tsx": "export default () => <p>Live</p>;",
    "services/catalog/index.ts":
      'export const read = () => async () => "live";',
    "services/catalog/mocks.ts":
      'export default { read: { typical: "interim" } };',
  });

export const verifyCollectedReach = (context: TestContext) => {
  const root = prepareReach(context);
  const services = folders.listServices(root);
  const reached = collect(root);

  for (const directory of folders.listComponentFolders(root))
    assert.equal(
      reached.has(directory),
      isNeeded(root, directory, services),
      directory,
    );

  assert.deepEqual([...reached].sort(), [
    path.join(root, "components/catalog"),
    path.join(root, "components/child"),
  ]);
};

await test(
  "one forward traversal preserves the predicate through reached and isolated cycles",
  verifyCollectedReach,
);

export const verifyLazyInterim = (context: TestContext) => {
  const root = prepareReach(context);
  const runtime = path.resolve("framework/runtime/index.ts");
  const plugin = interim({ root, runtime });

  const load = context.mock.fn(() => {
    throw new Error("An interim lifecycle hook loaded a module");
  });

  const hooks = {
    addWatchFile: context.mock.fn(),
    environment: { config: { command: "serve" as const } },
    getModuleIds: () => [][Symbol.iterator](),
    getModuleInfo: () => null,
    load,
  };

  plugin.buildStart.call(hooks);
  plugin.watchChange.call(hooks, path.join(root, "services/catalog/index.ts"), {
    event: "update",
  });
  assert.equal(load.mock.callCount(), 0);
};

await test("interim serve lifecycle hooks load no modules", verifyLazyInterim);

await test("a missing Vite decision never triggers standalone analysis", (context) => {
  const root = prepareReach(context);
  const file = path.join(root, "components/catalog/async.ts");
  const scans = context.mock.method(folders, "listServices");

  assert.equal(needs(root, file, { getModuleInfo: () => null }), false);
  assert.equal(scans.mock.callCount(), 0);
});

export const verifyReachChanges = async (context: TestContext) => {
  const root = realpathSync(prepareReach(context));
  const runtime = path.resolve("framework/runtime/index.ts");

  const server = await createServer({
    configFile: false,
    dev: { createEnvironment },
    logLevel: "silent",
    optimizeDeps: { include: [], noDiscovery: true },
    plugins: [interim({ root, runtime })],
    root,
    server: { watch: null, ws: false },
  });

  context.after(server.close.bind(server));
  const container = server.environments.client.pluginContainer;
  const scans = context.mock.method(folders, "listServices");
  const file = path.join(root, "components/added/render.tsx");
  const code = "export default () => <p>Added</p>;";
  const hook = /useInterimAttributes/;

  await container.buildStart();
  assert.equal(scans.mock.callCount(), 0);
  assert.doesNotMatch((await container.transform(code, file)).code, hook);
  assert.doesNotMatch((await container.transform(code, file)).code, hook);
  assert.equal(scans.mock.callCount(), 1);

  put(root, ["components/added/render.tsx", code]);
  await container.watchChange(file, { event: "create" });
  assert.equal(scans.mock.callCount(), 1);
  assert.match((await container.transform(code, file)).code, hook);
  assert.equal(scans.mock.callCount(), 2);

  rmSync(path.dirname(file), { recursive: true });
  await container.watchChange(file, { event: "delete" });
  assert.equal(scans.mock.callCount(), 2);
  assert.doesNotMatch((await container.transform(code, file)).code, hook);
  assert.equal(scans.mock.callCount(), 3);

  await container.watchChange(path.join(root, "style.css"), {
    event: "update",
  });
  assert.equal(scans.mock.callCount(), 3);

  const catalog = path.join(root, "components/catalog/render.tsx");
  put(root, ["services/catalog/mocks.ts", "export default {}; "]);
  await container.watchChange(path.join(root, "services/catalog/mocks.ts"), {
    event: "update",
  });
  assert.equal(scans.mock.callCount(), 3);
  assert.doesNotMatch(
    (await container.transform(readFileSync(catalog, "utf8"), catalog)).code,
    hook,
  );
  assert.equal(scans.mock.callCount(), 4);
};

await test(
  "Vite changes refresh selection after folder creation, deletion and service edits",
  verifyReachChanges,
);

export const verifyBuildReach = async (context: TestContext) => {
  const root = prepareReach(context);
  const runtime = path.resolve("framework/runtime/index.ts");
  const plugin = interim({ root, runtime });
  const source = sourceOf(runtime);

  const module: Rolldown.ModuleInfo = {
    ast: null,
    code: null,
    dynamicallyImportedIds: [],
    dynamicImporters: [],
    exports: [],
    id: source,
    importedIds: [],
    importers: [],
    inputFormat: "es",
    isEntry: false,
    meta: {},
    moduleSideEffects: false,
  };

  const hooks = {
    addWatchFile: context.mock.fn(),
    environment: { config: { command: "build" as const } },
    getModuleIds: () => [source].values(),
    getModuleInfo: (file: string) => (file === source ? module : null),
    async load({ id }: Parameters<Rolldown.PluginContext["load"]>[0]) {
      assert.equal(id, source);
      assert.ok(plugin.load.call(this, source));

      return module;
    },
  };

  const directory = path.join(root, "components/added");
  const file = path.join(directory, "render.tsx");
  const code = "export default () => <p>Added</p>;";
  const scans = context.mock.method(folders, "listServices");

  plugin.buildStart.call(hooks);
  assert.equal(await plugin.transform.call(hooks, code, file), null);
  put(root, ["components/added/render.tsx", code]);
  plugin.watchChange.call(hooks, file, { event: "create" });
  assert.equal(await plugin.transform.call(hooks, code, file), null);

  plugin.buildStart.call(hooks);
  assert.match(
    (await plugin.transform.call(hooks, code, file))?.code ?? "",
    /useInterimAttributes/,
  );
  rmSync(directory, { recursive: true });
  plugin.watchChange.call(hooks, file, { event: "delete" });
  assert.ok(await plugin.transform.call(hooks, code, file));

  plugin.buildStart.call(hooks);
  assert.equal(await plugin.transform.call(hooks, code, file), null);
  assert.equal(scans.mock.callCount(), 3);
};

await test(
  "each build resets reachability once after watcher changes",
  verifyBuildReach,
);

export const verifyReachInputs = (context: TestContext) => {
  const root = prepareReach(context);

  for (const file of [
    "components/catalog/async.ts",
    "components/static/placeholder.tsx",
    "components/catalog/mocks.ts",
    "components/catalog/render.tsx",
    "components/child/render/index.tsx",
    "services/catalog/index.ts",
    "services/catalog/mocks.ts",
  ])
    assert.equal(affects(root, path.join(root, file), "update"), true, file);

  assert.equal(
    affects(root, path.join(root, "components/added"), "create"),
    true,
  );
  assert.equal(
    affects(root, path.join(root, "components/added"), "delete"),
    true,
  );
  assert.equal(affects(root, path.join(root, "style.css"), "update"), false);
  assert.equal(affects(root, `${root}-other/render.tsx`, "update"), false);
};

await test("reachability watches all selection inputs", verifyReachInputs);

export const verifyReachDiagnostics = (context: TestContext) => {
  const root = rootOf(context, {
    "components/report/render.tsx": "export default () => null;",
    "components/report/services/rates/index.ts":
      "export const weekly = () => async () => 7;",
    "components/sibling/async.ts":
      "export default async ({ services: { rates: { weekly } } }) => weekly();",
    "components/sibling/render.tsx": "export default () => null;",
  });

  assert.throws(collect.bind(undefined, root), {
    id: path.join(root, "components/sibling/async.ts"),
    message: /framework\/service-scope/,
  });

  const mocks = prepareReach(context);
  put(mocks, [
    "services/catalog/mocks.ts",
    'export default { read: { other: "interim" } };',
  ]);
  assert.throws(
    collect.bind(undefined, mocks),
    /read has no typical variation/,
  );
};

await test(
  "early reachability preserves structured service diagnostics",
  verifyReachDiagnostics,
);

export const verifyHandlerFailures = (context: TestContext) => {
  for (const [render, expected] of [
    [
      "export default props => <button onClick={props.handlers.submit}>Send</button>;",
      /, \[\]\)/,
    ],
    [
      "export default ({ failed: { submit: problem }, handlers: { submit } }) => <button onClick={submit}>{problem?.message}</button>;",
      /, \["submit"\]\)/,
    ],
    [
      "export default ({ failed, handlers: { submit } }) => <button onClick={submit}>{failed.submit?.message}</button>;",
      /, \["\*"\]\)/,
    ],
  ] as const) {
    const root = rootOf(context, {
      "components/editor/handlers.ts":
        "export const submit = () => () => Promise.resolve();",
      "components/editor/render.tsx": render,
    });

    const plugin = framework({
      cwd: root,
      root,
      runtime: path.resolve("framework/runtime/index.ts"),
    });

    const code = compileRender(plugin, path.join(root, "components/editor"));
    assert.ok(code);
    assert.match(code, expected);
  }
};

await test(
  "only an explicit failed marker consumes handler notices",
  verifyHandlerFailures,
);

export const verifyPropsMarkerHook = (context: TestContext) => {
  for (const propsSource of [
    "export default ({ environment: { mode } }) => ({ mode });",
    "export default ({ session: { settings: { style: { skin } } } }) => ({ skin });",
  ]) {
    const root = rootOf(context, {
      "components/panel/props.ts": propsSource,
      "components/panel/render.tsx":
        "export default ({ mode, skin }) => <p>{mode ?? skin}</p>;",
    });

    const plugin = framework({
      cwd: root,
      root,
      runtime: path.resolve("framework/runtime/index.ts"),
    });

    const code = compileRender(plugin, path.join(root, "components/panel"));
    assert.ok(code);
    assert.match(code, /\busePropsFile_\(/);
  }
};

await test(
  "props.ts reading environment or session is imported as a hook so React Compiler never memoizes past its hooks",
  verifyPropsMarkerHook,
);
