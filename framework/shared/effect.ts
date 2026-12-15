import { Cause, Effect, Exit } from "effect";

import { toError } from "#framework/runtime/errors";

export { Effect };

export const trySync = <A>(task: () => A): Effect.Effect<A, Error> =>
  Effect.try({ catch: toError, try: task });

/** An exit's value, or its error itself, not Effect's wrapper around it. */
export const squash = <A, E>(exit: Exit.Exit<A, E>): A => {
  if (Exit.isFailure(exit)) throw Cause.squash(exit.cause);

  return exit.value;
};

export const runSync = <A, E>(program: Effect.Effect<A, E, never>): A =>
  squash(Effect.runSyncExit(program));

export const runPromise = <A, E>(
  program: Effect.Effect<A, E, never>,
): Promise<A> => Effect.runPromiseExit(program).then(squash);
