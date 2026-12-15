import path from "node:path";
import { build } from "vite";
import type { Rolldown } from "vite";
import { expect, test } from "vitest";

export const exclude = (source: string) =>
  !source.startsWith("effect") &&
  ((!source.startsWith(".") && !path.isAbsolute(source)) ||
    ["./queries", "./session"].includes(source));

export async function verifyStartup() {
  const result = await build({
    build: {
      reportCompressedSize: false,
      rolldownOptions: {
        external: exclude,
        input: {
          errors: path.resolve("framework/runtime/errors.ts"),
          platform: path.resolve("framework/runtime/platform.ts"),
          snapshot: path.resolve("framework/runtime/snapshot.ts"),
        },
        preserveEntrySignatures: "strict",
      },
      write: false,
    },
    configFile: false,
    logLevel: "silent",
  });

  if (Array.isArray(result) || !("output" in result))
    throw new Error("Expected a single pipeline build");

  const chunks = result.output.filter(isChunk);

  const startup = chunks
    .filter(isEntry)
    .flatMap(collect.bind(undefined, chunks));

  const sources = [...new Set(startup.flatMap(readSources))].sort();

  // Startup failure pipeline pulls zero Effect sources; Schema/Formatter stay deferred.
  expect(sources).toEqual([]);
  expect(chunks.flatMap(readSources)).toContain("effect/dist/Schema.js");
  expect(chunks.flatMap(readSources)).toContain("effect/dist/Formatter.js");

  for (const chunk of startup) {
    chunk.imports.forEach(verifyImport);
    expect(chunk.code).not.toContain("snapshot-flags");
  }

  const code = chunks.map(read).join("\n");
  expect(code).toMatch(/import\(["'`](?:\.\.\/|\.\/)queries["'`]\)/);
  expect(code).toMatch(/import\(["'`](?:\.\.\/|\.\/)session["'`]\)/);
}

export const isChunk = (
  output: Rolldown.OutputAsset | Rolldown.OutputChunk,
): output is Rolldown.OutputChunk => output.type === "chunk";

export const isEntry = ({ isEntry }: Rolldown.OutputChunk) => isEntry;

export const hasFile = (file: string, { fileName }: Rolldown.OutputChunk) =>
  fileName === file;

export const collect = (
  chunks: Rolldown.OutputChunk[],
  chunk: Rolldown.OutputChunk,
): Rolldown.OutputChunk[] => [
  chunk,
  ...chunk.imports.flatMap(follow.bind(undefined, chunks)),
];

export const follow = (
  chunks: Rolldown.OutputChunk[],
  file: string,
): Rolldown.OutputChunk[] => {
  const chunk = chunks.find(hasFile.bind(undefined, file));

  return chunk ? collect(chunks, chunk) : [];
};

export const isEffect = (file: string) =>
  file.includes("/node_modules/effect/");

export const normalize = (file: string) =>
  file.slice(file.lastIndexOf("/node_modules/") + "/node_modules/".length);

export const readSources = ({ moduleIds }: Rolldown.OutputChunk) =>
  moduleIds.filter(isEffect).map(normalize);

export const read = ({ code }: Rolldown.OutputChunk) => code;

export const verifyImport = (dependency: string) => {
  expect(dependency).not.toMatch(/^@openfeature\//);
  expect(dependency).not.toMatch(/(?:^|\/)(?:queries|session)$/);
};

test(
  "startup adds no Effect sources beyond 675b4ac^ and defers snapshot dependencies",
  verifyStartup,
);
