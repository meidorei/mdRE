import { describe, expect, it, vi } from 'vitest'
import {
  createSourceHeadingHistory, findMarkdownHeadingLine, getMarkdownHeadingLines,
  scrollSourceEditorToLine, trackSourceHeadings
} from '@/util/sourceModeToc'

describe('source outline identity', () => {
  const section = () => ['Chapter', '===', '', '## Details', ''].map(text => ({ text, on: vi.fn(), off: vi.fn() }))
  const headings = ['first', 'a', 'second', 'b']

  it.each([0, 1])('distinguishes identical Markdown after removing section %i', removed => {
    const lines = [...section(), ...section()]
    const markdown = () => lines.map(line => line.text).join('\n')
    const cm = { getLine: (i: number) => lines[i].text, getLineHandle: (i: number) => lines[i] }
    const readLines = (limit: number) => getMarkdownHeadingLines(markdown(), limit)
    const track = trackSourceHeadings(cm, headings, readLines)
    lines.splice(removed * 5, 5)
    expect(track?.()).toEqual(removed ? ['first', 'a'] : ['second', 'b'])
    lines.splice(removed * 5, 0, ...section())
    expect(track?.()).toEqual(headings)
    lines.splice((1 - removed) * 5, 5)
    expect(track?.()).toEqual(removed ? ['second', 'b'] : ['first', 'a'])
    lines[1].text = '---'
    expect(track?.()).toBeUndefined()
    expect(trackSourceHeadings(cm, headings, readLines)).toBeUndefined()
  })

  it('keeps the surviving indices only on the recorded undo and redo path', () => {
    const history = createSourceHeadingHistory()
    const before = {}
    const after = {}
    const original = headings.map((slug, i) => ({ slug, lvl: i % 2 + 1 }))
    const survivors = original.slice(2)
    const parsed = survivors.map(item => ({ ...item, slug: 'new-' + item.slug }))
    const restored = original.map(item => ({ ...item, slug: 'undo-' + item.slug }))
    history.record(before, after, original, survivors, parsed)
    expect(history.restore(after, before, parsed, restored)).toEqual([
      ...restored.slice(0, 2),
      { ...restored[2], previousSlug: 'new-second' }, { ...restored[3], previousSlug: 'new-b' }
    ])
    expect(history.restore(before, after, restored, parsed)).toEqual([
      { ...parsed[0], previousSlug: 'undo-second' }, { ...parsed[1], previousSlug: 'undo-b' }
    ])
    expect(history.restore(before, {}, original, parsed)).toBe(parsed)
  })
})

// marktext #3580: in Source Code mode, clicking a TOC entry must scroll the
// CodeMirror editor to the heading's line. This resolves a TOC index to a line.
describe('findMarkdownHeadingLine', () => {
  const doc = [
    '# First', // 0
    '', // 1
    'text', // 2
    '', // 3
    '## Second', // 4
    '', // 5
    'Setext', // 6
    '------', // 7  (setext h2 underline for line 6)
    '', // 8
    '### Third', // 9
  ].join('\n')

  it('finds the line of the N-th heading (ATX + setext, in order)', () => {
    expect(findMarkdownHeadingLine(doc, 0)).toBe(0)
    expect(findMarkdownHeadingLine(doc, 1)).toBe(4)
    expect(findMarkdownHeadingLine(doc, 2)).toBe(6)
    expect(findMarkdownHeadingLine(doc, 3)).toBe(9)
  })

  it('returns -1 for an out-of-range index', () => {
    expect(findMarkdownHeadingLine(doc, 4)).toBe(-1)
    expect(findMarkdownHeadingLine(doc, -1)).toBe(-1)
  })

  it('stops at the outline size and consumes Setext underlines only once', () => {
    const markdown = 'Title\r\n===\r\n---\r\n\r\n~~~\r\n# hidden\r\n~~~\r\n# Visible\r\n正文\r\n---'
    expect(getMarkdownHeadingLines(markdown, 0)).toEqual([])
    expect(getMarkdownHeadingLines(markdown, 1)).toEqual([0])
    expect(getMarkdownHeadingLines(markdown, 2)).toEqual([0, 7])
    expect(getMarkdownHeadingLines(markdown)).toEqual([0, 7, 8])
  })

  it('ignores `#` and `---` inside fenced code blocks', () => {
    const fenced = [
      '# Real', // 0
      '', // 1
      '```', // 2
      '# not a heading', // 3
      'fake setext', // 4
      '---', // 5
      '```', // 6
      '', // 7
      '## AlsoReal', // 8
    ].join('\n')
    expect(findMarkdownHeadingLine(fenced, 0)).toBe(0)
    expect(findMarkdownHeadingLine(fenced, 1)).toBe(8)
  })
})

// marktext #3580 follow-up: clicking a TOC entry in Source Code mode must put
// the heading at the TOP of the viewport (not the bottom, as CodeMirror's
// minimal `scrollIntoView` did) and animate the scroll. Because CodeMirror runs
// with viewportMargin: Infinity (full-height render), the OUTER `.source-code`
// container is the scrollable element — that is what gets scrolled.
type SourceEditor = Parameters<typeof scrollSourceEditorToLine>[0]

describe('scrollSourceEditorToLine', () => {
  const makeEditor = () => {
    const setCursor = vi.fn()
    const heightAtLine = vi.fn(() => 480)
    const editor: SourceEditor = { setCursor, heightAtLine }
    return { editor, setCursor, heightAtLine }
  }

  it('smooth-scrolls the container so the line sits at the top', () => {
    const { editor, setCursor, heightAtLine } = makeEditor()
    const containerScrollTo = vi.fn()
    const container = { scrollTo: containerScrollTo } as unknown as HTMLElement

    scrollSourceEditorToLine(editor, 12, container)

    expect(heightAtLine).toHaveBeenCalledWith(12, 'local')
    expect(containerScrollTo).toHaveBeenCalledWith({ top: 480, behavior: 'smooth' })
    expect(setCursor).toHaveBeenCalledWith({ line: 12, ch: 0 }, undefined, { scroll: false })
  })

  it('still places the caret but does not throw when no container is given', () => {
    const { editor, setCursor, heightAtLine } = makeEditor()
    scrollSourceEditorToLine(editor, 5, null)
    expect(setCursor).toHaveBeenCalledWith({ line: 5, ch: 0 }, undefined, { scroll: false })
    expect(heightAtLine).not.toHaveBeenCalled()
  })
})
