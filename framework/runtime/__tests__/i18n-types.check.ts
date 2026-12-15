import type { ReactNode } from "react";

import type { Message } from "#framework/runtime/i18n-types";

import type { Equal, Messages } from "./types.ts";

export declare function expect<T extends true>(): T;

export const messages = {
  apostrophe: "It's {name}",
  bare: () => "x",
  computed: (values: { n: number }) => `${values.n}`,
  empty: { actions: { clear: "Clear the filters" }, title: "Nothing matches" },
  escapedApostrophe: "It''s {name}",
  found: "{count, plural, =0 {No products} one {# product} other {# products}}",
  incompatible: "{value, number} {value, select, other {}}",
  kind: "{kind, select, new {New} edited {Edited} other {}}",
  matching:
    "{count, plural, one {# product matching “{q}”} other {# products matching “{q}”}}",
  nested: "{kind, select, other {{count, plural, other {{name}}}}}",
  ordinal: "{place, selectordinal, one {#st} other {#th}}",
  price: "{amount, number, ::currency/USD}",
  quotedArgument: "'{name}' {count, number}",
  quotedBrace: "'{name}'",
  quotedTag: "'<b>text</b>'",
  repeated: "{value} {value, number}",
  rich: "Only <b>admins</b> delete, {name}",
  time: "{at, time, short}",
  title: "Products",
  updated: "Updated {at, date, medium} by {who}",
};

expect<Equal<Messages["title"], string>>();

expect<Equal<Parameters<Messages["found"]>[0], { count: number }>>();

expect<
  Equal<
    Parameters<Messages["matching"]>[0],
    { count: number; q: number | string }
  >
>();

expect<Equal<Parameters<Messages["price"]>[0], { amount: number }>>();

expect<
  Equal<
    Parameters<Messages["updated"]>[0],
    { at: Date | number; who: number | string }
  >
>();

expect<Equal<Parameters<Messages["kind"]>[0], { kind: string }>>();

expect<
  Equal<
    Parameters<Messages["rich"]>[0],
    { b: (chunks: ReactNode[]) => ReactNode; name: number | string }
  >
>();

expect<Equal<ReturnType<Messages["rich"]>, ReactNode>>();

expect<Equal<ReturnType<Messages["found"]>, string>>();

expect<Equal<Messages["empty"]["actions"]["clear"], string>>();

expect<Equal<Messages["computed"], (values: { n: number }) => string>>();

expect<Equal<Messages["bare"], () => string>>();

expect<Equal<Message<string>, string>>();

// ICU quoting, as the runtime's parser reads it: quoted braces and tags are text, `''` is an
// apostrophe, and an apostrophe before anything else is itself.
expect<Equal<Messages["quotedBrace"], string>>();

expect<Equal<Messages["quotedTag"], string>>();

expect<Equal<Parameters<Messages["quotedArgument"]>[0], { count: number }>>();

expect<
  Equal<Parameters<Messages["escapedApostrophe"]>[0], { name: number | string }>
>();

expect<
  Equal<Parameters<Messages["apostrophe"]>[0], { name: number | string }>
>();

expect<Equal<Parameters<Messages["ordinal"]>[0], { place: number }>>();

expect<Equal<Parameters<Messages["time"]>[0], { at: Date | number }>>();

expect<Equal<Parameters<Messages["repeated"]>[0], { value: number }>>();

expect<
  Equal<
    Parameters<Messages["nested"]>[0],
    { count: number; kind: string; name: number | string }
  >
>();

expect<Equal<Parameters<Messages["incompatible"]>[0], { value: never }>>();
