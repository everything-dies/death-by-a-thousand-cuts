import { useTransition } from "react";
import type { TransitionStartFunction } from "react";

import { isThenable as isPromiseLike, partOf, report } from "./errors";

export const recover = (
  folder: string | undefined,
  inline: boolean,
  source: string | undefined,
  cause: unknown,
) => {
  if (partOf(cause) !== "write")
    report(cause, {
      folder,
      handled: true,
      inline,
      source,
      surface: partOf(cause) ?? "handler",
    });
};

export const finish = () => undefined;

export const keep = <Answer>(answer: Answer) => answer;

/** The mutation cache reports write failures. A transition completes after recovery. */
export const run = <Answer>(
  folder: string | undefined,
  inline: boolean,
  source: string | undefined,
  answer: PromiseLike<Answer>,
) =>
  Promise.resolve(answer).then(
    finish,
    recover.bind(undefined, folder, inline, source),
  );

export const guard = <Parameters extends unknown[], Answer>(
  folder: string | undefined,
  inline: boolean,
  source: string | undefined,
  handler: (...parameters: Parameters) => Answer,
  ...parameters: Parameters
) => {
  try {
    const answer = handler(...parameters);

    return isPromiseLike(answer)
      ? Promise.resolve(answer).then(
          keep,
          recover.bind(undefined, folder, inline, source),
        )
      : answer;
  } catch (cause) {
    recover(folder, inline, source, cause);

    return undefined;
  }
};

export const startPending = <Parameters extends unknown[], Answer>(
  folder: string | undefined,
  source: string | undefined,
  transition: TransitionStartFunction,
  handler: (...parameters: Parameters) => Answer,
  ...parameters: Parameters
) => {
  try {
    const answer = handler(...parameters);

    if (isPromiseLike(answer))
      return transition(run.bind(undefined, folder, false, source, answer));

    return answer;
  } catch (cause) {
    recover(folder, false, source, cause);

    return undefined;
  }
};

export const usePendingHandler = <Parameters extends unknown[], Answer>(
  handler: (...parameters: Parameters) => Answer,
  folder?: string,
  name?: string,
) => {
  const source = name ? `handlers.${name}` : undefined;
  const [pending, transition] = useTransition();

  const action = (startPending<Parameters, Answer>).bind(
    undefined,
    folder,
    source,
    transition,
    handler,
  );

  return [action, pending] as const;
};
