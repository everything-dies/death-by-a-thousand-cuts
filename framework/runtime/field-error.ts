import type { ReactNode } from "react";
import { createElement, isValidElement, useSyncExternalStore } from "react";
import type { FieldPath, FieldValues } from "react-hook-form";

import { isObject } from "./errors";
import type { Field, FieldErrorChildren, FieldMessages } from "./types.ts";

export const clear = () => undefined;

/** The resolver preserves the schema's message annotation as the issue key. */
export const isMessages = (
  messages: FieldMessages | ReactNode,
): messages is FieldMessages =>
  isObject(messages) && "default" in messages && !isValidElement(messages);

export const select = (
  messages: FieldMessages | ReactNode,
  issue: string,
): ReactNode =>
  isMessages(messages)
    ? Object.hasOwn(messages, issue)
      ? (messages[issue] ?? messages.default)
      : messages.default
    : messages;

export const FieldError = <
  Input extends FieldValues,
  Output,
  Issues extends string = string,
  Messages extends FieldMessages | ReactNode =
    | FieldMessages<Issues>
    | ReactNode,
>({
  children,
  field: { id, read, subscribe },
}: {
  children: FieldErrorChildren<Issues, Messages> & Messages;
  field: Field<Input, FieldPath<Input>, Output, Issues>;
}) => {
  const issue = useSyncExternalStore(subscribe, read, clear);

  return issue !== undefined
    ? createElement("span", { id }, select(children, issue))
    : null;
};
