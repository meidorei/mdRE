<template>
  <div
    class="side-bar-toc"
    :class="[{ 'side-bar-toc-overflow': !wordWrapInToc, 'side-bar-toc-wordwrap': wordWrapInToc }]"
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
      :icon="ArrowRight"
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
import { remapTocFolds, updateTocRows, type TocRow } from './tocRows'
import { sanitize, TOC_DOMPURIFY_CONFIG } from '@/util/dompurify'
import bus from '../../bus'
import { storeToRefs } from 'pinia'
import { ArrowRight } from '@element-plus/icons-vue'
import { useI18n } from 'vue-i18n'
import type { TreeInstance, TreeOptionProps } from 'element-plus'

const { t } = useI18n()
const props = defineProps<{ visible?: boolean }>()

const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()

const tocTreeRef = ref<TreeInstance | null>(null)
// Heading updates during a TOC jump describe the animation's intermediate
// sections; they must not move the outline the user is browsing.
let preserveOutlinePosition = false
const resumeFollowingDocument = (event: Event): void => {
  if (event.target instanceof Element && event.target.closest('.document-body')) {
    preserveOutlinePosition = false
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

// Keep rows local to one tab. Recompute fold keys in document order even
// on a rename, since a duplicate heading can change the following keys.
const keyedToc = shallowRef<TocRow[]>([])
watch([() => currentFile.value?.id, toc], ([tabId, nodes], [previous]) => {
  const rows = tabId === previous ? keyedToc.value : []
  keyedToc.value = updateTocRows(rows, deriveKeyedToc(nodes))
}, { immediate: true })

const collapsedKeys = computed(() => new Set(currentFile.value?.tocCollapsedKeys ?? []))
let restoringTree = false
watch(() => currentFile.value?.id, () => {
  preserveOutlinePosition = false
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

const branchKeys = computed(() => {
  const keys = new Map<string, string>()
  const visit = (nodes: TocRow[]): void => {
    for (const node of nodes) {
      if (!node.children.length) continue
      keys.set(node.treeKey, node.key)
      visit(node.children)
    }
  }
  visit(keyedToc.value)
  return keys
})
watch([() => currentFile.value?.id, branchKeys], ([tabId, keys], [previousId, previous]) => {
  const file = currentFile.value
  if (tabId !== previousId || !file?.tocCollapsedKeys?.length) return
  const folded = remapTocFolds(file.tocCollapsedKeys, previous, keys)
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

// Resolve the caret's heading in the live tree independently of its fold key.
const activeNodeKey = computed<string>(() => {
  const slug = editorStore.activeHeadingSlug
  if (typeof slug !== 'string') return ''
  const findKey = (nodes: TocRow[]): string => {
    for (const node of nodes) {
      if (node.slug === slug) return node.treeKey
      const found = findKey(node.children)
      if (found) return found
    }
    return ''
  }
  return findKey(keyedToc.value)
})

// The current-node-key prop also expands ancestors, so synchronize only through
// the setter to preserve user-collapsed sections during heading changes.
const revealActiveHeading = async(): Promise<void> => {
  await nextTick()
  const tree = tocTreeRef.value
  tree?.setCurrentKey(activeNodeKey.value || undefined, false)
  if (!tree || props.visible === false) return
  const treeElement = tree.$el as HTMLElement
  const active = activeNodeKey.value ? tree.getNode(activeNodeKey.value) : null
  if (!active) return
  const node = visibleNode(active)
  tree.setCurrentKey(node.key, false)
  if (preserveOutlinePosition) return
  const label = Array.from(treeElement.querySelectorAll<HTMLElement>('[data-toc-key]'))
    .find(element => element.dataset.tocKey === node.data.key)
  if (!label) return
  const bounds = label.getBoundingClientRect()
  const viewport = treeElement.getBoundingClientRect()
  if (bounds.top < viewport.top) treeElement.scrollTop += bounds.top - viewport.top - 8
  else if (bounds.bottom > viewport.bottom) treeElement.scrollTop += bounds.bottom - viewport.bottom + 8
}
watch([activeNodeKey, () => props.visible, toc, expandedKeys], revealActiveHeading, { flush: 'post' })

const handleClick = (data: { slug?: unknown }): void => {
  // Skip headings without usable slugs; the editor resolves scroll targets by slug.
  if (typeof data.slug !== 'string' || data.slug.length === 0) return
  preserveOutlinePosition = true
  bus.emit('scroll-to-header', data.slug)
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

.side-bar-toc .el-tree {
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
