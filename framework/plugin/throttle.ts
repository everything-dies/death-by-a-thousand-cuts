// React DOM holds a retry's content back for FALLBACK_THROTTLE_MS (300 ms) after a fallback shows or
// hides. The framework sets that value at build time (10 ms), in
// the production build and in the development server's pre-bundle. The texts are React DOM 19.3.1's;
// a text that is not there exactly once fails the build instead of leaving React's value in place.
//
// React holds content back so that boundaries whose data arrives at different times appear together
// instead of one by one. With 10 ms they appear one by one wherever their data arrives more than a
// few milliseconds apart; the render gate fails a route whose first load does that (perf/reveals.mjs).

import type { Plugin } from "vite";

import type { Replacement } from "./types.ts";

export type { Replacement } from "./types.ts";

export const THROTTLE_MILLISECONDS = 10;

export const DEVELOPMENT_FILE = "react-dom-client.development.js";

export const PRODUCTION_FILE = "react-dom-client.production.js";

// React's profiling build, which the perf build (perf/vite.config.ts) uses for react-dom/client.
export const PROFILING_DEVELOPMENT_FILE = "react-dom-profiling.development.js";

export const PROFILING_FILE = "react-dom-profiling.profiling.js";

// The production and profiling builds inline the constant; `now` is the name each build gives React's clock.
export const listInlined = (
  milliseconds: number,
  now: string,
): Replacement[] => [
  [
    `globalMostRecentFallbackTime + 300 - ${now}()`,
    `globalMostRecentFallbackTime + ${milliseconds} - ${now}()`,
  ],
  [
    `300 > ${now}() - globalMostRecentFallbackTime`,
    `${milliseconds} > ${now}() - globalMostRecentFallbackTime`,
  ],
];

export const listReplacements = (
  file: string,
  milliseconds: number,
): Replacement[] => {
  if (
    file.includes(DEVELOPMENT_FILE) ||
    file.includes(PROFILING_DEVELOPMENT_FILE)
  )
    return [
      ["FALLBACK_THROTTLE_MS = 300", `FALLBACK_THROTTLE_MS = ${milliseconds}`],
    ];

  if (file.includes(PRODUCTION_FILE)) return listInlined(milliseconds, "now");

  if (file.includes(PROFILING_FILE)) return listInlined(milliseconds, "now$1");

  return [];
};

export const replaceOnce = (
  code: string,
  [before, after]: Replacement,
): string => {
  const count = code.split(before).length - 1;

  if (count !== 1)
    throw new Error(
      `framework:throttle expected "${before}" once in React DOM, found it ${count} times`,
    );

  return code.replace(before, after);
};

export const replaceThrottle = (
  milliseconds: number,
  code: string,
  id: string,
) => {
  const replacements = listReplacements(id, milliseconds);

  return replacements.length ? replacements.reduce(replaceOnce, code) : null;
};

// Vite keys the development server's pre-bundle on its plugins' names, not on their code
// (`getConfigHash`), so the name carries the value: a new value rebuilds the pre-bundled React DOM
// instead of serving the old hold.
export const nameThrottle = (milliseconds: number) =>
  `framework:throttle-${milliseconds}ms`;

export const createBundlerPlugin = (milliseconds: number) => ({
  name: nameThrottle(milliseconds),
  transform: replaceThrottle.bind(undefined, milliseconds),
});

export const configureThrottle = (milliseconds: number) => ({
  optimizeDeps: {
    rolldownOptions: { plugins: [createBundlerPlugin(milliseconds)] },
  },
});

export default (milliseconds = THROTTLE_MILLISECONDS): Plugin => ({
  ...createBundlerPlugin(milliseconds),
  config: configureThrottle.bind(undefined, milliseconds),
});
