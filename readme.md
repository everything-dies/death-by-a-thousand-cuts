# Death by a Thousand Cuts

[![CI](https://github.com/everything-dies/death-by-a-thousand-cuts/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/everything-dies/death-by-a-thousand-cuts/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@everything-dies/death-by-a-thousand-cuts?color=0969da)](https://www.npmjs.com/package/@everything-dies/death-by-a-thousand-cuts)
[![Node](https://img.shields.io/badge/node-%5E22.18%20%7C%7C%20%3E%3D24-0969da)](#install)
[![License](https://img.shields.io/github/license/everything-dies/death-by-a-thousand-cuts?color=0969da)](license)

**Fragments, not plumbing.** A React framework where product code calls **zero hooks**. Each screen or widget is a folder of small, single-purpose files (`async.ts`, `handlers.ts`, `state.ts`, `forms/`, `i18n.ts`, `style/skins/`, `render.tsx`, `mocks.ts`); you destructure what a file needs (`data`, `state`, `forms`, `acl`, `flags`, `i18n`, `handlers`, `pending`), and a Vite + TypeScript plugin generates the React Router, TanStack Query, XState, React Hook Form, and Redux wiring at build time.

[Creeping normality](https://en.wikipedia.org/wiki/Creeping_normality) describes how a frontend codebase degrades one ad-hoc hook, effect, and escape hatch at a time. The name also references Naked City’s 1992 album [_Leng Tch'e_](<https://en.wikipedia.org/wiki/Leng_Tch%27e_(album)>).

**[Framework specification](framework/readme.md)** · **[Your first feature (7 walkthroughs)](framework/guide.md)** · **[Live showcase (Stockroom)](https://fernandocamargo.github.io/framework-demo/)** · **[Showcase repo](https://github.com/fernandocamargo/framework-demo)** · **[Storybook workshop](https://fernandocamargo.github.io/framework-demo/storybook/)** · **[Explainer](https://fernandocamargo.github.io/framework-demo/explainer/)** · **[Manifesto](https://fernandocamargo.github.io/framework-demo/manifesto/)**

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

| File                  | Declares                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------- |
| `types.ts`            | Props passed by the parent component                                                        |
| `props.ts`            | Pure transform preparing values for `render.tsx`                                            |
| `async.ts`            | Reads (exposed as `data` / `routes.data`) and writes (`async.<name>`)                       |
| `handlers.ts`         | Event handlers with automatic `pending.<name>` tracking                                     |
| `state.ts`            | XState workflow (`state.events.*` dispatchers, live `acl`/`flags`/`props`)                  |
| `forms/<name>/`       | Defaults + Effect Schema (`field` native inputs, typed `FieldError` keys)                   |
| `acl.ts`              | Permission rule; descendants read `acl.allowed`                                             |
| `shortcuts.ts`        | Keyboard shortcuts exposed to command palettes and hotkey registries                        |
| `telemetry.ts`        | `describe` function naming the component in interaction trails and session narratives       |
| `i18n.ts` + `<loc>`   | Source messages + locale JSON files checked against ICU arguments                           |
| `style/skins/<name>/` | Folder-scoped CSS with lazy skin loading and light/dark variables                           |
| `placeholder.tsx`     | Loading view while a read suspends                                                          |
| `error.tsx`           | Error fallback with in-place retry                                                          |
| `mocks.ts`            | Prop variations; Storybook auto-generates folder stories with zero hand-written story files |

See the [framework specification](framework/readme.md) for every layer (`ui`, `session`, `flags`, `testing`, `storybook`, `microdata`) and [Your first feature](framework/guide.md) for seven compiled walkthroughs.

---

## Install

Requires **Node `^22.18.0 || >=24.0.0`** on macOS, Linux, or WSL (route folders such as `routes/:id` contain a colon, which native Git for Windows cannot check out).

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
import framework, { core } from "@everything-dies/death-by-a-thousand-cuts/plugin";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [core({ root: "src" }), framework({ root: "src" })],
});
```

`framework()` automatically aliases `framework` and its subpaths (`framework/ui`, `framework/session`, `framework/flags`, `framework/testing`, `framework/testing/setup`) and configures `optimizeDeps.exclude` and `ssr.noExternal`. Use your chosen package prefix in imports (for example `@everything-dies/dbatc/plugin` or `@everything-dies/dba1000c/plugin`). Runtime entrypoints are built for Vite.

> [!TIP]
> Register `@everything-dies/death-by-a-thousand-cuts/typescript` in `tsconfig.json` `compilerOptions.plugins` and accept **Use Workspace Version** for TypeScript in VS Code so injected parameter types, completions, and convention errors load live in your editor.

### CLI (`dbatc` / `death-by-a-thousand-cuts`)

| Command                           | Purpose                                                                    |
| --------------------------------- | -------------------------------------------------------------------------- |
| `dbatc explain <folder> [--json]` | Inspect a component folder’s layers, inputs, bindings, and resolved wiring |
| `dbatc types --root src`          | Generate folder type declarations and `.cache/framework/tsconfig.json`     |
| `dbatc stories --config <file>`   | Generate Storybook stories from component `mocks.ts` files                 |
| `dbatc check-source`              | Verify source conventions across consumer layers                           |
| `dbatc check-types -p <tsconfig>` | Type-check consumer folders through the framework TypeScript plugin        |
| `dbatc check-transforms`          | Compile all folders and verify Vite transform output                       |
| `dbatc check-styles`              | Flag styles and skins that target descendant component markup             |
| `dbatc check-state-tests`         | Require a colocated test for each callable state layer                    |
| `dbatc check-route-e2e`           | Check route coverage in browser specs and flag unconditional skips       |
| `dbatc check-initial-entry`       | Flag calls to injected values on initial state entry and eventless paths  |
| `dbatc dead`                      | Run Knip + mount-graph dead-code analysis across folders and skins         |
| `dbatc scan --root src`           | Report unreferenced framework folders as JSON                              |

The four new checks accept `--root <dir>` (default `src`). Route coverage also
accepts `--e2e <dir>` (default `e2e`). Both paths resolve from the current
working directory. The CLI supplies the installed runtime to `check-styles`,
which also accepts `--runtime <file>` to override it.

### Exports

| Subpath                       | Purpose                                                      |
| ----------------------------- | ------------------------------------------------------------ |
| `.`                           | Component runtime, injection types, telemetry, render cycles |
| `./ui`                        | Optional framework UI primitives (dialogs, toasts, banners)  |
| `./session`                   | Session store and persistence                                |
| `./flags`                     | Feature flag snapshots (OpenFeature)                         |
| `./testing`                   | Folder harness and test providers                            |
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

---

## Testing, Storybook, and guardrails

Because every side effect lives behind a typed boundary:

- **Pure, zero-DOM unit tests:** `props.ts`, `state.ts` (XState), `acl.ts`, Effect schemas, and helpers test directly in sub-millisecond Node/Vitest runs without mounting React or mocking providers.
- **Browser-first E2E & Deterministic Simulation Testing (DST):** Product UI behavior is verified against the real production build in Chromium, Firefox, and WebKit — see [Stockroom’s DST harness](https://github.com/fernandocamargo/framework-demo/tree/main/e2e/dst) for a full implementation.
- **Zero-boilerplate Storybook:** Component `mocks.ts` files generate Storybook stories automatically via `dbatc stories`, complete with skin/locale/response controls and computed-style parity checks (`./storybook/parity`).
- **Compile-time & lint guardrails:** `./eslint`, `./oxlint`, `./microdata`, `dbatc check-transforms`, and `dbatc dead` enforce zero consumer hooks, CSS folder ownership, schema contracts, and zero dead layers.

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
