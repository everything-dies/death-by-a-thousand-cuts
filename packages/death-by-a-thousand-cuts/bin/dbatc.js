#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const [command, ...args] = process.argv.slice(2);
const scripts = new Map([
  ["init", "cli/init.js"],
  ["types", "plugin/write-types.js"],
  ["stories", "storybook/write-stories.js"],
  ["check-source", "typescript/check-source.js"],
  ["check-types", "typescript/check.cjs"],
  ["check-transforms", "plugin/check-transforms.js"],
  ["check-styles", "cli/check-styles.js"],
  ["check-state-tests", "cli/check-state-tests.js"],
  ["check-route-e2e", "cli/check-route-e2e.js"],
  ["check-initial-entry", "cli/check-initial-entry.js"],
  ["dead", "cli/dead.js"],
  ["scan", "cli/scan.js"],
]);

const script = scripts.get(command);
if (script) {
  const file = fileURLToPath(
    new URL(`../src/dist/framework/${script}`, import.meta.url),
  );
  if (
    (command === "types" || command === "check-transforms" || command === "check-styles") &&
    !args.some((arg) => arg === "--runtime" || arg.startsWith("--runtime="))
  ) {
    args.push(
      "--runtime",
      fileURLToPath(
        new URL("../src/dist/framework/runtime/index.js", import.meta.url),
      ),
    );
  }
  const result = spawnSync(process.execPath, [file, ...args], {
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} else {
  const { run, runtime } = await import("../src/plugin.js");
  const { code, output } = run(
    command === "explain" ? args : process.argv.slice(2),
    process.cwd(),
    runtime,
  );
  process.stdout.write(`${output}\n`);
  process.exitCode = code;
}
