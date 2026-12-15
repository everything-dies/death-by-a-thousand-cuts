import {
  hasKey,
  isProperty,
  keyOf as markerKeyOf,
  patternOf,
} from "./markers.ts";
import type { MarkerBinding as Binding } from "./types.ts";

/** Address markers select only explicit names from the read's parameter. */
export const readNames = (
  pattern: Binding | undefined,
  marker: string,
): string[] => {
  if (pattern?.type === "AssignmentPattern")
    return readNames(pattern.left, marker);

  if (pattern?.type !== "ObjectPattern") return [];

  const member = pattern.properties
    .filter(isProperty)
    .find(hasKey.bind(undefined, marker));

  if (!member) return [];

  if (member.value.type !== "ObjectPattern") return [];

  return member.value.properties.map(markerKeyOf).filter(isName).sort();
};

export const isName = (name: string | undefined): name is string =>
  name !== undefined;

export const selectParameter = (source: string, name: string) =>
  `${JSON.stringify(name)}: ${source}[${JSON.stringify(name)}]`;

export const selectSearch = (source: string, name: string) =>
  `${JSON.stringify(name)}: ${source}.get(${JSON.stringify(name)}) ?? undefined`;

/** The read's selected address inputs, before local hook names are allocated. */
export const describe = (callable: Parameters<typeof patternOf>[0]) => ({
  acl: readNames(patternOf(callable), "acl").length > 0,
  parameters: readNames(patternOf(callable), "params"),
  search: readNames(patternOf(callable), "search"),
});
