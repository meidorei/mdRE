<template>
  <aside
    ref="outlineRef"
    class="document-outline"
    :data-outline-theme="preferencesStore.customCss ? undefined : preferencesStore.theme"
    :class="{
      'is-expanded': docked,
      'is-floating': !outlineInSidebar && !docked,
      'is-sidebar': outlineInSidebar,
      'is-visible': visible,
      'is-right': onRight,
      'is-resizing': resizing
    }"
    :style="{ '--outline-width': `${width}px` }"
    :aria-label="t('sideBar.toc.title')"
    @focusin="enter"
    @focusout="handleFocusOut"
    @keydown.esc.stop="dismiss"
  >
    <icon-tooltip
      :content="toggleLabel"
      :placement="onRight ? 'left' : 'right'"
    >
      <span :class="outlineInSidebar ? 'sidebar-toggle-anchor' : 'outline-toggle-anchor'">
        <button
          ref="toggleRef"
          class="plain-button outline-toggle"
          :class="{ 'sidebar-disclosure': outlineInSidebar }"
          type="button"
          :aria-label="toggleLabel"
          :aria-expanded="visible"
          aria-controls="document-outline-tree"
          @mouseenter="enter"
          @mouseleave="leave"
          @click="toggle"
        >
          <template v-if="outlineInSidebar">
            <svg
              viewBox="0 0 16 16"
              aria-hidden="true"
            >
              <path d="m6 3.5 4.5 4.5L6 12.5" />
            </svg>
            {{ t('sideBar.toc.title') }}
          </template>
          <svg
            v-else
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <rect
              x="1.8"
              y="2.8"
              width="16.4"
              height="14.4"
              rx="2.8"
            />
            <path d="M7 3.3v13.4" />
            <path :d="docked ? 'M13.9 7.4 11.25 10l2.65 2.6' : 'M11.35 7.4 14 10l-2.65 2.6'" />
          </svg>
        </button>
      </span>
    </icon-tooltip>
    <div
      id="document-outline-tree"
      class="outline-body"
      :aria-hidden="!visible"
      :inert="!visible"
      @mouseenter="enter"
      @mouseleave="leave"
    >
      <span
        v-if="docked && !outlineInSidebar"
        class="outline-title"
        :title="t('sideBar.toc.title')"
      >{{
        t('sideBar.toc.title')
      }}</span>
      <icon-tooltip :content="bulkLabel">
        <span
          v-show="hasHeadings"
          class="outline-bulk-anchor"
        >
          <button
            class="plain-button outline-bulk-toggle"
            type="button"
            :aria-label="bulkLabel"
            :disabled="!tocRef?.canToggleAll"
            @mousedown.prevent
            @click="tocRef?.toggleAll()"
          >
            <svg
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path
                :d="tocRef?.allCollapsed
                  ? 'M5.5 7.7 10 3.2l4.5 4.5M5.5 12.3l4.5 4.5 4.5-4.5'
                  : 'M5.5 3.4 10 7.9l4.5-4.5M5.5 16.6 10 12.1l4.5 4.5'"
              />
            </svg>
          </button>
        </span>
      </icon-tooltip>
      <toc
        ref="tocRef"
        :visible="visible"
      />
    </div>
    <div
      v-if="docked && !outlineInSidebar"
      class="outline-resizer"
      role="separator"
      tabindex="0"
      :aria-label="t('sideBar.toc.resize')"
      aria-orientation="vertical"
      :aria-valuemin="MIN_WIDTH"
      :aria-valuemax="maximumWidth"
      :aria-valuenow="width"
      @pointerdown.prevent="startResize"
      @pointermove="resize"
      @pointerup="finishResize"
      @pointercancel="finishResize"
      @lostpointercapture="finishResize"
      @keydown="resizeWithKeyboard"
    />
  </aside>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useEditorStore } from '@/store/editor'
import { useLayoutStore } from '@/store/layout'
import { usePreferencesStore } from '@/store/preferences'
import { MIN_EDITOR_WIDTH } from '@/util/editorLayout'
import Toc from '../sideBar/toc.vue'
import IconTooltip from '@/components/iconTooltip/index.vue'
import bus from '@/bus'

const { t } = useI18n()
const layoutStore = useLayoutStore()
const preferencesStore = usePreferencesStore()
const { showToc, outlineInSidebar, tocVisible } = storeToRefs(layoutStore)
const editorStore = useEditorStore()
const hasHeadings = computed(() => editorStore.listToc.length > 0)
const outlineRef = ref<HTMLElement | null>(null)
const toggleRef = ref<HTMLButtonElement | null>(null)
const tocRef = ref<InstanceType<typeof Toc> | null>(null)
const bulkLabel = computed(() =>
  t(tocRef.value?.allCollapsed ? 'sideBar.toc.expandAll' : 'sideBar.toc.collapseAll')
)
const hovering = ref(false)
const docked = showToc
const onRight = computed(() => layoutStore.outlinePosition === 'right')
const visible = computed(() => tocVisible.value || (!outlineInSidebar.value && hovering.value))
const toggleLabel = computed(() => t(docked.value ? 'sideBar.toc.collapse' : 'sideBar.toc.expand'))
const MIN_WIDTH = 180
const MAX_WIDTH = 600
const preferredWidth = computed({
  get: () => layoutStore.outlineWidth,
  set: (value) => layoutStore.SET_OUTLINE_WIDTH(value)
})
const containerWidth = ref(window.innerWidth)
const maximumWidth = computed(() =>
  Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, containerWidth.value - MIN_EDITOR_WIDTH))
)
const width = computed(() => Math.min(preferredWidth.value, maximumWidth.value))
const resizing = ref(false)
let dragStart: { x: number; width: number; direction: number } | undefined
let observer: ResizeObserver | undefined
let closeTimer: ReturnType<typeof setTimeout> | undefined
watch(showToc, () => {
  clearTimeout(closeTimer)
  hovering.value = false
  finishResize()
})

const enter = (): void => {
  if (outlineInSidebar.value) return
  clearTimeout(closeTimer)
  hovering.value = true
}
const leave = (): void => {
  if (outlineInSidebar.value) return
  clearTimeout(closeTimer)
  closeTimer = setTimeout(() => {
    hovering.value = false
  }, 150)
}
const dismiss = (): void => {
  clearTimeout(closeTimer)
  if (!docked.value) toggleRef.value?.focus()
  hovering.value = false
}
const handleFocusOut = (event: FocusEvent): void => {
  if (!outlineRef.value?.contains(event.relatedTarget as Node | null)) leave()
}
const toggle = (): void => {
  layoutStore.TOGGLE_LAYOUT_ENTRY('showToc')
}

const setAllExpanded = (expanded: unknown): void => {
  if (typeof expanded !== 'boolean' || !tocRef.value?.canToggleAll) return
  if (!tocVisible.value) layoutStore.TOGGLE_LAYOUT_ENTRY('showToc')
  enter()
  tocRef.value.setAllExpanded(expanded)
}

const setWidth = (value: number): void => {
  preferredWidth.value = Math.max(MIN_WIDTH, Math.min(maximumWidth.value, value))
}
const startResize = (event: PointerEvent): void => {
  if (event.button !== 0 || !event.isPrimary) return
  dragStart = { x: event.clientX, width: width.value, direction: onRight.value ? -1 : 1 }
  resizing.value = true
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}
const resize = (event: PointerEvent): void => {
  if (!dragStart) return
  // Pointer coordinates and devicePixelRatio both contain rounding noise
  // at fractional zoom. Keep subpixel movement at CSS layout precision.
  const next = dragStart.width + (event.clientX - dragStart.x) * dragStart.direction
  setWidth(Math.round(next * 64) / 64)
}
const finishResize = (): void => {
  if (!dragStart) return
  dragStart = undefined
  resizing.value = false
}
const resizeWithKeyboard = (event: KeyboardEvent): void => {
  const direction = onRight.value ? -1 : 1
  if (event.key === 'ArrowLeft') setWidth(width.value - 10 * direction)
  else if (event.key === 'ArrowRight') setWidth(width.value + 10 * direction)
  else if (event.key === 'Home') setWidth(MIN_WIDTH)
  else if (event.key === 'End') setWidth(maximumWidth.value)
  else return
  event.preventDefault()
}
watch(onRight, finishResize)
onMounted(() => {
  bus.on('outline:set-all-expanded', setAllExpanded)
  if (outlineInSidebar.value) return
  const container = outlineRef.value?.parentElement
  if (!container) return
  // A docked outline contributes to the editor's first layout. Clamp its
  // restored width immediately, even before the first observer notification.
  if (docked.value) containerWidth.value = container.clientWidth
  observer = new ResizeObserver(() => {
    containerWidth.value = container.clientWidth
  })
  // Clamping the outline can remove a horizontal scrollbar. The pane's
  // outer width stays the same even when its content height changes.
  observer.observe(container, { box: 'border-box' })
})
onBeforeUnmount(() => {
  bus.off('outline:set-all-expanded', setAllExpanded)
  observer?.disconnect()
  clearTimeout(closeTimer)
})
</script>

<style scoped>
.document-outline {
  position: absolute;
  inset: 0 auto 0 0;
  z-index: 5;
  pointer-events: none;
  width: 48px;
  height: 100%;
  color: var(--sideBarColor);
  box-sizing: border-box;
}
.document-outline.is-right {
  inset: 0 0 0 auto;
  order: 1;
}
.document-outline.is-expanded {
  position: relative;
  inset: auto;
  flex: 0 0 var(--outline-width);
  width: var(--outline-width);
}
/* The same chevron has to read on both the page and the selected row. */
.document-outline[data-outline-theme] {
  --outline-chevron: color-mix(in srgb, var(--sideBarIconColor) 88%, var(--editorColor));
}
:where(body:not(.dark)) .document-outline[data-outline-theme],
.document-outline[data-outline-theme="everforest-dark"],
.document-outline[data-outline-theme="palenight"] {
  --outline-chevron: color-mix(in srgb, var(--sideBarIconColor) 50%, var(--editorColor));
}
.document-outline[data-outline-theme="light"] {
  --outline-chevron: rgb(95 102 109 / 84%);
}
.document-outline[data-outline-theme="dark"],
.document-outline[data-outline-theme="one-dark"],
.document-outline[data-outline-theme="cyberdream"],
.document-outline[data-outline-theme="oxocarbon-dark"],
.document-outline[data-outline-theme="synthwave-84"] {
  --outline-chevron: color-mix(in srgb, var(--sideBarIconColor) 82%, transparent);
}
.document-outline[data-outline-theme="solarized-light"] {
  --outline-chevron: rgb(60 74 79 / 68%);
  --outline-control: color-mix(in srgb, var(--ui-secondary) 95%, black);
}
.document-outline[data-outline-theme="solarized-dark"] {
  --outline-chevron: rgb(173 184 186 / 65%);
}
.document-outline[data-outline-theme="everforest-light"] {
  --outline-chevron: rgb(58 67 72 / 66%);
}
.document-outline[data-outline-theme="material-dark"] {
  --outline-chevron: var(--sideBarIconColor);
  --outline-control: var(--editorColor);
}
.document-outline[data-outline-theme="ulysses"] {
  --outline-chevron: rgb(80 80 80 / 73%);
  --outline-control: var(--outline-chevron);
}
.outline-toggle-anchor {
  display: block;
  width: 48px;
}
.is-right .outline-toggle-anchor {
  margin-left: auto;
}
.outline-toggle-anchor .outline-toggle {
  pointer-events: auto;
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  margin: 24px 8px 8px;
  border-radius: 8px;
  color: var(--outline-control, var(--ui-secondary));
}
.outline-toggle:hover {
  background: var(--ui-rest);
  color: var(--ui-ink);
}
.outline-toggle-anchor .outline-toggle svg {
  width: 18px;
  height: 18px;
}
.is-right .outline-toggle svg {
  transform: scaleX(-1);
}
.outline-title {
  position: absolute;
  top: 0;
  left: 42px;
  right: 42px;
  height: 32px;
  line-height: 32px;
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.outline-resizer {
  position: absolute;
  inset: 0 0 0 auto;
  z-index: 2;
  box-sizing: border-box;
  width: 3px;
  cursor: col-resize;
  pointer-events: auto;
  touch-action: none;
  -webkit-app-region: no-drag;
}
.is-right .outline-resizer {
  inset: 0 auto 0 0;
}
.outline-resizer:hover,
.outline-resizer:focus-visible,
.is-resizing .outline-resizer {
  border-right: 2px solid var(--iconColor);
}
.is-right .outline-resizer:hover,
.is-right .outline-resizer:focus-visible,
.is-right.is-resizing .outline-resizer {
  border-right: 0;
  border-left: 2px solid var(--iconColor);
}
.outline-bulk-anchor {
  position: absolute;
  top: 0;
  right: 8px;
  opacity: 0;
}
.is-right .outline-bulk-anchor {
  left: 8px;
  right: auto;
}
.document-outline:hover .outline-bulk-anchor,
.document-outline:focus-within .outline-bulk-anchor {
  opacity: 1;
}
.outline-bulk-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  color: var(--outline-control, var(--ui-secondary));
}
.outline-bulk-toggle:hover:not(:disabled) {
  background: var(--ui-rest);
  color: var(--ui-ink);
}
.outline-bulk-toggle:disabled {
  opacity: 0.4;
}
.outline-toggle:focus-visible,
.outline-bulk-toggle:focus-visible {
  outline: 2px solid var(--ui-focus);
  outline-offset: -2px;
  border-radius: 7px;
}
.outline-bulk-toggle svg {
  width: 16px;
  height: 16px;
}
.outline-body {
  position: absolute;
  inset: 24px auto 16px 0;
  box-sizing: border-box;
  width: var(--outline-width);
  padding: 40px 8px 12px;
  background: var(--editorBgColor);
  border-radius: 8px;
  opacity: 0;
  visibility: hidden;
  transform: translateX(-8px);
  transition:
    opacity 180ms ease,
    transform 180ms ease,
    visibility 180ms;
  pointer-events: none;
}
.is-expanded .outline-body {
  width: 100%;
  border-radius: 0;
}
.is-right .outline-body {
  left: auto;
  right: 0;
  transform: translateX(8px);
}
.is-visible .outline-body {
  opacity: 1;
  visibility: visible;
  transform: translateX(0);
  pointer-events: auto;
}
.is-floating .outline-body {
  top: 16px;
}
.is-floating .outline-bulk-anchor {
  top: 8px;
}
.is-floating.is-visible .outline-body {
  border-radius: 13px;
  background: var(--floatBgColor);
  box-shadow: var(--ui-shadow);
}
.document-outline.is-sidebar {
  display: flex;
  flex-direction: column;
  position: relative;
  inset: auto;
  z-index: auto;
  width: 100%;
  height: auto;
  min-height: 0;
  flex: 0 0 auto;
  box-sizing: border-box;
  padding-top: 7px;
  margin-top: 3px;
  pointer-events: auto;
}
.is-sidebar::before {
  content: '';
  position: absolute;
  inset: 0 15px auto;
  height: 1px;
  background: var(--ui-edge);
}
.is-sidebar.is-expanded {
  flex: 1;
  min-height: 106px;
}
.sidebar-toggle-anchor {
  margin: 0 45px 0 9px;
  flex: none;
}
.is-sidebar .outline-toggle {
  width: 100%;
}
.is-sidebar .outline-body {
  position: static;
  flex: 1;
  min-height: 0;
  padding: 2px 8px 4px;
  background: transparent;
  transform: none;
  transition: none;
}
.is-sidebar:not(.is-expanded) .outline-body {
  display: none;
}
.is-sidebar .outline-bulk-anchor {
  top: 7px;
  right: 9px;
}
.is-sidebar :deep(.el-tree-node__content) {
  font-size: 13px;
  min-height: 29px;
}
.is-sidebar :deep(.el-tree-node) {
  margin-top: 1px;
}
@media (hover: none) {
  .is-sidebar .outline-bulk-anchor { opacity: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .outline-body {
    transition: none;
  }
}
</style>

<style>
/* MyRE mounts this affordance on body, outside the editor's stacking context. */
body:has(.document-outline.is-floating.is-visible) .mu-front-button-wrapper {
  visibility: hidden;
}
</style>
