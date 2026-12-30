import type CodeMirror from 'codemirror'

type ISourceEditor = Pick<CodeMirror.Editor, 'setCursor' | 'heightAtLine'>

/**
 * Scroll the Source Code editor so `line` sits at the TOP of the viewport,
 * animated.
 *
 * The outer scroll position is shared by both source layouts. In a windowed
 * editor the top margin is part of the line coordinates. Keep it visible
 * and avoid letting caret scrolling interrupt the animation.
 */
export function scrollSourceEditorToLine(
  editor: ISourceEditor,
  line: number,
  scrollContainer: HTMLElement | null | undefined,
  inset = 0
): void {
  // `ch` is a positional filler: CodeMirror ignores it when `pos` is an object.
  editor.setCursor({ line, ch: 0 }, undefined, { scroll: false })

  if (!scrollContainer) return
  const top = Math.max(0, editor.heightAtLine(line, 'local') - inset)
  scrollContainer.scrollTo({ top, behavior: 'smooth' })
}

/**
 * Find the 0-based line number of the `headingIndex`-th markdown heading
 * (ATX `# foo` or setext `foo\n===`) in document order, skipping fenced code
 * blocks. Returns -1 when not found.
 *
 * Used by Source Code mode to resolve a TOC entry (whose order matches the
 * document heading order myRE builds the TOC from) to a CodeMirror line.
 */
export function findMarkdownHeadingLine(markdown: string, headingIndex: number): number {
  return getMarkdownHeadingLines(markdown, headingIndex + 1)[headingIndex] ?? -1
}

export function getMarkdownHeadingLines(markdown: string, limit = Infinity): number[] {
  const result: number[] = []
  let fence: string | null = null
  let setextCandidate = false
  let start = 0

  // Only headings represented in the current outline can be highlighted.
  // Avoid splitting the whole document, including the text after the last one.
  for (let i = 0; start < markdown.length && result.length < limit; i++) {
    const end = markdown.indexOf('\n', start)
    const line = markdown.slice(start, end < 0 ? markdown.length : end)
    start = end < 0 ? markdown.length : end + 1

    const marker = /^ {0,3}(`{3}|~{3}|#{1,6}(?:\s|$)|(?:=+|-+)\s*$)/.exec(line)?.[1][0]
    if (marker === '`' || marker === '~') {
      if (fence === null) fence = marker
      else if (marker === fence) fence = null
    } else if (fence === null && marker === '#') {
      result.push(i)
    } else if (setextCandidate && (marker === '=' || marker === '-')) {
      result.push(i - 1)
    } else {
      setextCandidate = fence === null && line.trim() !== ''
      continue
    }
    // A heading, underline or fence cannot itself be another Setext title.
    setextCandidate = false
  }

  return result
}
