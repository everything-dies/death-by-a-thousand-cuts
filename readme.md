# Death by a Thousand Cuts

[![CI](https://github.com/everything-dies/death-by-a-thousand-cuts/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/everything-dies/death-by-a-thousand-cuts/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@everything-dies/death-by-a-thousand-cuts?color=0969da)](https://www.npmjs.com/package/@everything-dies/death-by-a-thousand-cuts)
[![Node](https://img.shields.io/badge/node-%5E22.18%20%7C%7C%20%3E%3D24-0969da)](#install)
[![License](https://img.shields.io/github/license/everything-dies/death-by-a-thousand-cuts?color=0969da)](license)

**Fragments, not plumbing.** A React framework where product code calls **zero hooks**. Each screen or widget is a folder of small, single-purpose files (`async.ts`, `handlers.ts`, `state.ts`, `forms/`, `i18n.ts`, `style/skins/`, `render.tsx`, `mocks.ts`); you destructure what a file needs (`data`, `state`, `forms`, `acl`, `flags`, `i18n`, `handlers`, `pending`), and a Vite + TypeScript plugin generates the React Router, TanStack Query, XState, React Hook Form, and Redux wiring at build time.

[Creeping normality](https://en.wikipedia.org/wiki/Creeping_normality) describes how a frontend codebase degrades one ad-hoc hook, effect, and escape hatch at a time. The name also references Naked City’s 1992 album [_Leng Tch'e_](<https://en.wikipedia.org/wiki/Leng_Tch%27e_(album)>).

**[Framework specification](framework/readme.md)** · **[Your first feature (7 walkthroughs)](framework/guide.md)** · **[Explainer](https://fernandocamargo.github.io/framework-demo/explainer/)** · **[Manifesto](https://fernandocamargo.github.io/framework-demo/manifesto/)** · **[Scorecard](https://github.com/fernandocamargo/framework-demo/blob/main/perf/scorecard.md)** · **[Live showcase (Stockroom)](https://fernandocamargo.github.io/framework-demo/)** · **[Showcase repo](https://github.com/fernandocamargo/framework-demo)** · **[Storybook workshop](https://fernandocamargo.github.io/framework-demo/storybook/)**

---

## The idea in three code blocks

### 1. Ask by name — no hooks, no cache keys, no `useEffect`

From [`product-row/`](https://github.com/fernandocamargo/framework-demo/tree/main/src/components/app/routes/products/components/product-row) in the Stockroom showcase:

```ts
// async.ts — bind a service operation (no client import, no query key)
export const setStock =
  ({
    services: {
      products: { setStock },
    },
  }) =>
  (id: number, stock: number) =>
    setStock({ id, stock });
```

```ts
// handlers.ts — return the write promise; `pending.addOne` is tracked automatically
export const addOne =
  ({ async: { setStock }, id, stock: { count } }) =>
  () =>
    setStock(id, count + 1);
```

```tsx
// render.tsx — destructure injected inputs; zero hooks, full TypeScript inference
export default ({
  acl: { allowed },
  flags: { stockCount },
  handlers: { addOne },
  i18n: { add, edit, stock: describe },
  pending: { addOne: adding },
  stock: { count, level },
}) => (
  <>
    <data value={count}>{describe({ count, level })}</data>
    {stockCount && (
      <Button isPending={adding} onPress={addOne} type="button">
        + {add}
      </Button>
    )}
    {allowed && <Link to="edit">{edit}</Link>}
  </>
);
```

```ts
// src/services/products/writes.ts — declare which reads a write touches (type-checked)
{
  operation: setStock,
  reads: [
    { operation: search, update: replace },
    { operation: get, update: revise },
  ],
}
```

Result across 68 component folders in Stockroom with **0 hooks** in `src/`: optimistic updates in list and detail views, per-button `pending`, rollback on rejection, targeted revalidation, toast errors, permission gating, feature flags, and typed ICU messages.

### 2. Reach for a hook — the compiler stops you and names the fix

```text
✗ framework/consumer-hook: Read routes.navigation in the layer's parameter.
```

```diff
- import { useNavigation } from "react-router";
-
- export default () => <div aria-busy={useNavigation().state !== "idle"} />;
+ export default ({
+   routes: {
+     navigation: { state },
+   },
+ }) => <div aria-busy={state === "idle" ? undefined : true} />;
```

### 3. Ship a workflow change in `+4 −1` lines

Request on a product editor: _"Somebody else changed the product while I was editing. Pressing Close discards my draft — ask first."_

```mermaid
stateDiagram-v2
  editing --> conflict : save [isConflict]
  conflict --> overwriting : keepMine
  conflict --> editing : takeTheirs
  conflict --> confirmingDiscard : close [isDirty]
  confirmingDiscard --> editing : keepEditing
  confirmingDiscard --> [*] : discard
```

In [`edit/state.ts`](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/routes/products/routes/%3Aid/routes/edit/state.ts) _(illustrative diff on the live file)_:

```diff
       conflict: {
         on: {
-          close: { actions: close },
+          close: [
+            { guard: isDirty, target: "confirmingDiscard" },
+            { actions: close },
+          ],
           keepMine: "overwriting",
           takeTheirs: { actions: reload, target: "editing" },
         },
       },
```

- **Changed:** `state.ts` (+ one case in [`state.test.ts`](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/routes/products/routes/%3Aid/routes/edit/state.test.ts), run with no React mount and no network).
- **Untouched:** markup, handlers, keyboard shortcuts, translations, cache keys, loading flags, effects.

---

## How the build wires a folder

```mermaid
flowchart LR
  A["Component folder (plain files, zero hooks)"] --> B["Vite plugin + TypeScript plugin"]
  B --> C["React 19 + Compiler · Router · Query · XState · RHF · Redux"]
  B --> D["IDE types + compile-time convention checks"]
```

No runtime magic: Vite reads destructured parameters and emits standard hook calls compiled under **React Compiler** and **Fast Refresh**; the TypeScript language-service plugin (`./typescript`) computes exact parameter types for your editor and `dbatc check-types`.

| You write                  | The build wires (zero hooks in `src/`)                                                       |
| -------------------------- | -------------------------------------------------------------------------------------------- |
| `async.ts` + `writes.ts`   | TanStack Query keys, optimistic cache updates, rollback, revalidation, error toasts          |
| `handlers.ts`              | Stable callbacks + automatic `pending.<name>` busy flags                                     |
| `state.ts`                 | XState actor + live `acl`, `flags`, `props` + bound `state.events.*` dispatchers             |
| `forms/<name>/`            | React Hook Form + Effect Schema validation + native `field` wiring + typed `FieldError` keys |
| `i18n.ts` + `style/skins/` | Compiled FormatJS ICU functions + folder-scoped CSS with lazy skin switching                 |
| `telemetry.ts`             | Hierarchical UI trail metadata composed automatically along the component tree and portals   |

### Folder contract

Every concern is a filename beside the others:

| File                      | Declares                                                                                                                 |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `types.ts`                | Props passed by the parent component                                                                                     |
| `props.ts`                | Pure transform preparing values for `render.tsx`                                                                         |
| `async.ts`                | Reads (exposed as `data` / `routes.data`) and writes (`async.<name>`)                                                    |
| `handlers.ts`             | Event handlers with automatic `pending.<name>` tracking                                                                  |
| `state.ts`                | XState workflow (`state.events.*` dispatchers, live `acl`/`flags`/`props`)                                               |
| `forms/<name>/`           | Defaults + Effect Schema (`field` native inputs, typed `FieldError` keys)                                                |
| `acl.ts`                  | Permission rule; descendants read `acl.allowed`                                                                          |
| `shortcuts.ts`            | Keyboard shortcuts exposed to command palettes and hotkey registries                                                     |
| `telemetry.ts`            | `describe` function naming the component in interaction trails and session narratives                                    |
| `i18n.ts` + `<loc>`       | Source messages + locale JSON files checked against ICU arguments                                                        |
| `style/skins/<name>/`     | Folder-scoped CSS with lazy skin loading and light/dark variables                                                        |
| `render/skins/<name>.tsx` | Optional lazy-loaded render-layer override sharing the folder's `props`, `async`, `handlers`, `state`, `acl`, and `i18n` |
| `placeholder.tsx`         | Loading view while a read suspends                                                                                       |
| `error.tsx`               | Error fallback with in-place retry                                                                                       |
| `mocks.ts`                | Prop variations; Storybook auto-generates folder stories with zero hand-written story files                              |

See the [framework specification](framework/readme.md) for every layer (`ui`, `session`, `flags`, `testing`, `storybook`, `microdata`) and [Your first feature](framework/guide.md) for seven compiled walkthroughs.

---

## Install

Requires **Node `^22.18.0 || >=24.0.0`** on macOS, Linux, or WSL (route folders such as `routes/:id` contain a colon, which native Git for Windows cannot check out).

Start with the minimal counter app.

```sh
npx --package @everything-dies/dbatc dbatc init my-app
cd my-app
npm install
npm run dev
```

Choose one package name — both aliases pin the canonical version and expose identical subpaths and CLI commands:

```sh
npm install @everything-dies/death-by-a-thousand-cuts
# or a shorter alias:
npm install @everything-dies/dbatc
npm install @everything-dies/dba1000c
```

### Vite setup

Configure the compiler plugins against your component source root:

```ts
import framework, {
  core,
} from "@everything-dies/death-by-a-thousand-cuts/plugin";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [core({ root: "src" }), framework({ root: "src" })],
});
```

`framework()` automatically aliases `framework` and its subpaths (`framework/ui`, `framework/session`, `framework/flags`, `framework/testing`, `framework/testing/setup`) and configures `optimizeDeps.exclude`, `optimizeDeps.include` and `ssr.noExternal`. The include list pre-bundles the packages that the framework's runtime imports, so `vite dev` serves none of their CommonJS files to the browser. With `optimizeDeps.noDiscovery: true`, the plugin adds no include list, and the app must list those packages itself. Use your chosen package prefix in imports (for example `@everything-dies/dbatc/plugin` or `@everything-dies/dba1000c/plugin`). Runtime entrypoints are built for Vite.

### Test recorder bridge

Enable the [test recorder](https://github.com/everything-dies/this-is-a-test) with `framework({ root: "src", tiat: true })` or `TIAT_BRIDGE=1`. The compiler synthesizes static `data-flow-id`, `data-tiat-item`, and `data-tiat-empty` markers and emits `recorder-manifest.json` with `schema: "tiat-manifest@1"`, an app name, build ID, routes, targets, and lists; the runtime exposes `window.__framework.tiat`. Pass `tiat: { buildId, manifestFile, app }` to set build metadata and the output filename. The app defaults to the project `package.json` name or `"app"`, and the build ID defaults to a generated UUID. The bridge and markers are omitted when disabled, the default.

Production builds use the FormatJS no-parser entry point when the app can resolve it. Use `CORE_RUNTIME_PATTERN` from `./plugin` as the `test` for a Rolldown chunk group that collects the shared framework runtime modules.

Set `"extends": "@everything-dies/death-by-a-thousand-cuts/tsconfig.json"` in your `tsconfig.json` to inherit framework paths and the TypeScript plugin. Add `.framework-types/**/*.d.ts` to `include` alongside your source files and run `dbatc types` to generate declarations. In VS Code, select **Use Workspace Version** for TypeScript to enable injected parameter types, completions, and convention diagnostics.

The [minimal starter](examples/minimal/) shows the complete setup and a counter with a statechart test.

### App startup and test setup

```tsx
import { bootstrap } from "framework";
import Root from "./components/root";

void bootstrap(Root);
```

`bootstrap` prepares the initial route, mounts `Root` into `#root`, and reports startup failures. Both `bootstrap` and `mount` accept an `element` (a DOM element or its ID) and an `onBeforeMount` callback that can be async. Use `mount` to handle startup rejections yourself.

`portalContainer()` from `framework/ui` finds the element with the `ROOT_CLASS` class and returns `null` when it is absent. `Commands` uses it by default. Import the same `ROOT_CLASS` from your package's `/storybook/browser` entry when setting up a Storybook preview.

With `core()` enabled, add `"framework/testing/auto"` to Vitest's `test.setupFiles`. It discovers the TypeScript slices under `store/slices` in the configured source root (`src` by default) and restores the session before the tests run.

### CLI (`dbatc` / `death-by-a-thousand-cuts`)

| Command                           | Purpose                                                                    |
| --------------------------------- | -------------------------------------------------------------------------- |
| `dbatc init <dir>`                | Scaffold a minimal app with a counter and a statechart test                 |
| `dbatc explain <folder> [--json]` | Inspect a component folder’s layers, inputs, bindings, and resolved wiring |
| `dbatc types`                     | Generate folder and framework type declarations                            |
| `dbatc stories --config <file>`   | Generate Storybook stories from component `mocks.ts` files                 |
| `dbatc check-source`              | Verify source conventions across consumer layers                           |
| `dbatc check-types -p <tsconfig>` | Type-check consumer folders through the framework TypeScript plugin        |
| `dbatc check-transforms`          | Compile all folders and verify Vite transform output                       |
| `dbatc check-styles`              | Flag styles and skins that target descendant component markup              |
| `dbatc check-state-tests`         | Require a colocated test for each callable state layer                     |
| `dbatc check-route-e2e`           | Check route coverage in browser specs and flag unconditional skips         |
| `dbatc check-initial-entry`       | Flag calls to injected values on initial state entry and eventless paths   |
| `dbatc dead`                      | Run Knip + mount-graph dead-code analysis across folders and skins         |
| `dbatc scan --root src`           | Report unreferenced framework folders as JSON                              |

`dbatc init` defaults to `@everything-dies/dbatc` and derives the app name from
the target directory. Use `--package <package>` to select an alias or the
canonical package, `--name <name>` to set the app name, and `--force` to allow a
non-empty target directory. Existing scaffold files are overwritten with
`--force`.

The style, state-test, route-coverage, and initial-entry checks accept
`--root <dir>` (default `src`). Route coverage also accepts `--e2e <dir>`
(default `e2e`). Both paths resolve from the current working directory. The CLI
supplies the installed runtime to `check-styles`, which also accepts
`--runtime <file>` to override it.

### Exports

| Subpath                       | Purpose                                                      |
| ----------------------------- | ------------------------------------------------------------ |
| `.`                           | Component runtime, injection types, telemetry, render cycles |
| `./ui`                        | Optional framework UI primitives (dialogs, toasts, banners)  |
| `./session`                   | Session store and persistence                                |
| `./flags`                     | Feature flag snapshots (OpenFeature)                         |
| `./testing`                   | Folder harness and test providers                            |
| `./tsconfig.json`             | Shared TypeScript configuration and framework paths          |
| `./testing/setup`             | Vitest session and failure setup                             |
| `./folders`                   | Folder discovery, route scanning, and layer classification   |
| `./plugin`                    | Vite compiler plugins (`core`, `framework`) and `runtime`    |
| `./typescript`                | CommonJS TypeScript language-service plugin                  |
| `./storybook`                 | Story generation and Storybook Vite integration              |
| `./storybook/setup`           | Storybook Vitest test hooks                                  |
| `./storybook/browser`         | Browser decorators, toolbar globals, and preview helpers     |
| `./storybook/manager`         | Zero-React Storybook manager theme and sidebar helpers       |
| `./storybook/parity`          | Computed-style parity runner (production app vs. Storybook)  |
| `./microdata`                 | Schema.org microdata validator                               |
| `./microdata/vocabulary.json` | Bundled Schema.org `30.1` vocabulary data                    |
| `./eslint`                    | Framework AST ESLint rules (`framework/*`)                   |
| `./oxlint`                    | Anti-slop Oxlint rules plugin                                |
| `./oxlint/effect`             | Effect-specific Oxlint rules plugin                          |

Install optional peer dependencies for the integrations you enable: `./testing` uses `@testing-library/react`; `./storybook` uses `storybook`, `@storybook/addon-docs`, `msw`, and `msw-storybook-addon`; `./oxlint` uses `@oxlint/plugins`.

Use `synchronize` from `@everything-dies/dbatc/storybook/browser` as a
Storybook `beforeEach` hook. It restores the session, applies the story's
`locale`, `mode`, and `skin` globals, and waits for resources to finish loading.

---

## Testing philosophy: E2E-first, Deterministic Simulation Testing (DST), and local signoff

Because every side effect lives behind a typed boundary, product UI behavior is verified in **real browsers** rather than jsdom provider soups:

- **Zero `@testing-library/react` in consumer `src/`:** Consumer unit tests stay pure, zero-DOM, and sub-millisecond — XState statecharts (`state.test.ts`, enforced by `dbatc check-state-tests`), Effect schemas, `props.ts` / `acl.ts` helpers, and service/client protocol logic. Browser E2E stays laser-focused on real UI, cookie, routing, focus, and network behavior.
- **Deterministic Simulation Testing (DST):** Inspired by TigerBeetle’s DST / VOPR discipline (implemented in [Stockroom’s `e2e/dst/`](https://github.com/fernandocamargo/framework-demo/tree/main/e2e/dst)), DST specs drive the **unmodified production `dist/` bundle** through a worker-scoped loopback HTTP server — zero Playwright `page.route()` IPC tax on `/api/*`, real `HttpOnly` `Set-Cookie` jars across Chromium/Firefox/WebKit, real client retries, and zero live external network calls:
  - **Exhaustive backend-outcome matrices:** Systematically assert UI behavior on `200`, malformed `200` payloads (Effect Schema rejection), `400`, `401 → refresh → replay`, `401 → 401` guest convergence, blocked cookies, `403`, `429`, `500`, connection aborts, slow double-submit barriers, RBAC enforcement, and deterministic out-of-order responses (`stale` arriving after `newer`).
  - **Seeded browser explorer:** Driven by a 32-bit `xoshiro128**` PRNG that also pins `Math.random()` inside the page. Any failure emits a one-command deterministic replay (`SEED=<n> ...`) with the full request/fault tape.
  - **Continuous global invariants:** Asserted automatically after every step — zero uncaught `pageerror` or React invariant errors, zero stuck `aria-busy` / `data-pending` / `inert` locks, zero raw transport leaks in alerts/toasts, and zero privileged controls rendered for unprivileged roles.
- **Zero-boilerplate Storybook & parity:** Component `mocks.ts` files generate Storybook stories automatically via `dbatc stories`, complete with skin/locale/response controls, axe-core accessibility audits, and 3-browser computed-style parity (`./storybook/parity`) against the production build.
- **Path enumeration from statecharts:** `modelPaths` (`@everything-dies/death-by-a-thousand-cuts/testing`) runs a machine's pure `transition` function, with no actor, timers, or DOM, and returns a deterministic path to every reachable state. Guards decide which branches exist; `options.events` adds event payloads or removes types. `runModelPaths` runs a runner over each path and names the failing path in its error. Use `strategy: "simple"` to enumerate every non-revisiting path instead of the shortest-path default.
- **Gate D (`npm run test:packages`):** Every built `.js` file under the runtime, plugin, and Storybook dist folders is scanned for visual CSS (`@keyframes`, `!important`), any hex color literal, consumer CSS variables, and bundled font families. Visual styling belongs in consumer repositories.
- **Local signoff first, server-enforced merge gates:** Run a single local signoff command before opening or merging a PR (static gates including `dbatc check-route-e2e`, unit tests, single `dist/` build, DST, and Chromium E2E). Protect `main` with a server-side GitHub Ruleset requiring pull requests and a single `ci-gate` status check (no direct pushes or force-pushes), guard workflows/lint configs/invariants via `CODEOWNERS`, run a lean Chromium gate on PRs, and run the full 3-engine matrix (`chromium`, `webkit`, `firefox`) + render performance gate on `merge_group` / `main`.

---

## Verification toolchain and binary scoring

> [!IMPORTANT]
> **Binary scoring, zero drift.** Consumer scorecards use strict `0`/`1` pass-fail thresholds across three `0–10` rubrics (no partial credit, no skipped tests, no retries). `Lighthouse` stays on its own `0–100` scale using **applied DevTools throttling** over **HTTP/2 + gzip** (median of 3 runs). ESLint rejects inline disables (`noInlineConfig: true`), and strictness tests fail CI if any disabled rule or `tsconfig` check weakens.

Reference verified ledger on the Stockroom showcase ([`perf/scorecard.md`](https://github.com/fernandocamargo/framework-demo/blob/main/perf/scorecard.md), `main` @ [`cf8ed595`](https://github.com/fernandocamargo/framework-demo/commit/cf8ed595e965d6ff2e8b863e0f04ff25e7b5d947)): **Rendering efficiency `10/10`** · **Browser performance `10/10`** · **Code quality and coverage `10/10`** · **Applied mobile Lighthouse `94/100` (`2,405 ms` LCP)**.

| Area                                   | Tools and Web Platform APIs                                                                                                                                                                                                                                                                                                                                                                       | Enforced signal                                                                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Web Vitals & loading                   | [`web-vitals`](https://github.com/GoogleChrome/web-vitals) 6 (`onLCP`, `onINP`, `onCLS`) · [Lighthouse](https://developer.chrome.com/docs/lighthouse) 13 (`h2-gzip`, applied DevTools throttling)                                                                                                                                                                                                 | 3-run applied mobile audit (`LCP ≤ 2,500 ms`, `TBT = 0 ms`, low CLS).                                                                    |
| Web Platform perf APIs & traces        | [Long Animation Frames (LoAF)](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceLongAnimationFrameTiming) · [Event Timing](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceEventTiming) · [Layout Instability](https://developer.mozilla.org/en-US/docs/Web/API/LayoutShift) · [LCP](https://developer.mozilla.org/en-US/docs/Web/API/LargestContentfulPaint) · CDP        | Long frames (`> 50 ms`), forced-layout stacks, and zero React commits during uncontrolled text input.                                    |
| React diagnostics & render profiling   | [React Doctor](https://github.com/millionco/react-doctor) (telemetry off) · React `<Profiler>` & fiber recorder                                                                                                                                                                                                                                                                                   | Static `--blocking warning` scan + CDP runtime scan; 54-run 3-engine render gate (`0` wasted commits, discards, unmounts).               |
| Linters, Rust type-aware & format      | [Oxlint](https://oxc.rs/docs/guide/usage/linter) (`@cloudflare/oxlint-config`, [`tsrs`](https://github.com/oxc-project/tsrs), `./oxlint`, `./oxlint/effect`) · [ESLint](https://eslint.org/) 10 (`typescript-eslint`, React Compiler `eslint-plugin-react-hooks`, `perfectionist`, `./eslint`) · [oxfmt](https://oxc.rs/docs/guide/usage/formatter)                                               | Zero warnings across Oxlint + ESLint (`noInlineConfig: true`), pinned by strictness tests.                                               |
| Compiler, CSS, dead code & lockfile    | [TypeScript](https://www.typescriptlang.org/) 5.9 + `./typescript` plugin · `dbatc check-transforms` · `dbatc check-styles` ([Lightning CSS](https://lightningcss.dev/) & [PostCSS](https://postcss.org/)) · `dbatc check-initial-entry` · `dbatc check-state-tests` · `dbatc check-route-e2e` · `dbatc dead` (Knip + mount-graph) · [`lockfile-lint`](https://github.com/lirantal/lockfile-lint) | Compiled folder transforms, CSS folder ownership, XState initial-entry purity, state-test & route-E2E coverage, 0 dead skins, HTTPS npm. |
| Browser, a11y, microdata & unit suites | [Playwright](https://playwright.dev/) (Chromium, Firefox, WebKit) · [Storybook](https://storybook.js.org/) 11 (`addon-vitest`, `@vitest/browser-playwright`, `addon-a11y`/axe-core) · `./microdata` (Schema.org `30.1`) · [Vitest](https://vitest.dev/) 5 · [MSW](https://mswjs.io/) 3 · Node `node:test`                                                                                         | 3-engine E2E + DST + nightly `--repeat-each=5` flake hunt (0 retries), 3-engine Storybook + style `parity`, pure unit & CLI suites.      |

---

## Core stack

| Layer          | Libraries                                                                                                                                                                                                                                            |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rendering      | [React](https://react.dev/) 19.3 + [React Compiler](https://react.dev/learn/react-compiler) · [React Router](https://reactrouter.com/) 8 · [React Aria Components](https://react-spectrum.adobe.com/react-aria/)                                     |
| Data & state   | [TanStack Query](https://tanstack.com/query/latest) 5 · [XState](https://stately.ai/docs/xstate) 5 · [Redux Toolkit](https://redux-toolkit.js.org/) 2 · [React Hook Form](https://react-hook-form.com/) 8 (beta) · [Effect](https://effect.website/) Schema |
| Cross-cutting  | [FormatJS](https://formatjs.github.io/) · [OpenFeature](https://openfeature.dev/) · [react-error-boundary](https://github.com/bvaughn/react-error-boundary) · [TanStack Hotkeys](https://tanstack.com/hotkeys/latest)                                |
| Build & checks | [Vite](https://vite.dev/) 8 · [TypeScript](https://www.typescriptlang.org/) 5.9 · [Verification toolchain](#verification-toolchain-and-binary-scoring)                                                                                               |

---

## Principles, empirical notes, and open areas

**Principles:** Consumer's code first · The folder is the API · No hooks in your code · Platform and maintained libraries first · Flows are statecharts, not effects · The diff is the decision.

**Smaller-model trials**[^1]

- **Claude Haiku 5.5 (Nov 2026, 5 features):** Wrote 84.7% of added lines across 7 runs (Sonnet 5.5: 9.5%, Opus 5.5: 5.8% + review); 4/7 passed all checks on first report, 7/7 by final report (larger models used 58% as many output tokens for briefs/review).
- **Local open-weight models on one Mac (Dec 2026, 8–20 line tasks):** Qwen3-Coder 30B passed `npm run check` in 4/5 runs with step-by-step specs (4/8 overall); `gpt-oss 20B` passed 0/3 without step-by-step specs. Models reported success even when checks failed — only the checks count.

> [!NOTE]
> **Known caveats and open areas:** WebKit can retain a failed lazy chunk until navigating away; ESLint and test files do not load the TypeScript language plugin (`dbatc check-types` covers them). Open areas under exploration include abort/interceptor contracts and offline/SSR support.

---

## Developing this repository

```sh
npm ci
npx playwright install --only-shell chromium  # Browser for the package tests (on Linux, add --with-deps)
npm run typecheck       # Type-check workspace and framework sources
npm run build:packages  # Compile ESM + .d.ts packages for all three npm names
npm run test:packages   # Dry-run pack, purity assertions, and consumer tarball smoke test
npm run test:unit       # Vitest unit suite
npm run test:framework  # Full framework integration test suite
npm run check           # All of the above
```

## Contact and license

Feedback, critiques, and real-app trials are welcome: [camargodelbuono@gmail.com](mailto:camargodelbuono@gmail.com) · [LinkedIn](https://www.linkedin.com/in/fernandocamargodelbuono) · [GitHub](https://github.com/fernandocamargo).

[Apache License 2.0](license) — Copyright 2026 Fernando Camargo Del Buono.

[^1]: Small samples. Details live in the [explainer](https://fernandocamargo.github.io/framework-demo/explainer/), the [authorship essay](https://fernandocamargo.github.io/framework-demo/authorship/), and the November tag [`2026-11-17`](https://github.com/fernandocamargo/framework-demo/tree/2026-11-17).
