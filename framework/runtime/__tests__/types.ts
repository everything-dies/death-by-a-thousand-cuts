import type { MessageTag, NoMessageValues } from "react-intl";

import type { I18n } from "#framework/runtime/i18n-types";

import type { messages } from "./i18n-types.check";

export type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;

export type Messages = I18n<{ default: typeof messages }, "test">;

export type FixtureProps = { className?: string; label?: string };

declare global {
  namespace FormatjsIntl {
    interface MessageArguments {
      "test/apostrophe": { name: number | string };
      "test/empty/actions/clear": NoMessageValues;
      "test/empty/title": NoMessageValues;
      "test/escapedApostrophe": { name: number | string };
      "test/found": { count: number };
      "test/incompatible": { value: never };
      "test/kind": { kind: string };
      "test/matching": { count: number; q: number | string };
      "test/nested": { count: number; kind: string; name: number | string };
      "test/ordinal": { place: number };
      "test/price": { amount: number };
      "test/quotedArgument": { count: number };
      "test/quotedBrace": NoMessageValues;
      "test/quotedTag": NoMessageValues;
      "test/repeated": { value: number };
      "test/rich": { b: MessageTag; name: number | string };
      "test/time": { at: Date | number };
      "test/title": NoMessageValues;
      "test/updated": { at: Date | number; who: number | string };
    }
  }
}
