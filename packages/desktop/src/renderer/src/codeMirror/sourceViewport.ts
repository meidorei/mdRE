import type CodeMirror from 'codemirror'
import type { SourceScrollAnchor } from '@shared/types/files'
import { scrollSourceEditorToLine } from '../util/sourceModeToc'

// Keep short documents at their natural height. Above this length, laying
// out every wrapped line on entry, resize and theme changes stalls typing.
const fullHeightLines = 1500
const margin = 30
// CodeMirror 5 scans the lines before a distant caret on the UI thread.
// Share a frame with input and mode switches while it catches up.
const highlightSlice = { workTime: 6, workDelay: 10 }
// Mirrors the top margin moved inside .CodeMirror-lines in the sticky view.
const inset = 50

const needsViewport = (markdown: string): boolean => {
  if (markdown.length < fullHeightLines) return false
  const breaks = /\r\n?|\n/g
  let lines = 1
  while (breaks.test(markdown)) {
    if (++lines > fullHeightLines) return true
  }
  return false
}

// The outer element owns the full-width scrollbar, outline jumps and saved
// scroll position. CodeMirror measures a sticky, viewport-sized window inside
// it. Its line tree knows the total height even when most lines are offscreen.
export function sourceViewport(container: HTMLElement, markdown = '') {
  let windowed = needsViewport(markdown)
  let extent = 0
  let mirroredTop = 0
  let pendingHeading: number | undefined
  let attached: CodeMirror.Editor | undefined
  let initialHighlight: Pick<CodeMirror.EditorConfiguration, 'workTime' | 'workDelay'>
  container.classList.toggle('source-windowed', windowed)

  const updateHighlight = (cm: CodeMirror.Editor): void => {
    const { workTime, workDelay } = windowed ? highlightSlice : initialHighlight
    cm.setOption('workTime', workTime)
    cm.setOption('workDelay', workDelay)
  }

  const updateSize = (cm: CodeMirror.Editor): void => {
    if (!windowed) return
    const { height, clientHeight } = cm.getScrollInfo()
    const next = Math.max(0, height - clientHeight)
    if (extent === next) return
    extent = next
    container.style.setProperty('--source-scroll-range', next + 'px')
  }

  const fromEditor = (cm: CodeMirror.Editor): void => {
    if (!windowed) return
    const top = cm.getScrollerElement().scrollTop
    // The internal scroll event arrives later. During a smooth outline jump
    // the outer animation may already have advanced to the next frame.
    if (top === mirroredTop) return
    mirroredTop = top
    if (Math.abs(top - container.scrollTop) >= 1) container.scrollTop = top
  }

  const fromContainer = (cm: CodeMirror.Editor): void => {
    if (!windowed) return
    const top = container.scrollTop
    const scroller = cm.getScrollerElement()
    if (Math.abs(top - scroller.scrollTop) >= 1) cm.scrollTo(null, top)
    mirroredTop = scroller.scrollTop
  }

  const layoutAnchor = (cm: CodeMirror.Editor): SourceScrollAnchor => {
    // A tab switch can capture the view after a navigation key moves the
    // inner scroller but before its scroll event. The mirroredTop check
    // leaves an independent outer scrollbar move intact.
    fromEditor(cm)
    const top = container.scrollTop
    // Only the sticky view includes the outer margin in local coordinates.
    const line = cm.lineAtHeight(top + (windowed ? inset : 0) + 1, 'local')
    return { line, offsetPx: top - cm.heightAtLine(line, 'local') }
  }

  const anchorTop = (cm: CodeMirror.Editor, saved: SourceScrollAnchor): number => {
    const start = cm.heightAtLine(saved.line, 'local')
    const height = cm.heightAtLine(saved.line + 1, 'local') - start
    // Fully rendered lines have exact heights, so keep partial-line offsets.
    const limit = height - (windowed ? cm.defaultTextHeight() : 1)
    return start + Math.min(saved.offsetPx, Math.max(0, limit))
  }

  const restore = (cm: CodeMirror.Editor, saved?: SourceScrollAnchor): void => {
    if (!windowed) return
    if (!saved || saved.line < 0 || saved.line >= cm.lineCount()) {
      fromContainer(cm)
      return
    }
    // Rendering the target measures its neighbours, changing its own offset.
    // Correct in the same frame, bounded like CodeMirror's scrollPosIntoView.
    for (let i = 0; i < 5; i++) {
      const next = Math.max(0, Math.min(extent, anchorTop(cm, saved)))
      if (Math.abs(next - container.scrollTop) < 1 && Math.abs(next - cm.getScrollerElement().scrollTop) < 1) break
      container.scrollTop = next
      fromContainer(cm)
    }
  }

  const cancelHeading = (): void => {
    pendingHeading = undefined
  }

  const takeHeading = (cm: CodeMirror.Editor): SourceScrollAnchor | undefined => {
    if (pendingHeading === undefined) return
    const line = pendingHeading
    cancelHeading()
    if (cm.getCursor().line === line) return { line, offsetPx: -inset }
  }

  const finishHeading = (): void => {
    if (!attached) return
    const target = takeHeading(attached)
    if (target) restore(attached, target)
  }
  // CodeMirror 5 emits change inside the operation, before the first layout.
  // Waiting for changes would render a large paste or a new tab in full.
  const onChange = (cm: CodeMirror.Editor, change: CodeMirror.EditorChange): void => {
    cancelHeading()
    const next = cm.lineCount() > fullHeightLines
    if (windowed === next) return
    const top = container.scrollTop
    windowed = next
    mirroredTop = 0
    container.classList.toggle('source-windowed', next)
    updateHighlight(cm)
    cm.setOption('viewportMargin', next ? margin : Infinity)
    container.scrollTop = top
    // A viewport refresh resets CodeMirror's pending scroll-to-caret.
    // setValue has its own tab or reload position to restore.
    if (change.origin !== 'setValue') cm.scrollIntoView(cm.getCursor())
  }

  return {
    options: { viewportMargin: windowed ? margin : Infinity, scrollbarStyle: 'null' as const },
    get windowed() { return windowed },
    attach(cm: CodeMirror.Editor): void {
      attached = cm
      initialHighlight = { workTime: cm.getOption('workTime'), workDelay: cm.getOption('workDelay') }
      if (windowed) updateHighlight(cm)
      container.addEventListener('scrollend', finishHeading)
      container.addEventListener('wheel', cancelHeading, { passive: true })
      container.addEventListener('pointerdown', cancelHeading)
      container.addEventListener('keydown', cancelHeading)
      cm.on('change', onChange)
      cm.on('update', updateSize)
      cm.on('scroll', fromEditor)
      updateSize(cm)
      fromEditor(cm)
    },
    detach(cm: CodeMirror.Editor): void {
      attached = undefined
      container.removeEventListener('scrollend', finishHeading)
      container.removeEventListener('wheel', cancelHeading)
      container.removeEventListener('pointerdown', cancelHeading)
      container.removeEventListener('keydown', cancelHeading)
      cm.off('change', onChange)
      cm.off('update', updateSize)
      cm.off('scroll', fromEditor)
      if (windowed) {
        // Vue detaches the DOM after the source snapshot and history are read.
        // A scroll on the detached editor recomputes its empty viewport, so
        // queued highlighting stops without scanning the old document.
        queueMicrotask(() => {
          if (attached !== cm && !cm.getWrapperElement().isConnected) cm.scrollTo(null, 0)
        })
      }
    },
    scrollToHeading(cm: CodeMirror.Editor, line: number): void {
      pendingHeading = windowed ? line : undefined
      scrollSourceEditorToLine(cm, line, container, windowed ? inset : 0)
    },
    refresh(cm: CodeMirror.Editor): void {
      // Restoring a pixel offset during a smooth jump can stop the animation
      // without a scrollend. Reflow at the requested line unless cancelled.
      const saved = takeHeading(cm) ?? layoutAnchor(cm)
      cm.refresh()
      if (windowed) restore(cm, saved)
      else container.scrollTop = anchorTop(cm, saved)
    },
    // Only windowed documents need a line anchor in saved tab state.
    anchor: (cm: CodeMirror.Editor) => windowed ? layoutAnchor(cm) : undefined,
    restore,
    fromContainer
  }
}
