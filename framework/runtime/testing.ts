import { effectTsResolver } from "@hookform/resolvers/effect-ts";
import type { Schema } from "effect";
import { createFormControl } from "@everything-dies/paso-inferior";
import type {
  DefaultValues,
  FieldPath,
  FieldValues,
  UseFormProps,
} from "@everything-dies/paso-inferior";
import { createIntl } from "react-intl";
import { createActor } from "xstate";

import { SOURCE_LOCALE } from "./constants.ts";
import { toasts } from "./errors";
import { bind } from "./forms";
import { flatten, translate } from "./i18n";
import { queries } from "./queries";
import { build } from "./statechart";
import type { Chart, DeepPartial, Form, I18n, MessageSource } from "./types.ts";

export { load as loadAccess } from "./acl";

export { clearActivity, registerActivityListener } from "./activity-bus";

/** The clients' context Root provides, so a test can render what reads the services with the clients it needs. */
export { Clients } from "./clients";

export { default as FlagProvider } from "./flag-provider";

export { useBooleanFlagValue } from "./flags";

export { Interim } from "./interim";

export { modelPaths, runModelPaths } from "./mbt";
export type { ModelPath, ModelPathsOptions, ModelStep } from "./mbt";

export { read as readAccess } from "./loader";

export { invoke as invokeOperation } from "./operations";

export { queries, read } from "./queries";

/**
 * Makes a service's operation, or a folder's read, with only what it reads: a test gives the clients
 * and services its destructuring names, as the framework's hooks give them.
 */
export const make = <Made, Injection>(
  factory: (injection: Injection) => Made,
  given: DeepPartial<Injection>,
) =>
  // SAFETY: the factory destructures only what the test gives; the rest of the injection is never read.
  factory(given as Injection);

/** Clears framework query cache, toast queue, and tab session storage between tests. */
export const reset = () => {
  queries.clear();
  toasts.clear();

  if (typeof sessionStorage !== "undefined") sessionStorage.clear();
};

/** Builds a runtime-compatible form binding (`{ control, fields, submit }`) for unit tests. */
export const createTestForm = <
  Input extends FieldValues,
  Output,
  Names extends FieldPath<Input> = FieldPath<Input>,
>(
  schema: Schema.Codec<Output, Input, never, unknown>,
  defaults: DefaultValues<Input> & Input,
  options?: Omit<
    UseFormProps<Input, unknown, Output>,
    "defaultValues" | "resolver"
  >,
): Form<Input, Output, Names, never> => {
  const control = createFormControl<Input, unknown, Output>({
    ...options,
    defaultValues: defaults,
    resolver: effectTsResolver(schema),
  });

  // SAFETY: `bind` populates every key of `defaults`, which matches `Names`,
  // while compile-time `paso-inferior` macro handles have zero runtime representation.
  return bind(control, defaults) as unknown as Form<Input, Output, Names, never>;
};

/** Builds and starts an XState actor from a folder chart and partial props or flags in one step. */
export const startFlow = <
  Context,
  Props,
  Services,
  View = Context,
  Evaluated = Record<never, never>,
>(
  chart: Omit<Chart<Context, Props, Services, View, Evaluated>, "flags"> & {
    flags?: DeepPartial<Evaluated>;
  },
  props: DeepPartial<Props>,
) => {
  // SAFETY: the flow's guards, actions, and inputs destructure only what the test gives; the rest is never read.
  const prepared = props as Props;

  // SAFETY: the flow's guards and actions read only the flags the test gives; the rest are never read.
  const configured = chart as Chart<Context, Props, Services, View, Evaluated>;

  return createActor(build(configured, prepared).machine, {
    input: prepared,
  }).start();
};

/** The provider Root renders, so a test can render a folder that reads or writes `session`. */
export { Session } from "./session-public";

export { build, follow } from "./statechart";

export { renderFolder, TestProviders } from "./testing-harness";

export type { DeepPartial, RenderFolderOptions } from "./types.ts";

/**
 * Builds a folder's messages for tests in the source language or with the supplied
 * translations, such as `{ "components/x/title": "…" }`.
 */
export function messagesOf<
  Module extends { default: MessageSource },
  Path extends string = "test",
>(
  module: Module,
  locale?: string,
  translated?: Record<string, string>,
  path?: Path,
): I18n<Module, Path>;
export function messagesOf(
  module: { default: MessageSource },
  locale = "en",
  translated: Record<string, string> = {},
  path = "test",
) {
  const spec = { i18n: module, path };

  return translate(spec, createIntl(flatten(spec, locale, translated)));
}

/** react-intl's `intl` for a locale, as a layer gets it from its provider. */
export const intlOf = (locale = "en") =>
  createIntl({ defaultLocale: SOURCE_LOCALE, locale, messages: {} });

export { QueryClientProvider } from "@tanstack/react-query";
