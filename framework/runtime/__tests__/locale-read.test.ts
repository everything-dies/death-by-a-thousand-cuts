import { REHYDRATE } from "redux-persist";

import { localeEvents } from "#framework/runtime/i18n";
import { Clients, provide } from "#framework/runtime/loader";
import { queries } from "#framework/runtime/queries";
import { key, store } from "#framework/runtime/session";

export const rehydrate = (locale: string | undefined) =>
  store.dispatch({
    key,
    payload: { "settings/i18n/locale": locale },
    type: REHYDRATE,
  });

test("route reads invalidate for a locale change and stay cached on an unchanged rehydrate", async () => {
  const previous = (store.getState() as { "settings/i18n/locale"?: string })[
    "settings/i18n/locale"
  ];
  const next = previous === "pt-BR" ? "en-US" : "pt-BR";
  const invalidate = vi.spyOn(queries, "invalidateQueries");
  const ready = vi.fn<() => void>();

  localeEvents.addEventListener("change", ready);

  try {
    rehydrate(previous);
    expect(ready).toHaveBeenCalledOnce();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(invalidate).not.toHaveBeenCalled();

    rehydrate(next);
    await vi.waitFor(() =>
      expect(invalidate).toHaveBeenCalledExactlyOnceWith({
        queryKey: ["framework", "read"],
      }),
    );
  } finally {
    localeEvents.removeEventListener("change", ready);
    invalidate.mockRestore();
    rehydrate(previous);
  }
});

test("a router context factory reads clients from the ref on each call", () => {
  const clientsRef = { current: { locale: "en-US" } };
  const getContext = provide.bind(undefined, clientsRef);
  expect(getContext().get(Clients)).toBe(clientsRef.current);

  const first = clientsRef.current;
  clientsRef.current = { locale: "pt-BR" };
  expect(getContext().get(Clients)).not.toBe(first);
  expect(getContext().get(Clients)).toBe(clientsRef.current);
});
