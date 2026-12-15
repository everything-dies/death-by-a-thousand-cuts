import { effectTsResolver } from "@hookform/resolvers/effect-ts";
import { act, renderHook } from "@testing-library/react";
import { Schema } from "effect";
import { createFormControl, useForm } from "react-hook-form";
import type { Resolver } from "react-hook-form";

import { bind, initialize, list, resolve } from "#framework/runtime/forms";

export function verifyPaths() {
  const defaults = { address: { street: "" }, tags: [""] };

  expect(list(defaults)).toEqual([
    "address",
    "address.street",
    "tags",
    "tags.0",
  ]);
}

test("bindings retain the dot paths of initial nested values", verifyPaths);

export const seed = (_value: undefined, index: number): [string, string] => [
  `field${index}`,
  "",
];

export function verifyTraversal() {
  const source = Object.fromEntries(Array.from({ length: 200 }, seed));
  const form = createFormControl({ defaultValues: source });
  const ownKeys = vi.fn<typeof Reflect.ownKeys>(Reflect.ownKeys);
  const defaults = new Proxy<typeof source>(source, { ownKeys });

  expect(Object.keys(bind(form, defaults).fields)).toHaveLength(200);
  expect(ownKeys).toHaveBeenCalledTimes(1);
}

test("binding 200 fields enumerates the defaults once", verifyTraversal);

export const load = async () => ({
  default: Schema.Struct({ count: Schema.NumberFromString }),
});

export async function verifyDecoded() {
  const loader = vi.fn<typeof load>(load);
  const resolver = resolve(loader);
  const options = { fields: {}, shouldUseNativeValidation: false };

  expect(loader).not.toHaveBeenCalled();
  await expect(resolver({ count: "42" }, undefined, options)).resolves.toEqual({
    errors: {},
    values: { count: 42 },
  });
  await expect(resolver({ count: "7" }, undefined, options)).resolves.toEqual({
    errors: {},
    values: { count: 7 },
  });
  expect(loader).toHaveBeenCalledTimes(2);
}

test("each deferred validation returns decoded values", verifyDecoded);

export const schema = Schema.Struct({ count: Schema.NumberFromString });
export const accept = vi.fn<(value: { count: number }) => void>();

export async function submit(
  resolver: Resolver<{ count: string }, unknown, { count: number }>,
) {
  accept.mockClear();
  const form = createFormControl({ defaultValues: { count: "1" }, resolver });
  form.register("count");
  const first = form.handleSubmit(accept)();
  form.setValue("count", "2");
  const second = form.handleSubmit(accept)();

  return { first, second };
}

export const loadSchema = (promise: Promise<{ default: typeof schema }>) =>
  promise;

export const readCount = ([value]: [{ count: number }]) => value.count;

export async function verifySnapshot() {
  const direct = await submit(effectTsResolver(schema));
  await Promise.all([direct.first, direct.second]);
  expect(accept.mock.calls.map(readCount)).toEqual([1, 2]);

  const loading = Promise.withResolvers<{ default: typeof schema }>();

  const deferred = await submit(
    resolve(loadSchema.bind(undefined, loading.promise)),
  );

  expect(accept).not.toHaveBeenCalled();
  loading.resolve({ default: schema });
  await Promise.all([deferred.first, deferred.second]);
  expect(accept.mock.calls.map(readCount)).toEqual([1, 2]);
}

test("each pending submit validates its own submitted values", verifySnapshot);

export async function verifyDefaults() {
  const defaults = { price: "12", title: "First" };

  const seed =
    vi.fn<(inputs: { product: typeof defaults }) => typeof defaults>(
      readDefaults,
    );

  expect(initialize(defaults, {})).toBe(defaults);
  const initial = initialize(seed, { product: defaults });
  expect(seed).toHaveBeenCalledExactlyOnceWith({ product: defaults });
  const form = createFormControl({ defaultValues: initial });
  form.register("title");
  form.setValue("title", "Unsaved");
  const accept = vi.fn<(values: typeof defaults) => void>();
  await form.handleSubmit(accept)();
  expect(accept.mock.calls[0]?.[0].title).toBe("Unsaved");
  expect(defaults.title).toBe("First");
}

test(
  "defaults factories receive inputs and seed React Hook Form without mutating the read",
  verifyDefaults,
);

export const readDefaults = (inputs: {
  product: { price: string; title: string };
}) => inputs.product;

export function verifyRetention() {
  const { rerender, result, unmount } = renderHook(
    ({ product }) =>
      useForm({ defaultValues: initialize(readDefaults, { product }) }),
    { initialProps: { product: { price: "12", title: "First" } } },
  );

  act(() => result.current.setValue("title", "Unsaved"));
  rerender({ product: { price: "20", title: "A later answer" } });
  expect(result.current.getValues()).toEqual({ price: "12", title: "Unsaved" });
  unmount();
}

test(
  "React Hook Form retains edits when a later read changes functional defaults",
  verifyRetention,
);

export async function verifyBoundForm() {
  const form = createFormControl({ defaultValues: { title: "Lamp" } });
  const bound = bind(form, { title: "Lamp" });
  const accept = vi.fn<(values: { title: string }) => void>();
  const handler = bound.submit(accept);
  const preventDefault = vi.fn<() => void>();

  expect(bound.control).toBe(form);
  await handler();
  await handler({ type: "press" });
  await handler(new Event("submit"));
  const formEvent = new Event("submit");
  formEvent.preventDefault = preventDefault;
  await handler(formEvent);
  expect(accept).toHaveBeenCalledTimes(4);
  expect(preventDefault).toHaveBeenCalledOnce();
}

test(
  "bound forms expose control directly and accept form, press, or zero-arg submits",
  verifyBoundForm,
);
