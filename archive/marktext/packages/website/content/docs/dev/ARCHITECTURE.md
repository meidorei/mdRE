# Project Architecture

MarkText is a desktop Markdown editor built on Electron, Vue 3 and Pinia. Muya is the TypeScript engine behind the live editor. The Next.js website serves project information and documentation. All three packages share a pnpm workspace.

## Repository layout

```text
package.json                 Workspace commands and shared tooling
pnpm-workspace.yaml          Workspace membership and build permissions
scripts/                     Installation, locales and license tooling
packages/
  desktop/                   Electron application (marktext)
    src/common/              Shared Node utilities
    src/main/                Application lifecycle, windows, I/O and IPC
    src/preload/             Typed contextBridge APIs
    src/renderer/src/        Vue components, Pinia stores and editor hosts
    src/shared/types/        Cross-process types and IPC contract
    src/shared/preferences/  Preference validation schema
    src/shared/applicationState/  Session, layout and startup planning
    static/                  Locales, icons and other app assets
    build/                   Packaging resources
    test/                    Desktop unit and Playwright tests
    out/                     Compiled bundles (generated)
  muya/                      Editor engine (@muyajs/core)
    src/                     TypeScript implementation
    test/spec/               Markdown export conformance and round-trip suites
    test/inline-spec/        Live editor inline syntax conformance suite
    examples/                Standalone demo workspace (muya-examples)
    e2e/                     Browser Playwright workspace (muya-e2e)
  website/                   Next.js documentation and project website
    content/docs/            Documentation Markdown sources
    public/docs/             Documentation images and other static assets
    src/app/                 Website and documentation routes
    scripts/                 Documentation index, project data and Worker checks
dist/                        Packaged installers (generated)
```

Root desktop commands proxy to `packages/desktop`. The editor engine and website have their own scripts. See [Build instructions](BUILD.md#development-and-checks) for targeted checks.

## Electron boundaries

### Main process

`packages/desktop/src/main/index.ts` is the Electron entry point. The main process owns window lifecycles, filesystem operations, native dialogs, file watchers and operating-system integrations. Avoid blocking it with long synchronous operations.

### Preload bridge

`packages/desktop/src/preload/index.ts` exposes typed APIs through `contextBridge`. Editor and preferences windows both use `contextIsolation: true`, `sandbox: true` and `nodeIntegration: false` in `src/main/config.ts`.

Renderer code accesses native capabilities through `window.electron`, `window.fileUtils`, `window.path` and other bridge APIs. The shared IPC contract defines channel names, payloads and return types. Main and preload compile to CommonJS. The renderer compiles to ES modules. See [IPC](IPC.md).

Production windows enable web security. Development disables it to load document-local `file://` images from the Vite HTTP origin.

### Renderer

`packages/desktop/src/renderer/src/main.ts` mounts the Vue application for both editor and preferences windows. The hash router selects the window view. Pinia stores coordinate tabs, document modes, preferences, layout and folder roots. The editor window uses Muya for live editing and mounts CodeMirror when source mode is active.

## Desktop modules

Paths in this table are relative to `packages/desktop/`.

| Module | Main entry points | Responsibilities |
| --- | --- | --- |
| Application and windows | `src/main/app/index.ts`, `src/main/app/windowManager.ts`, `src/main/windows/` | Start the application, handle command-line and OS open requests, and manage editor and preferences windows. |
| Editing and tabs | `src/renderer/src/components/editorWithTabs/`, `src/renderer/src/store/editor.ts`, `src/renderer/src/services/documentViewState.ts` | Host Muya and CodeMirror, track active documents and unsaved changes, and retain each tab's view state. |
| File tree and search | `src/renderer/src/store/project.ts`, `src/main/windows/projectRoots.ts`, `src/main/filesystem/watcher.ts`, `src/main/ipc/ripgrep.ts` | Display multiple folder roots, watch files and trees, and search across available roots with ripgrep. In-document search runs in the active editor. |
| Menus and shortcuts | `src/main/menu/`, `src/main/commands/`, `src/main/keyboard/`, `src/renderer/src/store/commandCenter.ts` | Register menu and keyboard actions, route commands to the active window, and display active bindings in the command palette and editor tools. |
| Preferences and language | `src/main/preferences/`, `src/shared/preferences/schema.json`, `src/renderer/src/prefComponents/`, `static/locales/` | Validate and persist application preferences, display settings, and load localized strings. |
| Document I/O and recovery | `src/main/applicationState/sessionHost.ts`, `src/main/filesystem/markdown.ts`, `src/renderer/src/services/windowSession.ts` | Register open documents, checkpoint window state, recover unsaved content, and read and save Markdown with its format metadata. |
| Export and media | `src/renderer/src/util/exportHtml.ts`, `src/renderer/src/services/printService.ts`, `src/renderer/src/components/mediaViewer/`, `src/main/menu/actions/file.ts`, `src/main/ipc/` | Render styled HTML, coordinate PDF and optional Pandoc export, and bridge native image, clipboard and diagram operations. |

See [Interface](INTERFACE.md) for the editor layout and navigation controls.

## Preferences and session recovery

`src/main/preferences/preferenceFile.ts` validates preferences against `src/shared/preferences/schema.json` and writes `preferences.json` atomically. `src/main/applicationState/sessionHost.ts` coordinates session snapshots with `src/renderer/src/services/windowSession.ts`. Startup planning and defaults live in `src/shared/applicationState/`. Under the user-data directory, window layout, folder roots and document metadata are stored in `state/application-state.json`. Unsaved content uses `recovery/<window-id>/<document-id>.json`.

## Muya

`packages/muya/src/index.ts` exports the `Muya` class, state and selection types, HTML export helpers and floating editor plugins. The Electron renderer consumes `@muyajs/core` as a workspace dependency. The standalone demo and browser tests use the same public entry point.

| Area in `packages/muya/src/` | Responsibilities |
| --- | --- |
| `muya.ts`, `editor/` | Manage the editor lifecycle and public commands. Dispatch DOM input and IME events to the active block and coordinate transactions, search and clipboard handling. |
| `state/` | Hold the committed JSON document, convert Markdown to and from state, generate HTML for export, and derive the heading outline. |
| `block/`, `inline/` | Maintain the interactive block tree, render inline syntax as users type, and map between rendered positions and source text coordinates. |
| `editor/transactions/`, `selection/`, `history/` | Batch edits, apply editing rules, update committed state, the live block tree and selection, and record undo/redo operations. |
| `ui/` | Supply floating menus and controls such as the inline toolbar, quick insert, image tools and table tools. Hosts register plugins with `Muya.use()`. |

An input handler can queue an edit until the next animation frame. Transactions publish `json-change` after commit, and `getMarkdown()` reads the committed state. Call `flush()` before saving, exporting or switching documents. Use `setContent()` to load a document and reset engine history. Use `replaceContent()` for an undoable whole-document change.

Electron Vite and Vitest resolve Muya's source through the package's `exports` map. Desktop type checking uses generated declarations in `packages/muya/lib/types/`. See [TypeScript](TYPESCRIPT.md).

## Opening a document

1. Open requests can come from a native dialog, the sidebar, the command line or an OS open event.
2. For a file opened in an existing window, `EditorWindow.openTab()` delegates to `SessionHost.openFile()`. The session host requests a checkpoint and selects a matching open tab or loads and registers the file.
3. For a newly registered document, the main process sends `mt::state::document-opened`. The renderer's `windowSession.ts` updates the editor store from the payload. At window startup, the same service retrieves the initial documents and layout through `mt::state::get-window-initialization`.
4. The active editor view loads the Markdown and restores any available tab view state.

Sidebar opens can reuse a preview tab. Editing the document or double-clicking the sidebar file keeps that tab open.

## Editing modes and saving

- **Live editor and source mode.** Entering source mode flushes Muya and passes Markdown to CodeMirror. Source edits update the tab's Markdown. On return, the live editor applies changed text with `replaceContent()` so the source edits can be undone as one change in Muya. Tab switches capture the outgoing editor state before loading the next document.
- **Save and Save As.** The renderer flushes the active editor and submits a checkpoint before invoking `mt::state::save-document`. The main process checks for changes on disk, prompts on conflicts and opens a native dialog when it needs a destination. The Markdown filesystem module writes using the captured encoding, BOM and line-ending settings.
- **Reading Mode.** Each tab tracks its own mode. Entering Reading Mode commits pending source edits, switches to the rendered Muya view and disables editing. The main process coordinates the transition with in-flight writes. Ordinary Save and autosave pause for that tab. The close dialog can still offer to save earlier unsaved edits.

## Website

`packages/website/src/app/` contains the project homepage and its download section, the sponsor page, and the documentation routes. `src/lib/docs-nav.ts` maps documentation files to stable routes. `src/lib/markdown.ts` renders the Markdown, generates heading links and resolves local documentation links.

`scripts/build-docs-index.ts` generates `public/docs-index.json` for the documentation search palette. The website uses Next.js for local development and OpenNext for Cloudflare Workers. See [Website development](WEBSITE.md) for editing, indexing and preview commands.
