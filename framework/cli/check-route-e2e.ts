import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { scanRoutes } from "../shared/routes.ts";
import type { ScannedRoute } from "../shared/types.ts";

// Route coverage is inferred from paths appearing in browser specs.
const SPEC_FILE = /\.spec\.[cm]?[jt]sx?$/u;

// Matches unconditional test.skip("name", ...) / test.skip.describe(...) / test.fixme(...)
// while allowing conditional engine skips like `test.skip(browserName === "webkit", ...)`.
const UNCONDITIONAL_SKIP =
  /\btest\.(?:fixme(?:\.describe)?|skip\.describe)\s*\(|\btest\.skip\s*\(\s*["'`]/u;

export const listSpecFiles = (dir: string): string[] => {
  const results: string[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) results.push(...listSpecFiles(full));
    else if (entry.isFile() && SPEC_FILE.test(entry.name)) results.push(full);
  }

  return results.sort();
};

export const routePatternOf = (
  routes: readonly ScannedRoute[],
  route: ScannedRoute,
): string | undefined => {
  if (route.name === "index" || route.name === "*") return undefined;

  const segments: string[] = [];
  let current: ScannedRoute | undefined = route;

  while (current) {
    if (current.name !== "index" && current.name !== "*")
      segments.unshift(current.name);

    const ownerFolder: string = current.owner;

    current = routes.find((candidate) => candidate.folder === ownerFolder);
  }

  return `/${segments.join("/")}`;
};

export const escapeRegex = (value: string) =>
  value.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

export const routeMatcherOf = (pattern: string): RegExp => {
  const regexSource = pattern
    .split("/")
    .map((segment) =>
      segment.startsWith(":") ? "[^/\"'`?\\s]+" : escapeRegex(segment),
    )
    .join("/");

  return new RegExp(`${regexSource}(?:[/?#"'` + "`" + String.raw`\s)]|$)`, "u");
};

export const findUncoveredRoutes = (srcDir: string, e2eDir: string) => {
  const routes = scanRoutes(srcDir);
  const specFiles = listSpecFiles(e2eDir);
  const corpus = specFiles.map((file) => readFileSync(file, "utf8")).join("\n");

  const patterns = [
    ...new Set(
      routes
        .map((route) => routePatternOf(routes, route))
        .filter((pattern): pattern is string => Boolean(pattern)),
    ),
  ].sort();

  return patterns.filter((pattern) => !routeMatcherOf(pattern).test(corpus));
};

export const findSkippedSpecs = (e2eDir: string): string[] => {
  const flagged: string[] = [];

  for (const file of listSpecFiles(e2eDir)) {
    const source = readFileSync(file, "utf8");

    if (UNCONDITIONAL_SKIP.test(source)) flagged.push(file);
  }

  return flagged;
};

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      root: { default: "src", type: "string" },
      e2e: { default: "e2e", type: "string" },
    },
  });
  const project = process.cwd();
  const srcDir = path.resolve(project, values.root);
  const e2eDir = path.resolve(project, values.e2e);
  const specs = path.relative(project, e2eDir) || ".";

  const uncovered = findUncoveredRoutes(srcDir, e2eDir);
  const skipped = findSkippedSpecs(e2eDir);

  for (const route of uncovered)
    process.stderr.write(
      `Route ${route} has no matching browser E2E test under ${specs}/.\n`,
    );

  for (const file of skipped)
    process.stderr.write(
      `${path.relative(project, file)}: unconditional test.skip/test.fixme is forbidden in ${specs}/.\n`,
    );

  if (uncovered.length || skipped.length) process.exitCode = 1;
}
