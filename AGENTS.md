# Framework Scope & Architecture Rules (`@everything-dies/death-by-a-thousand-cuts`)

This repository publishes `@everything-dies/death-by-a-thousand-cuts` (and its aliases `@everything-dies/dbatc` and `@everything-dies/dba1000c`). Every change MUST preserve a clean boundary between **non-CSS headless framework & reference primitives** (in scope) and **visual CSS / design-system styling / app-specific tokens** (consumer scope).

## 1. What Belongs in `@everything-dies/dbatc` (In Scope)

1. **Folder-convention compiler & IDE typing:** Vite plugin (`./plugin`), folder/route scanner (`./folders`), TypeScript language-service plugin (`./typescript`), lint rules (`./eslint`, `./oxlint`, `./oxlint/effect`), and `dbatc` CLI checks.
2. **Lean core runtime orchestration (`.` / `./session` / `./flags`):** `mount`/`bootstrap`, TanStack Query read/write/invalidation wiring, XState `state.ts` machine wiring, React Hook Form + schema `forms/` wiring, `i18n.ts` message loading, `shortcuts.ts` binding orchestration, and typed headless buses/contexts (`errors`, `activity`, `telemetry`, `acl`, `session`, `flags`). Core `.` MUST NOT pull optional `./ui` widget libraries into apps that do not import `./ui`.
3. **Reusable non-CSS behavioral, verification & workshop subpaths (`./ui`, `./testing*`, `./storybook*`, `./microdata`):**
   - Headless JS/TS behavioral components and accessibility/focus/portal/shortcut/overlay controllers on `./ui` (`Activity`, `Deferred`, `TelemetryAnchor`, `ShortcutScope`, `DialogScope`, `ToastOutlet`, `PopoverBody`, `Commands`, `ViewTransition`, `portalContainer`) — **unstyled (zero visual CSS)** so consumers import the behavior and supply their own CSS/design tokens.
   - Zero-runtime-cost testing, Model-Based Testing (`MBT` via `@xstate/graph`), Storybook story generation & parity measurement, and semantic/microdata verification helpers on their dedicated subpaths (`./testing`, `./storybook*`, `./microdata`).

## 2. Hard Exclusions (Forbidden in Framework Package)

1. **Zero Visual CSS, Typography Tricks, or Presentational Stylesheets:** The framework MUST NOT ship visual CSS rules, `@keyframes`, hex/RGB palettes, font stacks, shimmer/skeleton stylesheets, inline visual styles, or CSS-only typography utilities (such as `MiddleTruncate`). All visual CSS and design tokens belong strictly in consumer repositories.
2. **Zero UI-Library Leakage into Core `.`:** Optional `./ui` helpers may wrap headless accessibility primitives, but core `.` and compiler-emitted code MUST NOT force `react-aria*` or `./ui` code into consumers that use their own design system (e.g., Cape).
3. **Zero Hardcoded Consumer CSS Tokens or HTML Hooks:** Consumer CSS variables (`--paper`, `--ink`, `--root-hue`, `--interim-*`) and consumer HTML assumptions (`#document-reset`) MUST NOT be hardcoded in runtime or compiler modules; pass configuration options or let consumer stylesheets own styling.

## 3. Mechanical CI Enforcement (`tools/check-packages.test.ts`)

Every PR and release is gated by `npm run test:packages`:
- **Frozen Public Export Allowlist & 1:1 `.js` ↔ `.d.ts` Parity:** No public subpath or symbol is added/removed accidentally, and runtime JS exports match TypeScript `.d.ts` exports 1:1.
- **Core `.` Import-Graph Isolation:** `src/index.js` and `src/session.js` must never transitively import `./ui` widget libraries (`react-aria*`, `@tanstack/react-hotkeys`), `./storybook*`, or `./microdata`.
- **Gate D, Zero-Visual-CSS Scan on Runtime/Plugin/Storybook Dist:** Every built `.js` file under `src/dist/framework/{runtime,plugin,storybook}/` is scanned for visual CSS (`@keyframes`, `!important`), any hex color literal (`/#[0-9a-f]{3,8}\b/i`), consumer CSS variables and HTML hooks, and bundled consumer font families. Storybook colors come from its own `light`/`dark` base theme, so the framework ships no hex literals at all.
- **Path enumeration (`./testing`):** `modelPaths` and `runModelPaths` walk a statechart's pure `transition` function (no actor, timers, or DOM) and return a deterministic set of event paths to every reachable state. Guards decide which branches exist. Use `strategy: "shortest"` (default) for state coverage plus each transition, or `"simple"` for every non-revisiting path. Both are non-CSS and live only on the `./testing` subpath.
