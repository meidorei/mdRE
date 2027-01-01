<template>
  <div
    ref="sourceCodeContainer"
    class="source-code"
    @scroll.passive="handleScroll"
  />
</template>

<script setup lang="ts">
import {
  registerSourceView,
  captureSourceHistory,
  restoreSourceHistory
} from '../../services/documentMode'
import { ref, shallowRef, markRaw, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'

import { registerSourceViewState, documentViewChanged } from '@/services/documentViewState'
import { getMarkdownHeadingLines, trackSourceHeadings } from '@/util/sourceModeToc'
import { storeToRefs } from 'pinia'
import type CodeMirror from 'codemirror'
import codeMirror, { setCursorAtFirstLine, setTextDirection } from '../../codeMirror'
import { wordCount as getWordCount } from '@myre/core'
import { adjustCursor, isWindows } from '../../util'
import { getSourceExtraKeys } from '../../codeMirror/keybindings'
import { sourceViewport } from '../../codeMirror/sourceViewport'
import bus from '../../bus'
import { oneDarkThemes, railscastsThemes } from '@/config'

interface SourceIndexCursorLike {
  anchor: CodeMirror.Position
  focus: CodeMirror.Position
}

const props = defineProps<{
  markdown?: string
  sourceIndexCursor?: unknown
  textDirection: string
}>()

const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()

const sourceCodeContainer = ref<HTMLDivElement | null>(null)

const editor = shallowRef<CodeMirror.Editor | null>(null)
const viewDestroyed = ref(false)
const tabId = ref<string | null>(null)
let resizeObserver: ResizeObserver | undefined
let resumeResizeFrame: number | undefined
let releaseViewState: (() => void) | undefined
let viewport: ReturnType<typeof sourceViewport> | undefined

const {
  codeFontFamily,
  codeFontSize,
  theme,
  sourceCode,
  sourceCodeLineNumbers,
  texMathDollars,
  texMathGfm,
  texMathSingleBackslash,
  texMathDoubleBackslash
} = storeToRefs(preferencesStore)
const { currentFile: currentTab } = storeToRefs(editorStore)

const isValidSourceIndexCursor = (cursor: unknown): cursor is SourceIndexCursorLike => {
  const c = cursor as SourceIndexCursorLike | null | undefined
  return !!(c && c.anchor && c.focus)
}

watch(
  () => props.textDirection,
  (value, oldValue) => {
    if (value !== oldValue && editor.value) {
      setTextDirection(editor.value, value)
    }
  }
)

watch(sourceCodeLineNumbers, (value) => {
  editor.value?.setOption('lineNumbers', value)
})

// A fresh instance reads these at mount; the watch is for a preference changed
// while the source view is already open (#5446).
const markdownMathMode = () => ({
  name: 'markdown-math',
  texMathDollars: texMathDollars.value,
  texMathGfm: texMathGfm.value,
  texMathSingleBackslash: texMathSingleBackslash.value,
  texMathDoubleBackslash: texMathDoubleBackslash.value
})

watch([texMathDollars, texMathGfm, texMathSingleBackslash, texMathDoubleBackslash], () => {
  editor.value?.setOption('mode', markdownMathMode())
})

// CodeMirror emits cursorActivity for moves, drags and text edits. Reuse the
// text, statistics and outline until the next mutation. beforeChange runs
// synchronously for typing, undo, redo, replaceRange and setValue.
interface SourceSnapshot {
  markdown: string
  wordCount?: ReturnType<typeof getWordCount>
  headings?: { limit: number; lines: number[] }
}
let snapshot: SourceSnapshot | undefined
let survivingHeadings: (() => typeof editorStore.listToc | undefined) | undefined

const sourceSnapshot = (cm: CodeMirror.Editor, flush = false): SourceSnapshot => {
  if (flush || !snapshot) {
    const markdown = cm.getValue()
    if (snapshot?.markdown !== markdown) snapshot = { markdown }
  }
  return snapshot
}

const getMarkdownAndCursor = (cm: CodeMirror.Editor, flush = true) => {
  let focus = cm.getCursor('head')
  let anchor = cm.getCursor('anchor')

  const { markdown } = sourceSnapshot(cm, flush)
  const convertToIndexCursor = (cursor: CodeMirror.Position) => {
    const line = cm.getLine(cursor.line)
    const preLine = cm.getLine(cursor.line - 1)
    const nextLine = cm.getLine(cursor.line + 1)
    return adjustCursor(
      cursor,
      preLine,
      line,
      nextLine,
      (lineNumber) => {
        return cm.getLine(lineNumber)
      },
      cm.lineCount()
    )
  }

  anchor = convertToIndexCursor(anchor)
  focus = convertToIndexCursor(focus)

  // Normalize cursor that `anchor` is always before `focus` because
  // this is the expected behavior in MyRE.
  if (anchor && focus && anchor.line > focus.line) {
    const tmpCursor = focus
    focus = anchor
    anchor = tmpCursor
  }
  return { cursor: { focus, anchor }, markdown }
}

const rememberSourceHistory = (cm: CodeMirror.Editor): void => {
  const id = tabId.value
  if (!id) return
  // The outgoing editor has just been flushed. Preserve both its literal
  // text and the tab's normalized spelling without joining its lines again.
  const { markdown } = sourceSnapshot(cm)
  captureSourceHistory(id, {
    markdown,
    canonicalMarkdown: editorStore.tabs.find((tab) => tab.id === id)?.markdown ?? markdown,
    history: cm.getHistory()
  })
}

const prepareTabSwitch = () => {
  if (tabId.value && editor.value) {
    const { cursor, markdown: newMarkdown } = getMarkdownAndCursor(editor.value)
    editorStore.LISTEN_FOR_CONTENT_CHANGE({
      id: tabId.value,
      markdown: newMarkdown,
      sourceIndexCursor: cursor
    })
    rememberSourceHistory(editor.value)
    tabId.value = null
  }
}

interface FileChangePayloadLike {
  reason?: string
  id: string
  markdown?: string
  sourceIndexCursor?: unknown
}

const handleFileChange = (payload: unknown) => {
  const { id, markdown: newMarkdown, sourceIndexCursor, reason } = payload as FileChangePayloadLike
  if (reason === 'source-handoff') return
  if (!editor.value) return
  survivingHeadings = undefined

  // On same-tab reload (external file change), preserve scroll across
  // setValue. Snapshot every plausible scroll element (the outer
  // .source-code div, CodeMirror's own scroller, and the nearest scrollable
  // ancestor) and restore each, since which one is actually active depends
  // on CodeMirror's height:auto + outer overflow:auto interplay. Re-apply
  // on nextTick and the next animation frame to outlast layout side-effects
  // from sibling handlers: myRE editor.vue also listens for file-changed.
  // A cross-tab switch must instead commit the outgoing tab's state; the
  // fresh markdown from disk would otherwise overwrite uncommitted edits.
  const isSameTabReload = tabId.value && tabId.value === id
  const savedAnchor = isSameTabReload ? viewport?.anchor(editor.value) : undefined
  const scrollTargets: Array<{ el: HTMLElement; top: number }> = []
  if (isSameTabReload) {
    const seen = new Set<HTMLElement>()
    const consider = (el: HTMLElement | null | undefined) => {
      if (el && !seen.has(el)) {
        seen.add(el)
        scrollTargets.push({ el, top: el.scrollTop })
      }
    }
    consider(sourceCodeContainer.value)
    consider(editor.value.getScrollerElement?.() as HTMLElement | null | undefined)
    let node: HTMLElement | null = sourceCodeContainer.value?.parentElement ?? null
    while (node && node !== document.body) {
      const overflowY = window.getComputedStyle(node).overflowY
      if (
        (overflowY === 'auto' || overflowY === 'scroll') &&
        node.scrollHeight > node.clientHeight
      ) {
        consider(node)
        break
      }
      node = node.parentElement
    }
  } else {
    prepareTabSwitch()
    tabId.value = id
  }

  if (typeof newMarkdown === 'string' && sourceSnapshot(editor.value, !!isSameTabReload).markdown !== newMarkdown) {
    editor.value.setValue(newMarkdown)
  }
  if (!isSameTabReload) restoreSourceHistory(id, editor.value)

  if (isValidSourceIndexCursor(sourceIndexCursor)) {
    const { anchor, focus } = sourceIndexCursor

    editor.value.setSelection(anchor, focus, { scroll: true })
  } else if (scrollTargets.length) {
    const restoreScroll = () => {
      if (viewDestroyed.value || tabId.value !== id) return
      for (const { el, top } of scrollTargets) el.scrollTop = top
      if (savedAnchor && editor.value) viewport?.restore(editor.value, savedAnchor)
    }
    restoreScroll()
    nextTick(restoreScroll)
    requestAnimationFrame(restoreScroll)
  } else {
    setCursorAtFirstLine(editor.value)
  }
}

const handleSelectAll = () => {
  if (!sourceCode.value) {
    return
  }

  if (editor.value && editor.value.hasFocus()) {
    editor.value.execCommand('selectAll')
  } else {
    const activeElement = document.activeElement as HTMLElement | null
    const nodeName = activeElement?.nodeName
    if (nodeName === 'INPUT' || nodeName === 'TEXTAREA') {
      const selectable = activeElement as HTMLInputElement | HTMLTextAreaElement | null
      if (selectable && typeof selectable.select === 'function') {
        selectable.select()
      }
    }
  }
}

const handleUndo = () => {
  if (!sourceCode.value) {
    return
  }

  if (editor.value) {
    editor.value.execCommand('undo')
  }
}

const handleRedo = () => {
  if (!sourceCode.value) {
    return
  }

  if (editor.value) {
    editor.value.execCommand('redo')
  }
}

interface ImageActionPayload {
  id: string
  result: string
  alt: string
}

const handleImageAction = (payload: unknown) => {
  const cm = editor.value
  if (!cm) return

  const { id, result, alt } = payload as ImageActionPayload
  const value: string = cm.getValue()
  const focus = cm.getCursor('focus')
  const anchor = cm.getCursor('anchor')
  const lines: string[] = value.split('\n')
  const index = lines.findIndex((line: string) => line.indexOf(id) > 0)

  if (index > -1) {
    const oldLine = lines[index]
    lines[index] = oldLine.replace(new RegExp(`!\\[${id}\\]\\(.*\\)`), `![${alt}](${result})`)
    const newValue = lines.join('\n')
    cm.setValue(newValue)
    const match = /(!\[.*\]\(.*\))/.exec(oldLine)
    if (!match) {
      return
    }
    const range = {
      start: match.index,
      end: match.index + match[1].length
    }
    const delta = alt.length + result.length + 5 - match[1].length

    const adjustPointer = (pointer: CodeMirror.Position) => {
      if (!pointer) {
        return
      }
      if (pointer.line !== index) {
        return
      }
      if (pointer.ch <= range.start) {
        // do nothing.
      } else if (pointer.ch > range.start && pointer.ch < range.end) {
        pointer.ch = range.start + alt.length + result.length + 5
      } else {
        pointer.ch += delta
      }
    }

    adjustPointer(focus)
    adjustPointer(anchor)
    if (focus && anchor) {
      cm.setSelection(anchor, focus, { scroll: true })
    } else {
      setCursorAtFirstLine(cm)
    }
  }
}

// `cursorActivity` fires per drag step, so key the dedup on the ranges rather
// than on `getSelection()`, which copies the whole selection.
let lastSelectionKey = ''

const selectionKey = (cm: CodeMirror.Editor): string =>
  cm
    .listSelections()
    .map(({ anchor, head }) => `${anchor.line}:${anchor.ch}-${head.line}:${head.ch}`)
    .join(',')

const updateSelectionWordCount = (cm: CodeMirror.Editor) => {
  const key = selectionKey(cm)
  if (key === lastSelectionKey && editorStore.selectionWordCount != null) return
  lastSelectionKey = key

  const selectedText = cm.getSelection()
  const hasSelection = selectedText.trim().length > 0
  if (!hasSelection && editorStore.selectionWordCount == null) return

  editorStore.SET_SELECTION_WORD_COUNT(hasSelection ? getWordCount(selectedText) : null)
}

const saveContent = (cm: CodeMirror.Editor, flush = true, toc?: typeof editorStore.listToc) => {
  const { cursor, markdown: newMarkdown } = getMarkdownAndCursor(cm, flush)
  const cached = sourceSnapshot(cm)
  const wordCount = cached.wordCount ??= getWordCount(newMarkdown)
  if (!viewDestroyed.value) {
    if (tabId.value) {
      editorStore.LISTEN_FOR_CONTENT_CHANGE({
        id: tabId.value,
        markdown: newMarkdown,
        wordCount,
        toc,
        sourceIndexCursor: cursor
      })
    } else {
      // This may occur during tab switching but should not occur otherwise.
      console.warn('LISTEN_FOR_CONTENT_CHANGE: Cannot commit changes because not tab id was set!')
    }
  }
}

const headingLines = (cm: CodeMirror.Editor, limit = editorStore.listToc.length): number[] => {
  if (!limit) return []
  const cached = sourceSnapshot(cm)
  const found = cached.headings
  if (found && (found.limit >= limit || found.lines.length < found.limit)) return found.lines
  cached.headings = { limit, lines: getMarkdownHeadingLines(cached.markdown, limit) }
  return cached.headings.lines
}

const setActiveHeadingAtLine = (line: number): void => {
  if (!editor.value) return
  const headings = headingLines(editor.value)
  let lo = 0
  let hi = Math.min(headings.length, editorStore.listToc.length)
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (headings[mid] <= line) lo = mid + 1
    else hi = mid
  }
  editorStore.SET_ACTIVE_HEADING(lo ? editorStore.listToc[lo - 1].slug ?? null : null)
}

const updateActiveHeadingFromScroll = (): void => {
  const container = sourceCodeContainer.value
  if (!container || !editor.value) return
  if (!editorStore.listToc.length) {
    editorStore.SET_ACTIVE_HEADING(null)
    return
  }
  const top = container.getBoundingClientRect().top + 80
  const line = editor.value.lineAtHeight(top, 'window')
  setActiveHeadingAtLine(line)
}

const refreshLayout = (): void => {
  if (!editor.value || !viewport) return
  viewport.refresh(editor.value)
  updateActiveHeadingFromScroll()
}

// The shared stylesheet is updated by the rendered editor. Preserve our
// reading position in the same tick, before CodeMirror's delayed resize
// handler can replace the old line heights.
watch([codeFontFamily, codeFontSize], refreshLayout, { flush: 'post' })

const handleScroll = (): void => {
  if (editor.value) viewport?.fromContainer(editor.value)
  updateActiveHeadingFromScroll()
  documentViewChanged()
}

const listenChange = (cm: CodeMirror.Editor) => {
  cm.on('beforeChange', (_, change) => {
    if (change.origin === 'setValue') {
      survivingHeadings = undefined
    } else if (!survivingHeadings && change.from.line !== change.to.line &&
      headingLines(cm).some(line => line + 1 >= change.from.line && line <= change.to.line)) {
      survivingHeadings = trackSourceHeadings(cm, editorStore.listToc, limit => headingLines(cm, limit))
    }
    snapshot = undefined
    lastSelectionKey = ''
  })
  cm.on('changes', (_, changes) => {
    if (!survivingHeadings || tabId.value !== currentTab.value?.id) return
    if (!changes.some(change => change.from.line !== change.to.line || change.text.length > 1)) return
    const toc = survivingHeadings()
    if (toc && toc.length !== editorStore.listToc.length) {
      // Replacing lines away from the caret need not fire cursorActivity.
      saveContent(cm, false, toc)
      setActiveHeadingAtLine(cm.getCursor().line)
    }
  })
  cm.on('cursorActivity', (instance: CodeMirror.Editor) => {
    saveContent(instance, false)
    updateSelectionWordCount(instance)
    setActiveHeadingAtLine(instance.getCursor().line)
  })
}

// #3580: in Source Code mode the WYSIWYG container is hidden, so the
// `scroll-to-header` bus event (emitted when a TOC entry is clicked) must scroll
// CodeMirror instead. Resolve the TOC entry to its heading line in the source.
const handleScrollToHeader = (slug: unknown) => {
  if (!editor.value) return
  const index = editorStore.listToc.findIndex((item) => item.slug === slug)
  if (index < 0) return
  const line = headingLines(editor.value)[index] ?? -1
  if (line < 0) return
  viewport?.scrollToHeading(editor.value, line)
}

onMounted(() => {
  if (!currentTab.value) return
  const { id } = currentTab.value
  // Reset WYSIWYG scroll, block and cursor state; source mode uses different coordinates.
  currentTab.value.scrollTop = 0
  currentTab.value.blocks = undefined
  currentTab.value.cursor = undefined

  const { markdown, sourceIndexCursor, textDirection } = props
  const container = sourceCodeContainer.value
  if (!container) return
  viewport = sourceViewport(container, markdown)
  const codeMirrorConfig: Record<string, unknown> = {
    value: markdown,
    mode: markdownMathMode(),
    lineNumbers: sourceCodeLineNumbers.value,
    autofocus: true,
    lineWrapping: true,
    styleActiveLine: true,
    extraKeys: getSourceExtraKeys(isWindows),
    direction: textDirection,
    ...viewport.options
  }

  if (railscastsThemes.includes(theme.value)) {
    codeMirrorConfig.theme = 'railscasts'
  } else if (oneDarkThemes.includes(theme.value)) {
    codeMirrorConfig.theme = 'one-dark'
  }

  bus.on('file-loaded', handleFileChange)
  bus.on('file-changed', handleFileChange)
  bus.on('selectAll', handleSelectAll)
  bus.on('undo', handleUndo)
  bus.on('redo', handleRedo)
  bus.on('image-action', handleImageAction)
  bus.on('scroll-to-header', handleScrollToHeader)

  // CodeMirror's line tree relies on object identity and must not be proxied by Vue.
  const codeMirrorInstance = markRaw(codeMirror(container, codeMirrorConfig))

  viewport.attach(codeMirrorInstance)

  codeMirrorInstance.on('contextmenu', (_cm: CodeMirror.Editor, event: Event) => {
    event.preventDefault()
    event.stopPropagation()
  })

  // Restoring literal trailing newlines can call setValue and reset the
  // caret. Apply the live MyRE selection to the final source text.
  restoreSourceHistory(id, codeMirrorInstance)
  if (isValidSourceIndexCursor(sourceIndexCursor)) {
    const { anchor, focus } = sourceIndexCursor
    codeMirrorInstance.setSelection(anchor, focus)
  } else {
    setCursorAtFirstLine(codeMirrorInstance)
  }

  editor.value = codeMirrorInstance
  tabId.value = id
  updateSelectionWordCount(codeMirrorInstance)

  // A late font or a pane resize can rewrap lines without a window resize.
  // The wrapper can stay the same size even when the rendered text shrinks.
  const wrapper: HTMLElement = codeMirrorInstance.getWrapperElement()
  const lines = wrapper.querySelector('.CodeMirror-code')
  const initialWidth = wrapper.clientWidth
  const needsMeasurement = (renderedHeight: number): boolean => {
    if (!lines) return true
    // Compare only the rendered range. A long document has estimated heights
    // outside this range, and ordinary edits already update the line tree.
    const { from, to } = codeMirrorInstance.getViewport()
    const height = codeMirrorInstance.heightAtLine(to, 'local') - codeMirrorInstance.heightAtLine(from, 'local')
    return Math.abs(height - renderedHeight) > 1
  }
  const observeLayout = (): void => {
    resizeObserver?.observe(wrapper)
    if (lines) resizeObserver?.observe(lines)
  }
  let measuredWidth = 0
  let measuredHeight = 0
  let measuredTextHeight = 0
  resizeObserver = new ResizeObserver((entries, observer) => {
    const box = entries.find(entry => entry.target === wrapper)?.contentRect
    const width = box?.width ?? measuredWidth
    if (width <= 0) return
    const height = viewport?.windowed ? box?.height ?? measuredHeight : 0
    const renderedHeight = entries.find(entry => entry.target === lines)?.contentRect.height ?? measuredTextHeight
    // Construction already measured the first full-height layout.
    const firstLayout = !measuredWidth
    const resized = firstLayout
      ? viewport?.windowed || initialWidth !== Math.round(width)
      : width !== measuredWidth || height !== measuredHeight
    if (!firstLayout && !resized && renderedHeight === measuredTextHeight) return
    measuredWidth = width
    measuredHeight = height
    measuredTextHeight = renderedHeight
    if (!resized && !needsMeasurement(renderedHeight)) {
      if (firstLayout) updateActiveHeadingFromScroll()
      return
    }
    // Rewrapping changes the observed element's own height. Refresh in this
    // frame, then sample the latest width before the next resize delivery.
    observer.disconnect()
    resumeResizeFrame = requestAnimationFrame(() => {
      resumeResizeFrame = undefined
      observeLayout()
    })
    refreshLayout()
  })
  observeLayout()

  releaseViewState = registerSourceViewState({
    documentId: () => tabId.value,
    view: {
      editor: codeMirrorInstance,
      container,
      scrollAnchor: () => viewport?.anchor(codeMirrorInstance),
      syncScroll: (saved) => viewport?.restore(codeMirrorInstance, saved),
      markdown: () => sourceSnapshot(codeMirrorInstance).markdown
    }
  })
  codeMirrorInstance.on('cursorActivity', documentViewChanged)
  listenChange(codeMirrorInstance)
  registerSourceView(async () => {
    if (editor.value) saveContent(editor.value)
  })
})

onBeforeUnmount(() => {
  releaseViewState?.()
  if (editor.value) viewport?.detach(editor.value)
  editor.value?.off('cursorActivity', documentViewChanged)
  if (resumeResizeFrame !== undefined) cancelAnimationFrame(resumeResizeFrame)
  resizeObserver?.disconnect()
  registerSourceView(null)
  if (editor.value) {
    saveContent(editor.value)
    rememberSourceHistory(editor.value)
  }
  viewDestroyed.value = true

  bus.off('file-loaded', handleFileChange)
  bus.off('file-changed', handleFileChange)
  bus.off('selectAll', handleSelectAll)
  bus.off('undo', handleUndo)
  bus.off('redo', handleRedo)
  bus.off('image-action', handleImageAction)
  editorStore.SET_SELECTION_WORD_COUNT(null)
  lastSelectionKey = ''
  bus.off('scroll-to-header', handleScrollToHeader)

  if (editor.value) {
    const { cursor, markdown: newMarkdown } = getMarkdownAndCursor(editor.value, false)
    bus.emit('file-changed', {
      reason: 'source-handoff',
      id: tabId.value,
      markdown: newMarkdown,
      sourceIndexCursor: cursor,
      renderCursor: true
    })
  }
})
</script>

<style>
.source-code {
  height: 100%;
  box-sizing: border-box;
  overflow: auto;
  /* CodeMirror and the saved viewport own this offset. A font finishing
     loading must not independently move Chromium's scroll anchor. */
  overflow-anchor: none;
}
.source-code .CodeMirror {
  height: auto;
  margin: 50px auto;
  max-width: var(--editorAreaWidth);
  background: transparent;
}
.source-code.source-windowed .CodeMirror {
  position: sticky;
  top: 0;
  height: 100%;
  margin: 0 auto;
}
.source-code.source-windowed .CodeMirror-lines {
  /* Keep the original 50px margins within the scrollable document. */
  padding: 54px 0;
}
.source-code.source-windowed::after {
  content: '';
  display: block;
  height: var(--source-scroll-range, 0px);
}
.source-code .CodeMirror-gutters {
  border-right: none;
  background-color: transparent;
}
.source-code .CodeMirror-activeline-background,
.source-code .CodeMirror-activeline-gutter {
  background: var(--floatHoverColor);
}
/* Fade the delimiters against the formula. Dimming the inherited colour rather
   than naming one is what carries across every theme; 0.65 is the lowest value
   still clearing 3:1 in all of them, with one-dark at 3.67 setting the floor. */
.source-code .CodeMirror .cm-formatting-math {
  opacity: 0.65;
}
</style>

<style>
.document-body .source-code .CodeMirror .CodeMirror-linenumber {
  font-variant-numeric: tabular-nums;
  color: var(--ui-secondary);
}
.document-body .source-code .CodeMirror .CodeMirror-activeline-gutter .CodeMirror-linenumber {
  color: var(--ui-ink);
  font-weight: 600;
}
.document-body .source-code :is(.CodeMirror-activeline-background,.CodeMirror-activeline-gutter) {
  background: var(--ui-rest);
}
.document-body .source-code .CodeMirror.cm-s-default .cm-quote { color: var(--ui-secondary); }
.document-body .source-code .CodeMirror.cm-s-default .cm-link { color: var(--ui-focus); }
</style>
