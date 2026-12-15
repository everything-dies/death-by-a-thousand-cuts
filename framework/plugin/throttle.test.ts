import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { resolveConfig } from "vite";

import throttle, {
  DEVELOPMENT_FILE,
  PRODUCTION_FILE,
  PROFILING_DEVELOPMENT_FILE,
  PROFILING_FILE,
  replaceThrottle,
} from "./throttle.ts";

export const require = createRequire(import.meta.url);

export const readReactDom = (file: string) =>
  readFileSync(
    path.join(
      path.dirname(require.resolve("react-dom/package.json")),
      "cjs",
      file,
    ),
    "utf8",
  );

await test("the development file gets the framework's throttle", () => {
  const code = replaceThrottle(
    50,
    readReactDom(DEVELOPMENT_FILE),
    DEVELOPMENT_FILE,
  );

  assert.match(code ?? "", /FALLBACK_THROTTLE_MS = 50,/);
  assert.doesNotMatch(code ?? "", /FALLBACK_THROTTLE_MS = 300/);
});

await test("the production file gets the framework's throttle in both places", () => {
  const code = replaceThrottle(
    50,
    readReactDom(PRODUCTION_FILE),
    PRODUCTION_FILE,
  );

  assert.match(code ?? "", /globalMostRecentFallbackTime \+ 50 - now\(\)/);
  assert.match(code ?? "", /50 > now\(\) - globalMostRecentFallbackTime/);
  assert.doesNotMatch(
    code ?? "",
    /\b300\b.{0,40}globalMostRecentFallbackTime|globalMostRecentFallbackTime \+ 300/,
  );
});

await test("a React DOM without the expected text fails instead of keeping React's value", () => {
  assert.throws(
    () => replaceThrottle(50, "nothing to replace", PRODUCTION_FILE),
    /expected "globalMostRecentFallbackTime \+ 300 - now\(\)" once/,
  );
});

await test("other modules pass through", () => {
  assert.equal(
    replaceThrottle(50, "const value = 300;", "/src/main.tsx"),
    null,
  );
});

await test("the profiling builds, used by the perf build, get the framework's throttle too", () => {
  const profiling = replaceThrottle(
    50,
    readReactDom(PROFILING_FILE),
    PROFILING_FILE,
  );

  const development = replaceThrottle(
    50,
    readReactDom(PROFILING_DEVELOPMENT_FILE),
    PROFILING_DEVELOPMENT_FILE,
  );

  assert.match(
    profiling ?? "",
    /globalMostRecentFallbackTime \+ 50 - now\$1\(\)/,
  );
  assert.match(
    profiling ?? "",
    /50 > now\$1\(\) - globalMostRecentFallbackTime/,
  );
  assert.match(development ?? "", /FALLBACK_THROTTLE_MS = 50,/);
});

export const listPluginNames = async (milliseconds: number) => {
  const config = await resolveConfig(
    {
      configFile: false,
      logLevel: "silent",
      plugins: [throttle(milliseconds)],
    },
    "serve",
  );

  return config.plugins.map((plugin) => plugin.name);
};

await test("a new value renames the plugin, so the development server pre-bundles React DOM again", async () => {
  const ten = await listPluginNames(10);
  const eleven = await listPluginNames(11);

  assert.ok(ten.includes("framework:throttle-10ms"));
  assert.ok(eleven.includes("framework:throttle-11ms"));
  assert.notDeepEqual(ten, eleven);
});
