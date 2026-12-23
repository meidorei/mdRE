# Muya engine conventions

`@muyajs/core` is the editor engine in the mdRE workspace. The root ESLint config excludes this package. Use its own [ESLint](eslint.config.mjs), Stylelint and TypeScript settings. Use four spaces and semicolons in Muya. Read the relevant [API](README.md#api-at-a-glance) and [architecture](README.md#architecture) sections as needed. Keep desktop integration and application policy in the host.

## Editing contracts

- Keep [src/index.ts](src/index.ts) as the public export hub. Register UI plugins with `Muya.use` before initialization. Register concrete block types in [registerBlocks](src/block/index.ts) before `ScrollPage` creates them.
- `JSONState` is the committed document. Route `ot-json1` operations (nested `ot-text-unicode` for text) through [EditTransactions](src/editor/transactions/index.ts). Preserve rule application, rollback, live-tree synchronization, selection, events and undo boundaries. Pending edits may batch until the next frame. Use `muya.transact()` for a synchronous group and `muya.flush()` before persistence, export or a document switch.
- Runtime selections are text, image, table or `null`. Persist `getSelectionState()` snapshots and restore through `setSelection()`. Preserve the `selection-change` payload `{ selection, docChanged }` and [coordinate units](src/selection/types.ts).
- Markdown reference definitions round-trip as raw paragraph text. Collect them read-only from the transaction candidate with snapshot-aware caching. Do not produce deprecated `ILinkReferenceDefinitionState` nodes. Keep the TOC’s stable block `slug` distinct from export-compatible `githubSlug`.
- When the host owns shortcuts, `keyboardShortcuts: false` leaves clicks, slash navigation and visibility intact. Empty results from a provided `getShortcut` hide hints. Refresh with `muya.refreshShortcutHints()` without replacing selection or search state.
- Keep editor options and `--mu-*` CSS variables compatible, including defaults for standalone use, code wrapping and inline code sizing. Preserve host width and palette variables. Use `setOptions` for appearance and `setFocusMode` for focus mode.

## Checks from the workspace root

Use existing tooling and dependencies. Obtain explicit approval before installation or downloads, including Playwright browsers. Select relevant scripts from [package.json](package.json) with `pnpm -C packages/muya <script>`.

| Change | Checks |
| --- | --- |
| Behavior | `test` or `pnpm -C packages/muya exec vitest run <file>`. Add targeted regression coverage. |
| Markdown | `test:spec` for CommonMark and GFM. New failures and unexpected passes both fail the suite. Remove fixed entries from [expected failures](test/spec/expected-failures.json) and update [conformance](test/spec/conformance.md). Never loosen the baseline to pass. |
| Live inline engine | Run `test:inline-spec` separately. Export tests do not cover live lexing. For harness changes include `test:inline-spec:types`. See [baseline policy](test/inline-spec/README.md). |
| Types, styles, imports | `lint`, `lint:types`, `lint:css`, `check-circular` as applicable. Interface names match `^I[A-Z0-9]` and private members start with `_`. Use type guards or audited boundary helpers instead of double casts. |
| Browser behavior | `pnpm -C packages/muya/e2e e2e:chromium` or `e2e` for installed engines. Check [engine exclusions](e2e/README.md). Report actual coverage. |
| Distribution | `build:types` for declarations, `build` for the library. Preserve the [Vite target](vite.config.ts) and `outDirs` for `lib/types/`, published exports and icon/font assets. |

Check current scripts and installed hooks before relying on automation. Only report checks that ran on the current changes.
