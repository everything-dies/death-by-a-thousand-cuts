import { useQuery, useSuspenseQueries } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import {
  createContext,
  Profiler,
  startTransition,
  Suspense,
  use,
  useState,
} from "react";
import type { ProfilerOnRenderCallback } from "react";
import { I18nProvider, useLocale } from "react-aria-components";
import { createIntl, IntlProvider, useIntl } from "react-intl";

import { isBusy, whenIdle } from "#framework/runtime/activity";
import {
  flatten,
  show as keep,
  query,
  remove,
  translate,
} from "#framework/runtime/i18n";
import type { Intl } from "#framework/runtime/i18n-types";
import {
  messagesOf,
  queries,
  QueryClientProvider,
} from "#framework/runtime/testing";
import type { Message, MessagesSpec } from "#framework/runtime/types";

export const isText = (value: unknown): value is string =>
  typeof value === "string";

/** What a folder's query holds for a locale: react-intl's `IntlProvider` props. */
export type Loaded = ReturnType<typeof flatten>;

/** One message of a folder's messages, formatted by react-intl. */
export const textOf = (loaded: Loaded, id: string) =>
  createIntl(loaded).formatMessage({ id });

// A folder, as the plugin generates it: react-intl's provider, given the folder's messages, around a
// layer that takes react-intl's `intl`.
export function Read({ spec }: { spec: MessagesSpec }) {
  const { locale } = useLocale();
  const [loaded] = useSuspenseQueries({ queries: [query(spec, locale)] });

  return (
    <IntlProvider {...loaded.data}>
      <Labeled spec={spec} />
    </IntlProvider>
  );
}

export function Labeled({ spec }: { spec: MessagesSpec }) {
  const intl = useIntl();
  const i18n = translate(spec, intl);

  if (!isText(i18n.title)) throw new Error("Expected a translated title.");

  return (
    <p>
      {i18n.title}:{intl.locale}
    </p>
  );
}

export function Title({ spec }: { spec: MessagesSpec }) {
  const i18n = translate(spec, useIntl());

  return <p>{isText(i18n.title) ? i18n.title : ""}</p>;
}

export const show = (spec: MessagesSpec, locale: string) => (
  <QueryClientProvider client={queries}>
    <I18nProvider locale={locale}>
      <Suspense fallback={<span>Waiting</span>}>
        <Read spec={spec} />
      </Suspense>
    </I18nProvider>
  </QueryClientProvider>
);

// A folder's boundary, as the plugin generates it: it reads the messages its placeholder showed and
// shows the title they hold; a Profiler counts its renders.
export function Boundary({ spec }: { spec: MessagesSpec }) {
  const { locale } = useLocale();
  const shown = useQuery(keep(spec, locale));

  return shown.data ? (
    <IntlProvider {...shown.data}>
      <Title spec={spec} />
    </IntlProvider>
  ) : (
    <p />
  );
}

export const showBoundary = (
  spec: MessagesSpec,
  locale: string,
  report: ProfilerOnRenderCallback,
) => (
  <QueryClientProvider client={queries}>
    <I18nProvider locale={locale}>
      <Profiler id="boundary" onRender={report}>
        <Boundary spec={spec} />
      </Profiler>
    </I18nProvider>
  </QueryClientProvider>
);

afterEach(() => {
  cleanup();
  queries.clear();
});

test("an empty translation falls back to the source in both catalog formats", () => {
  const spec = {
    i18n: { default: { title: "Inventory" } },
    path: "components/empty-translation",
  };

  const id = `${spec.path}/title`;

  expect(textOf(flatten(spec, "en", { [id]: "Stock" }), id)).toBe("Stock");
  expect(textOf(flatten(spec, "en", { [id]: "" }), id)).toBe("Inventory");
  expect(textOf(flatten(spec, "en", { [id]: [] }), id)).toBe("Inventory");
});

test("a custom message receives its typed values and the locale formatter", () => {
  const messages = messagesOf({ default: { total: format } });

  expect(messages.total({ count: 1234 })).toBe("1,234");
});

export const format = ({ count }: { count: number }, intl: Intl) =>
  intl.formatNumber(count);

test("switching to uncached messages shows the placeholder, then updates messages and formatting together", async () => {
  const pending = defer<{ default: Record<string, Message> }>();

  const load = vi
    .fn<() => typeof pending.promise>()
    .mockReturnValue(pending.promise);

  const warn = vi.spyOn(console, "error");

  const spec = {
    i18n: { default: { title: "English" } },
    path: "components/deferred",
    translations: { "pt-BR": load },
  };

  await queries.ensureQueryData(query(spec, "en-US"));
  const shown = render(show(spec, "en-US"));
  const paragraph = shown.container.querySelector("p");

  await act(async () => shown.rerender(show(spec, "pt-BR")));
  expect(load).toHaveBeenCalledTimes(1);
  expect(shown.getByText("Waiting")).toBeDefined();
  expect(paragraph?.style.display).toBe("none");
  expect(isBusy()).toBe(true);
  const idle = whenIdle();

  await act(async () =>
    pending.resolve({ default: { "components/deferred/title": "Português" } }),
  );
  await idle;
  expect(isBusy()).toBe(false);
  expect(shown.container.querySelector("p")).toBe(paragraph);
  expect(shown.container.textContent).toBe("Português:pt-BR");
  expect(paragraph?.hasAttribute("aria-busy")).toBe(false);
  expect(shown.queryByText("Waiting")).toBeNull();
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();

  await act(async () => shown.rerender(show(spec, "en-US")));
  await act(async () => shown.rerender(show(spec, "pt-BR")));
  expect(load).toHaveBeenCalledTimes(1);
});

test("a boundary keeps previous messages while loading and publishes arriving messages", async () => {
  const pending = defer<{ default: Record<string, Message> }>();
  const report = vi.fn<ProfilerOnRenderCallback>();

  const spec = {
    i18n: { default: { title: "English" } },
    path: "components/kept",
    translations: {
      "pt-BR": vi
        .fn<() => typeof pending.promise>()
        .mockReturnValue(pending.promise),
    },
  };

  const shown = render(showBoundary(spec, "en-US", report));

  await act(async () => shown.rerender(showBoundary(spec, "pt-BR", report)));
  expect(shown.container.textContent).toBe("English");
  const renders = report.mock.calls.length;

  // The observer publishes arriving messages normally.
  await act(async () =>
    pending.resolve({ default: { "components/kept/title": "Português" } }),
  );
  // TanStack Query tells its observers on a later task.
  await act(() => sleep(20));
  expect(queries.getQueryData(query(spec, "pt-BR").queryKey)).toBeDefined();
  expect(report.mock.calls.length).toBeGreaterThan(renders);
  expect(shown.container.textContent).toBe("Português");

  // A later render retains the same messages.
  await act(async () => shown.rerender(showBoundary(spec, "pt-BR", report)));
  expect(shown.container.textContent).toBe("Português");
});

test("queries retain each folder's messages until only that folder is removed", async () => {
  const before = {
    i18n: { default: { title: "Before" } },
    path: "components/edited",
  };

  const after = { i18n: { default: { title: "After" } }, path: before.path };
  const other = { ...before, path: "components/other" };
  const first = await queries.ensureQueryData(query(before, "en"));
  const sibling = await queries.ensureQueryData(query(other, "en"));

  expect(await queries.ensureQueryData(query(after, "en"))).toBe(first);
  expect(first.messages).not.toBe(sibling.messages);
  expect(textOf(first, "components/edited/title")).toBe("Before");
  await queries.ensureQueryData(query(before, "pt-BR"));
  remove(before.path);
  expect(queries.getQueryData(query(before, "pt-BR").queryKey)).toBeUndefined();
  expect(
    textOf(
      await queries.ensureQueryData(query(after, "en")),
      "components/edited/title",
    ),
  ).toBe("After");
  expect(await queries.ensureQueryData(query(other, "en"))).toBe(sibling);
});

test("a region chooses its file before its language, missing and failed files show the source messages", async () => {
  const spec = {
    i18n: { default: { title: "Source" } },
    path: "components/selection",
    translations: { fr: fail, pt: generalize, "pt-BR": localize },
  };

  const id = "components/selection/title";

  expect(textOf(await queries.ensureQueryData(query(spec, "pt-BR")), id)).toBe(
    "Region",
  );
  expect(textOf(await queries.ensureQueryData(query(spec, "pt-PT")), id)).toBe(
    "Language",
  );
  expect(textOf(await queries.ensureQueryData(query(spec, "en-US")), id)).toBe(
    "Source",
  );
  expect(textOf(await queries.ensureQueryData(query(spec, "fr")), id)).toBe(
    "Source",
  );
});

export const generalize = () =>
  Promise.resolve({ default: { "components/selection/title": "Language" } });

export const localize = () =>
  Promise.resolve({ default: { "components/selection/title": "Region" } });

export const fail = () => Promise.reject(new Error("Unavailable translation"));

test("the i18n runtime keeps no module-level Map or registry", () => {
  const source = readFileSync("framework/runtime/i18n.ts", "utf8");

  expect(source).not.toMatch(
    /\b(?:Map|WeakMap|Set|WeakSet|let|useRef|useEffect|tracked)\b/,
  );
  expect(queries.getDefaultOptions().queries).toBeUndefined();
  expect(query({ path: "defaults" }, "en")).not.toHaveProperty("gcTime");
  expect(show({ path: "defaults" }, "en")).not.toHaveProperty(
    "notifyOnChangeProps",
  );
});

export function defer<Value>() {
  const receive =
    vi.fn<(resolve: (value: PromiseLike<Value> | Value) => void) => void>();

  const promise = new Promise<Value>(receive);
  const [resolve] = receive.mock.calls[0] ?? [];

  if (!resolve) throw new Error("Expected the promise resolver.");

  return { promise, resolve };
}

test("ensuring two folders waits for both and leaves their messages ready for later mounts", async () => {
  const pending = defer<{ default: Record<string, Message> }>();

  const first = {
    i18n: { default: { title: "First" } },
    path: "components/first",
    translations: { "pt-BR": complete },
  };

  const second = {
    i18n: { default: { title: "Second" } },
    path: "components/second",
    translations: {
      "pt-BR": vi
        .fn<() => typeof pending.promise>()
        .mockReturnValue(pending.promise),
    },
  };

  const finished = vi.fn<() => void>();

  const loading = Promise.all([
    queries.ensureQueryData(query(first, "pt-BR")),
    queries.ensureQueryData(query(second, "pt-BR")),
  ]).then(finished);

  await act(async () => {
    await Promise.resolve();
  });
  expect(finished).not.toHaveBeenCalled();
  pending.resolve({ default: { "components/second/title": "Segundo" } });
  await loading;
  const shown = render(show(first, "pt-BR"));

  expect(shown.container.textContent).toBe("Primeiro:pt-BR");
  shown.rerender(show(second, "pt-BR"));
  expect(shown.container.textContent).toBe("Segundo:pt-BR");
});

export const complete = () =>
  Promise.resolve({ default: { "components/first/title": "Primeiro" } });

test("a sibling reads the new context after another consumer suspends in a transition", async () => {
  const Language = createContext("en");
  const pending = defer<string>();

  function Read({ delayed }: { delayed: boolean }) {
    const locale = use(Language);

    if (delayed && locale === "pt-BR") use(pending.promise);

    return <span>{`${delayed ? "delayed" : "sibling"}:${locale}`}</span>;
  }

  function Page() {
    const [locale, setLocale] = useState("en");

    function change() {
      startTransition(setLocale.bind(undefined, "pt-BR"));
    }

    return (
      <Language value={locale}>
        <button onClick={change} type="button">
          Switch
        </button>
        <Read delayed />
        <Read delayed={false} />
      </Language>
    );
  }

  const { container, getByRole } = render(<Page />);

  expect(container.textContent).toBe("Switchdelayed:ensibling:en");
  await act(async () => getByRole("button").click());
  expect(container.textContent).toBe("Switchdelayed:ensibling:en");
  await act(async () => pending.resolve("ready"));
  expect(container.textContent).toBe("Switchdelayed:pt-BRsibling:pt-BR");
});

test("translate caches the formatted object per intl instance and updates on locale switch", () => {
  const spec: MessagesSpec = {
    i18n: { default: { count: "{n} items", title: "Inventory" } },
    path: "components/cached",
  };

  const english = createIntl(flatten(spec, "en-US"));
  const first = translate(spec, english);
  const second = translate(spec, english);

  expect(second).toBe(first);
  expect(first.title).toBe("Inventory");

  const portuguese = createIntl(
    flatten(spec, "pt-BR", { "components/cached/title": "Estoque" }),
  );

  const switched = translate(spec, portuguese);

  expect(switched).not.toBe(first);
  expect(switched.title).toBe("Estoque");
});
