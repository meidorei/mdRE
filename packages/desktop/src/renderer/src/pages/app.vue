<template>
  <div class="editor-container">
    <side-bar v-if="init" />

    <div class="editor-middle">
      <title-bar
        :project="projectTree"
        :pathname="pathname"
        :filename="filename"
        :active="windowActive"
        :platform="platform"
        :is-saved="isSaved"
      />

      <div
        v-if="!init"
        class="editor-placeholder"
      />
      <recent v-if="!hasCurrentFile && init" />
      <editor-with-tabs
        v-if="hasCurrentFile && init"
        :markdown="markdown"
        :cursor="cursor"
        :source-index-cursor="sourceIndexCursor"
        :source-code="sourceCode && !currentFile?.readOnly"
        :show-tab-bar="showTabBar"
        :text-direction="textDirection"
        :platform="platform"
      />
      <footer
        v-if="init"
        class="editor-footer"
      >
        <editor-actions v-if="!showSideBar" />
        <document-statistics
          v-if="wordCount"
          :pathname="pathname"
          :word-count="wordCount"
          :selection-word-count="selectionWordCount"
          :is-saved="isSaved"
          :read-only="!!currentFile?.readOnly"
          :mode-changing="!!currentFile?.modeChanging"
          @toggle-reading="setReadingMode"
        />
      </footer>
      <command-palette />
      <about-dialog />
      <export-setting-dialog />
      <rename />
      <import-modal />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, watch, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { useMainStore } from '@/store'
import { storeToRefs } from 'pinia'
import { addStyles, addCustomStyle, type AddStylesOptions } from '@/util/theme'
import { useThemeTransition } from '@/util/themeTransition'
import Recent from '@/components/recent/index.vue'
import EditorWithTabs from '@/components/editorWithTabs/index.vue'
import TitleBar from '@/components/titleBar/index.vue'
import DocumentStatistics from '@/components/titleBar/documentStatistics.vue'
import EditorActions from '@/components/editorActions.vue'
import SideBar from '@/components/sideBar/index.vue'
import AboutDialog from '@/components/about/index.vue'
import CommandPalette from '@/components/commandPalette/index.vue'
import ExportSettingDialog from '@/components/exportSettings/index.vue'
import Rename from '@/components/rename/index.vue'
import ImportModal from '@/components/import/index.vue'
import bus from '@/bus'
import { DEFAULT_STYLE } from '@/config'
import { useLayoutStore } from '@/store/layout'
import { useListenForMainStore } from '@/store/listenForMain'
import { usePreferencesStore } from '@/store/preferences'
import { useEditorStore } from '@/store/editor'
import { useCommandCenterStore } from '@/store/commandCenter'
import { useProjectStore } from '@/store/project'
import { useNotificationStore } from '@/store/notification'
import { startWindowSession } from '@/services/windowSession'

const mainStore = useMainStore()
const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()
const layoutStore = useLayoutStore()
const projectStore = useProjectStore()
const listenForMainStore = useListenForMainStore()
const commandCenterStore = useCommandCenterStore()
const notificationStore = useNotificationStore()

const timer = ref<ReturnType<typeof setTimeout> | null>(null)

const { windowActive, platform, init } = storeToRefs(mainStore)
const { showTabBar, showSideBar } = storeToRefs(layoutStore)
const { sourceCode, theme, customCss, textDirection, zoom } = storeToRefs(preferencesStore)
const { projectTree } = storeToRefs(projectStore)
const { currentFile, selectionWordCount } = storeToRefs(editorStore)

watch(
  () => [currentFile.value?.id, currentFile.value?.readOnly],
  () => {
    window.electron.ipcRenderer.send(
      'mt::update-document-mode',
      !!currentFile.value?.readOnly,
      !!currentFile.value
    )
  },
  { immediate: true }
)

const pathname = computed(() => currentFile.value?.pathname)
const filename = computed(() => currentFile.value?.filename)
const isSaved = computed(() => currentFile.value?.isSaved)
// `markdown` is read by `<editor-with-tabs>` whose prop is `required: true`.
// In template space we render that subtree only when `hasCurrentFile` is set,
// but vue-tsc can't see through the v-if guard — coalesce to '' so the prop
// type is `string`. The `<editor-with-tabs>` mount is still gated.
const markdown = computed<string>(() => currentFile.value?.markdown ?? '')
const cursor = computed(() => currentFile.value?.cursor)
const wordCount = computed(() => currentFile.value?.wordCount)
const setReadingMode = (readOnly: boolean): void => {
  if (currentFile.value) void editorStore.SET_READ_ONLY(currentFile.value.id, readOnly)
}
// `sourceIndexCursor` is loosely typed as `unknown` on the editor store; the
// downstream prop expects `Object | undefined`. Cast at the boundary.
const sourceIndexCursor = computed<Record<string, unknown> | undefined>(
  () => currentFile.value?.sourceIndexCursor as Record<string, unknown> | undefined
)

const hasCurrentFile = computed<boolean>(() => {
  return currentFile.value?.markdown !== undefined
})

useThemeTransition(theme)

watch(customCss, (value, oldValue) => {
  if (value !== oldValue) {
    addCustomStyle({
      customCss: value
    })
  }
})

watch(zoom, (zoomValue) => {
  bus.emit('mt::window-zoom', zoomValue)
})

const setupDragDropHandler = (): void => {
  window.addEventListener(
    'dragover',
    (e: DragEvent) => {
      if (
        editorStore.currentFile?.readOnly &&
        e.target instanceof Element &&
        e.target.closest('.mu-editor')
      ) {
        e.preventDefault()
        e.stopPropagation()
        return
      }
      if (!e.dataTransfer || !e.dataTransfer.types.length) return

      if (e.dataTransfer.types.indexOf('Files') >= 0) {
        if (
          e.dataTransfer.items.length === 1 &&
          e.dataTransfer.items[0]!.type.indexOf('image') > -1
        ) {
          // Do nothing
        } else {
          e.preventDefault()
          if (timer.value) {
            clearTimeout(timer.value)
          }
          timer.value = setTimeout(() => {
            bus.emit('importDialog', false)
          }, 300)
          bus.emit('importDialog', true)
        }
        e.dataTransfer.dropEffect = 'copy'
      } else if (e.dataTransfer.types.indexOf('text/uri-list') >= 0) {
        // A web-link / web-image drag (e.g. an <img> dragged from a browser).
        // The myRE editor's own dragover/drop handlers accept these and insert
        // an image block, so leave the drop enabled — forcing dropEffect='none'
        // here would clobber the editor's 'copy' and suppress the drop event.
      } else {
        e.stopPropagation()
        e.dataTransfer.dropEffect = 'none'
      }
    },
    false
  )
}

let stopSidebarContextMenu: (() => void) | undefined
let stopWindowSession: (() => void) | undefined
let stopEditListener: (() => void) | undefined
onUnmounted(() => {
  stopSidebarContextMenu?.()
  stopWindowSession?.()
  stopEditListener?.()
})

onMounted(async () => {
  if (window.marktext?.initialState) {
    preferencesStore.SET_USER_PREFERENCE(window.marktext.initialState)
  }

  mainStore.LISTEN_WIN_STATUS()
  await commandCenterStore.LISTEN_COMMAND_CENTER_BUS()
  layoutStore.LISTEN_FOR_LAYOUT()
  stopEditListener = listenForMainStore.LISTEN_FOR_EDIT()
  preferencesStore.LISTEN_FOR_VIEW()
  listenForMainStore.LISTEN_FOR_SHOW_DIALOG()
  listenForMainStore.LISTEN_FOR_PANDOC_EXPORT()
  listenForMainStore.LISTEN_FOR_PARAGRAPH_INLINE_STYLE()
  projectStore.LISTEN_FOR_UPDATE_PROJECT()
  projectStore.LISTEN_FOR_LOAD_PROJECT()
  stopSidebarContextMenu = projectStore.LISTEN_FOR_SIDEBAR_CONTEXT_MENU()
  preferencesStore.ASK_FOR_USER_PREFERENCE()
  preferencesStore.LISTEN_TOGGLE_VIEW()
  editorStore.LISTEN_SCREEN_SHOT()
  editorStore.LISTEN_FOR_READING_MODE()
  editorStore.LISTEN_FOR_SAVE_AS()
  editorStore.LISTEN_FOR_MOVE_TO()
  editorStore.LISTEN_FOR_SAVE()
  editorStore.REGISTER_EDITOR_COMMANDS()
  editorStore.LISTEN_FOR_RENAME()
  editorStore.LISTEN_FOR_SET_LINE_ENDING()
  editorStore.LISTEN_FOR_SET_ENCODING()
  editorStore.LISTEN_FOR_SET_FINAL_NEWLINE()
  editorStore.LISTEN_FOR_NEW_TAB()
  editorStore.LISTEN_FOR_CLOSE_TAB()
  editorStore.LISTEN_FOR_TAB_CYCLE()
  editorStore.LISTEN_FOR_SWITCH_TABS()
  editorStore.LISTEN_FOR_PRINT_SERVICE_CLEARUP()
  editorStore.LISTEN_FOR_EXPORT_SUCCESS()
  editorStore.LISTEN_FOR_FILE_CHANGE()
  editorStore.LISTEN_WINDOW_ZOOM()
  editorStore.LISTEN_FOR_RELOAD_IMAGES()
  editorStore.LISTEN_FOR_CONTEXT_MENU()

  notificationStore.listenForNotification()

  // Apply the bootstrap fonts before CodeMirror measures lines and restores
  // scrollTop. A later change in line height would move the reading position.
  await nextTick()
  const init = window.marktext?.initialState
  const style: AddStylesOptions = {
    theme: init?.theme ?? DEFAULT_STYLE.theme,
    codeFontFamily: init?.codeFontFamily ?? DEFAULT_STYLE.codeFontFamily,
    codeFontSize: init?.codeFontSize ?? DEFAULT_STYLE.codeFontSize,
    hideScrollbar: init?.hideScrollbar ?? DEFAULT_STYLE.hideScrollbar
  }
  addStyles(style)
  stopWindowSession = await startWindowSession()
  setupDragDropHandler()
})
</script>

<style scoped>
.editor-placeholder,
.editor-container {
  display: flex;
  flex-direction: row;
  position: absolute;
  width: 100vw;
  height: 100vh;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
}
.editor-container .hide {
  z-index: -1;
  opacity: 0;
  position: absolute;
  left: -10000px;
}
.editor-placeholder {
  background: var(--editorBgColor);
}
.editor-middle {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 100vh;
  position: relative;
  & > .editor {
    flex: 1;
  }
}
</style>

<style>
.editor-footer,
.sidebar-footer {
  display: flex;
  align-items: center;
  flex: 0 0 40px;
  box-sizing: border-box;
  padding: 2px 10px 6px;
  user-select: none;
  -webkit-app-region: no-drag;
}
.editor-footer {
  background: var(--editorBgColor);
}
:is(.command-palette, .print-settings-dialog, .rename, .about-dialog, .import-dialog, .pref-theme) .el-overlay {
  background-color: var(--ui-scrim);
}
.editor-middle :is(.print-settings-dialog, .about-dialog, .rename, .import-dialog) .el-dialog {
  color: var(--editorColor);
  background: var(--floatBgColor);
  border: 0;
  border-radius: 16px;
  box-shadow: var(--ui-shadow);
  margin: max(16px, min(12vh, (100vh - 510px) / 2)) auto;
  max-height: calc(100vh - 32px);
  overflow: auto;
  --el-dialog-padding-primary: 20px;
  --el-dialog-title-font-size: 18px;
  --el-text-color-regular: var(--editorColor);
  --el-text-color-primary: var(--ui-ink);
  --el-color-primary: var(--ui-focus);
}

:is(.command-palette, .search-bar, .side-bar-search, .rename) input::placeholder {
  color: var(--ui-secondary);
  opacity: 1;
}

.side-bar :is(.opened-file, .folder-name, .side-bar-file),
.side-bar-toc .el-tree-node__content {
  transition: background-color var(--ui-feedback);
}
:is(.sidebar-header, .sidebar-footer, .document-outline, .search-bar, .side-bar-search) button,
.title-bar :is(.frameless-titlebar-menu, .sidebar-toggle),
.editor-footer .document-statistics-trigger {
  transition: background-color var(--ui-feedback), color var(--ui-feedback);
}
.document-outline .outline-bulk-anchor {
  transition: opacity var(--ui-feedback);
}
:is(.search-bar, .side-bar-search) .input-focus-border {
  transition: border-color var(--ui-feedback), box-shadow var(--ui-feedback);
}
:is(.search-bar, .side-bar-search) .controls button {
  display: grid;
  place-items: center;
  border-radius: 5px;
}
:is(.search-bar, .side-bar-search) button:not(:disabled):hover { background: var(--ui-rest); }
:is(.search-bar, .side-bar-search) .controls button.active {
  background: color-mix(in srgb, var(--themeColor) 17%, transparent);
}
:is(.search-bar, .side-bar-search) .controls button.active svg {
  fill: var(--ui-focus);
}
:is(.search-bar, .side-bar-search) .input-focus-border:has(> input:focus):not(.error) {
  border-color: var(--ui-focus);
  box-shadow: 0 0 0 2px var(--ui-selected);
}

.editor-middle .recent-files-projects .centered-group {
  color: var(--ui-secondary);
  font-size: 15px;
}
.side-bar :is(.open-project, .empty-project, .no-data) .el-button.is-text.is-has-bg,
.recent-files-projects .centered-group .el-button.is-text.is-has-bg,
.editor-middle .print-settings-dialog .button-controlls .button-primary {
  font-size: 14px;
  padding-inline: 20px;
  height: 36px;
  border: none;
  border-radius: 9px;
  box-shadow: none;
  font-weight: 500;
}
.editor-middle .print-settings-dialog .button-controlls .button-primary {
  color: var(--editorBgColor);
  background: var(--ui-ink);
}
.editor-middle .print-settings-dialog .button-controlls .button-primary:hover {
  background: var(--editorColor);
}

:is(.editor-container, .document-statistics-popover) :is(button, .button, [role="tab"]):focus-visible {
  outline: 2px solid var(--ui-focus);
  outline-offset: -2px;
}
.editor-container :is(.editor-component, .source-code, .opened-files-list, .tree-wrapper, .project-trees, .search-result, .el-tabs__content)::-webkit-scrollbar,
.document-statistics-popover::-webkit-scrollbar {
  background: transparent;
}
.editor-container :is(.editor-component, .source-code, .opened-files-list, .tree-wrapper, .project-trees, .search-result, .el-tabs__content)::-webkit-scrollbar-thumb,
.document-statistics-popover::-webkit-scrollbar-thumb {
  border-radius: 10px;
  border: 2px solid transparent;
  background-clip: padding-box;
}

@media (prefers-reduced-motion: reduce) {
  .editor-container .title-bar :is(.title, .filename),
  .editor-tabs .tabs-container > li,
  .editor-tabs .new-file {
    transition: none;
  }
}
@media (forced-colors: active) {
  .command-palette .command-item.active,
  .editor-tabs .tabs-container > li.active,
  .side-bar-toc .el-tree-node.is-current > .el-tree-node__content,
  .side-bar-file.current {
    outline: 1px solid Highlight;
    outline-offset: -2px;
  }
}
</style>
