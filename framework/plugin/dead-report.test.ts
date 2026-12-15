import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import {
  encode,
  escapeAnnotation,
  mark,
  parse,
  readPrevious,
  render,
  run,
  runLayer,
} from "#framework/cli/dead.ts";
import { classify, readErrors } from "#framework/cli/knip.ts";
import { run as scanLayer } from "#framework/cli/scan.ts";
import type { Finding } from "#framework/plugin/dead.ts";
import { put, rootOf } from "#framework/plugin/fixture.ts";

// Fixture reports must not write to the workflow summary.
delete process.env.GITHUB_STEP_SUMMARY;

export const finding: Finding = {
  confidence: "certain",
  evidence: "No service reads this client.",
  kind: "client",
  new: false,
  path: "src/clients/unused/index.ts",
  source: "framework",
};

export const respond = (findings: Finding[]) =>
  `process.stdout.write(${JSON.stringify(JSON.stringify(findings))});`;

await test("compares stable finding identities without line numbers or previous new values", () => {
  assert.equal(mark([], finding).new, true);
  assert.equal(mark([{ ...finding, new: true }], finding).new, false);
  assert.equal(
    mark([finding], { ...finding, evidence: "A different part is unused." })
      .new,
    true,
  );
  assert.equal(mark([finding], { ...finding, source: "knip" }).new, true);
});

await test("validates report input and escapes Markdown and workflow annotations", () => {
  assert.throws(() => parse('{"issues":[]}'));
  assert.throws(() => parse('[{"kind":"client"}]'));
  assert.throws(() => parse("invalid"));
  assert.throws(() =>
    parse(JSON.stringify([{ ...finding, source: ["framework"] }])),
  );
  assert.throws(() =>
    parse(JSON.stringify([{ ...finding, confidence: ["certain"] }])),
  );

  const markdown = render([
    { ...finding, evidence: "<code>|`name`\ntext", new: true },
  ]);

  assert.match(markdown, /1 findings. 1 new findings./);
  assert.match(markdown, /&lt;code>&#124;&#96;name&#96; text/);
  assert.equal(escapeAnnotation("a,b:c%\r\n"), "a%2Cb%3Ac%25%0D%0A");
  assert.equal(encode("a,b:c%\r\n"), "a,b:c%25%0D%0A");
  assert.equal(classify("files"), "file");
  assert.equal(classify("unlisted"), "unlisted-dependency");
});

const scanners = {
  framework: ["framework/cli/scan.ts"],
  knip: ["node_modules/knip/bin/knip.js"],
};

await test("writes both reports and marks only later additions as new", (context) => {
  const root = rootOf(context, {
    "framework/cli/scan.ts": respond([finding]),
    "node_modules/knip/bin/knip.js": respond([]),
  });

  const first = run(root, scanners);
  assert.deepEqual(first, [{ ...finding, new: true }]);
  assert.deepEqual(run(root, scanners), [finding]);
  const added = { ...finding, path: "src/clients/second/index.ts" };
  put(root, ["framework/cli/scan.ts", respond([finding, added])]);
  const next = run(root, scanners);
  assert.deepEqual(
    next.filter((entry) => entry.new),
    [{ ...added, new: true }],
  );
  assert.deepEqual(
    parse(
      readFileSync(path.join(root, "reports/dead-code/report.json"), "utf8"),
    ),
    next,
  );
  assert.match(
    readFileSync(path.join(root, "reports/dead-code/report.md"), "utf8"),
    /## client/,
  );
});

await test("reports malformed baselines and scanner failures without retaining resolved failures", (context) => {
  const root = rootOf(context, {
    "framework/cli/scan.ts": respond([finding]),
    "node_modules/knip/bin/knip.js": "process.exitCode = 2;",
    "reports/dead-code/report.json": "broken",
  });

  assert.equal(
    readPrevious(path.join(root, "missing.json")).problems.length,
    0,
  );
  const first = run(root, scanners);
  assert.equal(first.filter((entry) => entry.kind === "scan-error").length, 2);
  assert.ok(first.some((entry) => entry.kind === "client"));
  put(root, ["node_modules/knip/bin/knip.js", respond([])]);
  assert.deepEqual(run(root, scanners), [finding]);
  assert.equal(
    runLayer(root, "knip", [
      "--input-type=module",
      "-e",
      'process.stdout.write("invalid")',
    ])[0]?.kind,
    "scan-error",
  );
});

await test("the command writes a report and exits zero for an empty project", (context) => {
  const root = rootOf(context);

  const result = spawnSync(
    process.execPath,
    [path.resolve(import.meta.dirname, "../cli/dead.ts")],
    {
      cwd: root,
      encoding: "utf8",
    },
  );

  assert.equal(result.status, 0, result.stderr);

  const report = parse(
    readFileSync(path.join(root, "reports/dead-code/report.json"), "utf8"),
  );

  assert.ok(report.every((entry) => entry.kind === "scan-error"));
});

await test("reports incomplete Knip configuration discovery", () => {
  assert.deepEqual(readErrors(false), []);
  assert.equal(readErrors(true)[0]?.kind, "scan-error");
  assert.equal(readErrors(true)[0]?.confidence, "review");
});

await test("the framework command reads its default and explicit source roots", (context) => {
  const root = rootOf(context, {
    "components/root/render.tsx": "export default () => <div />;",
    "src/components/root/render.tsx": "export default () => <div />;",
  });

  assert.deepEqual(scanLayer([], root), []);
  assert.deepEqual(scanLayer(["--root", "."], root), []);
  assert.throws(() => scanLayer(["--unknown"], root));
});
