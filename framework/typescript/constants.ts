export const extensions = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
];

export const outputs = [
  "**/node_modules/**",
  ".git",
  "dist",
  "packages/death-by-a-thousand-cuts/src/dist",
  "output",
  "perf/dist",
  "perf/out",
  "playwright-report",
  "public",
  "storybook-static",
  "test-results",
];

export const directive =
  /^[\t *]*(?:@ts-(?:expect-error|ignore|nocheck)\b|(?:eslint|oxlint)(?:-disable\b|\s)|(?:biome|dprint|oxfmt|prettier)-ignore\b)/m;
