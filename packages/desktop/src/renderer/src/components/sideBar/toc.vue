<template>
  <div
    class="side-bar-toc"
    :class="[{ 'side-bar-toc-overflow': !wordWrapInToc, 'side-bar-toc-wordwrap': wordWrapInToc }]"
    @focusin="handleTreeFocus"
    @keydown.capture="handleTreeKeydown"
  >
    <el-tree
      v-if="keyedToc.length"
      :key="currentFile?.id"
      ref="tocTreeRef"
      :data="keyedToc"
      node-key="treeKey"
      :default-expanded-keys="expandedKeys"
      :auto-expand-parent="false"
      highlight-current
      :props="defaultProps"
      :expand-on-click-node="false"
      :indent="10"
      :icon="TocChevron"
      @node-click="handleClick"
      @node-expand="onExpand"
      @node-collapse="onCollapse"
    >
      <!-- Element Plus escapes `data.label`, so showing the heading HTML needs a
           scoped slot; re-add the label wrapper the default renderer would have
           made so the outline CSS keeps applying. -->
      <template #default="{ data }">
        <!-- eslint-disable vue/no-v-html -- sanitized by labelHtmlOf -->
        <span
          class="el-tree-node__label"
          :data-toc-key="data.key"
          :title="plainLabel(data)"
          v-html="labelHtmlOf(data)"
        />
        <!-- eslint-enable vue/no-v-html -->
      </template>
    </el-tree>
    <p
      v-else
      class="outline-empty"
      role="status"
    >
      {{ t('sideBar.toc.empty') }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { documentViewChanged } from '@/services/documentViewState'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'
import { deriveKeyedToc } from '@/util/tocKeys'
import { remapTocFolds, tocBranchKeys, updateTocRows, type TocRow } from './tocRows'
import { sanitize, TOC_DOMPURIFY_CONFIG } from '@/util/dompurify'
import bus from '../../bus'
import { storeToRefs } from 'pinia'
import TocChevron from '../icons/TocChevron.vue'
import { useI18n } from 'vue-i18n'
import type { TreeInstance, TreeOptionProps } from 'element-plus'

const { t } = useI18n()
const props = defineProps<{ visible?: boolean }>()

const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()

const tocTreeRef = ref<TreeInstance | null>(null)
// Scroll tracking samples below the landing point of a jump. With adjacent
// headings that can already be the next section. Keep the chosen row while
// browsing the outline, then follow the document on the next interaction.
const requestedHeadingKey = ref<string | null>(null)
const resumeFollowingDocument = (event: Event): void => {
  if (event.target instanceof Element && event.target.closest('.document-body')) {
    requestedHeadingKey.value = null
  }
}
const navigationEvents = ['wheel', 'pointerdown', 'keydown'] as const
onMounted(() => {
  for (const event of navigationEvents) {
    document.addEventListener(event, resumeFollowingDocument, { capture: true, passive: true })
  }
})
onBeforeUnmount(() => {
  for (const event of navigationEvents) {
    document.removeEventListener(event, resumeFollowingDocument, true)
  }
})

type OutlineNode = NonNullable<ReturnType<TreeInstance['getNode']>>
const visibleNode = (node: OutlineNode): OutlineNode => {
  let visible = node
  for (let parent = node.parent; parent?.level; parent = parent.parent) {
    if (!parent.expanded) visible = parent
  }
  return visible
}

const defaultProps: TreeOptionProps = {
  children: 'children',
  label: 'label',
  // el-tree checks only the immediate parent on ArrowUp/Down. A hidden
  // grandchild can still have an expanded parent after a section folds.
  disabled: (_data, node) => visibleNode(node) !== node
}

interface TocNodeData {
  label?: unknown
  labelHtml?: unknown
}

const plainLabel = (data: TocNodeData): string =>
  typeof data.label === 'string' ? data.label : ''

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const labelHtmlOf = (data: TocNodeData): string => {
  const html = typeof data.labelHtml === 'string' ? data.labelHtml : ''
  return html ? sanitize(html, TOC_DOMPURIFY_CONFIG) : escapeHtml(plainLabel(data))
}

const { toc, currentFile } = storeToRefs(editorStore)
const { wordWrapInToc } = storeToRefs(preferencesStore)

const findLabel = (tree: HTMLElement, key: string): HTMLElement | undefined =>
  Array.from(tree.querySelectorAll<HTMLElement>('[data-toc-key]'))
    .find(element => element.dataset.tocKey === key)

// Keep rows local to one tab. Recompute fold keys in document order even
// on a rename, since a duplicate heading can change the following keys.
const keyedToc = shallowRef<TocRow[]>([])
watch([() => currentFile.value?.id, toc], async([tabId, nodes], [previous]) => {
  const rows = tabId === previous ? keyedToc.value : []
  keyedToc.value = updateTocRows(rows, deriveKeyedToc(nodes))
  if (tabId !== previous || keyedToc.value === rows) return

  // A theme change gives headings new block IDs. When el-tree replaces the
  // focused row, restore its stable heading key only if focus fell back to body.
  const tree = tocTreeRef.value?.$el as HTMLElement | undefined
  const focused = document.activeElement
  if (!tree || !focused || !tree.contains(focused)) return
  const key = focused.querySelector<HTMLElement>(':scope > .el-tree-node__content [data-toc-key]')?.dataset.tocKey
  if (!key) return
  await nextTick()
  if (!tree.isConnected || focused.isConnected || document.activeElement !== document.body) return
  findLabel(tree, key)?.closest<HTMLElement>('[role="treeitem"]')?.focus({ preventScroll: true })
}, { immediate: true })

const collapsedKeys = computed(() => new Set(currentFile.value?.tocCollapsedKeys ?? []))
let restoringTree = false
watch([() => currentFile.value?.id, () => preferencesStore.sourceCode], () => {
  requestedHeadingKey.value = null
})

const onCollapse = (data: { key?: string }): void => {
  if (restoringTree || !currentFile.value || !data.key) return
  currentFile.value.tocCollapsedKeys = [...new Set(collapsedKeys.value).add(data.key)]
  documentViewChanged()
}

const onExpand = (data: { key?: string }): void => {
  if (restoringTree || !currentFile.value || !data.key) return
  const next = new Set(collapsedKeys.value)
  next.delete(data.key)
  currentFile.value.tocCollapsedKeys = [...next]
  documentViewChanged()
}

const branchKeys = computed(() => tocBranchKeys(keyedToc.value))
watch([() => currentFile.value?.id, branchKeys, keyedToc], ([tabId, keys, after], [previousId, previous, before]) => {
  const file = currentFile.value
  if (tabId !== previousId || !file?.tocCollapsedKeys?.length) return
  const folded = remapTocFolds(file.tocCollapsedKeys, previous, keys, { before, after, headings: editorStore.listToc })
  if (!folded) return
  file.tocCollapsedKeys = folded
  documentViewChanged()
})

const canToggleAll = computed(() => branchKeys.value.size > 0)
const allCollapsed = computed(() => keyedToc.value.every(node =>
  !node.children.length || collapsedKeys.value.has(node.key)
))
const setAllExpanded = (expanded: boolean): void => {
  if (!currentFile.value || !canToggleAll.value) return
  currentFile.value.tocCollapsedKeys = expanded ? [] : [...branchKeys.value.values()]
  documentViewChanged()
}
const toggleAll = (): void => setAllExpanded(allCollapsed.value)

defineExpose({ canToggleAll, allCollapsed, setAllExpanded, toggleAll })

// Hidden descendants keep their own state, without expanding their ancestors.
// Passing leaf keys to el-tree also mounts an empty child group for each one.
const expandedKeys = computed(() => {
  const expanded: string[] = []
  for (const [treeKey, key] of branchKeys.value) {
    if (!collapsedKeys.value.has(key)) expanded.push(treeKey)
  }
  return expanded
})

watch([() => currentFile.value?.id, branchKeys, collapsedKeys], async([tabId, keys], [, previous]) => {
  await nextTick()
  if (tabId !== currentFile.value?.id || keys !== branchKeys.value) return
  const tree = tocTreeRef.value
  if (!tree) return

  // el-tree can rebuild with the previous expansion keys. Include former
  // branches so a heading that just lost its last child is collapsed too.
  const restore = previous && previous !== keys ? new Set([...previous.keys(), ...keys.keys()]) : keys.keys()
  restoringTree = true
  try {
    for (const treeKey of restore) {
      const node = tree.getNode(treeKey)
      if (!node) continue
      const key = keys.get(treeKey)
      const expanded = key !== undefined && !collapsedKeys.value.has(key)
      if (node.expanded === expanded) continue
      if (expanded) node.expand(undefined, false)
      else node.collapse()
    }
  } finally {
    restoringTree = false
  }
}, { flush: 'post', immediate: true })

const findTreeKey = (nodes: TocRow[], matches: (row: TocRow) => boolean): string => {
  for (const node of nodes) {
    if (matches(node)) return node.treeKey
    const found = findTreeKey(node.children, matches)
    if (found) return found
  }
  return ''
}

const activeNodeKey = computed<string>(() => {
  const requested = requestedHeadingKey.value
  if (requested) {
    const found = findTreeKey(keyedToc.value, row => row.key === requested)
    if (found) return found
  }
  const slug = editorStore.activeHeadingSlug
  return typeof slug === 'string' ? findTreeKey(keyedToc.value, row => row.slug === slug) : ''
})

// Element Plus assigns the initial tab stop only on mount. Replacing the
// rows can leave every item at -1. Keep a single entry for Tab and Shift+Tab.
const setTabStop = (item: HTMLElement | null): void => {
  if (!item || item.tabIndex === 0) return
  const previous = item.closest('[role="tree"]')?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')
  if (previous) previous.tabIndex = -1
  item.tabIndex = 0
}
const handleTreeFocus = (event: FocusEvent): void => {
  const { target } = event
  if (target instanceof HTMLElement && target.matches('[role="treeitem"]')) setTabStop(target)
}

// The current-node-key prop also expands ancestors, so synchronize only through
// the setter to preserve user-collapsed sections during heading changes.
const revealActiveHeading = async(): Promise<void> => {
  await nextTick()
  const tree = tocTreeRef.value
  tree?.setCurrentKey(activeNodeKey.value || undefined, false)
  if (!tree || props.visible === false) return
  const treeElement = tree.$el as HTMLElement
  const active = activeNodeKey.value ? tree.getNode(activeNodeKey.value) : null
  const node = active && visibleNode(active)
  if (node) tree.setCurrentKey(node.key, false)
  const label = node && findLabel(treeElement, node.data.key)
  if (!treeElement.querySelector('.el-tree-node.is-focusable:focus')) {
    setTabStop(label?.closest<HTMLElement>('[role="treeitem"]') ?? treeElement.querySelector('[role="treeitem"]'))
  }
  if (!label || requestedHeadingKey.value) return
  const bounds = label.getBoundingClientRect()
  const viewport = treeElement.getBoundingClientRect()
  if (bounds.top < viewport.top) treeElement.scrollTop += bounds.top - viewport.top - 8
  else if (bounds.bottom > viewport.bottom) treeElement.scrollTop += bounds.bottom - viewport.bottom + 8
}
watch([activeNodeKey, () => props.visible, toc, expandedKeys], revealActiveHeading, { flush: 'post', immediate: true })

const handleClick = (data: TocRow): void => {
  // Skip headings without usable slugs; the editor resolves scroll targets by slug.
  if (typeof data.slug !== 'string' || data.slug.length === 0) return
  requestedHeadingKey.value = data.key
  bus.emit('scroll-to-header', data.slug)
}

// Element Plus clicks the row on both horizontal arrows. In this tree a row
// click navigates the document, while folding is a separate action.
const handleTreeKeydown = (event: KeyboardEvent): void => {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const { key, target } = event
  if (!['ArrowLeft', 'ArrowRight', 'Enter', ' '].includes(key)) return
  if (!(target instanceof HTMLElement) || !target.matches('[role="treeitem"]')) return
  const treeKey = target.dataset.key
  const node = treeKey && tocTreeRef.value?.getNode(treeKey)
  if (!node || node.disabled) return

  event.preventDefault()
  event.stopPropagation()
  if (key === 'Enter' || key === ' ') {
    if (!event.repeat) target.click()
    return
  }

  const expand = key === 'ArrowRight'
  if (!node.isLeaf && node.expanded !== expand) {
    if (expand) onExpand(node.data)
    else onCollapse(node.data)
    return
  }
  const next = expand
    ? target.querySelector<HTMLElement>(':scope > [role="group"] > [role="treeitem"]')
    : target.parentElement?.closest<HTMLElement>('[role="treeitem"]')
  next?.focus()
}
</script>

<style>
.side-bar-toc {
  height: 100%;
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.outline-empty {
  margin: auto 0;
  padding: 24px 12px;
  font-size: 13px;
  text-align: center;
  color: var(--sideBarColor);
}

.side-bar-toc .el-tree-node {
  margin-top: 3px;
}

/* Match the space above the floating toolbar without widening the row gaps. */
.document-outline.is-floating .el-tree > .el-tree-node:first-child {
  margin-top: 8px;
}

.side-bar-toc .el-tree {
  /* Element Plus also uses the hover fill for :focus after the pointer leaves.
     Only hover and the current heading get a fill. Keyboard focus has a ring. */
  --el-tree-node-hover-bg-color: transparent;
  background: transparent;
  color: var(--sideBarColor);
  flex: 1;
  min-height: 0;
  scrollbar-width: none;
}

.side-bar-toc .el-tree::-webkit-scrollbar {
  display: none;
  width: 0;
  height: 0;
}

/* The scoped slot replaced Element Plus's `<el-text truncated>` label, so its
   truncation is re-declared here. `color: inherit` overrides the gray that
   `el-text` imposed, which beat the themed color from `.el-tree` (#5094). */
.side-bar-toc .el-tree-node__label {
  line-height: 1.55;
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  color: inherit;
  align-self: center;
  overflow-wrap: break-word;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.side-bar-toc .el-tree-node__expand-icon {
  color: var(--sideBarIconColor);
}

.side-bar-toc .el-tree-node__expand-icon:not(.is-leaf) {
  transition: transform 130ms ease-out;
}

@media (prefers-reduced-motion: reduce) {
  .side-bar-toc .el-tree-node__expand-icon:not(.is-leaf) {
    transition: none;
  }
}

.side-bar-toc .el-tree-node__content {
  border-radius: 7px;
  min-height: 31px;
  font-size: 14px;
  padding-right: 8px;
  color: var(--editorColor);
}
.side-bar-toc .el-tree > .el-tree-node > .el-tree-node__content {
  font-weight: 600;
  color: var(--ui-ink);
}
.side-bar-toc .el-tree--highlight-current .el-tree-node.is-current > .el-tree-node__content {
  background: var(--ui-selected);
  color: var(--ui-ink);
  font-weight: 600;
}
.side-bar-toc .el-tree-node__content:hover { background: var(--ui-rest); }
.side-bar-toc .el-tree-node:focus-visible > .el-tree-node__content {
  outline: 2px solid var(--ui-focus);
  outline-offset: -2px;
}

.side-bar-toc > li {
  font-size: 14px;
  margin-bottom: 15px;
  cursor: pointer;
}
.side-bar-toc-overflow .el-tree {
  overflow: auto;
}
.side-bar-toc-wordwrap .el-tree {
  overflow-x: hidden;
  overflow-y: auto;
}

.side-bar-toc-wordwrap .el-tree-node__content {
  white-space: normal;
  height: auto;
  min-height: 31px;
}

.side-bar-toc-wordwrap .el-tree-node__content .el-tree-node__label {
  white-space: normal;
  text-overflow: clip;
  overflow: visible;
}

.side-bar-toc .el-tree-node__label strong {
  font-weight: 700;
}

.side-bar-toc .el-tree-node__label em {
  font-style: italic;
}

.side-bar-toc .el-tree-node__label del {
  opacity: 0.65;
  text-decoration: line-through;
}

.side-bar-toc .el-tree-node__label mark {
  padding: 0 2px;
  color: inherit;
  background: var(--highlightColor);
  border-radius: 2px;
}

.side-bar-toc .el-tree-node__label code {
  padding: 0 3px;
  font-family: 'DejaVu Sans Mono', 'Source Code Pro', 'Droid Sans Mono', Consolas, monospace;
  font-size: 0.9em;
  color: var(--codeBlockColor);
  background: var(--codeBgColor);
  border-radius: 3px;
  /* Prism sets `white-space: normal` on every non-`pre` code element, which
     overrides the label's nowrap setting and makes the row overflow. */
  white-space: inherit;
}

.side-bar-toc .el-tree-node__label sup,
.side-bar-toc .el-tree-node__label sub {
  /* Keeps a raised superscript from growing the row. */
  line-height: 0;
}
</style>
