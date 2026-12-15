# Death by a Thousand Cuts

A React framework where product code calls **zero hooks**. Each component is a folder of small, single-purpose files; the Vite + TypeScript compiler wires React Router, TanStack Query, XState, React Hook Form, Redux, FormatJS, OpenFeature, and scoped CSS into plain consumer functions at build time. The same folder contracts support pure unit tests, browser E2E/DST suites, and auto-generated Storybook stories.

[Creeping normality](https://en.wikipedia.org/wiki/Creeping_normality) describes how a frontend codebase degrades one ad-hoc hook, effect, and escape hatch at a time. The name also references Naked City’s 1992 album [_Leng Tch'e_](<https://en.wikipedia.org/wiki/Leng_Tch%27e_(album)>).

- **Repository & full README:** https://github.com/everything-dies/death-by-a-thousand-cuts
- **Framework specification:** https://github.com/everything-dies/death-by-a-thousand-cuts/blob/main/framework/readme.md
- **Your first feature (7 walkthroughs):** https://github.com/everything-dies/death-by-a-thousand-cuts/blob/main/framework/guide.md
- **Live reference app:** https://github.com/fernandocamargo/framework-demo

## Install

Choose one package name. Both aliases pin the canonical version and expose the same subpaths and CLI commands.

```sh
npm install @everything-dies/death-by-a-thousand-cuts
npm install @everything-dies/dbatc
npm install @everything-dies/dba1000c
```

In a Vite application, configure the compiler against your component source folder:

```ts
import framework, { core } from "@everything-dies/death-by-a-thousand-cuts/plugin";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [core({ root: "src" }), framework({ root: "src" })],
});
```

`framework()` automatically aliases `framework` and its subpaths (`framework/ui`, `framework/session`, `framework/flags`, `framework/testing`, `framework/testing/setup`). Use your selected prefix in imports, such as `@everything-dies/dbatc/plugin` or `@everything-dies/dba1000c/plugin`. Runtime entrypoints are intended for Vite.

Run `npx dbatc explain src/components/example --json` to inspect a component. The CLI also provides `types`, `stories`, `check-source`, `check-types`, `check-transforms`, `dead`, and `scan`. The `death-by-a-thousand-cuts` command accepts the same arguments.

| Command | Purpose |
| --- | --- |
| `dbatc check-styles` | Flag styles and skins that target descendant component markup |
| `dbatc check-state-tests` | Require a colocated test for each callable state layer |
| `dbatc check-route-e2e` | Check route coverage in browser specs and flag unconditional skips |
| `dbatc check-initial-entry` | Flag calls to injected values on initial state entry and eventless paths |

These checks accept `--root <dir>` (default `src`). Route coverage also accepts
`--e2e <dir>` (default `e2e`). Both paths resolve from the current working
directory. The CLI supplies the installed runtime to `check-styles`, which also
accepts `--runtime <file>` to override it.

## Exports

| Subpath                       | Purpose                                                      |
| ----------------------------- | ------------------------------------------------------------ |
| `.`                           | Component runtime, injection types, telemetry, render cycles |
| `./ui`                        | Optional UI components                                       |
| `./session`                   | Session store and persistence                                |
| `./flags`                     | Feature flag snapshots                                       |
| `./testing`                   | Folder harness and test providers                            |
| `./testing/setup`             | Vitest session and failure setup                             |
| `./folders`                   | Folder discovery and route scanning                          |
| `./plugin`                    | Vite compiler and bundled runtime path                       |
| `./typescript`                | CommonJS TypeScript language plugin                          |
| `./storybook`                 | Story generation and Vite integration                        |
| `./storybook/setup`           | Storybook Vitest hooks                                       |
| `./storybook/browser`         | Browser decorators, toolbar globals, and preview helpers     |
| `./storybook/manager`         | Zero-React Storybook manager theme and sidebar helpers       |
| `./storybook/parity`          | Computed-style parity runner                                 |
| `./microdata/vocabulary.json` | Schema.org vocabulary data                                   |
| `./microdata`                 | Schema.org microdata validation                              |
| `./eslint`                    | Framework ESLint rules                                       |
| `./oxlint`                    | Anti-slop rules plugin                                       |
| `./oxlint/effect`             | Effect rules plugin                                          |

Install the optional peers for the integrations you use: `./testing` uses `@testing-library/react`; `./storybook` uses `storybook`, `@storybook/addon-docs`, `msw`, and `msw-storybook-addon`; `./oxlint` uses `@oxlint/plugins`.
