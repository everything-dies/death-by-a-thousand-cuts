import type { Placed } from "./types.ts";

export const firstSegment = ({ segments }: Placed) => segments[0] ?? "";

export const startsWith = (key: string, placed: Placed) =>
  firstSegment(placed) === key;

export const isLeaf = ({ segments }: Placed) => segments.length === 1;

export const below = ({ segments, value }: Placed): Placed => ({
  segments: segments.slice(1),
  value,
});

/** `{ "countries": frameworkClient0, "rest": { "axios": frameworkClient1 } }`: the clients' tree as an object literal. */
export const printTree = (placed: readonly Placed[]): string =>
  `{ ${[...new Set(placed.map(firstSegment))].map(printKey.bind(undefined, placed)).join(", ")} }`;

export const printKey = (placed: readonly Placed[], key: string) => {
  const here = placed.filter(startsWith.bind(undefined, key));
  const leaf = here.find(isLeaf);

  return `${JSON.stringify(key)}: ${leaf ? leaf.value : printTree(here.map(below))}`;
};
