import type CodeMirror from 'codemirror'
import type { SourceScrollAnchor } from '@shared/types/files'
import { scrollSourceEditorToLine } from '../util/sourceModeToc'

// Keep short documents at their natural height. Above this length, laying
// out every wrapped line on entry, resize and theme changes stalls typing.
const fullHeightLines = 1500
const margin = 30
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
  container.classList.toggle('source-windowed', windowed)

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

  // Offscreen wrapped lines have estimated heights. Keep the actual line
  // near the top of the viewport in addition to the legacy pixel position.
  const anchor = (cm: CodeMirror.Editor): SourceScrollAnchor | undefined => {
    if (!windowed) return
    // A tab switch can capture the view after a navigation key moves the
    // inner scroller but before its scroll event. The mirroredTop check
    // leaves an independent outer scrollbar move intact.
    fromEditor(cm)
    const top = container.scrollTop
    const line = cm.lineAtHeight(top + inset + 1, 'local')
    return { line, offsetPx: top - cm.heightAtLine(line, 'local') }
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
      const start = cm.heightAtLine(saved.line, 'local')
      const height = cm.heightAtLine(saved.line + 1, 'local') - start
      const offset = Math.min(saved.offsetPx, Math.max(0, height - cm.defaultTextHeight()))
      const next = Math.max(0, Math.min(extent, start + offset))
      if (Math.abs(next - container.scrollTop) < 1 && Math.abs(next - cm.getScrollerElement().scrollTop) < 1) break
      container.scrollTop = next
      fromContainer(cm)
    }
  }

  const cancelHeading = (): void => {
    pendingHeading = undefined
  }

  const finishHeading = (): void => {
    if (pendingHeading === undefined || !attached) return
    const line = pendingHeading
    cancelHeading()
    if (attached.getCursor().line === line) restore(attached, { line, offsetPx: -inset })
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
    cm.setOption('viewportMargin', next ? margin : Infinity)
    container.scrollTop = top
    // A viewport refresh resets CodeMirror's pending scroll-to-caret.
    // setValue has its own tab or reload position to restore.
    if (change.origin !== 'setValue') cm.scrollIntoView(cm.getCursor())
  }

  return {
    options: { viewportMargin: windowed ? margin : Infinity, scrollbarStyle: 'null' },
    get windowed() { return windowed },
    attach(cm: CodeMirror.Editor): void {
      attached = cm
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
    },
    scrollToHeading(cm: CodeMirror.Editor, line: number): void {
      pendingHeading = windowed ? line : undefined
      scrollSourceEditorToLine(cm, line, container, windowed ? inset : 0)
    },
    refresh(cm: CodeMirror.Editor): void {
      const saved = anchor(cm)
      cm.refresh()
      if (saved) restore(cm, saved)
    },
    anchor,
    restore,
    fromContainer
  }
}
