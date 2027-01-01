import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CodeMirror from 'codemirror'
import { sourceViewport } from '@/codeMirror/sourceViewport'

const createRange = document.createRange.bind(document)
beforeEach(() => {
  vi.spyOn(document, 'createRange').mockImplementation(() => Object.assign(createRange(), {
    getBoundingClientRect: () => new DOMRect(),
    getClientRects: () => []
  }))
})

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

// Keep the real cursor and viewport listeners. Model a browser partway
// through a smooth scroll while rewrapping changes the line heights.
const startJump = () => {
  const value = 'body\n'.repeat(1600)
  const outer = document.createElement('div')
  document.body.append(outer)
  const viewport = sourceViewport(outer, value)
  const cm = CodeMirror(outer, { value, ...viewport.options })
  const inner = cm.getScrollerElement()
  let height = 20
  vi.spyOn(cm, 'getScrollInfo').mockReturnValue({ ...cm.getScrollInfo(), height: 50000, clientHeight: 500 })
  vi.spyOn(cm, 'heightAtLine').mockImplementation(line => 50 + Number(line) * height)
  vi.spyOn(cm, 'lineAtHeight').mockImplementation(y => Math.floor((y - 50) / height))
  vi.spyOn(cm, 'refresh').mockImplementation(() => { height = 30 })
  vi.spyOn(cm, 'scrollTo').mockImplementation((_, top) => { inner.scrollTop = top ?? 0 })
  outer.scrollTo = vi.fn()
  viewport.attach(cm)
  viewport.scrollToHeading(cm, 1200)
  expect(outer.scrollTo).toHaveBeenCalledWith({ top: 24000, behavior: 'smooth' })
  outer.scrollTop = 200
  viewport.fromContainer(cm)
  return { viewport, cm, outer, inner }
}

describe('windowed source reflow during outline navigation', () => {
  it('uses the requested line once even if reflow interrupts smooth scrolling before scrollend', () => {
    const { viewport, cm, outer, inner } = startJump()
    viewport.refresh(cm)
    expect(outer.scrollTop).toBe(36000)
    expect(inner.scrollTop).toBe(36000)
    expect(viewport.anchor(cm)).toEqual({ line: 1200, offsetPx: -50 })
    outer.scrollTop = 900
    viewport.fromContainer(cm)
    outer.dispatchEvent(new Event('scrollend'))
    expect(outer.scrollTop).toBe(900)
  })

  it.each(['wheel', 'pointerdown', 'keydown', 'cursor'])('respects a subsequent %s action', action => {
    const { viewport, cm, outer, inner } = startJump()
    if (action === 'cursor') cm.setCursor({ line: 10, ch: 0 }, undefined, { scroll: false })
    else outer.dispatchEvent(new Event(action))
    viewport.refresh(cm)
    outer.dispatchEvent(new Event('scrollend'))
    expect(outer.scrollTop).toBe(300)
    expect(inner.scrollTop).toBe(300)
    expect(viewport.anchor(cm)).toEqual({ line: 10, offsetPx: -50 })
  })
})
