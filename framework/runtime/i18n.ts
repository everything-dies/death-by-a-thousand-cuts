/**
 * A folder's messages live in the query cache, by folder and locale, as react-intl's `IntlProvider`
 * takes them. react-intl makes the `intl`; a layer reads it with react-intl's `useIntl()`.
 */

import type { MessageFormatElement } from "@formatjs/icu-messageformat-parser";
import { parse } from "@formatjs/icu-messageformat-parser";
import type { Action, Dispatch, ListenerEffectAPI } from "@reduxjs/toolkit";
import { keepPreviousData } from "@tanstack/query-core";
import { queryOptions } from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import { createContext, createElement, use, useSyncExternalStore } from "react";
import type { MessageDescriptor } from "react-intl";
import { REHYDRATE } from "redux-persist";

import { SOURCE_LOCALE } from "./constants.ts";
import { isObject, isText as isString, report } from "./errors.ts";
import { queries } from "./queries";
import { isBootstrapped, listener, store } from "./session.ts";
import type {
  FlatSession,
  Intl,
  LoadedMessages,
  Message,
  MessageFormatter,
  Messages,
  MessageSource,
  MessagesSpec,
  Values,
} from "./types.ts";

export const PLAIN_ICU_SYNTAX = /[{'<#]/;

export const isPlainMessage = (message: string) =>
  !PLAIN_ICU_SYNTAX.test(message);

export const messageAst = (message: Message): MessageFormatElement[] =>
  Array.isArray(message)
    ? message
    : message.length === 0
      ? []
      : isPlainMessage(message)
        ? [{ type: 0, value: message }]
        : parse(message);

export const format = (intl: Intl, message: MessageFormatter, values: never) =>
  message(values, intl);

export const render = (
  intl: Intl,
  descriptor: MessageDescriptor,
  values?: Values,
) => intl.formatMessage(descriptor, values);

export const hasArguments = (element: MessageFormatElement) =>
  element.type !== 0;

export const collect = (
  translated: Record<string, Message>,
  path: string,
  [key, value]: [string, MessageSource[string]],
): [string, MessageFormatElement[]][] => {
  const id = `${path}/${key}`;

  if (value instanceof Function) return [];

  if (!Array.isArray(value) && value instanceof Object)
    return Object.entries(value).flatMap(
      collect.bind(undefined, translated, id),
    );
  const translation = messageAst(translated[id] ?? value);

  // An empty translation falls back to the source, including precompiled empty ASTs, so react-intl
  // finds every id and reports no missing message.
  const message = translation.length ? translation : messageAst(value);

  return message.length ? [[id, message]] : [];
};

export const readPlain = (
  loaded: Message | undefined,
  fallback: string,
): string | undefined => {
  if (loaded === undefined) return fallback;

  if (isString(loaded)) return isPlainMessage(loaded) ? loaded : undefined;

  if (loaded.length === 1 && loaded[0]?.type === 0) return loaded[0].value;

  return undefined;
};

export const describe = (
  intl: Intl,
  path: string,
  [key, value]: [string, MessageSource[string]],
): [string, Messages[string]] => {
  const id = `${path}/${key}`;

  if (value instanceof Function)
    return [key, format.bind(undefined, intl, value)];

  if (!Array.isArray(value) && value instanceof Object)
    return [key, walk(intl, id, value)];

  if (isString(value) && value.length > 0 && isPlainMessage(value)) {
    const plain = readPlain(intl.messages[id], value);

    if (plain !== undefined) return [key, plain];
  }

  const source = messageAst(value);
  const descriptor = { defaultMessage: source.length ? source : undefined, id };

  return [
    key,
    source.some(hasArguments)
      ? render.bind(undefined, intl, descriptor)
      : intl.formatMessage(descriptor),
  ];
};

export const walk = (
  intl: Intl,
  path: string,
  source: MessageSource,
): Messages =>
  Object.fromEntries(
    Object.entries(source).map(describe.bind(undefined, intl, path)),
  );

/**
 * A folder's messages for a locale, as react-intl's `IntlProvider` takes them: flat ids, the
 * folder's only, each a translation or else the source.
 */
export function flatten(
  spec: MessagesSpec,
  locale: string,
  translated: Record<string, Message> = {},
) {
  const messages = Object.fromEntries(
    Object.entries(spec.i18n?.default ?? {}).flatMap(
      collect.bind(undefined, translated, spec.path),
    ),
  );

  return { defaultLocale: SOURCE_LOCALE, locale, messages };
}

/** The folder's `i18n` for a layer: its source's shape, formatted by react-intl's `intl`. */
export const translate = (spec: MessagesSpec, intl: Intl) => {
  if (spec.cache?.intl === intl) return spec.cache.value;

  const value = walk(intl, spec.path, spec.i18n?.default ?? {});

  if (Object.isExtensible(spec)) spec.cache = { intl, value };

  return value;
};

export const read = (module: { default: Record<string, Message> }) =>
  module.default;

export const recover = (): Record<string, Message> => ({});

/** The file a locale's messages come from: its region's, else its language's; none for the source. */
export function fileOf(spec: MessagesSpec, locale: string) {
  const language = locale.split("-")[0] ?? locale;

  return locale === SOURCE_LOCALE
    ? undefined
    : (spec.translations?.[locale] ?? spec.translations?.[language]);
}

/**
 * The source's messages in place of a translation that failed to load, marked so its query is stale
 * at once: the next use of that locale loads the translation again.
 */
export function fallBack(spec: MessagesSpec, locale: string, cause: unknown) {
  report(cause, {
    folder: spec.path,
    handled: true,
    inline: true,
    source: `i18n:${locale}`,
    surface: "resource",
  });

  return { ...flatten(spec, locale), fallback: true };
}

export function load(spec: MessagesSpec, locale: string) {
  const file = fileOf(spec, locale);

  return file
    ? Promise.resolve()
        .then(file)
        .then(read)
        .then(
          flatten.bind(undefined, spec, locale),
          fallBack.bind(undefined, spec, locale),
        )
    : flatten(spec, locale);
}

/** Messages are fresh for good, except a fallback, which the next use loads again. */
export function decideStaleTime(query: { state: { data: unknown } }) {
  const loaded = query.state.data;

  return loaded instanceof Object && "fallback" in loaded ? 0 : Infinity;
}

/** The messages a render can read without suspending: the source's, or any locale with no file. */
export function initialOf(spec: MessagesSpec, locale: string) {
  return fileOf(spec, locale)
    ? undefined
    : flatten.bind(undefined, spec, locale, {});
}

// Messages with no file to load are the query's initial data, built synchronously, so a render
// reads them without suspending; translations load on demand when their locale is active.
export const query = (spec: MessagesSpec, locale: string) =>
  queryOptions({
    initialData: initialOf(spec, locale),
    queryFn: load.bind(undefined, spec, locale),
    queryKey: spec.scope
      ? ["framework", "messages", spec.path, spec.scope, locale]
      : ["framework", "messages", spec.path, locale],
    retry: false,
    staleTime: decideStaleTime,
  });

// The messages a placeholder shows. Its boundary stays mounted across a switch and reads them with
// TanStack Query's previous data, so on a locale not loaded yet the placeholder keeps the messages it
// showed. With none shown yet there is no data, and the placeholder waits for
// its messages, reading them itself. The observer publishes arriving messages normally.
export const show = (spec: MessagesSpec, locale: string) =>
  queryOptions({
    ...query(spec, locale),
    placeholderData: keepPreviousData,
  });

export const readLocale = (state: FlatSession) =>
  isObject(state) &&
  "settings/i18n/locale" in state &&
  isString(state["settings/i18n/locale"])
    ? state["settings/i18n/locale"]
    : undefined;

export type LocaleInfo = { direction: "ltr" | "rtl"; locale: string };

export const RTL_LANGUAGE = /^(?:ar|ckb|dv|fa|he|ps|sd|ug|ur|yi)$/;

export const RTL_SCRIPT = /^(?:Adlm|Arab|Hebr|Nkoo|Thaa)$/;

/** The reading direction of a locale tag, from its script when it names one and its language otherwise. */
export const directionOf = (locale: string): LocaleInfo["direction"] => {
  try {
    const { language, script } = new globalThis.Intl.Locale(locale);

    return (script ? RTL_SCRIPT.test(script) : RTL_LANGUAGE.test(language))
      ? "rtl"
      : "ltr";
  } catch {
    return "ltr";
  }
};

/** A locale given to its subtree, ahead of the session's own. */
export const LocaleContext = createContext<string | undefined>(undefined);

export const LocaleProvider = ({
  children,
  locale,
}: PropsWithChildren<{ locale: string }>) =>
  createElement(LocaleContext, { value: locale }, children);

export const subscribeLocale = (notify: () => void) =>
  store.subscribe(notify);

export const readStoredLocale = () => readLocale(store.getState());

export const readSourceLocale = () => undefined;

/** The active locale: a `LocaleProvider`'s, else the session's `settings/i18n/locale`, else the source locale. */
export const useLocale = (): LocaleInfo => {
  const provided = use(LocaleContext);
  const stored = useSyncExternalStore(
    subscribeLocale,
    readStoredLocale,
    readSourceLocale,
  );
  const locale = provided ?? stored ?? SOURCE_LOCALE;

  return { direction: directionOf(locale), locale };
};

export const hasLocaleReady = (
  action: Action,
  state: FlatSession,
  previous: FlatSession,
) => action.type === REHYDRATE || readLocale(state) !== readLocale(previous);

export const ignore = () => undefined;

export const preloadMessages = (spec: MessagesSpec) => {
  const locale = readLocale(store.getState());

  if (locale && fileOf(spec, locale))
    void queries.ensureQueryData(query(spec, locale)).catch(ignore);
};

export const localeEvents = new globalThis.EventTarget();

export const dispatchLocaleChange = async (
  _action: Action,
  api: Pick<
    ListenerEffectAPI<FlatSession, Dispatch>,
    "delay" | "getOriginalState" | "getState"
  >,
) => {
  const previous = readLocale(api.getOriginalState());
  const locale = readLocale(api.getState());
  localeEvents.dispatchEvent(new globalThis.Event("change"));

  if (previous && locale && locale !== previous) {
    // Let the client providers commit the new locale before observers refetch.
    await api.delay(0);
    void queries.invalidateQueries({ queryKey: ["framework", "read"] });
  }
};

listener.startListening({
  effect: dispatchLocaleChange,
  predicate: hasLocaleReady,
});

export const unfollowMessages = (preloader: () => void) => {
  localeEvents.removeEventListener("change", preloader);
};

export const followMessages = (spec: MessagesSpec) => {
  const preloader = preloadMessages.bind(undefined, spec);

  localeEvents.addEventListener("change", preloader);

  if (isBootstrapped()) preloader();

  return unfollowMessages.bind(undefined, preloader);
};

/**
 * Reads a folder's messages for a locale without mounting a TanStack Query observer:
 * synchronous and cached on `spec` for the source locale, synchronous cache hit for loaded
 * translations, and React `use()` on the in-flight query promise only while a chunk loads.
 */
export const useMessages = (
  spec: MessagesSpec,
  locale: string,
): LoadedMessages => {
  if (!fileOf(spec, locale)) {
    if (spec.source?.locale === locale) return spec.source.loaded;

    const loaded = flatten(spec, locale);

    if (Object.isExtensible(spec)) spec.source = { loaded, locale };

    return loaded;
  }

  const options = query(spec, locale);

  const existing = queries.getQueryCache().find<LoadedMessages>({
    exact: true,
    queryKey: options.queryKey,
  });

  if (existing?.state.data !== undefined) return existing.state.data;

  return use(existing?.promise ?? queries.fetchQuery(options));
};

/** A hot update of a folder's messages: every locale it holds loads again from the updated spec. */
export const refresh = (spec: MessagesSpec) => {
  if (Object.isExtensible(spec)) {
    spec.cache = undefined;
    spec.source = undefined;
  }

  return queries.refetchQueries({
    queryKey: ["framework", "messages", spec.path],
  });
};

/** A hot update removes only this folder's messages, across its loaded locales. */
export const remove = (path: string) =>
  queries.removeQueries({ queryKey: ["framework", "messages", path] });
