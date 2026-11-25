# Interface

## Main interface

![Title bar, sidebar and tabbed editor in an earlier window layout](../assets/marktext-interface.png)

- Green: titlebar
- Orange: sidebar
- Red: editor with tabs and per-tab notification at the bottom

The screenshot shows an earlier window layout. The current editor window also has a separate outline panel for the active document's headings. `packages/desktop/src/renderer/src/store/layout.ts` tracks which panels are visible.

### Titlebar

The title bar shows document information and the statistics counter. Its statistics popover shows document and selection counts, file timestamps and a per-tab Reading Mode switch. Linux and Windows expose the application menu and window controls in the custom title bar. The `titleBarStyle` preference also offers native window decorations. macOS uses the hidden-inset title-bar configuration in `packages/desktop/src/main/config.ts`.

### Sidebar

The optional, resizable sidebar contains the filesystem explorer and a find-in-files search powered by ripgrep. The explorer includes a collapsible _Opened Files_ section (`openedFilesInSidebar`). In the 0.24.0 development version, it supports multiple folder roots, search across available roots, and a draggable divider below Opened Files.

### Document outline

The outline in `editorWithTabs/outline.vue` navigates headings in the active document in both live and source mode. The expanded outline occupies a resizable column on the configured side of the editor. When collapsed, its icon opens a floating preview on hover or focus. Width, position and expanded state are saved per window in `state/application-state.json`. The `tocPosition` preference supplies the default side for new layouts. Documents without headings show an empty state.

### Editor

Tabs sit above the document. The notification bar below the document reports events such as external changes and deletions. The editor area hosts Muya for live editing and CodeMirror for source mode. Muya provides the inline toolbar, emoji picker, quick insert and image tools. A rendered diagram, math block or HTML block shows its toolbar on hover. Diagrams and images can open in the shared media viewer for zooming, panning and image export. See [Editing modes and saving](ARCHITECTURE.md#editing-modes-and-saving).

#### Editor shortcuts

The desktop main process handles command shortcuts. Muya menus display the active desktop bindings, including custom overrides and unbound commands.

Set `keyboardShortcuts: false` on `InlineFormatToolbar` and `ParagraphQuickInsertMenu`, and provide `getShortcut(action)` to both and `ParagraphFrontMenu`. Empty results hide the hint. Call `muya.refreshShortcutHints()` when bindings change. Clicks and slash-menu navigation remain enabled; standalone consumers can omit these options to retain defaults.

Recording, conflict checks and dispatch share the layout-aware `KeyboardMapper` in `common/localShortcut`. Retain the upstream MIT notices in `packages/desktop/src/common/localShortcut/LICENSE` when packaging.
