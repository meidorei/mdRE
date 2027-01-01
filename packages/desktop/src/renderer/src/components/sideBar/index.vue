<template>
  <div
    v-show="showSideBar"
    id="editor-sidebar"
    class="side-bar"
    :class="{ 'has-outline': merged }"
    :style="{ width: `${finalSideBarWidth}px` }"
  >
    <div
      v-if="rightColumn === 'files'"
      class="sidebar-header"
    >
      <button
        v-if="merged"
        class="plain-button sidebar-disclosure files-toggle"
        type="button"
        :aria-expanded="filesExpanded"
        aria-controls="sidebar-files"
        @click="filesExpanded = !filesExpanded"
      >
        <svg
          viewBox="0 0 16 16"
          aria-hidden="true"
        >
          <path d="m6 3.5 4.5 4.5L6 12.5" />
        </svg>
        {{ t('sideBar.icons.files') }}
      </button>
      <span
        v-else
        class="sidebar-title"
      >{{ t('sideBar.icons.files') }}</span>
      <icon-tooltip :content="t('sideBar.icons.search')">
        <button
          ref="searchButton"
          type="button"
          class="plain-button search-button"
          :aria-label="t('sideBar.icons.search')"
          @click="openSearch"
        >
          <Search aria-hidden="true" />
        </button>
      </icon-tooltip>
    </div>
    <div class="sidebar-panels">
      <div
        v-show="!merged || filesExpanded || rightColumn === 'search'"
        id="sidebar-files"
        class="sidebar-content"
        :class="{ 'shares-space': merged && showToc && rightColumn === 'files' }"
      >
        <tree
          v-if="rightColumn === 'files'"
          :tabs="tabs"
        />
        <side-bar-search
          v-else-if="rightColumn === 'search'"
          @back="returnToFiles"
        />
      </div>
      <document-outline
        v-if="merged"
        v-show="rightColumn === 'files'"
      />
    </div>
    <div class="sidebar-footer">
      <editor-actions v-if="showSideBar" />
      <icon-tooltip :content="t('menu.file.addFolder')">
        <button
          type="button"
          class="plain-button add-folder-button"
          :aria-label="t('menu.file.addFolder')"
          @click="projectStore.ASK_FOR_OPEN_PROJECT()"
        >
          <Plus aria-hidden="true" />
        </button>
      </icon-tooltip>
    </div>
    <div
      ref="dragBar"
      class="drag-bar"
      role="separator"
      aria-orientation="vertical"
      :aria-label="t('sideBar.icons.files')"
      :aria-valuenow="finalSideBarWidth"
      :aria-valuemin="220"
      :aria-valuemax="layoutStore.sideBarMaximumWidth"
      tabindex="0"
      @keydown="resizeWithKeyboard"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue'
import { useLayoutStore } from '@/store/layout'
import { useProjectStore } from '@/store/project'
import { useEditorStore } from '@/store/editor'

import { Search, Plus } from '@element-plus/icons-vue'
import EditorActions from '@/components/editorActions.vue'
import DocumentOutline from '@/components/editorWithTabs/outline.vue'
import { useI18n } from 'vue-i18n'
import Tree from './tree.vue'
import SideBarSearch from './search.vue'
import IconTooltip from '@/components/iconTooltip/index.vue'
import { storeToRefs } from 'pinia'

const { t } = useI18n()
const searchButton = ref<HTMLButtonElement | null>(null)
const layoutStore = useLayoutStore()
const projectStore = useProjectStore()
const editorStore = useEditorStore()

const dragBar = ref<HTMLDivElement | null>(null)

const sideBarViewWidth = ref(280)

const { rightColumn, showSideBar, sideBarWidth, filesExpanded, showToc } = storeToRefs(layoutStore)

const { tabs } = storeToRefs(editorStore)
const merged = computed(() => layoutStore.outlineInSidebar && !!editorStore.currentFile)

watch(sideBarWidth, (width) => {
  sideBarViewWidth.value = Number(width)
})

const finalSideBarWidth = computed<number>(() => {
  if (!showSideBar.value) return 0
  return Math.min(layoutStore.sideBarMaximumWidth, Math.max(220, sideBarViewWidth.value))
})

let stopDragging: (() => void) | undefined

const resizeWithKeyboard = (event: KeyboardEvent): void => {
  const width = finalSideBarWidth.value
  const max = layoutStore.sideBarMaximumWidth
  if (event.key === 'ArrowLeft') layoutStore.SET_SIDE_BAR_WIDTH(width - 10)
  else if (event.key === 'ArrowRight') layoutStore.SET_SIDE_BAR_WIDTH(Math.min(max, width + 10))
  else if (event.key === 'Home') layoutStore.SET_SIDE_BAR_WIDTH(220)
  else if (event.key === 'End') layoutStore.SET_SIDE_BAR_WIDTH(max)
  else return
  event.preventDefault()
}

onUnmounted(() => stopDragging?.())

onMounted(() => {
  nextTick(() => {
    const dragBarEl = dragBar.value
    if (!dragBarEl) return
    let startX = 0
    let currentSideBarWidth = +sideBarWidth.value
    let startWidth = currentSideBarWidth

    sideBarViewWidth.value = currentSideBarWidth

    const mouseUpHandler = (): void => {
      document.removeEventListener('mousemove', mouseMoveHandler, false)
      document.removeEventListener('mouseup', mouseUpHandler, false)
      layoutStore.SET_SIDE_BAR_WIDTH(currentSideBarWidth)
    }

    const mouseMoveHandler = (event: MouseEvent): void => {
      const offset = event.clientX - startX
      currentSideBarWidth = Math.min(layoutStore.sideBarMaximumWidth, Math.max(220, startWidth + offset))
      sideBarViewWidth.value = currentSideBarWidth
    }

    const mouseDownHandler = (event: MouseEvent): void => {
      startX = event.clientX
      startWidth = finalSideBarWidth.value
      currentSideBarWidth = startWidth
      document.addEventListener('mousemove', mouseMoveHandler, false)
      document.addEventListener('mouseup', mouseUpHandler, false)
    }

    dragBarEl.addEventListener('mousedown', mouseDownHandler, false)
    stopDragging = () => {
      dragBarEl.removeEventListener('mousedown', mouseDownHandler, false)
      document.removeEventListener('mousemove', mouseMoveHandler, false)
      document.removeEventListener('mouseup', mouseUpHandler, false)
    }
  })
})

const openSearch = (): void => {
  layoutStore.SET_LAYOUT({ rightColumn: 'search' })
}

const returnToFiles = (restoreFocus = true): void => {
  layoutStore.SET_LAYOUT({ rightColumn: 'files' })
  if (restoreFocus) nextTick(() => searchButton.value?.focus())
}
</script>

<style scoped>
.side-bar {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  width: 280px;
  height: 100vh;
  min-width: 220px;
  padding-top: 32px;
  box-sizing: border-box;
  position: relative;
  user-select: none;
  background: color-mix(in srgb, var(--sideBarBgColor) 72%, var(--editorBgColor));
  color: var(--editorColor);
}

.sidebar-header,
.sidebar-footer {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  -webkit-app-region: no-drag;
}

.sidebar-header { padding: 12px 12px 9px; }
.sidebar-footer { margin-top: auto; }
.has-outline .sidebar-header {
  padding: 12px 9px 4px;
  gap: 4px;
}

.add-folder-button {
  margin-left: auto;
}

.sidebar-title {
  flex: 1;
  padding-left: 7px;
  color: var(--ui-ink);
  font-size: 15px;
  font-weight: 600;
}

.sidebar-header .search-button,
.sidebar-footer button {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  color: var(--ui-secondary);
}

.sidebar-header .search-button:hover,
.sidebar-footer button:hover {
  background: var(--ui-rest);
  color: var(--ui-ink);
}

.sidebar-header .search-button svg,
.sidebar-footer svg {
  width: 18px;
  height: 18px;
}

.sidebar-panels {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  overflow: auto;
}
.sidebar-content {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
.sidebar-content.shares-space {
  display: flex;
  flex-direction: column;
  flex: none;
  max-height: max(210px, 55vh);
  margin-bottom: 7px;
}
.shares-space :deep(.tree-view) {
  min-height: 0;
  height: auto;
}
.shares-space :deep(.project-trees) {
  flex: 1 1 auto;
}
.shares-space:has(.opened-files-resize) {
  /* Keep the project tree and one open file accessible in a short window.
     The panels can scroll together while the footer stays within reach. */
  height: clamp(212px, 100% - 34px, 68vh);
  max-height: none;
}
.shares-space:has(.opened-files-resize) :deep(.tree-view) {
  flex: 1;
}
.has-outline :deep(.open-project) {
  flex: none;
  padding: 4px 9px;
  align-items: flex-start;
}
.side-bar.has-outline .sidebar-content :deep(.open-project .el-button.is-text.is-has-bg) {
  padding: 0 10px;
  margin: 0;
  height: 30px;
  font-size: 13px;
  font-weight: 400;
  color: var(--ui-secondary);
  background: transparent;
  border-radius: 7px;
}
.side-bar.has-outline .sidebar-content :deep(.open-project .el-button.is-text.is-has-bg:hover) {
  color: var(--ui-ink);
  background: var(--ui-rest);
}

.drag-bar {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  height: 100%;
  width: 3px;
  cursor: col-resize;
  -webkit-app-region: no-drag;
}

.drag-bar:hover,
.drag-bar:focus-visible {
  border-right: 2px solid var(--iconColor);
}
</style>

<style>
.side-bar .sidebar-disclosure {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  flex: 1;
  min-width: 0;
  gap: 7px;
  height: 34px;
  padding: 0 6px;
  border-radius: 7px;
  font-size: 14px;
  font-weight: 600;
  color: var(--ui-ink);
}
.side-bar .sidebar-disclosure:hover { background: var(--ui-rest); }
.side-bar .sidebar-disclosure svg {
  width: 14px;
  height: 14px;
  flex: none;
  fill: none;
  stroke: var(--ui-secondary);
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: transform var(--ui-feedback);
}
.side-bar .sidebar-disclosure[aria-expanded="true"] svg { transform: rotate(90deg); }
</style>
