# myRE

myRE (formerly Muya) is the Markdown editing engine used by [mdRE](../../README.md). It grew out of [MarkText](https://github.com/marktext/marktext). The engine owns editing, history, selection, Markdown conversion and editor UI plugins. The desktop host owns files, windows, application commands and preferences.

Import the `MyRE` class from `@myre/core`. The workspace package lives in `packages/myre/`. The Windows build runs selected [Rust text operations](#rust-text-operations-in-the-windows-host) through WebAssembly. See the [myRE roadmap](../../docs/REQUIREMENTS.md#myre-第三至第八阶段计划) for the remaining work.

[Quick start](#quick-start) · [API at a glance](#api-at-a-glance) · [Architecture](#architecture) · [Development](#development) · [Package conventions](AGENTS.md)

## Workspace integration

Use `@myre/core` for runtime imports and types such as `IMyREOptions`. Plugins receive a `MyRE` instance. Blocks expose their owner through `block.myRE`. The browser demo exposes `window.myRE`. Use the `myre-float` event to refresh floating controls. Existing `--mu-*` theme variables and Markdown documents remain compatible.

## Features

- Edit headings, lists, tasks, quotes, tables, code, images and links in place. Optional extensions include footnotes, CJK emphasis, GitHub alerts, fancy lists, inline diffs, highlighting and TeX delimiters.
- Use text, image and table selections, heading folds, search and replace, undo and redo, or a read-only document view.
- Render math with KaTeX, highlight code with Prism and preview diagrams including Mermaid, Vega-Lite, flowcharts, sequence diagrams and PlantUML. PlantUML uses the configured server.
- Export HTML with heading metadata. Track [static HTML conformance](test/spec/conformance.md) and [live inline differences](test/inline-spec/README.md) separately.

## Installation

The [desktop](../desktop/package.json), [demo](examples/package.json) and [browser tests](e2e/package.json) depend on `@myre/core` through `workspace:*`. Run the [workspace setup checks](../../docs/DEVELOPMENT.md#环境与依赖) before installing anything. The workspace requires Node.js ≥ 22.12.0 and pins pnpm in the [root manifest](../../package.json). The engine's own Node.js floor is 20.19.0.

## Quick start

In a prepared workspace, run `pnpm -C packages/myre/examples dev:demo` from the repository root. The [demo entry point](examples/src/main.ts) shows the full plugin setup. For a minimal Vite host, add `<div id="editor"></div>` and run this module after the element exists.

```ts
import {
    InlineFormatToolbar,
    MyRE,
    ParagraphFrontButton,
    ParagraphFrontMenu,
    zhCN,
} from '@myre/core';

MyRE.use(InlineFormatToolbar);
MyRE.use(ParagraphFrontButton);
MyRE.use(ParagraphFrontMenu);

const mount = document.querySelector<HTMLElement>('#editor');
if (!mount)
    throw new Error('Missing editor mount');

const myRE = new MyRE(mount, {
    markdown: '# Hello, myRE',
    codeBlockLineNumbers: true,
    locale: zhCN,
});
myRE.init();

export function snapshot() {
    myRE.flush();
    return {
        markdown: myRE.getMarkdown(),
        selection: myRE.getSelectionState(),
    };
}
```

The workspace entry imports the editor CSS. The constructor replaces the original element, copying its attributes. Use `myRE.domNode` for the live element. Register plugins before `init()`. Re-registering a plugin name replaces its global registration for future initializations. Call `myRE.destroy()` when the host unmounts.

## Pasted link titles

Normal paste can turn a bare HTTP(S) URL into a link labeled with the page title.
myRE fetches and parses the HTML, decodes title entities, and falls back to the
URL if fetching fails or takes longer than 1.5 seconds. Plain-text paste skips
this lookup.

Browser fetching is subject to the host page's CSP and the target site's CORS
headers. Hosts can provide `fetchLinkHtml` to use their own HTTP transport or
backend proxy. The mdRE renderer passes the following option to the constructor.

```ts
const options = {
    fetchLinkHtml: (url: string) => window.electron.fetchLinkHtml(url),
};
```

The hook returns the HTML body, or an empty string for unsuccessful/non-HTML
responses. It should enforce its own request timeout and response size limit.
The myRE timeout stops waiting while a host request may still be running. See the mdRE
[preload bridge](../desktop/src/preload/index.ts) and [main-process handler](../desktop/src/main/ipc/linkHtml.ts).

## API at a glance

The [`MyRE` class](src/myre.ts) exposes the following methods.

| Method | Purpose |
| --- | --- |
| `init({ focus: false })` | Initialize without taking focus. `init()` focuses an editable document by default. |
| `locale(localeObject)` | Switch the UI locale. Use one of the bundled exports (`en`, `zhCN`, `zhTW`, `ja`, `ko`, `es`, `fr`, `de`, `pt`, `it`, `nl`, `pl`, `ru`, `tr`) or supply your own. |
| `getMarkdown()` | Serialize the committed document to Markdown. Call `flush()` first to include pending input. |
| `getState()` | Return a snapshot of the committed JSON document. |
| `flush()` | Commit pending edits before saving, exporting or switching documents. |
| `setContent(content, autoFocus?)` | Replace the document with Markdown (`string`) or `TState[]` and reset history. |
| `replaceContent(content, recordSelection?, options?)` | Replace the document as one undoable step. Equal trees return `false` by default. Use `{ recordEquivalent: true }` when the source changed but the parsed blocks stayed identical. |
| `transact(fn)` | Complete a synchronous group of edits as one transaction. |
| `getSelection()` / `getSelectionState()` | Read the runtime selection or a serializable snapshot (text, image, table or `null`). |
| `setSelection(state)` | Restore a validated selection snapshot. Returns whether it was accepted. |
| `undo()` / `redo()` | Step through the history stack. |
| `getHistory()` / `setHistory(history)` | Transfer history with the corresponding document when switching tabs. |
| `getHistoryPosition()` | Return an opaque object identifying the committed position. Undo, redo and live history transfers preserve its identity. JSON serialization drops the identity. |
| `getHeadingFoldState()` / `setHeadingFoldState(state)` | Capture transient folds and restore them after loading the same document structure. |
| `setReadOnly(value)` | Flush edits and change the interactive surface. The host still controls file writes. |
| `setOptions(options, forceRender?)` | Update editor options. Pass `true` to rebuild for parsing changes. |
| `setFocusMode(value)` | Toggle focus mode without replacing the document. |
| `refreshShortcutHints()` | Refresh visible tool shortcuts after the host changes its bindings. |
| `search(value, opts?)` | Run a search. `opts` includes `{ isRegexp, isCaseSensitive, isWholeWord, selectHighlight }`. |
| `find('previous' \| 'next')` | Move the active match. |
| `replace(value, { isSingle, isRegexp })` | Replace the active match or all matches. |
| `selectAll()` | Select the entire document. |
| `getTOC()` | Snapshot the current heading outline as `ITocItem[]` with `lvl`, `content`, `contentHtml`, `slug` and `githubSlug`. |
| `on(event, fn)` / `off(event, fn)` / `once(event, fn)` | Subscribe to editor events. |
| `destroy()` | Tear down the editor and free DOM listeners. |

The [package root](src/index.ts) also exports the following utilities.

| Export | Purpose |
| --- | --- |
| `MarkdownToHtml` | `await new MarkdownToHtml(md, myRE).generate()` returns a full HTML document using that instance’s options. `generateWithHeadings()` returns `{ html, headings }` from a single render. Requires a browser DOM. |
| `renderToStaticHTML(markdown, opts?)` | Synchronous Markdown → body HTML. Diagrams remain code placeholders. Sanitizes by default. Parser conformance tests opt out with `{ sanitize: false }`. |

Common events are listed below.

| Event | Payload |
| --- | --- |
| `json-change` | Completed change payload with `op`, `source`, `prevDoc` and `doc`. Document snapshots can also be read through `getState()` and `getMarkdown()`. |
| `selection-change` | `{ selection, docChanged }`. Selection is a runtime text/image/table union or `null`. Use `getSelectionState()` for persistence. |
| `read-only-changed` | The new read-only boolean. |
| `focus` / `blur` | Fired when the contenteditable surface gains or loses focus. |

See `IMyREOptions` in [`src/types.ts`](./src/types.ts) for the full set of constructor options, including typography, list defaults, math, footnotes, front matter delimiters and diagram themes. Defaults live in `MYRE_DEFAULT_OPTIONS` in [`src/config/index.ts`](./src/config/index.ts).

## Bundled UI plugins

Plugins are floating tools/menus that you opt into with `MyRE.use(Plugin, options?)`. They live under `src/ui/` and are exported from the package root.

| Plugin | What it does |
| --- | --- |
| `InlineFormatToolbar` | Bold / italic / link / etc. toolbar that follows the selection. |
| `EmojiSelector` | `:` trigger emoji picker. |
| `CodeBlockLanguageSelector` | Language picker inside fenced code blocks. |
| `ImageToolBar`, `ImageResizeBar`, `ImageEditTool` | Image-related affordances. `ImageEditTool` accepts `imagePathPicker` and `imageAction` callbacks for upload flows. |
| `ImagePathPicker` | Host-configurable image-path suggestions. |
| `TableChessboard` | Grid picker for new table dimensions. |
| `LinkTools` | Hover toolbar over native `<a>`, markdown links, and reference links. Takes a `jumpClick` callback to control jump-out behavior. |
| `FootnoteTool` | Floating popover for editing footnote definitions. Requires the `footnote: true` editor option. |
| `ParagraphFrontButton`, `ParagraphFrontMenu` | Block handle and menu. For tables the menu shows the target cell, row/column actions and column alignment. |
| `ParagraphQuickInsertMenu` | The `/` slash-command menu for inserting blocks. |
| `TableColumnToolbar`, `TableDragBar`, `TableRowColumMenu` | Table editing affordances. |
| `PreviewToolBar` | Tools shown over previewable blocks (math, Mermaid, etc.). |

When the host dispatches commands, pass `keyboardShortcuts: false` to `InlineFormatToolbar` and `ParagraphQuickInsertMenu`. Clicks, visibility and slash-menu navigation remain active. Those plugins and `ParagraphFrontMenu` accept `getShortcut(action)`. An empty result from a supplied provider hides that hint. Call `myRE.refreshShortcutHints()` after changing the provider's data. See [mdRE’s adapter](../desktop/src/renderer/src/util/myreShortcuts.ts).

Table edits share [editRowOrColumn](src/ui/tableRowColumMenu/edit.ts) between the [paragraph menu](src/ui/paragraphFrontMenu/index.ts) and the row/column tools. The mutation and resulting caret placement belong to one transaction. Recheck the displayed cell and menu state before acting on a stored target.

## Architecture

```
myRE
├── EventCenter        custom pub/sub for editor-internal + user events
├── Editor             owns runtime modules and routes DOM events
│   ├── JSONState      committed ot-json1 document, source of truth
│   ├── EditTransactions batches edits, completes rules and commits history
│   ├── InlineEngine   inline parsing, projection, serialization and rendering
│   ├── Selection      live selection bridged to the JSON path
│   ├── Search         regex search + highlight overlay
│   ├── Clipboard      paste/copy bridging via turndown / marked
│   ├── History        OT-aware undo/redo stack
│   └── ScrollPage     root block of the tree
├── Ui                 registry of floating tools/menus (toolbars, pickers)
└── I18n               locale dispatcher
```

[Editor.init()](src/editor/index.ts) registers concrete [block types](src/block/index.ts) before building the root [ScrollPage](src/block/scrollPage/index.ts). Add new block types to `registerBlocks()`. Keep public exports in [src/index.ts](src/index.ts).

### Transactions and history

[JSONState](src/state/index.ts) holds the committed tree. Inline text edits use `ot-text-unicode` operations nested inside `ot-json1` operations. [EditTransactions](src/editor/transactions/index.ts) coordinates rules, live-tree updates, rollback and history. A collaborative host would also need to handle transport and synchronization.

- A block edit can remain pending until the next frame. Call `myRE.flush()` before persisting, exporting or switching documents.
- `myRE.transact(fn)` groups synchronous commands. Nested scopes share an undo boundary and an exception rolls back the group. Finish asynchronous work before entering the transaction.
- [Multi-paragraph paste](src/clipboard/paste.ts) queues a run of sibling paragraphs before mounting them. Each paragraph sees the same candidate document, including later definitions. Mount with `ChangeSource.Api` only after queuing the user operation. [History and selection tests](src/clipboard/__tests__/pasteParagraphs.spec.ts) cover backward ranges, nested lists, folded sections and failed mounts.
- Run history commands and document replacements outside edit transactions. `setContent` resets history and cancels queued edits. `replaceContent` flushes and preserves existing history. A host returning from source mode can supply the pre-switch selection as `recordSelection`.

### Selection and navigation

Runtime selections contain live blocks and DOM nodes. Store `getSelectionState()` snapshots and restore them through `setSelection()`. Text offsets count UTF-16 code units. Image ranges are half-open source ranges. Table coordinates are zero-based and include the header. See [selection types](src/selection/types.ts).

[TOC items](src/state/getTOC.ts) carry a stable `slug` for navigation while the heading block lives and a text-derived `githubSlug` for links and export. Preserve both when changing heading rendering. The outline reuses the plain text, inline HTML and export slug of an unchanged heading when the inline syntax options match. A heading containing `[` may depend on a definition elsewhere in the document, so it resolves references against the current transaction. Each call returns independent [outline entries](src/__tests__/getTOC.spec.ts).

### Parsing and rendering

[MarkdownToState](src/state/markdownToState.ts) parses blocks and [StateToMarkdown](src/state/stateToMarkdown.ts) serializes them. Reference definitions are raw paragraph text. [InlineEngine](src/inline/index.ts) collects definitions from the transaction candidate, with caching by snapshot identity. Keep this lookup read-only. The legacy `ILinkReferenceDefinitionState` is deprecated.

Live editing uses the [inline parser](src/inline/parser/lexer.ts), [projection](src/inline/projection.ts) and [renderer](src/inline/renderer/). [HTML paste](src/state/htmlToMarkdown.ts), [full HTML export](src/state/markdownToHtml.ts) and [static rendering](src/state/renderToStaticHTML.ts) are separate paths. Check each affected path when changing extensions or link handling.

### Rust text operations in the Windows host

The [local Rust library](rust/src/lib.rs) shares UTF-16 word counts between the native host and the editor. The [Tauri build](../desktop/src-tauri/scripts/myre.ts) also compiles the same source to an import-free WebAssembly module. It runs synchronously in the current WebView. Standalone and Electron builds keep their TypeScript implementations.

- [Block scanning](rust/src/blocks.rs) recognizes paragraphs, headings, rules, fences, [indented code, simple definitions and single-line comments](rust/src/blocks/isolated.rs), [nested lists, quotes and aligned tables](rust/src/blocks/containers.rs). [Quoted headings and lists](rust/src/blocks/containers/quotes.rs) keep their original UTF-16 source coordinates. The scanner reads front matter, math, alert, fenced quote and [footnote](rust/src/blocks/footnotes.rs) options on each call.
- [Reference tests](test/rust/referenceBlocks.spec.ts) cover isolated shortcut links, repeated ASCII spaces in labels and separators, duplicate definitions, multiline destinations and titles, and UTF-16 boundaries. Rust keeps the raw paragraphs. The [reference collector](src/inline/referenceDefinitions.ts) resolves the first definition using the same case folding as live links and images.
- [Inline content at block boundaries](test/rust/blockBoundaries.spec.ts) stays raw, including leading character references and isolated angle addresses. The inline parser resolves links and entities after block parsing.
- [Closing fences](test/rust/fenceBlocks.spec.ts) can be longer than the opener and end in spaces. The marker must match. At the top level the closer may be indented up to three spaces. In a list it must start at the item's content column. The [decoder](src/state/leafState.ts) keeps the opening character and width for export.
- [List boundaries](test/rust/blockBoundaries.spec.ts) use four-column tab stops for structural indentation and UTF-16 offsets for source ranges. A checkbox adds no indentation. A bare marker keeps its span when the first text is on the next line. The [list decoder](src/state/containerSpans.ts) keeps paragraphs in source order, including text that resumes in the parent item after a nested list. Blank lines between blocks can loosen the enclosing list. A nonempty bullet or literal `1.` or `1)` followed by a space can interrupt a paragraph. Ambiguous Setext underlines, possible indented code and tabs outside list indentation use the full lexer. In a quoted list, a nested quote continuation can have a tab in its indent. Column counting includes the verified outer `> ` prefix. A final literal marker preceded by at least four spaces after any item indent can remain paragraph text across serialization and reopening.
- A list item can begin with a quote or introduce one after a paragraph. Further lines repeat `> ` at the item's content column. Inside a quoted list, the final line can omit the inner marker when its extent is unambiguous. A blank line followed by plain text at that column starts another paragraph in the item. The [decoder](src/state/containerSpans.ts) checks the markers, outer quote prefix, blank lines and indentation before building the tree. Ambiguous unmarked continuations use the full lexer.
- [Container boundary tests](test/rust/containerEdges.spec.ts) cover changes to list marker indentation, Setext underlines, and GFM tables with optional edge pipes. A short row gets empty cells. Both parsers retain extra source cells in `table.row.syntax.trailingCells` without showing them as additional columns. The [writer](src/state/stateToMarkdown.ts) appends that source verbatim. If the row becomes a header, its last visible cell takes the extra text.
- [Validation](src/state/blockSpans.ts) checks the complete index before returning editor states. [Footnote reconstruction](src/state/footnoteSpans.ts) preserves labels, empty definitions and paragraph boundaries. Single-line definitions with matching single or double quotes around the title stay raw paragraphs. A leading emoji shortcode remains inline text. A table alignment row such as `:---:` cannot start a shortcode. Ambiguous continuations, nested footnote blocks, invalid spans and excessive nesting send the whole document to the existing lexer.
- For long documents the [block lexer](src/utils/marked/lexBlock.ts) reuses the next interruption point for shrinking suffixes of one input. A nested lexer call gets its own search state. myRE parses inline content independently, so the block-only path retains just the two pending entries Marked needs to merge adjacent text. HTML and clipboard paths still require the complete queue.
- The [long block tokenizer](src/utils/marked/extensions/longBlocks.ts) checks paragraphs and Setext headings one line at a time when at least 65,536 UTF-16 units precede a double LF. It uses the active Marked interruption rules, including GFM tables. The [regression tests](src/utils/marked/__tests__/longBlocks.spec.ts) compare both grammars and exercise single lines and multi-line blocks large enough to exhaust Marked 18's regular expression stack. Keep these checks when upgrading Marked.
- [Inline scanning](rust/src/inline.rs) identifies literal runs after the block prefix and pairs backtick runs by width. The [code span reader](src/inline/parser/codeSpan.ts) limits matches to the active child window. Existing token constructors preserve raw syntax, parents, ranges and whitespace. The original lexer handles delimiter precedence, nested content and ambiguous autolinks.
- [Markdown export](src/state/stateToMarkdown.ts) joins simple top-level text blocks directly. When a code block contains a potential closing marker, [Rust](rust/src/fence.rs) computes a safe fence width using JavaScript whitespace rules. The writer keeps the original marker preference and minimum length. The writer tracks the active list and its direct siblings when choosing indentation and blank lines. Pass the same `frontMatter` and `fancyLists` options on both sides of a round trip.
- [Text analysis](src/utils/text.ts) computes counts and the save identity together. Only trailing CR and LF are insignificant for the identity. Counts include the full original string.

The [full lexer](src/utils/marked/lexBlock.ts) handles quoted list continuations and preserves the inline queue for literal `>>>` lines. [List boundary tests](src/state/__tests__/listBlockBoundaries.spec.ts) check nested footnotes, leading spaces and task tables after the checkbox changes. Compare the parsed tree after reopening and the bytes on a second export. A conflicting code fence can grow on the first save.

The [adapter](src/utils/rustText.ts) borrows Rust memory for synchronous block decoding and copies mixed inline ranges and backtick indices before nested parsing. Reacquire views after any allocation. Module failure or oversized input must leave the normal parser available. The engine continues to own commits, selection, events, undo and `flush()`.

[Transaction preview](src/state/transactionPreview.ts) uses the [flat planner](rust/src/transaction.rs) for one contiguous run of ordinary paragraphs with at least 32 top-level branches. The first branch may edit the anchor paragraph. Moves and batches of at least 32 branches under one `children` array use the [tree planner](rust/src/transaction/tree.rs). A list's `meta.loose` correction follows the route chosen for the edit. A small list paste can therefore finish through JSON1. A path can refer to different parents during pick and drop. Rust links the two sides by move slot, associates nested edits with their final targets and computes half-open sibling ranges. The adapter copies inserted values and shares untouched subtrees. A rejected step sends the entire operation back to JSON1 on the original snapshot. `EditTransactions` decides list spacing and handles rollback. `JSONState.apply()` publishes one revision.

A handle drag records one JSON1 move. [Selection mapping](src/selection/move.ts) follows both endpoints, preserving UTF-16 offsets, image ranges and table coordinates. Replay mounts the final moved subtree once. The [linked list](src/block/base/linkedList/linkedList.ts) keeps a known neighbor's index during consecutive insertions and reverse removals. The drag preview gets its own transform hint only while dragging.

The [history adapter](src/history/inverse.ts) asks Rust for inverse ranges for ordered paragraph inserts, deletes and replacements under one parent, starting at 32 branches. The request can include an initial text anchor and one ancestor list spacing change. Paragraph values stay in the editor. [Selection projection](src/selection/batch.ts) updates image and table paths when their blocks survive and clears an image selection if its paragraph is replaced. Explicit destinations and saved replay selections take precedence. Native text ranges remain under browser control.

A single text operation can use Rust for its inverse when its source, record headers and payload fit in 128 UTF-16 units. The text walker skips and deletes Unicode code points and restores the original deleted text. For [replace all](test/rust/replacement.spec.ts), the queue appends strictly increasing, independent top-level text edits. The Windows module previews or inverts 32 to 32,768 such paragraph edits in one call per pass, with the same per-leaf limit. If any leaf fails, the whole operation falls back to JSON1. Both implementations read the committed root without cloning every paragraph. History grouping, composition, checkpoints and DOM selection stay in TypeScript.

[Candidate comparisons](test/rust/transactions.spec.ts) and the [generated suite](test/rust/transactionCombinations.spec.ts) check sequential edits, composed operations, inverses and selection paths. [Fallback tests](test/rust/transactionFallback.spec.ts) simulate missing exports, an interruption after a successful tree plan and failures during preview, recording, undo and redo. Check the live tree, committed document, revision, history and events after failure, paste, drag, replace all, undo, redo and immediate `flush()`.

The [block coverage test](test/rust/blockCoverage.spec.ts) writes `test-results/block-coverage.json` during `test:rust`. It groups fixture IDs by suite, section and extension settings. An accepted document must decode completely and match the full parser. On fallback the optional `block_fallback` export identifies the first rejected construct. The report measures use of the Rust block index separately from conformance and compares both saves against the full parser. It stores no source text. Coverage floors apply separately to each grammar and extension setting.

The [mixed block tests](test/rust/blockCombinations.spec.ts) generate 39,185 distinct documents and run each with extensions off and on. They compare both parser paths and require the second save to match the first byte for byte. If an unfinished code block needs a longer closing fence on export, the test also checks that only the fence width increases.

[Mixed input tests](test/rust/measure.spec.ts) cover long documents with a few non-ASCII edits. The adapter copies verified ASCII chunks in bulk and copies other chunks by UTF-16 code unit, including unpaired surrogates. The last chunk overwrites temporary bytes before Rust reads the buffer.

A completed whole-document transaction may repaint a single paragraph in place. The [preflight check](src/editor/paragraphReplacement.ts) walks the live DOM and block tree together. It can retain plain paragraphs and unchanged, inactive ATX headings with intact controls. Folded sections, references, quick-insert placeholders and unexpected markup trigger a full rebuild. The [replacement tests](src/__tests__/replaceContent.spec.ts) cover both paths, heading identity and history. Asynchronous input must check the document generation and target block before writing back. A delayed text paste must also verify the selection and target text. [Paragraph drags](src/ui/paragraphFrontButton/index.ts) and deferred menu openings check the generation even if the same nodes remain attached.

Each editor keeps an empty [paragraph](src/block/commonMark/paragraph/index.ts) and one empty [content element](src/block/content/paragraphContent/index.ts) as templates. The content template follows the current editability and translated insertion hint. [TreeNode](src/block/base/treeNode.ts) binds each fresh shallow clone to its own block before rendering text. Keep new per-block state and listeners off the templates. The [rebuild tests](src/inline/__tests__/initialMarkup.spec.ts) check document switches, reading mode and translation changes.

### Appearance

[Editor defaults](src/config/index.ts) apply to standalone hosts. mdRE supplies its own [desktop preferences](../desktop/static/preference.json). Update typography with `setOptions`. The [block](src/assets/styles/blockSyntax.css) and [inline](src/assets/styles/inlineSyntax.css) styles consume these values.

| Option | CSS hook | Standalone behavior |
| --- | --- | --- |
| `fontSize`, `lineHeight` | `--mu-font-size`, `--mu-line-height` | 16 px and 1.6 |
| `editorFontFamily` | `--mu-font-family` | Open Sans stack |
| `codeFontSize` | `--mu-code-font-size` | Code blocks default to 90%. Inline code stays at 0.8em |
| `codeFontFamily` | `--mu-code-font-family` | Inline and block code use the DejaVu Sans Mono stack |
| `wrapCodeBlocks` | `.mu-code-wrap` | Off |

Keep column width (`--editor-area-width`) and palette variables (`--editor-color-*`) available for host themes.

## Project structure

| Directory | Purpose |
| --- | --- |
| [src/](src/) | Engine, UI plugins and co-located unit tests |
| [test/spec/](test/spec/conformance.md) | Static HTML conformance and Markdown round trips |
| [test/inline-spec/](test/inline-spec/README.md) | Live lexer comparisons and reviewed differences |
| [examples/](examples/README.md) | Vite browser demo |
| [e2e/](e2e/README.md) | Playwright host and browser suites |

## Development

Run from the mdRE workspace root. Root `dev`, `build` and `test` target the desktop. Use [package scripts](package.json) to select the engine.

| Command | Coverage |
| --- | --- |
| `pnpm -C packages/myre test` | Co-located unit tests under `src/**/__tests__/` |
| `pnpm -C packages/myre test:spec` | CommonMark, GFM, the comparison harness and round trips |
| `pnpm -C packages/myre test:rust` | [Build the Windows UI first](../desktop/src-tauri/README.md#myre-对照检查). Exercise the actual module, differential fixtures and existing conformance suites. Set `MARKTEXT_PANDOC` to an existing Pandoc executable for external list comparisons. An invalid explicit path fails the suite. |
| `pnpm -C packages/myre test:inline-spec` | Live inline lexer against an independent baseline |
| `pnpm -C packages/myre test:inline-spec:types` | Inline harness types |
| `pnpm -C packages/myre lint` | ESLint over `src` and `test` |
| `pnpm -C packages/myre lint:types` | TypeScript without emission |
| `pnpm -C packages/myre lint:css` | Stylelint over source CSS |
| `pnpm -C packages/myre check-circular` | Madge from the public entry point |
| `pnpm -C packages/myre/e2e e2e:chromium` | Browser tests on the standalone host |

For desktop integration, see the [architecture guide](../../docs/ARCHITECTURE.md) and [verification guide](../../docs/DEVELOPMENT.md#按改动验证). The root ESLint and Prettier configurations exclude myRE.

## Build

`pnpm -C packages/myre build:types` runs [the declaration-only build](tsconfig.build.json) for desktop type checking. `pnpm -C packages/myre build` runs TypeScript and [Vite](vite.config.ts) with the `chrome70` target. The configured library entries are `lib/es/index.js`, `lib/umd/index.js` and `lib/cjs/index.js`, with declarations under `lib/types/` and icons and fonts under `lib/assets/`.

## Publishing

The development `exports` map resolves to `src/index.ts`. `publishConfig.exports` describes the built package. Building the library and packaging mdRE are separate operations. Neither command publishes the engine.

## FAQ

**Which version identifies the engine?**

Use the version in [the myRE manifest](package.json). The [desktop manifest](../desktop/package.json) has its own version.

**Why did a spec test fail after a parser fix?**

The static suite fails on both regressions and unexpected passes. Confirm the fixed example, remove the obsolete entry from [expected failures](test/spec/expected-failures.json) and update the [conformance tables](test/spec/conformance.md). The [inline suite](test/inline-spec/README.md) maintains a separate baseline.

## License

[MIT](../../LICENSE) © [Jocs](https://github.com/Jocs)
