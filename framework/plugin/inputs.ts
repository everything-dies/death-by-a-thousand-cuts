import type { ESTree } from "vite";

import type { InputBinding as Binding } from "./types.ts";

export type {
  InputBinding as Binding,
  InputMember as Member,
} from "./types.ts";

/** Authored paths and aliases, shared by marker emission and explanation. */
export const collect = (
  node: ESTree.Node | null | undefined,
  above: string[] = [],
): Binding[] => {
  if (!node) return [];

  if (node.type === "Identifier")
    return [{ local: node.name, node, path: above }];

  if (node.type === "AssignmentPattern") return collect(node.left, above);

  if (node.type === "RestElement")
    return collect(node.argument, [...above, "*"]);

  if (node.type === "Property")
    return collect(node.value, [...above, keyOf(node) ?? "*"]);

  if (node.type === "ObjectPattern")
    return node.properties.flatMap(collectProperty.bind(undefined, above));

  if (node.type === "ArrayPattern")
    return node.elements.flatMap(collectElement.bind(undefined, above));

  return [];
};

export const keyOf = (member: ESTree.Node): string | undefined =>
  member.type !== "Property" || member.computed
    ? undefined
    : member.key.type === "Identifier"
      ? member.key.name
      : member.key.type === "Literal"
        ? String(member.key.value)
        : undefined;

export const collectProperty = (above: string[], member: ESTree.Node) =>
  collect(member, above);

export const collectElement = (
  above: string[],
  node: ESTree.Node | null,
  index: number,
) => collect(node, [...above, String(index)]);

export const readLocal = ({ local }: Binding) => local;
