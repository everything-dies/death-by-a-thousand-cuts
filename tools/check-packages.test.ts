import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { chromium, type Page } from "@playwright/test";
import ts from "typescript";

import canonical from "../packages/death-by-a-thousand-cuts/package.json" with { type: "json" };
import baseConfig from "../packages/death-by-a-thousand-cuts/tsconfig.json" with { type: "json" };
import dbatc from "../packages/dbatc/package.json" with { type: "json" };
import dba1000c from "../packages/dba1000c/package.json" with { type: "json" };
import workspace from "../package.json" with { type: "json" };
import lock from "../package-lock.json" with { type: "json" };

const root = path.resolve(import.meta.dirname, "..");
const npm = (cwd: string, ...args: string[]) =>
  process.env.npm_execpath
    ? execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
        cwd,
        encoding: "utf8",
      })
    : execFileSync("npm", args, { cwd, encoding: "utf8" });

const manifests = [canonical, dbatc, dba1000c];
const subpaths = [
  ".",
  "./tsconfig.json",
  "./ui",
  "./session",
  "./flags",
  "./testing",
  "./testing/setup",
  "./plugin",
  "./folders",
  "./typescript",
  "./storybook",
  "./storybook/setup",
  "./storybook/browser",
  "./storybook/manager",
  "./storybook/parity",
  "./microdata",
  "./microdata/vocabulary.json",
  "./eslint",
  "./oxlint",
  "./oxlint/effect",
];

test("all three packages expose the same entry points and pack cleanly", () => {
  for (const manifest of manifests) {
    const directory = manifest.name.split("/")[1];
    const cwd = path.join(root, manifest.repository.directory);
    assert.deepEqual(
      Object.keys(manifest.exports).sort(),
      [...subpaths].sort(),
    );
    assert.deepEqual(manifest.exports, canonical.exports);
    assert.deepEqual(manifest.bin, canonical.bin);
    assert.equal(manifest.license, canonical.license);
    assert.equal(manifest.version, canonical.version);
    assert.equal(manifest.repository.url, canonical.repository.url);
    assert.equal(manifest.repository.directory, `packages/${directory}`);
    assert.deepEqual(manifest.publishConfig, { access: "public" });
    if (manifest !== canonical)
      assert.deepEqual(manifest.dependencies, {
        [canonical.name]: canonical.version,
      });

    const [pack]: { files: { path: string }[] }[] = JSON.parse(
      npm(cwd, "pack", "--dry-run", "--json"),
    );
    assert.ok(pack);
    const files = pack.files.map((file) => file.path);
    for (const target of [
      ...Object.values(manifest.exports),
      ...Object.values(manifest.bin),
    ]) {
      for (const file of typeof target === "string"
        ? [target]
        : Object.values(target)) {
        assert.ok(
          files.includes(file.slice(2)),
          `${manifest.name} omits ${file}`,
        );
        assert.ok(readFileSync(path.join(cwd, file)).length, file);
      }
    }

    for (const file of files) {
      assert.doesNotMatch(
        file,
        /(?:^|\/)(?:__tests__|fixtures)\/|\.(?:test|spec|stories)\./,
      );
      assert.doesNotMatch(file, /(?<!\.d)\.tsx?$/);
      assert.doesNotMatch(
        readFileSync(path.join(cwd, file), "utf8"),
        /stockroom/i,
        file,
      );
    }
    const readme = readFileSync(path.join(cwd, "readme.md"), "utf8");
    assert.ok(
      readme.includes("https://en.wikipedia.org/wiki/Creeping_normality"),
    );
    assert.ok(
      readme.includes("https://en.wikipedia.org/wiki/Leng_Tch%27e_(album)"),
    );
  }
});

const copyMinimal = (target: string) =>
  cpSync(path.join(root, "examples/minimal"), target, {
    recursive: true,
    filter: (source) =>
      !["node_modules", "dist", ".framework-types", ".cache"].includes(
        path.basename(source),
      ),
  });

/** Only what the app declares resolves from its folder, as a strict package manager installs it. */
const linkDeclared = (app: string, consumer: string) => {
  for (const name of [
    dbatc.name,
    "@vitejs/plugin-react",
    "react",
    "react-dom",
    "vite",
  ]) {
    const link = path.join(app, "node_modules", name);
    mkdirSync(path.dirname(link), { recursive: true });
    symlinkSync(path.join(consumer, "node_modules", name), link, "junction");
  }
};

const readAddress = async (output: Readable) => {
  for await (const line of createInterface({ input: output })) {
    const [address] = /http:\/\/localhost:\d+\//.exec(line) ?? [];
    if (address) return address;
  }

  throw new Error("vite dev stopped before it gave its address");
};

const rethrow = (error: Error) => {
  throw error;
};

const countOnce = async (page: Page, address: string) => {
  await page.goto(address);
  await page.getByRole("button", { name: "Add one" }).click();
  await page.getByLabel("Count 1 of 5").waitFor();
};

/** Starts `vite dev` with a cold cache and counts once in a browser. */
const countInBrowser = async (app: string) => {
  const route = path.join(app, "src/components/app/routes/index");
  mkdirSync(route, { recursive: true });
  writeFileSync(path.join(route, "render.tsx"), "export default () => null;");

  const vite = createRequire(path.join(app, "package.json")).resolve(
    "vite/package.json",
  );
  const browser = await chromium.launch();
  const server = spawn(
    process.execPath,
    [path.join(path.dirname(vite), "bin/vite.js"), "--port", "0"],
    {
      cwd: app,
      env: { ...process.env, NO_COLOR: "1" },
      stdio: ["ignore", "pipe", "inherit"],
    },
  );

  try {
    const address = await readAddress(server.stdout);
    server.stdout.resume();
    const page = await browser.newPage();
    await Promise.race([
      countOnce(page, address),
      page.waitForEvent("pageerror", { timeout: 0 }).then(rethrow),
    ]);
  } finally {
    server.kill();
    await browser.close();
  }
};

test("installed tarballs work in Node, TypeScript, and minimal apps", async (context) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "dbatc-consumer-"));
  context.after(rmSync.bind(undefined, cwd, { recursive: true, force: true }));

  const dependencies = Object.fromEntries(
    Object.keys(canonical.peerDependencies)
      .concat(
        "@playwright/test",
        "@types/node",
        "@types/react",
        "@types/react-dom",
        "@vitejs/plugin-react",
      )
      .map((key) => [
        key,
        workspace.devDependencies[
          key as keyof typeof workspace.devDependencies
        ],
      ]),
  );
  for (const manifest of manifests) {
    const [pack]: { filename: string }[] = JSON.parse(
      npm(
        path.join(root, manifest.repository.directory),
        "pack",
        "--json",
        "--pack-destination",
        cwd,
      ),
    );
    assert.ok(pack);
    dependencies[manifest.name] = `file:./${pack.filename}`;
  }
  const consumer = {
    name: "dbatc-consumer",
    private: true,
    type: "module",
    dependencies,
  };
  writeFileSync(path.join(cwd, "package.json"), JSON.stringify(consumer));
  writeFileSync(
    path.join(cwd, "package-lock.json"),
    JSON.stringify({
      ...lock,
      name: consumer.name,
      packages: { ...lock.packages, "": consumer },
    }),
  );
  npm(cwd, "install", "--no-audit", "--no-fund", "--prefer-offline");

  await context.test(
    "the minimal example passes with the installed tarballs",
    () => {
      const minimal = path.join(cwd, "minimal");
      copyMinimal(minimal);
      for (const script of ["typecheck", "test", "build"])
        npm(minimal, "run", script);
      for (const check of [
        "check-styles",
        "check-state-tests",
        "check-initial-entry",
      ])
        execFileSync(
          process.execPath,
          [path.join(cwd, "node_modules/.bin/dbatc"), check],
          { cwd: minimal, encoding: "utf8" },
        );
    },
  );

  await context.test(
    "vite dev serves the installed tarballs to a browser",
    async () => {
      const app = path.join(cwd, "development");
      copyMinimal(app);
      await countInBrowser(app);
    },
  );

  await context.test(
    "vite dev serves an app that only its declared packages resolve from",
    async (strict) => {
      const app = mkdtempSync(path.join(tmpdir(), "dbatc-strict-"));
      strict.after(
        rmSync.bind(undefined, app, { recursive: true, force: true }),
      );
      copyMinimal(app);
      linkDeclared(app, cwd);
      await countInBrowser(app);
    },
  );

  await context.test(
    "npx dbatc init scaffolds an app from the packed CLI",
    () => {
      const target = "Packed Counter";
      const output = execFileSync(
        "npx",
        ["--offline", "--no", "dbatc", "init", target],
        { cwd, encoding: "utf8" },
      );
      assert.match(output, /Created packed-counter in /);
      const generated = path.join(cwd, target);
      const manifest = JSON.parse(
        readFileSync(path.join(generated, "package.json"), "utf8"),
      );
      assert.equal(manifest.name, "packed-counter");
      assert.equal(manifest.dependencies[dbatc.name], dbatc.version);
      assert.match(
        readFileSync(path.join(generated, "src/main.tsx"), "utf8"),
        /import \{ bootstrap \} from "framework";[\s\S]*void bootstrap\(Root\);/,
      );
      assert.ok(
        readFileSync(
          path.join(generated, "src/components/app/state.test.ts"),
          "utf8",
        ).length,
      );
      npm(generated, "run", "typecheck");
    },
  );

  await context.test(
    "Vitest automatically loads slices from a custom source root",
    () => {
      const source = path.join(cwd, "client");
      const slice = path.join(source, "store/slices/counter");
      mkdirSync(path.join(slice, "helpers"), { recursive: true });
      mkdirSync(path.join(slice, "index"));
      writeFileSync(
        path.join(slice, "index/index.ts"),
        "export default () => 42;",
      );
      writeFileSync(
        path.join(slice, "helpers/index.ts"),
        "export const value = 0;",
      );
      writeFileSync(
        path.join(cwd, "vitest.config.ts"),
        `
import { core } from "${dba1000c.name}/plugin";
export default {
  plugins: [core({ root: "client" })],
  test: { setupFiles: ["framework/testing/auto"] },
};
`,
      );
      writeFileSync(
        path.join(source, "session.test.ts"),
        `
import { expect, test } from "vitest";
import { store } from "${dba1000c.name}/session";
test("the generated setup restores the counter slice", () => {
  expect(store.getState()).toMatchObject({ counter: 42 });
});
`,
      );
      npm(cwd, "exec", "--", "vitest", "run", "client/session.test.ts");
    },
  );

  const imports = manifests.flatMap(({ name }) =>
    subpaths.map((subpath) => {
      const specifier = JSON.stringify(name + subpath.slice(1));
      return subpath.endsWith(".json")
        ? `import ${specifier} with { type: "json" };`
        : `import ${specifier};`;
    }),
  );
  const cli = manifests.map(
    ({ name }) => `
await import(${JSON.stringify(name + "/plugin")}).then(
  ({ CORE_RUNTIME_PATTERN, core, createFrameworkAliases, default: framework, runtime }) => {
    assert.ok(existsSync(runtime));
    const runtimePath = ${JSON.stringify(`/node_modules/${name}/src/dist/framework/runtime/`)};
    assert.ok(CORE_RUNTIME_PATTERN.test(runtimePath + "mount.js"));
    assert.ok(CORE_RUNTIME_PATTERN.test(runtimePath + "route.js"));
    for (const optional of ["commands", "dialog", "popover", "toasts"])
      assert.ok(!CORE_RUNTIME_PATTERN.test(runtimePath + optional + ".js"));
    const aliases = createFrameworkAliases();
    assert.deepEqual(
      aliases.map((entry) => String(entry.find)),
      [
        "/^framework$/",
        "/^framework\\\\/ui$/",
        "/^framework\\\\/session$/",
        "/^framework\\\\/flags$/",
        "/^framework\\\\/testing$/",
        "/^framework\\\\/testing\\\\/setup$/",
      ],
    );
    for (const entry of aliases) {
      assert.ok(entry.replacement.endsWith(".js"), entry.replacement);
      assert.ok(existsSync(entry.replacement), entry.replacement);
    }
    const corePlugins = core({ root: "src" });
    assert.ok(Array.isArray(corePlugins) && corePlugins.length > 0);
    const plugin = framework({ root: "src" });
    const configured = plugin.config({});
    assert.ok(Array.isArray(configured.resolve?.alias));
    assert.ok(configured.optimizeDeps?.exclude?.includes("framework"));
    assert.ok(configured.ssr?.noExternal);
  },
);
{
  const { bootstrap, mount } = await import(${JSON.stringify(name)});
  const start: (
    root: import("react").ComponentType,
    options?: import(${JSON.stringify(name)}).MountOptions,
  ) => Promise<void> = bootstrap;
  assert.equal(typeof start, "function");
  assert.equal(typeof mount, "function");
  const { ROOT_CLASS, portalContainer } = await import(${JSON.stringify(name + "/ui")});
  const browser = await import(${JSON.stringify(name + "/storybook/browser")});
  assert.equal(ROOT_CLASS, "components/root");
  assert.equal(browser.ROOT_CLASS, ROOT_CLASS);
  assert.equal(portalContainer(), null);
}`,
  );
  const storybookAliases = [dbatc, dba1000c].map(
    ({ name }) => `assert.equal(
      (await import(${JSON.stringify(name + "/storybook/browser")})).synchronize,
      synchronize,
    );`,
  );
  writeFileSync(
    path.join(cwd, "smoke.ts"),
    [
      'import assert from "node:assert/strict";',
      'import { existsSync } from "node:fs";',
      ...imports,
      `import { synchronize } from "${canonical.name}/storybook/browser";`,
      `const beforeEach: (context: {
        globals: { locale: string; mode: string; skin: string };
      }) => Promise<void> = synchronize;`,
      'assert.equal(typeof beforeEach, "function");',
      ...storybookAliases,
      ...cli,
    ].join("\n"),
  );
  execFileSync(process.execPath, ["smoke.ts"], { cwd, encoding: "utf8" });
  execFileSync(
    process.execPath,
    [
      "node_modules/typescript/bin/tsc",
      "--noEmit",
      "--strict",
      "--noUncheckedSideEffectImports",
      "--module",
      "nodenext",
      "--types",
      "node,react,react-dom",
      "--target",
      "es2023",
      "--resolveJsonModule",
      "smoke.ts",
    ],
    { cwd, encoding: "utf8" },
  );

  const component = path.join(cwd, "app/components/example");
  mkdirSync(component, { recursive: true });
  mkdirSync(path.join(cwd, "browser"));
  writeFileSync(
    path.join(component, "render.tsx"),
    "export default () => <div />;",
  );
  writeFileSync(
    path.join(component, "style.ts"),
    'import { css } from "framework"; export default () => css`div { color: red; }`;',
  );

  const starter = path.join(cwd, "starter");
  const source = path.join(starter, "src/components");
  mkdirSync(path.join(source, "root"), { recursive: true });
  mkdirSync(path.join(source, "app"), { recursive: true });
  writeFileSync(
    path.join(source, "root/render.tsx"),
    `import App from "../app";
import { css } from "framework";
import type { ReactNode } from "react";
export const style = css\`main { display: block; }\`;
export default ({ children }: { children?: ReactNode }) => <main><App />{children}</main>;`,
  );
  writeFileSync(
    path.join(source, "app/render.tsx"),
    "export default () => <p>Starter</p>;",
  );
  const { paths, plugins, ...compilerOptions } = baseConfig.compilerOptions;

  for (const { name } of manifests) {
    const bin = path.join("node_modules", name, "bin/dbatc.js");
    const runStarter = (...args: string[]) =>
      execFileSync(process.execPath, args, { cwd: starter, encoding: "utf8" });
    const types = path.join(starter, ".framework-types");
    const modules = path.join(types, "modules.d.ts");
    writeFileSync(
      path.join(starter, "package.json"),
      JSON.stringify({ type: "module", dependencies: { [name]: "*" } }),
    );
    runStarter(path.join("..", bin), "types");
    const ambient = readFileSync(modules, "utf8");
    assert.doesNotMatch(ambient, /^(?:import|export) /m);
    assert.deepEqual(ambient.trim().split("\n").slice(1), [
      ...["", "/ui", "/session", "/flags", "/testing", "/testing/setup"].map(
        (entry) =>
          `declare module "framework${entry}" { export * from "${name}${entry}"; }`,
      ),
      'declare module "framework/testing/auto";',
    ]);
    assert.doesNotMatch(
      readFileSync(path.join(types, "framework.d.ts"), "utf8"),
      /store\/state|Session/,
    );
    assert.doesNotMatch(
      readFileSync(path.join(types, "src/components/root/index.d.ts"), "utf8"),
      /react-router/,
    );
    const checkStarter = (config: {
      extends?: string;
      compilerOptions?: object;
    }) => {
      writeFileSync(
        path.join(starter, "tsconfig.json"),
        JSON.stringify({
          ...config,
          compilerOptions: {
            types: ["node", "react", "react-dom"],
            ...config.compilerOptions,
          },
          include: ["src", ".framework-types/**/*.d.ts"],
        }),
      );
      runStarter(path.join("..", bin), "check-types", "-p", ".");
      runStarter("../node_modules/typescript/bin/tsc", "--noEmit");
    };
    rmSync(modules);
    checkStarter({ extends: `${name}/tsconfig.json` });
    runStarter(path.join("..", bin), "types");
    checkStarter({
      compilerOptions: {
        ...compilerOptions,
        plugins: [{ name: `${name}/typescript`, root: "src" }],
      },
    });
    const scan = execFileSync(
      process.execPath,
      [bin, "scan", "--root", "src"],
      { cwd, encoding: "utf8" },
    );
    assert.deepEqual(JSON.parse(scan), []);
    for (const args of [
      ["check-styles"],
      ["check-state-tests"],
      ["check-route-e2e", "--e2e", "browser"],
      ["check-initial-entry"],
    ]) {
      execFileSync(process.execPath, [bin, ...args, "--root", "app"], {
        cwd,
        encoding: "utf8",
      });
    }
  }
});

const packageRoot = path.join(root, "packages/death-by-a-thousand-cuts");

/** The audited value exports of each runtime and lint subpath: adding or removing one means updating this list. */
const PUBLIC_EXPORTS: Record<string, string[]> = {
  ".": [
    "FieldError",
    "SOURCE_LOCALE",
    "TelemetryAnchor",
    "TelemetryScope",
    "bootstrap",
    "callbacks",
    "clearTelemetry",
    "css",
    "describeError",
    "dispatchTelemetry",
    "emitActivity",
    "emitRoutePageview",
    "failures",
    "getTelemetryHistory",
    "getTelemetrySession",
    "identify",
    "isObservingRenderCycles",
    "matchesActivity",
    "matchesTelemetry",
    "mount",
    "observeRenderCycles",
    "prepareRoute",
    "queries",
    "readyRoute",
    "report",
    "rootTelemetryTarget",
    "subscribeTelemetryHistory",
    "toasts",
    "transition",
    "useTelemetryHistory",
    "useTelemetryListener",
    "useTelemetryRef",
    "useTelemetryTarget",
    "whenIdle",
  ],
  "./ui": [
    "Activity",
    "Commands",
    "Deferred",
    "DialogScope",
    "PopoverBody",
    "ROOT_CLASS",
    "ShortcutScope",
    "TelemetryAnchor",
    "ToastOutlet",
    "ViewTransition",
    "deferred",
    "load",
    "portalContainer",
  ],
  "./session": [
    "Session",
    "isBootstrapped",
    "readSlice",
    "restoreSession",
    "session",
    "store",
    "writeSlice",
  ],
  "./flags": ["capture", "connect", "evaluate", "include", "read"],
  "./testing": [
    "Clients",
    "FlagProvider",
    "Interim",
    "QueryClientProvider",
    "Session",
    "TestProviders",
    "build",
    "clearActivity",
    "createTestForm",
    "follow",
    "intlOf",
    "invokeOperation",
    "loadAccess",
    "make",
    "messagesOf",
    "modelPaths",
    "queries",
    "read",
    "readAccess",
    "registerActivityListener",
    "renderFolder",
    "reset",
    "runModelPaths",
    "startFlow",
    "useBooleanFlagValue",
  ],
  "./testing/setup": ["setupSession"],
  "./folders": [
    "default",
    "findLayer",
    "findRenderSkinOwner",
    "layerOf",
    "listComponentFolders",
    "listRenderSkins",
    "listSkins",
    "scanRoutes",
  ],
  "./eslint": [
    "default",
    "destructureLayerInputs",
    "exportModuleDeclarations",
    "noDefaultExportInNamedLayers",
    "noDirectCssImport",
    "noForbiddenHooks",
    "noI18nInProps",
    "nonemptyMapContainer",
    "rules",
    "serviceOperations",
    "sortJsxProps",
    "typesInTypesFile",
  ],
  "./oxlint": ["default"],
  "./oxlint/effect": ["default"],
};

const entryOf = (subpath: string, kind: "default" | "types") => {
  const target = canonical.exports[subpath as keyof typeof canonical.exports];
  assert.ok(typeof target === "object", `${subpath} has conditions`);
  return path.join(packageRoot, target[kind]);
};

/** The value (not type-only) exports a declaration file offers. */
const declaredValues = (declaration: string) => {
  const program = ts.createProgram([declaration], {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    noEmit: true,
    skipLibCheck: true,
    types: [],
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(declaration);
  assert.ok(source, declaration);
  const module = checker.getSymbolAtLocation(source);
  assert.ok(module, `${declaration} is a module`);

  return checker
    .getExportsOfModule(module)
    .filter((symbol) => {
      const [declaration] = symbol.declarations ?? [];
      if (
        declaration &&
        ts.isExportSpecifier(declaration) &&
        (declaration.isTypeOnly || declaration.parent.parent.isTypeOnly)
      )
        return false;

      const target =
        symbol.flags & ts.SymbolFlags.Alias
          ? checker.getAliasedSymbol(symbol)
          : symbol;
      return Boolean(target.flags & ts.SymbolFlags.Value);
    })
    .map((symbol) => symbol.name)
    .sort();
};

test("each runtime and lint subpath exports exactly its audited allowlist, matching its declarations 1:1", async () => {
  for (const [subpath, allowed] of Object.entries(PUBLIC_EXPORTS)) {
    const actual = Object.keys(
      await import(pathToFileURL(entryOf(subpath, "default")).href),
    ).sort();

    assert.deepEqual(actual, [...allowed].sort(), `${subpath} runtime exports`);
    assert.deepEqual(
      declaredValues(entryOf(subpath, "types")),
      actual,
      `${subpath} .js and .d.ts exports differ`,
    );
  }
});

const FORBIDDEN_CORE_IMPORTS =
  /^(?:react-aria(?:-components)?(?:\/|$)|@tanstack\/react-hotkeys(?:\/|$)|msw(?:-storybook-addon)?(?:\/|$)|storybook(?:\/|$)|@storybook\/|.*microdata)/;

const IMPORT_SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)(["'])([^"'\n]+)\1/g;

const resolveDist = (from: string, specifier: string) => {
  const base = specifier.startsWith("#framework-js/")
    ? path.join(
        packageRoot,
        "src/dist/framework",
        specifier.slice("#framework-js/".length),
      )
    : path.resolve(path.dirname(from), specifier);

  return [base, `${base}.js`, `${base}.cjs`, path.join(base, "index.js")].find(
    (candidate) => existsSync(candidate) && statSync(candidate).isFile(),
  );
};

/** Every module and bare package reachable from an entry through static and dynamic imports. */
const reachable = (entry: string) => {
  const files = new Set<string>();
  const packages = new Map<string, string>();
  const pending = [entry];

  for (let file = pending.pop(); file; file = pending.pop()) {
    if (files.has(file)) continue;
    files.add(file);

    for (const [, , specifier = ""] of readFileSync(file, "utf8").matchAll(
      IMPORT_SPECIFIER,
    )) {
      if (specifier.startsWith(".") || specifier.startsWith("#framework-js/")) {
        const next = resolveDist(file, specifier);
        if (next) pending.push(next);
      } else if (!specifier.startsWith("node:"))
        packages.set(specifier, path.relative(packageRoot, file));
    }
  }

  return { files, packages };
};

test("the core runtime entry points never reach UI widget, workshop, or domain-validator modules", () => {
  for (const entry of ["src/index.js", "src/session.js"]) {
    const { files, packages } = reachable(path.join(packageRoot, entry));

    assert.ok(files.size > 1, `${entry} reaches its runtime`);

    for (const [specifier, importer] of packages)
      assert.doesNotMatch(
        specifier,
        FORBIDDEN_CORE_IMPORTS,
        `${entry} imports ${specifier} from ${importer}`,
      );

    for (const file of files)
      assert.doesNotMatch(
        path.relative(packageRoot, file),
        /\/(?:microdata|storybook)\//,
        `${entry} reaches ${file}`,
      );
  }
});

test("the plugin pre-bundles each package that the browser runtime imports", async () => {
  const { default: framework } = await import(
    pathToFileURL(entryOf("./plugin", "default")).href
  );
  const included: string[] = framework({ root: "src" }).config({}).optimizeDeps
    .include;
  const runtime = path.join(packageRoot, "src/dist/framework/runtime");
  const imported = readdirSync(runtime)
    .filter((file) => file.endsWith(".js") && !file.startsWith("testing"))
    .flatMap((file) => [
      ...reachable(path.join(runtime, file)).packages.keys(),
    ]);

  assert.deepEqual(
    included.map((name) => name.split(" > ").at(-1)).sort(),
    // The app's forms share React Hook Form with the runtime, which reaches it through its compiler.
    [...new Set([...imported, "react-hook-form"])].sort(),
  );
});

/** Gate D: no visual stylesheet, no consumer design token, and no editorial brand literal ships in framework JS. */
const VISUAL_CSS_AND_TOKENS = new Map([
  // A keyframes block. The skin compiler's own matcher for consumer-authored `@keyframes` (hoisting) is not one.
  ["@keyframes", /@keyframes\s+[\w-]+\s*\{/],
  ["!important", /!important/],
  ["--interim-*", /--interim-/],
  ["--paper", /--paper\b/],
  ["--ink", /--ink\b/],
  ["--root-hue", /--root-hue/],
  ["--border-strong", /--border-strong/],
  ["#document-reset", /#document-reset/],
  ["hex color literal", /#[0-9a-f]{3,8}\b/i],
  ["IBM Plex Mono", /IBM Plex Mono/],
  ["Inter Variable", /Inter Variable/],
]);

const scriptsUnder = (directory: string): string[] =>
  existsSync(directory)
    ? readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const file = path.join(directory, entry.name);

        return entry.isDirectory()
          ? scriptsUnder(file)
          : entry.name.endsWith(".js")
            ? [file]
            : [];
      })
    : [];

test("the runtime, plugin, and workshop modules ship no visual CSS or consumer design tokens", () => {
  const files = ["runtime", "plugin", "storybook"].flatMap((directory) =>
    scriptsUnder(path.join(packageRoot, "src/dist/framework", directory)),
  );

  assert.ok(files.length > 50, "the built framework modules are scanned");

  for (const file of files) {
    const source = readFileSync(file, "utf8");

    for (const [name, pattern] of VISUAL_CSS_AND_TOKENS)
      assert.doesNotMatch(
        source,
        pattern,
        `${path.relative(packageRoot, file)} contains ${name}`,
      );
  }
});

/** Object keys that repeat inside one object of a JSON text, which `JSON.parse` silently collapses. */
const duplicateKeys = (text: string) => {
  const scopes: Set<string>[] = [];
  const duplicates: string[] = [];
  const token = /"(?:[^"\\]|\\.)*"|[{}[\]:,]|[^\s"{}[\]:,]+/g;
  const stack: ("array" | "object")[] = [];
  let previous = "";
  let expectKey = false;

  for (const [value] of text.matchAll(token)) {
    if (value === "{") {
      stack.push("object");
      scopes.push(new Set());
      expectKey = true;
    } else if (value === "[") stack.push("array");
    else if (value === "}") {
      stack.pop();
      scopes.pop();
      expectKey = false;
    } else if (value === "]") stack.pop();
    else if (value === ",") expectKey = stack.at(-1) === "object";
    else if (value !== ":" && expectKey && stack.at(-1) === "object") {
      const keys = scopes.at(-1);
      if (keys?.has(value)) duplicates.push(value);
      keys?.add(value);
      expectKey = false;
    }
    previous = value;
  }
  assert.ok(previous);

  return duplicates;
};

/** Packages the shipped plugin and lint rules import directly, so they must stay installed with the package. */
const SHIPPED_TOOLING_DEPENDENCIES = new Set([
  "@babel/core",
  "@babel/helper-validator-identifier",
  "@types/babel__core",
]);

test("package manifests have no duplicate keys and keep tooling types out of dependencies", () => {
  for (const directory of ["death-by-a-thousand-cuts", "dbatc", "dba1000c"])
    assert.deepEqual(
      duplicateKeys(
        readFileSync(
          path.join(root, "packages", directory, "package.json"),
          "utf8",
        ),
      ),
      [],
      `${directory}/package.json repeats a key`,
    );

  for (const name of Object.keys(canonical.dependencies))
    if (/^(?:@babel\/|@types\/)/.test(name))
      assert.ok(
        SHIPPED_TOOLING_DEPENDENCIES.has(name),
        `${name} must not be a dependency`,
      );
});
