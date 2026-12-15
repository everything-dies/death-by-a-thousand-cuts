// Writes vocabulary.json: schema.org's types, properties and enumeration members, from one pinned
// release, as much of it as the microdata check needs (check.ts). Run it again to move to another
// release: `node framework/microdata/write-vocabulary.ts`.

import { Schema } from "effect";
import { writeFileSync } from "node:fs";

import { SOURCE, VERSION } from "./constants.ts";
import type { Vocabulary } from "./types.ts";

export const answer = await fetch(SOURCE);

// An error page is not a vocabulary: stop before anything is written over the pinned one.
if (!answer.ok)
  throw new Error(`${SOURCE} answered ${answer.status} ${answer.statusText}`);

export const referenceSchema = Schema.Struct({ "@id": Schema.String });

export const references = Schema.Union([
  referenceSchema,
  Schema.mutable(Schema.Array(referenceSchema)),
]);

export const vocabularySchema = Schema.Struct({
  "@graph": Schema.Array(
    Schema.Struct({
      "@id": Schema.String,
      "@type": Schema.Union([
        Schema.String,
        Schema.mutable(Schema.Array(Schema.String)),
      ]),
      "rdfs:subClassOf": Schema.optional(references),
      "schema:domainIncludes": Schema.optional(references),
      "schema:isPartOf": Schema.optional(references),
      "schema:rangeIncludes": Schema.optional(references),
      "schema:supersededBy": Schema.optional(referenceSchema),
    }),
  ),
});

export const graph = Schema.decodeUnknownSync(vocabularySchema)(
  await answer.json(),
)["@graph"];

export const list = <T>(value: T | T[] | undefined): T[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

export const ids = (value: typeof references.Type | undefined) =>
  list(value).map(readIdentifier).filter(isSchema).map(stripSchema);

export const types: Vocabulary["types"] = {};
export const properties: Vocabulary["properties"] = {};
export const members: Vocabulary["members"] = {};

export const pending: string[] = [];

export const superseded: string[] = [];

for (const node of graph) {
  const name = node["@id"].slice("schema:".length);
  const kinds = list(node["@type"]);

  if (list(node["schema:isPartOf"]).some(isPending)) pending.push(name);

  if (node["schema:supersededBy"]) superseded.push(name);

  if (kinds.includes("rdfs:Class")) types[name] = ids(node["rdfs:subClassOf"]);
  else if (kinds.includes("rdf:Property"))
    properties[name] = {
      domains: ids(node["schema:domainIncludes"]),
      ranges: ids(node["schema:rangeIncludes"]),
    };
  else {
    const enumeration = kinds.find(isSchema);

    if (enumeration) members[name] = enumeration.slice("schema:".length);
  }
}

export const sorted = <T>(object: Record<string, T>) =>
  Object.fromEntries(Object.entries(object).sort(compareEntries));

writeFileSync(
  new URL("./vocabulary.json", import.meta.url),
  `${JSON.stringify({
    members: sorted(members),
    pending: pending.sort(compareNames),
    properties: sorted(properties),
    source: SOURCE,
    superseded: superseded.sort(compareNames),
    types: sorted(types),
    version: VERSION,
  })}\n`,
);

console.log(
  `schema.org ${VERSION}: ${Object.keys(types).length} types, ${Object.keys(properties).length} properties, ${Object.keys(members).length} members`,
);

export function readIdentifier(node: { readonly "@id": string }) {
  return node["@id"];
}

export function isSchema(id: string) {
  return id.startsWith("schema:");
}

export function stripSchema(id: string) {
  return id.slice("schema:".length);
}

export function isPending(part: { readonly "@id": string }) {
  return part["@id"].includes("pending");
}

export function compareEntries<Value>(
  [first]: [string, Value],
  [second]: [string, Value],
) {
  return first.localeCompare(second);
}

export function compareNames(first: string, second: string) {
  return first < second ? -1 : Number(first > second);
}
