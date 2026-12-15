// Redux DevTools, in development. The extension must be present
// before Redux Toolkit loads, as it is when a browser extension injects it.
const { extension } = await vi.hoisted(async () => {
  const { compose } = await import("redux");
  const extension = vi.fn<() => typeof compose>().mockReturnValue(compose);

  Object.assign(window, { __REDUX_DEVTOOLS_EXTENSION_COMPOSE__: extension });

  return { extension };
});

import { create } from "#framework/runtime/session";

export const get = () => Promise.resolve(null);

export const remove = () => Promise.resolve();

export const set = () => Promise.resolve();

test("in development, the store connects to the Redux DevTools extension, by name and with traces", () => {
  create({ getItem: get, removeItem: remove, setItem: set });

  expect(extension).toHaveBeenCalledWith(
    expect.objectContaining({ name: "Framework session", trace: true }),
  );
});

export { extension };
