# Upstream

- Source: [dmmulroy/anti-slop](https://github.com/dmmulroy/anti-slop), commit `13909c9e07590f5a85d93c62712259fe14a883f7` (2026-10-14), MIT (`license`, copied from the repository's root).
- Retained from the install bundle (`skills/install-anti-slop/assets/anti-slop/`): six generic rules, five Effect rules, their required helpers, and the Stylistic spacing adapter. The bundle did not include upstream tests.
- Runtime: `oxlint` and `@oxlint/plugins` 1.96.0, exactly; the rules import `@oxlint/plugins`, so the two move together.
- Registered: `index.ts` as `anti-slop` in `oxlint.config.ts`. The six generic rules are `no-module-mocking`, `no-runtime-typeof`, `no-shape-in-symbol-names`, `no-unknown-parameters`, `require-readable-spacing`, and `require-safety-comment-for-type-assertion`, all at `error`. `no-runtime-typeof` permits type guards through `allowInTypeGuards`.
- The five `effect/` rules are registered as `anti-slop-effect` at `error` in the folders importing Effect, including the SDK client.
- The other twelve generic rules and their unused helpers were removed: the installed Cloudflare preset supplies them at `error` through `quality/*`, adapted from the same upstream commit. `oxc/no-accumulating-spread` also remains enabled.
- Local change: `no-runtime-typeof` recognizes cross-realm callability checks.
- Local change: `require-readable-spacing` leaves spacing inside CommonJS import groups to the import sorter, as it does for ES modules.
- Local change: single-line function bindings do not join the spacing rule's short-binding groups.
- Local adaptation: shared type declarations live in `rules/types.ts`, `shared/types.ts`, and `vendor/eslint-stylistic/types.ts`; declarations used only by removed rules were deleted.
- Local adaptation: license and provenance filenames use lowercase, and internal references follow them. `vendor/eslint-stylistic/` keeps its own `license` and `upstream.md`.
