import type { Schema } from "effect";
import { Predicate } from "effect";
import type { BaseSyntheticEvent, ComponentPropsWithoutRef } from "react";
import { createElement, useSyncExternalStore } from "react";
import type {
  FieldPath,
  FieldValues,
  Resolver,
  SubmitErrorHandler,
  SubmitHandler,
  UseFormProps,
} from "@everything-dies/paso-inferior";
import { useForm } from "@everything-dies/paso-inferior";

import { clear } from "./field-error.ts";
import type {
  Control,
  Field,
  FormTriggerEvent,
  NativeChange,
} from "./types.ts";

export { clear, FieldError, isMessages, select } from "./field-error.ts";

export type {
  Control,
  Field,
  Fields,
  Form,
  FormFromSchema,
  FormOptions,
  FormSubmit,
  FormTriggerEvent,
  InitialValues,
  NativeField,
} from "./types.ts";

export const resolve = <Input extends FieldValues, Output>(
  load: () => Promise<{
    default: Schema.Codec<Output, Input, never, unknown>;
  }>,
): Resolver<Input, unknown, Output> =>
  (validate<Input, Output>).bind(undefined, load);

export const validate = async <Input extends FieldValues, Output>(
  load: () => Promise<{
    default: Schema.Codec<Output, Input, never, unknown>;
  }>,
  ...[values, context, options]: Parameters<Resolver<Input, unknown, Output>>
) => {
  const submitted = structuredClone(values);

  const [{ effectTsResolver }, { default: schema }] = await Promise.all([
    import("@hookform/resolvers/effect-ts"),
    load(),
  ]);

  return effectTsResolver<Input, unknown, Output>(schema)(
    submitted,
    context,
    options,
  );
};

export const Mount = <Input extends FieldValues, Output>(
  options: UseFormProps<Input, unknown, Output>,
) => {
  useForm(options);

  return null;
};

export function list<Input extends FieldValues>(
  value: Input,
): FieldPath<Input>[];
export function list(value: FieldValues): string[] {
  return Object.entries(value).flatMap(descend.bind(undefined, ""));
}

export const descend = (
  prefix: string,
  [key, value]: [string, unknown],
): string[] => {
  const name = prefix ? `${prefix}.${key}` : key;

  return [
    name,
    ...(Predicate.isObjectOrArray(value)
      ? Object.entries(value).flatMap(descend.bind(undefined, name))
      : []),
  ];
};

export const pair = <Input extends FieldValues, Output>(
  form: Control<Input, Output>,
  identifier: string,
  name: FieldPath<Input>,
): [string, Field<Input, FieldPath<Input>, Output>] => {
  return [
    name,
    {
      change: (change<Input, Output>).bind(undefined, form, name),
      form,
      id: `${identifier}-${name}-error`,
      name,
      read: (read<Input, Output>).bind(undefined, form, name),
      subscribe: (subscribe<Input, Output>).bind(undefined, form, name),
    },
  ];
};

export const isPreventable = (
  event: FormTriggerEvent | undefined,
): event is BaseSyntheticEvent =>
  Predicate.hasProperty(event, "preventDefault") &&
  Predicate.isFunction(event.preventDefault);

export const runSubmit = async <Input extends FieldValues, Output>(
  run: ReturnType<Control<Input, Output>["handleSubmit"]>,
  event?: FormTriggerEvent,
) => {
  await run(isPreventable(event) ? event : undefined);
};

export const createSubmit = <Input extends FieldValues, Output>(
  form: Control<Input, Output>,
  onValid: SubmitHandler<Output>,
  onInvalid?: SubmitErrorHandler<Input>,
) =>
  (runSubmit<Input, Output>).bind(
    undefined,
    form.handleSubmit(onValid, onInvalid),
  );

export const bind = <Input extends FieldValues, Output>(
  form: Control<Input, Output>,
  defaults: Input,
  identifier = "form",
) => ({
  control: form,
  fields: Object.fromEntries(
    list(defaults).map((pair<Input, Output>).bind(undefined, form, identifier)),
  ),
  submit: (createSubmit<Input, Output>).bind(undefined, form),
});

export const subscribe = <Input extends FieldValues, Output>(
  form: Control<Input, Output>,
  name: FieldPath<Input>,
  callback: () => void,
) =>
  form.subscribe({ callback, exact: true, formState: { errors: true }, name });

export const read = <Input extends FieldValues, Output>(
  form: Control<Input, Output>,
  name: FieldPath<Input>,
) => {
  const error = form.getFieldState(name).error;

  return error ? (error.message ?? error.type) : undefined;
};

/** Evaluates defaults against the folder's inputs before React Hook Form retains them. */
export const initialize = <Inputs, Values extends FieldValues>(
  defaults: ((inputs: Inputs) => Values) | Values,
  inputs: Inputs,
): Values => (typeof defaults === "function" ? defaults(inputs) : defaults);

/** Each native binding observes only its own issue. RHF owns the registration ref. */
export const RenderControl = <Input extends FieldValues, Output>({
  "aria-describedby": describedBy,
  field: { change: onChange, form, id, name, read, subscribe },
  tag,
  ...properties
}: ComponentPropsWithoutRef<"input" | "select" | "textarea"> & {
  field: Field<Input, FieldPath<Input>, Output>;
  tag: "input" | "select" | "textarea";
}) => {
  const issue = useSyncExternalStore(subscribe, read, clear);
  const invalid = issue !== undefined;

  return createElement(tag, {
    ...properties,
    ...form.register(name),
    "aria-describedby": invalid
      ? [describedBy, id].filter(Boolean).join(" ")
      : describedBy,
    "aria-errormessage": invalid ? id : undefined,
    "aria-invalid": invalid,
    onBlur: onChange,
    onChange,
  });
};

/** Number inputs expose an empty value for both missing and malformed input. */
export const change = <Input extends FieldValues, Output>(
  form: Control<Input, Output>,
  name: FieldPath<Input>,
  event: NativeChange,
) =>
  form.register(name)[event.type === "blur" ? "onBlur" : "onChange"](
    event.target.validity.badInput
      ? {
          target: { name: event.target.name, value: "NaN" },
          type: event.type,
        }
      : event,
  );
