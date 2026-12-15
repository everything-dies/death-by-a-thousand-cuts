import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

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

test("installed tarballs work in Node and TypeScript", (context) => {
  const cwd = mkdtempSync(path.join(tmpdir(), "dbatc-consumer-"));
  context.after(rmSync.bind(undefined, cwd, { recursive: true, force: true }));

  const dependencies = Object.fromEntries(
    Object.keys(canonical.peerDependencies)
      .concat("@playwright/test", "@types/node", "@types/react", "@types/react-dom")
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
  ({ core, createFrameworkAliases, default: framework, runtime }) => {
    assert.ok(existsSync(runtime));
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
);`,
  );
  writeFileSync(
    path.join(cwd, "smoke.ts"),
    [
      'import assert from "node:assert/strict";',
      'import { existsSync } from "node:fs";',
      ...imports,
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
  writeFileSync(path.join(component, "render.tsx"), "export default () => <div />;");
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
    'export default () => <p>Starter</p>;',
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
    assert.deepEqual(
      ambient.trim().split("\n").slice(1),
      ["", "/ui", "/session", "/flags", "/testing", "/testing/setup"].map(
        (entry) => `declare module "framework${entry}" { export * from "${name}${entry}"; }`,
      ),
    );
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
