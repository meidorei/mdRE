import type CodeMirror from 'codemirror'

type ISourceEditor = Pick<CodeMirror.Editor, 'setCursor' | 'heightAtLine'>
type HeadingEditor = Pick<CodeMirror.Editor, 'getLineHandle' | 'getLine'>

// A whole-line deletion keeps the CodeMirror line objects of the surviving
// headings, even when their text and all of their children are identical.
// Only project intact headings. Leave new/edited headings to the myRE parser.
export function trackSourceHeadings<T>(cm: HeadingEditor, headings: T[], readLines: (limit: number) => number[]) {
  const lines = readLines(headings.length + 1)
  if (!lines.length || lines.length !== headings.length) return
  const title = (line: number): string => {
    const text = cm.getLine(line)
    return /^ {0,3}#/.test(text) ? text : text + '\n' + cm.getLine(line + 1)
  }
  const titles = lines.map(title)
  const indices = new WeakMap(lines.map((line, i) => [cm.getLineHandle(line), i]))
  return (): T[] | undefined => {
    const next = readLines(headings.length + 1)
    if (next.length > headings.length) return
    const result: T[] = []
    for (const [i, line] of next.entries()) {
      // Undo recreates deleted lines. A restored outline can be paired by
      // order only after checking every heading against the original.
      const index = next.length === headings.length ? i : indices.get(cm.getLineHandle(line))
      if (index === undefined || title(line) !== titles[index]) return
      result.push(headings[index])
    }
    if (next.length === headings.length) {
      next.forEach((line, i) => indices.set(cm.getLineHandle(line), i))
    }
    return result
  }
}

interface Heading {
  slug?: string
  lvl: number | null
  githubSlug?: string
}

// A source handoff is one myRE history step. Its undo and redo rebuild every
// block, so remember which heading indices survived that particular step.
// Store neither document text nor fold choices: users can still toggle folds.
export function createSourceHeadingHistory() {
  const steps = new WeakMap<object, WeakMap<object, number[]>>()
  const link = (from: object, to: object, indices: number[]): void => {
    const destinations = steps.get(from) ?? new WeakMap<object, number[]>()
    destinations.set(to, indices)
    steps.set(from, destinations)
  }
  return {
    record(from: object, to: object, original: Heading[], survivors: Heading[], parsed: Heading[]): void {
      if (from === to || !survivors.length || survivors.length >= original.length) return
      if (survivors.length !== parsed.length || survivors.some((item, i) =>
        item.lvl !== parsed[i].lvl || item.githubSlug !== parsed[i].githubSlug)) return
      const indices = new Map(original.map((item, i) => [item.slug, i]))
      const forward = survivors.map(item => indices.get(item.slug) ?? -1)
      if (forward.includes(-1)) return
      const backward = original.map(() => -1)
      forward.forEach((index, i) => { backward[index] = i })
      link(from, to, forward)
      link(to, from, backward)
    },
    restore<T extends Heading>(
      from: object, to: object, previous: Heading[], current: T[]
    ): (T & { previousSlug?: string })[] {
      const indices = steps.get(from)?.get(to)
      if (indices?.length !== current.length) return current
      return current.map((item, i) => ({ ...item, previousSlug: previous[indices[i]]?.slug }))
    }
  }
}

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
