import { spawnSync } from "node:child_process";
import { globSync } from "node:fs";

const excluded = new Set([
  "rules/eslint/folder-reach.test.mjs",
  "rules/oxlint/config.test.mjs",
  "rules/oxlint/strictness.test.mjs",
]);

const files = globSync([
  "framework/**/*.test.{ts,mjs,cjs}",
  "rules/eslint/*.test.mjs",
  "rules/oxlint/*.test.{mjs,ts}",
]).filter(
  (file) =>
    !file.startsWith("framework/runtime/__tests__/") &&
    file !== "framework/microdata/check.test.ts" &&
    !excluded.has(file),
);

const result = spawnSync(
  process.execPath,
  ["--test", "--test-concurrency=3", ...files],
  { stdio: "inherit" },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
