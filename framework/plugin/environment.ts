// The environment: Root's enhancement
// decodes the mode's .env files by src/environment/types.ts and keeps the values in context.

import { existsSync } from "node:fs";
import path from "node:path";
import type { Plugin, ViteDevServer } from "vite";

import { toError } from "#framework/runtime/errors";
import { Effect, runPromise, runSync } from "#framework/shared/effect.ts";
import {
  decode,
  typesFile,
  write,
} from "#framework/shared/environment/environment.ts";
import { locate } from "#framework/shared/environment/files.ts";
import folders from "#framework/shared/folders.cjs";

import type {
  Configuration,
  EnvironmentContext as Context,
  EnvironmentOptions as Options,
  Server,
  TransformContext,
} from "./types.ts";

export type {
  Configuration,
  EnvironmentContext as Context,
  EnvironmentOptions as Options,
  Server,
  TransformContext,
} from "./types.ts";

/** The framework reads the .env files itself, so Vite does not, and does not restart the server when one changes. */
export const configure = () => ({ envDir: false as const });

/**
 * Root depends on the mode's inputs that exist. Vite resolves a watched file as an import, so a file
 * that does not exist yet stays out; the server's watcher updates Root when one appears.
 */
export function read(this: TransformContext, root: string) {
  const { mode } = this.environment.config;

  for (const file of [...locate(root, mode).ordered, typesFile(root)].filter(
    existsSync,
  ))
    this.addWatchFile(file);

  return runSync(decode(root, mode, process.env));
}

/** Writes the declaration; a build also fails on a value that does not fit, whether or not anything reads it. */
export const start = ({ command, mode, root }: Configuration) => {
  const written = Effect.asVoid(write(root));
  const checked = Effect.asVoid(decode(root, mode, process.env));

  return runPromise(
    command === "build" ? Effect.andThen(written, checked) : written,
  );
};

export const isWatched = (root: string, file: string) =>
  (path.dirname(file) === root && path.basename(file).startsWith(".env")) ||
  file === typesFile(root);

/** A .env file or the types changed: write the declaration again, and hot-update the module. */
export const refresh = Effect.fn("plugin.environment.refresh")(rebuild);

export const report = (server: Server, cause: unknown) =>
  server.config.logger.error(toError(cause).message);

export const react = (
  source: string,
  server: Server,
  _event: string,
  file: string,
) => {
  const { root } = server.config;

  return isWatched(root, file)
    ? runPromise(refresh(source, server))
    : undefined;
};

export const listen = (
  source: string,
  server: Server,
  event: string,
  file: string,
) => {
  void react(source, server, event, file)?.catch(
    report.bind(undefined, server),
  );
};

export const serve = (source: string, server: ViteDevServer) =>
  void server.watcher.on("all", listen.bind(undefined, source, server));

/** `buildStart`: the environment's configuration, as Vite hands it to the hook. */
export function startEnvironment(this: Context) {
  return start(this.environment.config);
}

export default (options: Options): Plugin => ({
  buildStart: startEnvironment,
  config: configure,
  configureServer: serve.bind(undefined, path.resolve(options.root)),
  name: "framework:environment",
});

export function* rebuild(source: string, server: Server) {
  const client = server.environments.client;

  const file = folders.findLayer(
    path.join(source, "components/root"),
    "render",
  );

  const module = file ? client.moduleGraph.getModuleById(file) : undefined;

  yield* write(server.config.root);

  if (module)
    yield* Effect.tryPromise({
      catch: toError,
      try: client.reloadModule.bind(client, module),
    });
}
