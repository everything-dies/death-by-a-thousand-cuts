import type { PropsWithChildren } from "react";
import { createContext, createElement, useContext } from "react";
import { pathToStateValue } from "xstate";

import { useStatechart as useRuntimeStatechart } from "#framework/runtime/statechart";
import type { Chart } from "#framework/runtime/types";

import type { StateStory } from "./types.ts";

export { follow } from "#framework/runtime/statechart";

export type { StateStory } from "./types.ts";

export const StateContext = createContext<StateStory | undefined>(undefined);

export const Hold = ({ children, ...story }: PropsWithChildren<StateStory>) =>
  createElement(StateContext, { value: story }, children);

/** A completed snapshot keeps its flags and context, with no children or transitions running. */
export function useStatechart<
  Context,
  Props,
  Services,
  View = Context,
  Evaluated = Record<never, never>,
>(chart: Chart<Context, Props, Services, View, Evaluated>, props: Props) {
  const story = useContext(StateContext);

  return useRuntimeStatechart(
    story?.id === chart.id
      ? {
          ...chart,
          persist: false,
          snapshot: {
            context: story.context,
            status: "done",
            value: pathToStateValue(story.state.split(".")),
          },
        }
      : chart,
    props,
  );
}
