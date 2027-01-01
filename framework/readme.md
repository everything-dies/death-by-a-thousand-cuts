# The framework

Start with [Your first feature](guide.md) for complete, checked examples.

A small React framework in which a component is a folder, each file of the folder has one job, and everything a file needs is injected and typed. It has four parts:

- `plugin/index.ts`: the Vite plugin. It wires the folders and rewrites code. Node runs it directly when `plugin/write-types.ts` generates declarations.
- `runtime/`: what the generated modules call, imported as `framework`. `runtime/types.ts` holds the types of what it injects.
- `typescript/`: the TypeScript language-service plugin that types those injected arguments, and `check.cjs`, the same thing for the command line.
- `shared/folders.cjs`: the folder rules both plugins follow, and the convention checks.

It is built on React 19. An app writes plain functions and plain objects in fixed places.

Root’s enhancement provides the browser data router, environment, session, and clients. It embeds the decoded mode values in Root’s module and watches the mode’s `.env` files and `src/environment/types.ts` for hot updates. Layers import `useEnvironment` from `framework/runtime/environment.ts`. The declaration `.framework-types/environment.d.ts` exports `Environment`. The plugin reads `src/environment.ts` for the `env` an earlier client receives. Existing apps using `components/root/config.ts` continue to use that file. The consumer renders its layout inside Root. The generated component module composes optional placeholder and error layers.

## What it does

The plugin reads one root folder (here `src`), which holds `clients/`, `services/` and `components/`.

### Clients

`clients/<folder>/index.ts` default-exports `({ env }) => client`. Services see it as `clients.<folder in camel case>`. Root holds in context only the clients the services read, each made once when Root mounts; a client with markers is a hook, called as Root renders. A client nothing reads is not imported at all.

### Services

- Services can live in any component folder's `services/` directory. A folder sees root services and services owned by itself and its ancestors. Siblings do not see its local services. A local service sees the services its owner sees. Two visible services with the same path fail the build, check, and editor. The message names both folders.
- Services nest by folder below each `services/` directory. `services/billing/invoices/index.ts` supplies `services.billing.invoices`. A grouping folder needs no `index.ts`. A folder can supply its own service and child services. Its named exports cannot use a visible child service’s name, including services in a descendant component folder. The build, check, and editor enforce this rule and name both files.
- A default export makes its service callable; named exports are operations such as `services.exchangeRates.weekly(…)`.
- Each service file gains, where it is, its hook, named after its path: `services/exchange-rates` has `useExchangeRatesService()`. The hook reads the clients from Root's context and the other services the file names through their hooks, and makes each operation the first time it is used: its factory receives `{ clients, services }` and returns the operation.
- A service is in the bundle only if something reads it, and then whole: its hook makes every operation of it. Reading `services: { billing: { invoices } }` reaches only invoices. Passing `billing` whole reaches every service below billing. Passing `services` whole reaches every visible service.

```ts
// src/components/app/async.ts
export default async ({
  services: {
    billing: {
      invoices: { list },
    },
  },
}) => list();
```

For example, `src/components/report/services/billing/invoices/index.ts` exports `list`.
Both `src/components/report/async.ts` and `src/components/report/components/detail/async.ts`
can read `services.billing.invoices.list`. A sibling's `async.ts` cannot read it.
A `writes.ts` beside this service declares writes in the same form as a root service.

### Session state

Folders under `src/store/slices/` declare session values at any depth. An `index.ts` default export receives injections and returns the initial value; a parent without an initializer groups children by name.

Named exports in `reducers.ts` use `(injections) => (current) => (next) => …`; the generated reducer calls `operation({})(state)(action.payload)`. Root discovers the enhanced slice files with Vite’s `import.meta.glob`. Redux Toolkit’s `combineSlices` combines them by folder path. Each slice exports its own selectors and actions. Level reads use one module-level `createSelector` over descendant slices. Redux Persist version 1 discards the old nested session. The real declaration `.framework-types/src/store/state.d.ts` exports `State`, which the framework's declaration imports to fill in `Session`.

The editor and `npm run typecheck` give `current` the slice's value type and require each reducer to return that type. An explicit annotation must also satisfy this contract. A group receives its children's value types, including each child's option union. The payload keeps its declared type, so `(injections) => (current) => (next: string) => current + Number(next)` accepts strings for a numeric slice. These checks use TypeScript's `satisfies` operator only in the type program. Generated runtime JavaScript stays unchanged. Vite's build transpiles TypeScript without a semantic type program, so it cannot enforce this return contract by itself. Run the type check before building.

Every value slice and every level with a `reducers.ts` receives a default `set` action. Redux Toolkit replaces its value with the payload. A declared `set` takes precedence. A directory without an initializer or reducers only groups child slices. Handlers write through the session marker. Consumers call no hook:

```ts
export const select = ({
  session: {
    settings: {
      style: {
        mode: { set },
      },
    },
  },
}) => set.bind(undefined, "dark");
```

A layer reads a slice as its plain value, `skin`. It destructures the same key again for the slice's writes and list, `skin, skin: { set, options }`. The marker has no `value` key. Generated declarations type the value with its writes and list beside it, and type each default `set` payload from its slice value. Redux Persist retains its restoration rule: the saved session replaces an earlier write. No queue holds early writes.

Language, skin, and color mode each declare their names in `options.ts` beside their initializer under `settings/i18n/locale`, `settings/style/skin`, and `settings/style/mode`. Each options file default-exports a nonempty string array with `as const`. The initializer returns the first option. Layers receive the list beside `set`, for example `locale, locale: { options, set }`. The generated session value and default write use the list's union of names. The Storybook toolbars and tests use the same lists.

The folder check compares every `i18n/<locale>.json` and `style/skins/<name>/` with its corresponding list. It canonicalizes locale filenames with `Intl.Locale`, so lowercase filenames match canonical language names. An unknown name stops the build. Its diagnostic names the file or folder, the unknown name, and the list file. An empty skin folder also receives the check. A component can omit files for listed names and use the existing fallback behavior.

### Component folders

A folder under `components/` with a `render` file and no `index` is a component. Importing the folder (`./components/filters`, or `@/components/…`) gives the component, which the plugin writes from the folder's files.

Put types in a sibling `types.ts` and shared fixed values in `constants.ts`. A component's `types.ts` can export `Props` to declare what a parent passes. Group reusable helpers by purpose under `helpers/`. A helper that renders UI has its own component folder and `render.tsx`.

| File                                         | Job                                                                                                                                          |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `render.tsx`                                 | A React component that renders JSX. It receives `className`, its own `i18n`, and any values prepared by the props layer.                     |
| `props.ts`                                   | A plain function that prepares data and actions for the render. `examples` supplies props for Storybook.                                     |
| `async.ts`                                   | The default export reads data. Named exports supply operations.                                                                              |
| `handlers.ts`                                | Named functions for the render's event attributes. Each takes the component's values and returns the event function under `handlers.<name>`. |
| `placeholder.tsx` or `placeholder/index.tsx` | Optional UI while this folder's render or layers suspend. Receives passed props, `className`, and the folder's language.                     |
| `error.tsx` or `error/index.tsx`             | Optional UI for a render or layer failure. Receives those props plus `error` and `resetErrorBoundary`.                                       |
| `i18n.ts`                                    | The component's messages, in the source language: an object of any shape whose leaves are ICU messages or functions.                         |
| `i18n/<locale>.json`                         | Messages for a language, keyed by the folder's path and the message's path. Loaded on demand when that locale is active.                     |
| `style.ts` or `style/index.ts`               | The component's shared CSS. This can be its only stylesheet.                                                                                 |
| `style/skins/<name>/index.ts`                | The component's CSS for a skin.                                                                                                              |

What the framework guarantees about them:

- **A split route uses a TanStack Query for its module.** React Router's `lazy.Component` loads the matched component through the query client. The query key contains the folder path, and automatic retries remain disabled. React Router's error element uses `useRevalidator` for Retry. A successful lazy route keeps its component. `HydrateFallback` preserves the layout while an initial import waits. Ordinary components still import their render directly.
- **A split route's error layer loads on demand.** Neither Root nor a parent route statically imports a split route's `error.tsx`. On a route load or read failure, React Router renders `RouteFailure`, which dynamically imports that route's `error.tsx` (along with its component-scoped style, active skin, and active locale) through TanStack Query. If the error module itself cannot be fetched (for example, while offline), `RouteFailure` renders the built-in `Failure` fallback inside the layout. A global route style installs only when its route render module loads.
- **React owns render decisions.** The compiler inserts calls for the layers the render needs into its own function body. React invokes that function normally and handles memoization and updates.
- **A component follows only what its files read.** The plugin reads what the first parameter of each function the framework calls destructures (`({ intl, routes }) => …`), file by file: each file's default export and the named exports of `handlers.ts`. A helper a file exports for itself or its tests (`sorting(id)` beside a `props.ts`) is not called with what the framework gives, so it reads nothing. A component re-renders for a change of locale only when one of its files reads `intl`, `locale` or `i18n` (or the folder has an `i18n.ts`); a parameter that is not destructured is treated as reading every source.
- **Render output is ordinary React output.** The plugin does not rewrite callback identity or hoist render callbacks. React receives the output and applies its normal reconciliation rules.
- **Routes are declared from folders.** Root's enhancement renders React Router's `RouterProvider`, with a `createBrowserRouter` tree built from the route folders and the environment's `BASE_URL` as its basename. Root's own render is the root element, and an app with no route folders shows it at the base address; each route folder supplies its own component, placeholder and error layer. `index` is the index route, a folder such as `:id` becomes a path segment, and nested `routes/` directories become children. A folder that owns `routes/` renders `routes.outlet`, React Router's own `<Outlet />` element, so the layout does not render again when only the route changes. The same marker can read both `routes.data` and `routes.outlet`. Routes use React Router's lazy API. Reads stay in React.
- **The compiler chooses the hooks.** The generated code calls locale and async hooks only for folders whose files need them. No component sits between these hooks and the consumer render.
- **Edits use React Fast Refresh.** The plugin gives default-exported React components stable folder-and-layer identities. Generated render and Root exports contain only components. Read hooks live in `async.ts`. Router and skin helpers remain local to the generated module. Authored exports must follow Vite's [consistent component exports rule](https://github.com/vitejs/vite-plugin-react/tree/main/packages/plugin-react#consistent-components-exports).
- **What a parent passes is checked.** The plugin writes the folder declaration from the child's declared `Props` in `types.ts`. A folder with no declared `Props` accepts `children` and `className`.

### Folder keys

A folder may declare `shortcuts.ts`. It receives its prepared props, wrapped handlers,
pending flags, and translated messages, as its render does:

```ts
export default ({
  handlers: { nextPage, previousPage },
  i18n: {
    keys: { next: nextLabel, previous: previousLabel, search },
  },
  paging: { next, previous },
}) => ({
  "/": { focus: "input[type=search]", label: search },
  "]": { label: nextLabel, run: nextPage, when: Boolean(next) },
  "[": { label: previousLabel, run: previousPage, when: Boolean(previous) },
});
```

Each entry has a translated `label` and either `run`, a folder handler, or `focus`,
a CSS selector within the folder's rendered element. `when` defaults to true.
Disabled entries stay registered and appear as unavailable in the keyboard list.
The TypeScript plugin checks the layer's arguments and its returned entries.
A handler keeps its existing promise transition behavior.

The compiler emits one TanStack `useHotkeys` call after handler wiring. TanStack
owns matching, platform `Mod`, live registrations, duplicate detection and cleanup.
Bindings use the bubble phase and `ignoreDefaultPrevented`, so widgets act first.
TanStack leaves plain typing keys to focused fields. Equivalent keys in one scope
are errors. Different scopes may reuse keys.

`ShortcutScope` (from `framework/ui`) uses a unique TanStack exclusive scope for each modal shell.
The scope remains outside its body, including while body content loads.
Page commands pause during a dialog. The reserved `framework:commands` scope keeps
only the help and palette launchers available over dialogs. While a command panel
loads, its exclusive scope blocks page keys and a temporary TanStack Escape binding
cancels opening. React Aria owns Escape after loading, ignores repeats and restores focus.

`Commands` (from `framework/ui`, alongside `DialogScope`, `PopoverBody`, and `ToastOutlet`) supplies the two launchers and passes live registration views to a
consumer component. It records the allowed scopes at opening. The keyboard list
uses `?`; the searchable palette uses `Mod+K`. Selection checks the live entry,
its enabled condition and the opening scope again. It closes the overlay before
calling the current registered handler, so focus commands reach the original field.
No separate command registry or cache exists.

### Rendering a component folder

A folder entry exports the consumer render, with React memoization and any declared boundaries. The compiler inserts the folder's imports and layer calls directly into the render module. TanStack Query owns the read and its retry; the read and named operations use static imports from `async.ts`.

The plugin emits `Suspense` for a `placeholder` layer and an error boundary for an `error` layer. The fallback functions receive the original props and their own generated class and language bindings. When both layers exist, the placeholder also covers the time it takes to load the error component.

### A program changes the address

A person's choice uses React Router's `<Link>` or `<Form method="get">`, with no handler.
A program's step uses a `routes` key. The key names an installed React Router hook without
`use`: `navigate` receives `useNavigate()`, and `searchParams` receives the tuple from
`useSearchParams()`. The framework imports and calls the hook with no arguments. It adds
no navigation logic. React Router supplies the value, its API, and its type. An unknown
hook name stops the build and fails the type check.

Name each hook key in the layer's parameter. Hooks resolve in React for `handlers.ts` and
for the default export of `state.ts`. A flow receives the values before its machine builds, and
its guards, actions, and invocation inputs receive live `acl`, `flags`, and `props` alongside
narrowed incoming event types; `state.events.<name>` exposes stable bound dispatchers for every
zero-payload event.
The existing React layers (`render`, `props`, `placeholder`, and `error`) also support these
keys. A folder with its own callable `async.ts` exposes its read directly as top-level `data`,
while `routes.data` and `routes.outlet` retain their existing availability rules (including
inherited ancestor route data).

A product dialog can close on Escape or a press outside its content. This handler returns
to the catalogue and retains its filters. The dialog's render connects both events to `close`.

```ts
// helpers.ts
import type { KeyboardEvent, MouseEvent } from "react";
import type { NavigateFunction } from "react-router";

export const close = (
  navigate: NavigateFunction,
  search: string,
  event: KeyboardEvent<HTMLElement> | MouseEvent<HTMLElement>,
) => {
  if (
    "key" in event
      ? event.key !== "Escape"
      : event.target !== event.currentTarget
  )
    return;

  navigate({ pathname: "/catalogue", search });
};

// handlers.ts
import { close as dismiss } from "./helpers";

export const close = ({
  routes: {
    navigate,
    location: { search },
  },
}) => dismiss.bind(undefined, navigate, search);
```

A folder with its own read provides no `routes.data` to its placeholder or error layer. The read has not resolved or has failed. Injected types reject access to that data. `routes.outlet` remains available where the folder owns nested routes. A fallback without its own read can still receive inherited route data.

### The handlers layer

Each named export of `handlers.ts` takes what it needs and returns the function the render gives to an event:

```tsx
// handlers.ts
import type { MouseEvent } from "react";

export const inspect =
  ({ state: { send } }) =>
  (event: MouseEvent<HTMLButtonElement>) =>
    send({ id: event.currentTarget.value, type: "inspect" });

// Seismic's render.tsx destructures handlers: { inspect }.
<button onClick={inspect} type="button" value={event.id}>
  {event.region}
</button>;
```

A handler gets the current props and layers. The plugin appends `useCreateHandlers(given)` to `handlers.ts`. The generated render imports and calls it with a `use` name, so React Compiler recognizes the hook and keeps its pending flags current. Each export receives those values, and its returned function reaches the render under its export name. TypeScript checks the handler event type where the render wires it.

A handler export is a named factory, not a component. A prop supplied by a parent or `props.ts` named `handlers` is reserved. The plugin reports inline event functions and handler names that look like event props, so consumer code keeps event logic in `handlers.ts`.

### The i18n layer

A component folder's `i18n.ts` holds its messages in the source language (English here), as an object of any shape: namespaces as deep as the author likes, recurring names such as `title` under each.

```ts
export default {
  title: "Products",
  summary:
    "{count, plural, one {# product} other {# products}}{filter, select, q { matching “{q}”} other {}}",
  empty: { title: "Nothing matches", actions: { clear: "Clear the filters" } },
};
```

- Each folder with `i18n.ts` renders react-intl's `IntlProvider` around its layers, given the locale and only that folder's messages. A layer that reads `i18n`, `intl` or `locale` takes `intl` from that provider with react-intl's `useIntl()`; nothing hands it over. `i18n` is the folder's source messages, formatted by that `intl`, including when the folder declares `props.ts`. A message with no arguments is a string. One with arguments or tags is a function of their values, typed by react-intl’s message registry: `i18n.summary({ count, filter, q })` takes `{ count: number; filter: string; q: string | number }`, and a missing value is a type error. A tag (`<b>…</b>`) takes a function that says what it becomes, and gives React nodes. A function leaf `(values, intl) => …` is called with its values.
- `intl` is react-intl's, from the nearest `IntlProvider`: `formatNumber`, `formatDate`, `formatList`, `formatRelativeTime`. `locale` is `intl.locale`.
- Messages for other languages live beside the source messages in lowercase files such as `i18n/pt-br.json`. The compiler maps each filename to its canonical locale (`pt-BR`). The files contain flat objects keyed by path (`"components/catalogue/empty/title": "Nada encontrado"`). The component module imports every language's messages statically. A region falls back to its language's file (`pt-PT` reads `pt.json`). Missing or empty messages use the source message.
- The consumer's `I18nProvider` supplies the locale to components that follow it. The demo reads it through `session.settings.i18n.locale`, backed by Redux’s `settings/i18n/locale` key. Each folder with messages reads them for that locale with `useSuspenseQueries`, around its render. A locale switch uses messages that arrived with the component module and fetches no language file. A component that reads none of `i18n`, `intl` and `locale` does not render again.
- One app QueryClient retains messages by `["framework", "messages", folderPath, locale]`, with infinite freshness and lifetime: each query holds what `IntlProvider` takes, `{ defaultLocale, locale, messages }`, never an `intl`. Hot updates remove only the edited folder’s queries.
- The messages of a folder in a locale are built once and shared by every instance; react-intl makes each provider's `intl`.
- Production builds precompile folder messages. The demo's production Vite config omits the browser ICU parser. Direct `intl.formatMessage` calls with raw ICU strings require that parser.
- The declaration writer uses FormatJS’s parser to add message values to react-intl’s `FormatjsIntl.MessageArguments` registry. The folder’s `i18n` tree and direct `intl.formatMessage({ id }, values)` calls read those contracts; the checks also compare every translation with `i18n.ts` (see "Mistakes it names").
- `framework/testing` exports `make` (deep-partial injection), `reset`, `createTestForm`, `startFlow`, `renderFolder`, `TestProviders`, `messagesOf(module, locale?, translations?, path?)`, `intlOf(locale)`, `loadAccess`, `readAccess`, `invokeOperation`, `QueryClientProvider`, `queries`, and `Session` for unit and component tests. Imperative session reads/writes outside React use `session.read(path)` / `session.write(path, action, payload)` from `framework/session`, and snapshot flag adapters use `framework/flags`.

### The idle signal

`isBusy(router)` reads React Router's initialization, navigation and fetchers, plus the app QueryClient's `isFetching({ predicate })` and `isMutating()`. The compiler marks live reads in query metadata. They count until the first answer reaches the cache. A stream with a cached answer can keep delivering values during the quiet period. Finite reads count during retry back-off while TanStack Query still considers them fetching. The retry can supply the answer or the final error.

`whenIdle(router)` observes the router and both query caches. It resolves after pending work settles, two quiet animation frames pass and the browser reaches an idle period. New pending work restarts that quiet period. Without a router argument, these functions observe the app QueryClient only.

`window.__framework.idle()` uses the mounted router. React owns that binding and removes it when the router unmounts. TanStack Query counts folder reads, messages, permission profiles, command bindings and shortcut imports. No framework counter records pending work. The signal does not observe React commits, timers, requests outside these libraries, or what is on screen.

Tests can wait on it instead of polling selectors. It ships in every build and returns no page data or controls.

### Storybook

Every component folder in Storybook, with no story written by hand (`framework/storybook/`):

- `writeStories` writes one story file per folder into a git-ignored folder (`framework-stories/<path>.stories.tsx`), as the plugin writes the declarations into `.framework-types/`. Its name has no leading dot: Storybook's watcher skips such folders. `storiesPlugin` writes them again in Storybook's server when a folder or a file comes or goes, or when a `props.ts` changes, and Storybook's index follows.
- Each file holds the folder's files (its layer files, helpers, tests, skins and translations) with their sources, what the plugin read of them (what each file's functions are given, and the sources the component follows). `FolderDocs` (`docs.tsx`) is the folder's docs page: a table of the files with their job, what they are given and what they follow, the stories and each source.
- Each `examples` entry in `props.ts` becomes a story. A folder with no examples gets one live story.
- **Parent props have examples.** A folder that needs parent props declares examples of those props. Generated story elements pass each example directly, so TypeScript checks them against the folder's declared `Props`.
- **Examples and stages.** A `props.ts` may export only `examples`. Without a default export, it passes parent props unchanged, as a folder without `props.ts` does. A default export keeps preparing props. A folder's `stage.tsx` default export accepts `children` and supplies parent markup, such as a table and body around a row. The generator adapts it to a Storybook decorator inside Root's providers and the locale. The app never imports it. Folder docs list its source with the other files.
- **App modules exclude examples.** The core's `examples.ts` transform removes `export const examples` before Vite serves or builds a props layer. It supports both `props.ts` and `props/index.ts`. Babel's lexical bindings identify dependencies used only by examples, including local helpers and individual import specifiers. The transform removes an entire import when no specifier remains. Shared bindings and explicit side-effect imports remain. Vite's `applyToEnvironment` reads the resolved plugin list through `getTopLevelConfig()`. The presence of `framework:stories` disables this transform for Storybook and its Vitest story project. `vitest:config` also disables it for unit tests, which import example helpers directly. No app environment variable selects this behavior. The source convention for examples and stages stays unchanged.
- **Stories get Root's providers.** Root exports `FrameworkProviders`, which accepts children and supplies the error boundary, environment, session, query client and clients. The app's router places Root's view directly inside those same providers. Generated folder stories use a Storybook decorator with `FrameworkProviders` and react-aria's `I18nProvider`, which reads the session's locale. The generated decorator also supplies React Router's `MemoryRouter` when the story has no route tree. It uses the library's default `/` entry. Root's story renders `FrameworkLayout` directly, so it gets the providers once. These Root exports are components, so Fast Refresh keeps the module.
- The framework writes `beforeEach: synchronize` into every story's meta, including Root's. It reads the global `locale` and `skin` and uses the installed RxJS to wait for session restoration and remove the subscription. It then dispatches each slice's `set` action before rendering. Redux Toolkit's `createAction` creates these ordinary actions, which use the same reducers as marker writes. The story's messages and the session therefore use the same locale. The app supplies toolbar labels, stage styles and layout. Both toolbars import their choices from the settings slices' canonical lists.
- `storiesPlugin` aliases Redux Persist's local storage adapter to its session storage adapter only in Storybook, including its Vitest project. GitHub Pages serves the app and Storybook on the same origin. Separate browser storage areas protect the app's session storage key without changing the app's store or persistence key.
- `npm run test-storybook` uses Storybook's Vitest addon to render every generated story in Chromium, Firefox and WebKit. CI runs it after installing those browsers. The regular `check` script runs the unit project and requires no browsers. The addon loads Storybook's preview annotations automatically.
- The story project's setup uses [Vitest's spies and assertions](https://vitest.dev/api/vi.html#vi-spyon) to fail each test that calls `console.error`. React reports caught render errors there, so a rendered error layer fails the test. The assertion runs after each story and restores the console spy even when it fails. This uses the installed test runner instead of adding a console interception library. Other calls to `console.error` also fail, including live data connection failures reported there. A browser's own network diagnostics do not call the spied JavaScript method. The unit test in `framework/runtime/__tests__/storybook.test.ts` keeps a caught render error as the negative control.
- **Stories show ready data.** Every story waits for all rendered Suspense fallbacks to disappear. Only Storybook substitutes a Suspense component that marks its fallback with `aria-busy`, including empty fallbacks. Testing Library's `waitFor` rejects a placeholder after two seconds. The app's markup and bundle stay unchanged. Caught render errors still fail through `console.error`.
- Root and App get one memory-router story per top route, including the index redirect. The route scan supplies the tree. The index component's story follows its redirect through the same tree. Root exports only components. The app's tree gets no new component.
- **Client fixtures own story responses.** Each reached network client's `fixtures.ts` supplies the data that e2e imports. Its `mocks.ts` default export lists MSW HTTP or WebSocket handlers built from those fixtures. The existing client folder scan finds every `mocks` layer. Every generated story receives every client's handlers through `parameters.msw`. Each generated story file's meta supplies `loaders: [mswLoader(start)]` from `msw-storybook-addon`. Storybook runs that loader for each story. The app preview names no MSW code, router or framework parameter. Unhandled external reads and sockets report an error and fail the check. App modules import no Storybook code.
- `storiesPlugin` uses MSW's Vite plugin in `worker-only` mode. It serves the worker during story tests and emits it into the Storybook build. It creates no virtual module. The app build uses neither this plugin nor the story handlers, so it contains no MSW code or worker.
- `storiesPlugin` gives Vite the generated stories and client entry files through `optimizeDeps.entries`. Its explicit includes name only the four packages imported by framework transforms. Vite discovers client dependencies, including `mqtt` and `effect`, from their source imports.
- **The workshop's configuration lives in `framework/storybook/config/`**: which folders (`stories.ts`, read by Storybook and by `npm run stories`), the stage each story renders on (`preview.tsx`), and the manager (`manager.ts`). `tsconfig.json` includes `framework/storybook`, so the type check reads it.

#### Bundle evidence for excluded examples

Baseline: `d73c100`. Both builds used Node 24.21.0 and `npm run build -- --manifest` with the same installed packages.
Each value below is a byte count from Node's `gzipSync` with its default options, applied separately to each complete file.
Vite's displayed compression estimates use a different compressor and can differ.
The manifests identify matching chunks across builds. All files are below `dist/assets/`.

| Before file                  | After file                   | Before gzip bytes | After gzip bytes |
| ---------------------------- | ---------------------------- | ----------------: | ---------------: |
| error-BFPA0QAo.js            | error-E2smUmPx.js            |              4610 |             4609 |
| error-CrkwPzeK.js            | error-BudagpIy.js            |              2957 |             2954 |
| feed-BHuXhj_9.js             | feed-BLF5NmLa.js             |               827 |              826 |
| i18n-BGJqo_MN.js             | i18n-D3bprsW8.js             |             28986 |            28982 |
| i18n-DY2DMm4i.js             | i18n-DY2DMm4i.js             |              9654 |             9654 |
| products-CWlVgEwU.js         | products-Bqq9v-O_.js         |              1524 |             1525 |
| render-9k3ZTafi.js           | render-DYlA4c80.js           |             12656 |            12693 |
| rolldown-runtime-BLXQ4ufn.js | rolldown-runtime-BLXQ4ufn.js |               448 |              448 |
| route-Id2dZWiv.js            | route-Id2dZWiv.js            |               142 |              142 |
| usePrefetchQuery-izrLfFqb.js | usePrefetchQuery-CcFTxq57.js |               157 |              157 |
| index-Dxm-whHS.js            | index-FRBXNTy2.js            |            141614 |           141584 |
| mqtt-CXXb_ocO.js             | mqtt-CXXb_ocO.js             |             97857 |            97857 |
| error-wkyrbtM7.js            | error-B_70rZQS.js            |               535 |              532 |
| render-CI1dvhk4.js           | render-nusWzJpm.js           |             25658 |            25653 |
| error-mtJsqA-e.js            | error-CPY9guNw.js            |               593 |              592 |
| error-T3MQoAuh.js            | error-COBSigB5.js            |               595 |              594 |
| render-CpsJ8szJ.js           | render-B-xuGo79.js           |              8985 |             8985 |
| render-CMeuXv6f.js           | render-CflH6hCN.js           |              3263 |             3264 |
| render-BH0yK1dS.js           | render-VuGAVSC-.js           |              8622 |             7933 |
| error-DtArNxPW.js            | error-DE0WQEVZ.js            |               895 |              890 |
| render-ZhZgLrUE.js           | render-wticKa3z.js           |              6115 |             6128 |
| render-Mijyq_gZ.js           | render-mpSG6Uwe.js           |              6164 |             6165 |
| render-Br0ihn9n.js           | render-DbQk1F1N.js           |              3807 |             3805 |

The first load's entry and its recursive static imports total **180702 → 180668 gzip bytes**.
With `index.html`, the total is **181654 → 181617 bytes**.
The default `/` route redirects to `/report`. Including that route's recursive static imports gives **188944 → 188907 bytes**, with HTML.
These are manifest sums with each file counted once. They exclude response headers, remote data and browser-dependent speculative requests.
No browser ran for these measurements. The MQTT chunk loads when the tram subscription starts and stays outside these totals.

The catalogue chunk changed from `render-BH0yK1dS.js` to `render-VuGAVSC-.js`.
A literal search across all `dist/` files found each following fixture string in that baseline chunk and found none after the change:

- `A reading lamp with a brass shade.`
- `A dimmable floor lamp.`
- `A compact desk light.`
- `An oak writing desk.`
- `An adjustable work desk.`

### The async layer

- Component layers access services only through `async.ts`. Its default export is the folder's read, invoked automatically through TanStack Query. The answer reaches layers through `routes.data`. Named exports supply operations through `async` to `state.ts` and `handlers.ts`. Neither the render nor `props.ts` receives `async`. Reads and operations remain static imports of their consumer modules. Split routes import a separate generated loader. Route Retry revalidates that loader. Local folder boundaries retry local reads.

A parent starts a child's read early only when its element appears unconditionally in the default render's returned markup.
The compiler reads the syntax tree without executing the render. Fragments and plain elements preserve this placement.
Conditions, lists, and function-body return branches do not. A block body qualifies only with one return directly in that body.
Nested functions do not count as returns from the render. Expressions that reference helpers or variables do not prove unconditional placement.
Component wrappers remain opaque because they can choose whether to render their children.
The generated boundary calls the selected children's existing TanStack Query hooks once per child folder, in authored import order.
Other children start their own reads when React renders them. No runtime condition changes the parent's hook order.

At `d73c100`, these children in `src/` lose their early reads because a component wrapper encloses them:

| Child folder under `src/components/app/routes/` | Parent render                    | Always shown in practice?                                                                      |
| ----------------------------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------- |
| `orders/routes/:id/components/detail`           | `orders/routes/:id/render.tsx`   | Yes. Its `Modal` wrapper always opens and renders its children when the dialog route succeeds. |
| `products/routes/:id/components/detail`         | `products/routes/:id/render.tsx` | Yes. Its `Modal` wrapper always opens and renders its children when the dialog route succeeds. |

Seismic, Trams, Ledger, Regions, Reviews, and Trades retain their early reads.
This inventory follows the current markup, including the dialog shells added since the audit's earlier six-child inventory.

A read can destructure address markers beside `services`:

```ts
// components/app/routes/:currency/async.ts
export default ({
  params: { currency },
  search: { days },
  services: {
    exchangeRates: { weekly },
  },
}) => weekly(currency, days);
```

The framework calls React Router's `useParams` and `useSearchParams` where the read starts.
It selects only the destructured names. A `params` name must match a `:name` route folder
at or above this folder. Type checking and the compiler refuse other names.
Parameter values are strings. Search values are strings or `undefined` when absent.
Repeated search parameters use the first value, as `URLSearchParams.get` does.
Destructuring aliases and defaults work. Whole markers, rest patterns and computed keys are refused.

The query key contains the folder path and the selected names and address values.
A selected value change starts another query. Returning to a previous value uses its cached answer,
subject to TanStack Query's freshness options. Unselected address values do not change the key.
Reads without address markers keep their existing keys and need no router hooks.
An ordinary folder below a route gets the same markers for its own read.
Its answer still reaches its layers through `routes.data`. Named async operations receive no address markers.

Finite reads keep TanStack Query's default `staleTime` and `gcTime`. Their answers become stale. A later local mount or window focus can refresh stale data. Route loaders refresh cached critical answers without delaying navigation. Critical view mounts reuse that preparation. Messages remain fresh because their modules do not change. Their retention uses the default garbage collection. All message observers publish updates, including placeholders.

A live read resolves to an async iterable. Its `signal` belongs to the query. The service uses that signal to close its producer. The framework passes the iterable to `experimental_streamedQuery` from `@tanstack/query-core`. The reducer replaces the previous snapshot with each new value by default. An optional `stream = { reducer }` export in `async.ts` supplies TanStack Query's reducer. It receives the cached answer or `null` and the new value. Seismic uses it to retain newer revisions when a subscription resumes with an older HTTP catalogue. The query owns the retained snapshot. An optional `query = { select }` export uses TanStack Query's selector for `routes.data`. Seismic selects epicenters for its list. The query cache retains complete earthquake records for its flow.

Read boundaries keep TanStack Query's `useSuspenseQueries`. The installed query observer resolves its optimistic fetch at the first cache value, even while the stream remains open. TanStack Query owns the running query and its subscription. A focus or additional observer retains an active stream. The last observer's removal aborts its signal. A later mount restarts the stream with the previous snapshot available. The dependency versions remain pinned because streamed queries are experimental.

The flow receives each distinct raw query value as a `read` event through XState's observable API. TanStack Query's `notifyManager.batchCalls` delivers it with query observer notifications. Query status notifications do not repeat that event. A `view = { select }` export in `state.ts` selects the context the render receives. XState's `useSelector` and `shallowEqual` compare that view and the state tags separately. The complete context remains available to the flow and its persistence. Seismic selects its earthquake and arrivals, so a hidden revision updates the catalogue without rendering.

Seismic reads its live feed and exposes its detail operation:

```ts
// async.ts
import { retain } from "@/services/earthquakes/helpers/feed";
import { present } from "./helpers/catalogue";

export const stream = { reducer: retain };
export const query = { select: present };

export default async ({
  services: {
    earthquakes: { watch },
  },
  signal,
}) => watch(signal);

export const detail = ({
  services: {
    earthquakes: { detail },
  },
}) => detail;
```

### Service exports

A service file exports only operation factories: an arrow receives the injection and returns a callable operation. The operation can be asynchronous. The factory itself stays synchronous.

```ts
export const save =
  ({ clients: { REST } }) =>
  (data: string) =>
    REST.post("/records", { data });
```

Move helpers to the service folder's `helpers/`, constants to `constants.ts`, and types to `types.ts`. ESLint rejects other exports, including re-exports. The generator and injected types expose only operations. A default operation factory remains callable as the service itself.

The check that only `async.ts` reads services resolves imported operations by their declarations, including renamed imports and re-exports. Component layers access these operations through `async.ts`.

### The state layer (a draft)

- A folder's `types.ts` declares `Events`, the event payloads of its flow. The framework reads these payloads only from this layer.
- A folder's `state.ts` holds its flow as a statechart, which XState runs, in the shape the workspace's prototype used; the owner has not confirmed it yet. The default export gives the states, the first key first at every level. Seismic receives `({ async: { detail } })`; its `picking` state's invocation uses `src: detail` and `input: readShown`. The framework invokes XState’s `fromCallback` to own the folder’s TanStack Query observer. XState creates and subscribes the observer after React commits, so a suspended render cannot change the shared query or retain an obsolete snapshot. Each distinct value sends `{ type: "read", data }`. The observer uses the generated read options and their exact query key, including address values. When those values change, React sends the new options to the running invocation after commit. The actor stays the same, and updates from the old key no longer reach it. The chart receives complete query data, even when `query.select` changes what the render observes. Seismic declares that event in its folder's `types.ts` as `Events`, keeps the catalogue in its context, and follows selected earthquake revisions. Checks, changes and inputs are the file's own functions; they receive XState's `context` and `event`, and the props. A change that returns an object updates the context. `export const context` gives what the flow remembers, from the props the component first rendered with (`input`).
- The props are the folder's prepared props: the props layer runs first, and the flow, the handlers and the render all take its output. Without a props layer, they take the render's own values. The flow takes the props it started with, as XState takes an actor's `input`: the machine is built once per mount, so a new props object does not replace the actor. A flow follows changing read data through its `read` events.
- `state.ts` gains, where it is, `useStatechart(props)`; the render reads it as `state`: one boolean per state (`state.picking`), the `context`, and `send`. Its handlers get `state` too. XState's own hooks hold the actor for as long as the component lives, and an event that changes nothing renders nothing. An action says that it changes nothing by returning `undefined`: then no assignment runs, XState keeps its snapshot, and nothing renders. An action that returns an object assigns it, even when its values equal the current ones, so the component renders again with no change. Return `undefined`, for example, when the same refused move repeats.
- `export const persist = true` keeps the flow for the tab. On every change, `useActorRef`'s observer saves XState's persisted snapshot (`getPersistedSnapshot`) in `sessionStorage`, under the folder's path and a hash of its `state.ts`. When the component mounts again, in the same tab or after a reload, XState restores the flow from it and restarts its running invocations; a flow saved by another version of the file is not restored. What a flow that persists remembers must be data only, since XState saves it as JSON: connections and functions stay outside persisted context. Seismic persists catalogue snapshots and its selected details as data. Without the export, the flow starts anew on every mount.
- An event, `always`, `onDone` and `onError` name one transition or a list of them, as XState takes them: XState takes the first whose check passes, and each check and change in the list receives the props. In this draft a state has one invocation, and a transition one change.

### Styles and skins

Declare a stylesheet in `style.ts` or `style/index.ts`. Each style and each `style/skins/<name>/index.ts` exports a function:

```ts
import { css } from "framework";

export default () => css`
  & {
    display: grid;
  }
`;
```

The runtime calls the function. The compiler scopes its rules to the folder's class. A style can keep `export const scope = "global"` for document-wide rules.

Styles cannot concatenate rules with `+`. A skin returns its own rules. Put declarations shared by every skin in the folder's style. Keep declarations exclusive to some skins in those skins. This preserves independent layouts, such as Atelier. CSS provides composition through its cascade, `@import`, and `@layer`.

The document declares `@layer reset, styles;` once. The inline document reset occupies `reset`. Folder styles and active skins share `styles`. The runtime inserts shared styles before skin sheets. Normal selector specificity and source order compose their rules. Separate layers for styles and skins would make a generic skin rule override a specific component state. A skin switch leaves the folder style active. Global styles keep global rules, and explicitly scope any component rules.

Static folders install base styles when imported. Both a split route's render module and its lazy error module install component-scoped styles and register skin loaders on first load; global styles install only with the route render chunk. Generated modules call `framework/runtime/style.ts` and `framework/runtime/skins.ts` directly. The document has no installer or style event. Storybook copies only the document reset.

Every skin loads on demand through dynamic `import()`, grouped by static reachability and skin name during production builds so inactive skins stay out of startup bundles. A Redux Toolkit listener follows `settings/style/skin` (after session rehydration) and loads the selected skin through TanStack Query. The runtime keeps one style element for each folder and skin, updates it when the module arrives, and disables the previous skin with `media`. Subsequent switches back to a loaded skin reuse the cache synchronously with zero downloads and zero component renders.

A folder follows the stored skin before its first render (`prepareRoute` and split route loaders await active skins and translations before rendering). An unavailable selection uses its default skin. Without a default, the runtime installs an empty selected sheet. The shared style stays active. Hot disposal removes the listener. A hot skin edit updates only the selected skin. A hot style edit calls the new style function and updates the shared sheet.

Root sets `data-mode` from the saved color mode. Each root skin owns its base variables and its mode overrides, which descendants inherit. Mode changes use the same stylesheets and the regular session selector. The preview supplies Root's class and mode for isolated stories. Before the app mounts, prepaint reads the saved skin and mode and applies the matching document canvas and route hue in the reset layer.

The modal uses React Aria's `UNSAFE_PortalProvider`. Its `getContainer` calls a named DOM query in the modal's `helpers/portal.ts`. The portal enters the existing Root element and inherits its theme variables. No ref or effect holds the container. A dialog route scopes its local root rules to the inner `.react-aria-Modal`. Those rules never paint the overlay. The modal's skin owns the backdrop.

React DOM holds content back for a while after a placeholder shows or hides, so that boundaries whose data arrives close together appear together. The framework sets that hold to 10 milliseconds at build time, instead of React DOM's 300 (`plugin/throttle.ts`).

### Markup names what a piece is

A component's class is its path, which the framework gives it. Nothing else in the markup is a class, a variant or any other word for how a piece looks. A piece is named by what it is, in four vocabularies, and the skins style those names:

- HTML's elements: `hgroup`, `menu`, `search`, `fieldset`, `data`, `meter`, `progress`, `time`, `small`.
- ARIA's roles and states: `role="alert"`, `"note"`, `"status"` and `"timer"`, `aria-busy`, `aria-current`.
- react-aria's anatomy: its default classes, its `slot`s (`slot="close"`) and its data states.
- schema.org's microdata: an item is `itemscope` with an `itemtype` (`Product`, `Offer`, `Review`, `Person`, `ReplaceAction`…), and each piece of it names its place with `itemprop` (`name`, `price`, `availability`, `ratingValue`, `potentialAction`, `actionStatus`, `error`). An enumeration's value is a link: `<link itemprop="availability" href="https://schema.org/LimitedAvailability">`.

What follows from the names:

- A command holds the action it performs, as schema.org names it (`CreateAction`, `UpdateAction`, `DeleteAction`, `ReplaceAction`). The skin draws its glyph from that type, and a command that deletes is the dangerous one.
- A notice is an `alert`, a `note`, or the `status` of an action, with its `actionStatus` (failed, completed, active). Its glyph and colour follow.
- The last command of a dialog's footer, or of what a notice offers, is the step forward.
- Glyphs, placeholders and spinners are drawn by the skins, never written in the markup. A placeholder is its element waiting (`aria-busy`); each skin says which of its shapes wait.

[`microdata/check.ts`](microdata/check.ts) checks the microdata of a page against one release of schema.org, pinned in [`microdata/vocabulary.json`](microdata/vocabulary.json) (`node framework/microdata/write-vocabulary.ts` writes it). It reports:

- a type or a property schema.org does not have, or has only as pending or superseded;
- a property the item's type does not take;
- a property outside any item;
- an item or an enumeration value a property does not take.

It has no imports, so a page can run it as it is. Its unit tests run it (`microdata/check.test.ts`); no end-to-end flow runs it on the pages yet.

### Types of injected arguments

Nobody writes them. The TypeScript plugin shows TypeScript each layer file with its first parameters annotated:

| File                | Functions annotated           | With                                                                                 |
| ------------------- | ----------------------------- | ------------------------------------------------------------------------------------ |
| `render`            | the default export            | the prepared values, `className`, direct language values, and `routes.data`          |
| `handlers`          | every named export            | the output of `props.ts`, or the render's values without one, and `state`            |
| `props`             | the default export            | the folder's declared `Props`, with `className`, `routes.data`, `intl`, and `locale` |
| `async`             | the default and named exports | the services, plus `params` and `search` for the default read                        |
| `services/**/index` | every export                  | the clients and the services                                                         |
| `clients/*/index`   | the default export            | `env`                                                                                |

The services and clients in those types are the app's, read from the folders. Hovers show what things are, not how the types were computed: `services: { exchangeRates: { weekly: () => Promise<Rate[]> } }`. An app declares its `Env` and `Entity` by augmenting the runtime's interfaces (`src/env.d.ts`). In editors, positions are mapped back to the file as written.

The command-line type check also runs unsafe-value lint rules with the injected types. It reports where an unchecked value is used in the original source.

The Vite plugin writes one declaration per component folder into `.framework-types/` (git-ignored), including react-intl’s message registry from FormatJS’s parser, and rewrites it when `i18n.ts` changes. `include` loads every registry augmentation; `rootDirs` and `paths` merge declarations with the sources, so `./components/filters` and `@/components/…` resolve.

## Mistakes it names

Every convention mistake that would otherwise fail silently, or far from its cause, is named by file and rule (`shared/folders.cjs`, `problems`). The dev server and the build show them as warnings, and `npm run typecheck` fails on them:

- a function layer, client or service index, or session slice index or reducers file with runtime exports other than `export default (...) => …` and `export const name = …`; type exports stay allowed outside service files.
- a layer file in the wrong case (`State.ts`: "rename to state.ts");
- a folder with `async`, `state` or other layers but no `render`, which is then not a component;
- a folder with both `render` and `index`, whose render is then not used;
- a client folder with no `index`;
- JSX outside a component folder's `render.tsx` under `components/`, `services/` or `clients/`;
- `createElement` outside a plain `.ts` file. Use JSX in components.
- a second component in one of those files: JSX outside its default export, or an element whose tag is a component declared in the file.
- an inline `on…` arrow or function expression in a `render.tsx`: move it to the folder's `handlers.ts`.
- a `handlers.ts` export named for an event (`onPress`, `handleClick`): name it for what it does.
- a `handlers.ts` export whose dependencies cannot be read: a parameter that is not destructured or has a rest element, or an export that is not a function written in the file. Write `({ state }) => (event) => …`.
- an `i18n.ts` whose default export is not an object literal of strings, functions and objects of them, so its messages cannot be read without running it, and a message that is not valid ICU;
- a translation that misses a message, names one `i18n.ts` does not have, translates a function, or loses or adds an argument or a tag (`"components/catalogue/paging/page" loses {pages}`), and translations in a folder with no `i18n.ts`.

Skins are read with the same parser as renders, so `import X, { y }` from a component is an error that says why, not a function inside CSS.

## Editors

The plugin loads in any editor that runs TypeScript through tsserver, once tsserver can find it. tsserver loads a tsconfig's plugins only from its own install, or from the "plugin probe locations" it is given. In VS Code that leaves two ways:

- **The project's TypeScript.** Run "TypeScript: Select TypeScript Version" and choose "Use Workspace Version". The plugin then loads from the project's `node_modules`, where `npm install` links it (`framework-typescript-plugin`).
- **VS Code's own TypeScript, with a user setting.** Add the project's folder to `typescript.tsserver.pluginPaths` in the user settings. The setting is machine-scoped, so a workspace cannot set it.

Either way, plain `tsc -p .` does not load plugins, and reports the injected arguments as implicit `any`. That is why `npm run typecheck` runs `typescript/check.cjs`.

After a change to the plugin's own files (`framework/typescript/`), run "TypeScript: Restart TS Server": tsserver loads a plugin once.

## Tests

- `runtime/__tests__/`: the idle signal, the async layer, components (what re-renders and what does not), and the data layer. `npx vitest run framework`.
- `shared/folders-exports.test.cjs` and `shared/folders-layers.test.cjs`: the convention checks. `node --test`.
- `typescript/diagnostics.test.cjs`, `typescript/check-services-session.test.cjs`, `typescript/layer-types.test.cjs`, `typescript/folder-routes.test.cjs` and `typescript/transform.test.cjs`: the diagnostics, types and annotations the TypeScript plugin inserts. `node --test`.

### Lint

`npm run lint` runs the React Hooks rules over the runtime and the app. `npm run lint:slop` runs Cloudflare’s type-aware Oxlint preset, the generic Anti-Slop rules, and the Effect rules for the compiler. Both run through `npm run check`.

Explicit `any` and inline check-suppression directives are errors in handwritten code, tests, and generated files. The type check scans syntax and comments directly. TypeScript also checks dependency declarations.

## Not in it, or open

- **Typing:** ESLint and Vitest do not load the TypeScript plugin, so a test file gets the injected types only through `check.cjs`. The language-service requests the plugin does not map (outlines, formatting, refactors) see the file as written.
- **Skins:** a skin overridden for a subtree; removing CSS with the last instance.

### Failed permissions and unknown addresses

```tsx
// src/components/app/routes/*/render.tsx
import { Link } from "react-router";

export default ({ i18n: { title, products } }) => (
  <section>
    <h2>{title}</h2>
    <Link to="/products">{products}</Link>
  </section>
);

// src/components/app/routes/orders/error.tsx
import Failure from "@/components/app/components/failure";

export default ({
  i18n: {
    failed: { message, retry, title },
  },
  resetErrorBoundary,
}) => (
  <Failure
    message={message}
    onRetry={resetErrorBoundary}
    retryLabel={retry}
    title={title}
  />
);
```

A `routes/*` folder supplies React Router's catch-all path inside its owner's outlet.
The folder's error boundary surrounds its permission provider as well as its render.
A failed permission read therefore reaches that folder's error layer. A split error module does not mount its permission provider again. A split route's
`errorElement` also handles a failed permission loader inside the frame.

### Failure notifications

```ts
// A failure without an inline recovery statement uses the same pipeline.
import { report } from "framework";

export const notify = (error: Error) => report(error, { surface: "write" });
```

React’s root `onCaughtError` and `onUncaughtError` callbacks and TanStack Query’s query and mutation cache `onError` callbacks call `errors.report`. That function dispatches a `failure` event on the shared `failures` target. A built-in listener puts eligible errors in React Aria’s `UNSTABLE_ToastQueue`, exported as `toasts`. The app renders `UNSTABLE_ToastRegion`, `UNSTABLE_Toast` and `UNSTABLE_ToastContent` with translated messages and a dismissal button. The queue retains the original Error object. Equal notifications, matched by error name and message, collapse into one. The queue’s public subscription also collapses queued duplicates when they become visible. It shows at most three notifications, with the public demo’s eight-second timeout and manual dismissal. React reports a failed first read through its error layer with `inline: true`. Router error elements also report inline. Both still reach every failure observer, and neither adds a toast. The query cache reports only failures with existing data (`query.state.data !== undefined`), so background failures add a toast while the stale answer stays visible. The mutation cache continues to report failed writes because they do not throw to error layers by default, as explained in the [TanStack Query Suspense docs](https://tanstack.com/query/latest/docs/framework/react/guides/suspense#throwonerror-default). This follows the maintainer’s [background error guidance](https://tkdodo.eu/blog/react-query-error-handling#putting-it-all-together), listed in [TanStack Query’s community resources](https://tanstack.com/query/latest/docs/community-resources). The error carries a non-enumerable delivery mark, so the pipeline reports each extensible error object once. Non-extensible errors cannot carry that mark.

The region and each notification use their folder’s injected class with the default, saas, or atelier skin in either color mode. The demo portals the region under Root so notifications inherit the active skin’s tokens. The region stays at the bottom inline end of the viewport, above the modal overlay. Its bounded height leaves the header controls clear. Pointer events pass through gaps, while each toast keeps its dismissal button interactive. Blueprint has no toast skin.

Error layers still render and retry in place. Toasts show failures without an inline statement. No recovery reloads the page. A background failure can show a toast while the last successful query data remains visible. Kraken and earthquake connection failures, failed catalogue polls, and failed earthquake detail requests also report through their library failure callbacks.

### Route loaders wait for critical reads

```ts
// src/components/app/routes/products/async.ts
import { read } from "./helpers/query";

export default ({
  search: { category, order, page, q, sort },
  services: {
    products: { search },
  },
  signal,
}) => search(read({ category, order, page, q, sort }), signal);
```

```tsx
// Navigation keeps ordinary React Router links.
<Link to="/products">Products</Link>
```

```tsx
// src/components/app/routes/report/render.tsx
import Rates from "./components/rates";

export default ({ i18n: { abstract, title } }) => (
  <article>
    <header>
      <h2>{title}</h2>
      <p>{abstract}</p>
    </header>
    <Rates />
  </article>
);

// src/components/app/routes/report/components/rates/async.ts owns this local read.
```

The consumer keeps its route files, service operations, placeholders, and access rules.
The frame reads `routes.navigation` for `aria-busy`.
The framework generates the loader. Consumers do not write another read path.

A critical read is the route folder's own finite read. The route's access rule is also critical.
A loader checks every ancestor access rule before starting its protected read. A route without its
own finite read or access rule gets no loader. Its matched ancestors still run their access loaders.
Every descendant keeps its own placeholder, including unconditional children. Report therefore
has no loader: its static header paints while `components/rates` reads. Live reads keep local placeholders
and do not delay navigation. The compiler recognizes exported `stream` configurations and service
operations with asynchronous iterator return types. Export `stream` when a live result's type is opaque.

React Router starts separate `lazy.loader` and `lazy.Component` imports for the matched route.
The compiler writes `loader.js` under `routes/<component path>/` in the configured declaration directory.
The loader imports read preparation, without importing the view. Its queries run beside the view import.
The previous page remains visible until the module and every missing critical answer are ready.
The frame reports loading through React Router's navigation state throughout this wait.

Loader preparation selects parameters from `params` and search values from `request.url`.
It evaluates the selected flags through the OpenFeature client. Authored defaults remain in the read.
React Router's per-navigation context carries clients and prepared services. The loader and view use
one query-options builder and identical keys. The view's existing `Hold` observes the cached answer,
without another request on mount. Focus refresh and later query updates retain their existing behavior.

Loaders call `ensureQueryData` with `revalidateIfStale: true`. Missing data delays navigation and exposes
read failures. Cached data returns immediately. Stale data refreshes in the background. A temporary
observer retains that background request until it settles. Native Router revalidation also applies
to search navigation, including changes to search values the read does not select.

Each loader checks its route's access rule and every ancestor rule before protected reads.
These checks reuse permission preparation and the pure rules. Parallel parent and child loaders
cannot bypass ancestor restrictions. Refused access starts no protected loader read, and the existing
render remains responsible for the refusal UI. Permission preparation uses the existing Suspense
query's one-second freshness minimum and avoids another permission read on view mount.

For each critical query, the loader subscribes a TanStack `QueryObserver` and awaits its first result.
It releases ownership when the request settles or the Router request aborts. TanStack cancels consumed
signals after the last observer leaves. Shared observers can continue their request. Pass the injected
`signal` to service and transport operations so departure can stop their work.

A failed route import also aborts its pending critical reads.
A failed loader reaches the route's existing error layer. Retry invokes Router revalidation and
runs the loader again. An initial visit has no previous page. Router's `HydrateFallback` renders the
destination's authored placeholder or generated interim content while its critical data loads.
The placeholder module can load lazily. Routes without a placeholder leave that area empty.

A custom `FrameworkRouter` factory must forward the supplied options, including `getContext`:

```ts
import { createMemoryRouter } from "react-router";

export const create = (routes, options) =>
  createMemoryRouter(routes, { ...options, initialEntries: ["/products"] });
```

The supplied Storybook router already forwards these options. Tests cover generated inputs, access
order, cache policy, cancellation, initial placeholders, Retry, module isolation, and byte budgets.
The strict byte guard counts every static dependency downloaded by both route entries, excluding
chunks already loaded at startup. It checks raw and gzip bytes and preserves unrelated-route code.

### Writes and pending handlers

A service with writes declares `writes.ts` beside `index.ts`. Its default export is
a pure function that returns descriptors. Each descriptor names its write and its
affected reads by operation reference. Imports can use aliases. The function
delays those references until the service has initialized.

```ts
// src/services/products/writes.ts
import { replace, revise } from "./helpers/stock";
import { get, search, setStock } from "./index";

export default () => [
  {
    operation: setStock,
    reads: [
      { operation: search, update: replace },
      { operation: get, update: revise },
    ],
  },
];
```

By default, each `reads` entry makes that operation's folders stale and supplies
its optimistic update. The update receives a cached folder answer, followed by
the write's arguments. It returns a new answer without changing the previous answer. The
catalogue's answer contains `[page, categories]`. Its `replace` function changes
matching products in the page and retains the categories. An answer of another
shape makes the updater fail during preparation. The detail's `revise`
function changes the matching product and retains its other fields.

The plugin derives affected folder paths from each default read's service
references during the build. Consumers name no query keys. The framework calls
TanStack Query's `useMutation`. Its `onMutate` cancels affected reads and prepares
all updates before it calls `setQueryData`. For each query key, matched with
TanStack Query's `hashKey`, updaters run in `reads` order. Each updater receives
the answer returned by the previous updater for that key. The runtime applies
each final answer only after every updater returns. A failed updater applies no
changes and prevents the write request. Its error names the read operation and the full
folder query key, and retains the original error as its cause. Updaters must stay
pure. The runtime does not clone their inputs.

**Recovery policy: invalidate without snapshot restoration.**
TanStack Query documents [refetching to recover the server state](https://tanstack.com/query/latest/docs/framework/react/guides/optimistic-updates#via-the-cache).
The runtime stores no rollback snapshots. A refusal cannot restore an older
answer over a newer write or read. This also applies to reads without `update`.
Its `onSettled` calls `invalidateQueries` after success or failure by default.
TanStack Query
[refetches active queries by default](https://tanstack.com/query/latest/docs/reference/QueryClient#queryclientinvalidatequeries).
An active reader waits for the server to correct a refused value. An inactive
reader retains its stale optimistic value until its next read. A failed refetch
also retains that value. If an older write fails before a newer write succeeds,
the active value can change to the server's old value, then change again when the
newer write settles. This choice keeps concurrent requests and adds no journal.

**Build check limit.** The existing type program checks authored modules and
injected service parameters. It does not connect updater arguments to affected
folder return types. The service transform only parses each file and derives
dependency paths. Its generated hooks receive lint checks, not project type
checks. Rejecting incompatible updater targets needs a new check across these
types, and the framework has none yet. Runtime preparation reports the
mismatch.

A read entry with `reset: true` gets `resetQueries` instead: its cached
answers go, and the next render waits for a new answer. The auth service resets
`permissions` on sign-in and sign-out, so the previous identity's grants never
render.

Set `invalidate: false` on a read entry when its `update` supplies the answer.
Settlement then skips `invalidateQueries` for that entry after success or failure.
The default stays unchanged. `reset: true` still takes precedence.
Normal query refetches, including focus and explicit invalidation, still apply.

TanStack Query retains its defaults for finite reads. There is no
additional cache or retention period. The mutation cache reports each failure
through the existing toast queue. The handler then recovers in place.

A folder supplies its operation in `async.ts` and calls it from `handlers.ts`:

```ts
// async.ts
export const setStock =
  ({
    services: {
      products: { setStock },
    },
  }) =>
  (id: number, stock: number) =>
    setStock({ id, stock });

// handlers.ts
export const addOne =
  ({ async: { setStock }, id, stock: { count } }) =>
  () =>
    setStock(id, count + 1);
```

The framework calls each handler first. If its result is a promise, the framework
tracks that promise with React's `useTransition`. A synchronous handler starts no
transition. The transition remains pending until the promise settles. The render
reads that flag by the handler's name. Neither consumer file calls a hook:

```tsx
export default ({
  handlers: { addOne },
  i18n: { add },
  pending: { addOne: sending },
}) => (
  <button
    aria-busy={sending}
    aria-label={add}
    disabled={sending}
    onClick={addOne}
    type="button"
  >
    +
  </button>
);
```

```tsx
export default ({ failed: { submit: problem }, handlers: { submit } }) => (
  <form onSubmit={submit} noValidate>
    {problem && <p role="alert">{problem.message}</p>}
    <button type="submit">Save</button>
  </form>
);
```

A render can read `failed` by handler name. An explicit `failed` marker opts
into inline failures. An opaque props parameter keeps toast delivery. TanStack Query's `useMutation` keeps
the latest handler error and clears it when the next operation starts. React's
`useTransition` still supplies `pending`. The compiler passes each consumed
handler's ownership to its named operations and service hooks. Their mutations
carry that ownership in TanStack Query's `meta`. The mutation cache still calls
`errors.report`, which dispatches the existing failure event. The toast listener
omits events marked inline. The handler consumes the mutation's rejection after
the cache reports it. `run` completes the transition, and `recover` still reports
uncached transition failures. The delivery mark deduplicates nested write errors.
Both mutation functions use `errors.toError` before the cache reports a rejection.
The render therefore receives an `Error` or `null`, including plain-value rejections.
A handler whose failure the render does not consume keeps its toast.
For XState operations, an explicit `onError` on every invocation owns recovery
in the chart. The compiler marks those mutations inline through the same metadata.
The chart retains its error state and notice.

When a folder has `state.ts`, its flow owns the asynchronous work. Handlers retain
their direct calls, and the render reads the flow's state flags instead of
`pending` or `failed`. A handler must return its operation's promise for transition tracking.

The catalogue exposes both stock buttons to every person until flags and
grants exist. Minus is disabled at zero. Both buttons are disabled while
one write runs. Each button has English and Brazilian Portuguese messages.

DummyJSON returns the changed product but does not retain the write. A subsequent
read, including the read after invalidation, can restore the server's original
count. A local overlay remains planned. This implementation supplies no overlay.
The e2e fixtures retain writes, so their later reads verify the durable case.

### The person and browser cookies

The signed-in person is server data, outside the session store. The header's
`components/app/components/session/async.ts` asks `auth.profile` for `GET /auth/me`.
A 401 becomes a guest. Other read failures use that folder's error layer and its
in-place retry. `auth.permissions` derives a separate snapshot from the profile's
role. Its table stands in for a backend endpoint that DummyJSON does not provide.
It grants guests product reads. It implements no folder access rules.

`auth.signIn` and `auth.signOut` are writes. Their adjacent `writes.ts` makes both
profile and permissions reads stale through invalidation. Handlers return their
promises, and the header reads `pending.signIn` and `pending.signOut`. Failed
writes reach the existing failure pipeline. A consumed handler failure stays in the form. The buttons recover without a page reload.
The header supplies English or Brazilian Portuguese failure messages to sign-in,
so the mutation reports a translated error. A full sign-in form remains planned.

The shared HTTP helper uses Ky 2.2.0. It retains `get` and `patch` for existing
services. Ky retries GET network failures, 429, and 5xx responses twice. The
backoff starts at 400 milliseconds, doubles, and uses 50–100 percent jitter.
`Retry-After` controls the delay when present. Successful responses still pass
boundary validation. POST and PATCH server failures never repeat a write.

DummyJSON requests use `credentials: "include"`. Its `afterResponse` hook sends
one cookie-only POST to `/auth/refresh` after a 401. A successful refresh repeats
the original request once, with its method, body and abort signal. A refused
refresh or a second 401 ends the request. Login and refresh cannot recursively
refresh. No consumer reads, stores, or copies a token. Login and refresh response
bodies remain unread. The browser handles the server's cookies.

`VITE_API_URL` selects DummyJSON's address. The default remains
`https://dummyjson.com`. A relative `/api` address keeps API requests on the page's
origin. The e2e fixtures answer there and set an HttpOnly, SameSite=Lax fixture
cookie. Their auth, products, stock and orders handlers share that address.
Run the browser suite with `VITE_API_URL=/api npm run e2e`. An existing server
selected with `E2E_URL` must also use a build with `VITE_API_URL=/api`.

On another site, browsers can block DummyJSON's cookies. Sign-in therefore checks
`/auth/me` after login. If cookies cannot establish a profile, sign-in reports a
translated message and retains the guest. It never uses a token fallback.

DummyJSON [documents login, profile and refresh](https://dummyjson.com/docs/auth),
but provides no documented logout endpoint. The demo's sign-out sets only a
`dummyjson:guest` preference in the platform's `sessionStorage`. Profile then
returns the guest without using the server cookies. A verified sign-in removes
that preference. It survives a reload in that tab and contains no person or token.
This local sign-out cannot revoke or delete DummyJSON's server cookies. A new tab
can still authenticate with them. A backend logout endpoint must replace this
limitation when one becomes available. The framework session store holds neither
the person nor this preference.

### Folder access

A component folder may declare `acl.ts`. Its pure default export receives `acl`, the backend permission snapshot from `services.auth.permissions`. It returns a boolean:

```ts
export default ({
  acl: {
    grants: { orders },
  },
}) => orders.includes("read");
```

The framework reads the snapshot through TanStack Query and provides the decision through React context. Component layers read `acl.allowed`. A folder without a rule inherits its nearest parent's decision. A nested rule replaces the decision for its subtree. With no ancestor rule, `acl.allowed` is true. Consumers write no hooks, contexts or providers.

The permission snapshot shares one query. The auth service's declared writes reset it, so sign-in and sign-out update mounted decisions and clear grants cached for a previous identity. The TypeScript plugin types the snapshot from the auth service and types each layer's decision as a boolean.

The rule supplies a decision. The render chooses what to show, including its refusal messages. Put restricted children inside a condition on `allowed`. Those children's reads start only when they show. The Orders route keeps its outlet outside that condition, so a refused deep link still shows the dialog's shell and its own refusal message.

### Presentational forms

A form belongs to the component's UI. It has no connection to session slices. A
component can contain zero, one, or several folders under `forms/`. These folders
are never component folders or layers. Each form declares its complete initial
fields in `index.ts` and one Effect schema in `schema.ts`. A sub-folder represents
only a nested value. The sign-in has no nested value:

```ts
// components/app/components/session/forms/sign-in/index.ts
export default { password: "", username: "" };
```

```ts
// components/app/components/session/forms/sign-in/schema.ts
import { Schema } from "effect";

export default Schema.Struct({
  password: Schema.String.check(Schema.isNonEmpty({ message: "missing" })),
  username: Schema.String.check(Schema.isNonEmpty({ message: "missing" })),
});
```

```ts
// forms/sign-in/options.ts
export default { mode: "onTouched" };
```

A form can export RHF options from `options.ts`. The TypeScript plugin checks the
object against RHF's `UseFormProps`, excluding `defaultValues`, `resolver`, and
`shouldUnregister`. The framework owns those three options. The compiler spreads
consumer options first into the configuration shared by `createFormControl` and
`useForm`. Without `options.ts`, RHF retains its defaults.

The compiler creates each form with React Hook Form's `createFormControl` in a
lazy `useState` initializer. It passes the initial fields as `defaultValues`,
an async RHF resolver, and `shouldUnregister: true`. On each validation call,
the runtime copies the submitted values with `structuredClone`, so pending
submits retain their own values. It imports `@hookform/resolvers/effect-ts` and the form's `schema.ts`
with `import()`, then validates with `effectTsResolver`. The module system retains
these modules after the first validation. The schema's type-only import remains
in the type transform. React Hook Form stays on the startup path. The plugin and
Storybook keep both RHF and the resolver in their pre-bundle lists so the first
validation does not cause a development reload. A sibling runtime
component calls `useForm` with that control and the same options, then returns
`null`. Its mount effects leave the consumer at one render. The component's
layers receive the same stable `forms.signIn` binding. Folder names
use camel case. `fields` has React Hook Form's dot paths. TypeScript derives the
field paths from the declared defaults, restricted to the schema's encoded input.
A schema field without a default has no binding. Submit values follow the schema's
decoded output. Discovery rejects form folders with the same camel case name and
names both folders. The consumer calls no hook:

```tsx
import { FieldError } from "framework";

export default ({
  forms: {
    signIn: {
      fields: { username: usernameField },
    },
  },
  handlers: { submit },
  i18n: {
    problems: { username: usernameProblem },
    signIn,
    username,
  },
  pending: { submit: entering },
}) => (
  <form onSubmit={submit} noValidate>
    <label>
      {username}
      <input autoComplete="username" field={usernameField} required />
    </label>
    <FieldError field={usernameField}>{usernameProblem}</FieldError>
    <button aria-busy={entering} disabled={entering} type="submit">
      {signIn}
    </button>
  </form>
);
```

The native `field` marker accepts a binding identifier on `input`, `select`, or
`textarea`. The build transform replaces the native tag with `RenderControl`.
The TypeScript transform removes the marker from native JSX for type checking.
The runtime leaf creates the same native element and calls
`binding.form.register(binding.name)` after the consumer's props and spreads.
A separate `name`, `ref`, `onChange`, or `onBlur` causes a build error. A component
such as `FieldError` keeps its ordinary `field` prop.

```tsx
<FieldError field={priceField}>{priceProblems}</FieldError>
// priceProblems = { default: "Enter a price above zero.", missing: "Enter a price.", number: "Use digits for the price, for example 19.99." }
```

Each schema check uses Effect's message annotation as its key, for example
`Schema.isNonEmpty({ message: "missing" })`. `effectTsResolver` preserves that
key in RHF's error message. `FieldError` accepts one React message or a message
record with a required `default`. It selects the issue's own key, then `default`.
It subscribes through RHF's `subscribe` and React's `useSyncExternalStore`.
The string snapshot updates when the issue changes while the field stays invalid.
Typing does not render the owning component.

```tsx
<input field={priceField} aria-describedby="price-hint" />
<FieldError field={priceField}>{priceProblems}</FieldError>
```

The binding supplies `aria-invalid`, `aria-errormessage`, and `aria-describedby`.
It appends the error ID to a consumer's existing description while invalid.
React's `useId` gives each mounted form its identifier. Both leaves derive the
same field message ID. Consumers supply no message ID. The binding uses RHF's
registration ref, so RHF retains its normal first-invalid-control focus behavior.
`FieldError` renders a span without an alert role. After submit, the focused
control exposes its associated message to the screen reader.

The UI calls a handler. Each form exposes `{ control, fields, submit }`: `control` is the
mounted RHF control for programmatic reads or resets, and `submit` wraps RHF's `handleSubmit`
so it accepts native form submit events, React Aria press events, keyboard events, or direct
calls. It validates before it passes decoded values to the callback. A returned promise keeps
the handler's transition pending until validation and the callback settle:

```ts
import enter from "./helpers/enter";

export const submit = ({
  async: { signIn },
  forms: {
    signIn: { submit },
  },
  i18n: { cookiesBlocked, refused },
}) => submit(enter.bind(undefined, signIn, { cookiesBlocked, refused }));
```

Bindings live for the mounted form. Initial defaults are static. RHF keeps the
values after a refused operation and uses the form's configured validation
modes. `shouldUnregister` removes values when their controls leave. The sign-in
therefore clears credentials after success, as the previous form did. This first form does not define changing defaults, collection edits,
reset controls, or connections to higher component levels.

## Diagnostics

The build, framework check, and editor share the rules below. Each diagnostic
includes its source file, line, column, stable rule name, explanation, and repair.
The editor reads the current file snapshot, including unsaved edits.
Ordinary TypeScript diagnostics remain available.

| Rule                         | Broken code                                                                           | Smallest repair                                                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `framework/consumer-hook`    | `import { useNavigation } from "react-router"; export default () => useNavigation();` | Read `routes.navigation` in the layer's parameter.                                                                                    |
| `framework/routes-key`       | `export default ({ routes: { href } }) => href;`                                      | Use a hook key callable without arguments, such as `navigate`. Ask for a framework layer or marker for hooks with required arguments. |
| `framework/field-conflict`   | `<input field={username} name="manual" />`                                            | Remove `name`. The binding supplies `name`, `onBlur`, `onChange`, and `ref`.                                                          |
| `framework/field-conflict`   | `<input field={username} {...{ name: "manual", onChange: handle }} />`                | Remove the conflicting keys from the literal spread. The diagnostic names the first conflicting key.                                  |
| `framework/field-binding`    | `<input field="username" />`                                                          | Destructure the form field and use `field={username}`.                                                                                |
| `framework/field-binding`    | `<input field={username} field={password} />`                                         | Keep one `field` attribute. The diagnostic marks the second attribute.                                                                |
| `framework/service-scope`    | A sibling reads `services.billing.invoices` owned by Report.                          | Use a service in this folder or an ancestor. The diagnostic marks the unavailable key.                                                |
| `framework/service-conflict` | `services/billing/index.ts` exports `invoices` beside `services/billing/invoices/`.   | Rename the export or the sub-folder. The message names both paths.                                                                    |
| `framework/marker-shape`     | `export default ({ search }) => search;`                                              | Use explicit names, such as `search: { days }`. Remove rest bindings and computed keys.                                               |
| `framework/callable-export`  | `render.tsx` contains `export default {};`.                                           | Default-export an arrow function, or rename a helper file.                                                                            |
| `framework/route-parameter`  | `params: { id }` has no ancestor `routes/:id/` folder.                                | Remove `params.id`, or place the layer below `routes/:id/`.                                                                           |

The marker rule checks `params` and `search` in route-aware layers. It also checks
`acl` in reads and statecharts, and `forms` in statecharts. Bindings can use aliases
and defaults for individual names. Each marker must contain explicit property names.
The callable rule checks `render`, `async`, `state`, and `acl` layer files, including
folder layers at `<layer>/index.ts`. The framework requires a direct default arrow.
A read or statechart can be absent. Named async operations and module effects remain valid.
The route-parameter rule uses only ancestor `routes/:name` segments in the file path.
Ordinary component names and descendant routes do not declare parameters.

React Router declarations determine the route hook keys. The types and build use
the same mapped type. Required hook arguments exclude a key automatically.
`routes.data` and `routes.outlet` retain their existing folder rules.

Consumer source, including helpers, cannot call or define hooks.
The rule resolves lexical bindings with TypeScript. It follows named and namespace
imports, re-exports, and variable initializers, including destructured `require`
and dynamic imports. Package exports named `use` followed by a capital letter
are hooks. Only React supplies the hook `use`. Consumer functions with hook names
are also forbidden. Calls and callback arguments receive diagnostics at the
consumer reference. Shadowing parameters and ordinary object methods retain their
own bindings. Resolution stops at values without a static origin.

Tests and stories are exempt when evaluated alone. Production modules cannot
import or re-export test or story modules, including through `require` or dynamic
imports. This boundary also applies to type-only imports. Router hook repairs use
the installed route keys.
Other hooks require a framework layer or marker to supply their values through the layer's parameter.
`framework/no-forbidden-hooks` continues to guard effect and ref hooks in the framework.

The field rules apply to native `input`, `select`, and `textarea` controls.
They inspect explicit attributes and object literal spread keys, including quoted,
shorthand, and computed string literal keys. Identifier spreads such as `{...props}`
remain valid because the rules cannot see their keys.
Custom components retain their own `field` props. Nested services appear at the same paths in generated hooks and injected types. Service diagnostics inspect the current source snapshot and visible service folders. A local and root service with the same path also cause `framework/service-conflict`. The message names both folders. Build, check, and editor report the same rule and authored position.

### Failure observers

Each `src/observers/<name>/index.ts` default export receives `{ failures }` once
before rendering. `failures` is the same platform `EventTarget` for every observer.
The toast queue is exported as `toasts`.

```ts
import type { Failure, Observers } from "framework";

export const log = ({ detail: { error, folder, surface } }: Failure) => {
  console.error(`[${surface}] ${folder ?? "app"}`, error);
};

export default ({ failures }: Observers) => {
  failures.addEventListener("failure", log);
};
```

A `failure` is a `CustomEvent`. Its detail contains the original `Error`, `surface`,
`handled`, an optional `folder`, React's optional `componentStack`, and `snapshot()`.
The surfaces are `render`, `read`, `write`, `chart`, `route`, `handler`, `promise`,
and `resource`. `handled` describes framework recovery. A failed chart still uses
its error layer when no state handles the actor's error.

The snapshot reads the libraries when called. It contains `router` (location and
navigation), `session`, `reads`, `writes`, `flags` (context and evaluated values),
and, for a failed actor only, `chart`. Reads and writes contain keys, status, and
error summaries. Credentials are excluded by property name. Sensitive address
parameters are removed. A consumer controls any further personal data filtering.
Observers keep the original recovery, retry, and browser behavior.

The demo logs to the console and network lab. Its beacon observer sends a failure
summary only when `VITE_FAILURES_URL` is set. It does not collect a snapshot.
