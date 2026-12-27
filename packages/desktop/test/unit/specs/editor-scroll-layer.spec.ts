import { describe, expect, it, vi } from 'vitest'
import { observeScrollLayer } from '@/components/editorWithTabs/scrollLayer'

const layered = (root: Element) => root.hasAttribute('data-scroll-layer')

describe('WebView2 editor scroll layer', () => {
  it('keeps the original paint for fractional scaling and follows display changes', () => {
    const root = document.createElement('div')
    const check = vi.fn(() => true)
    const change = (ratio: number) => {
      vi.stubGlobal('devicePixelRatio', ratio)
      window.dispatchEvent(new Event('resize'))
    }
    const media = new EventTarget()
    vi.stubGlobal('matchMedia', () => media)
    const layer = observeScrollLayer(root, check)
    try {
      expect(layered(root)).toBe(true)
      change(1.5 * Math.fround(1 / 1.5))
      expect(layered(root)).toBe(false)
      change(1.5)
      expect(layered(root)).toBe(false)
      vi.stubGlobal('devicePixelRatio', 1)
      media.dispatchEvent(new Event('change'))
      expect(layered(root)).toBe(true)
      layer.disconnect()
      check.mockClear()
      change(1)
      media.dispatchEvent(new Event('change'))
      expect(check).not.toHaveBeenCalled()
      expect(layered(root)).toBe(false)
    } finally {
      layer.disconnect()
      vi.unstubAllGlobals()
    }
  })

  it('checks local edits without searching the whole document after every keystroke', async() => {
    const root = document.createElement('div')
    const paragraph = document.createElement('p')
    root.append(paragraph)
    const query = vi.spyOn(root, 'querySelector')
    const layer = observeScrollLayer(root, () => true)
    expect(layered(root)).toBe(true)
    expect(query).toHaveBeenCalledTimes(1)
    for (const text of ['first', '中文', '📝', 'next']) {
      paragraph.textContent = text
      paragraph.classList.toggle('mu-active')
      const span = document.createElement('span')
      span.textContent = text
      paragraph.append(span)
      await Promise.resolve()
      expect(layered(root)).toBe(true)
    }
    expect(query).toHaveBeenCalledTimes(1)
    layer.disconnect()
    query.mockRestore()
  })

  it('keeps the original background until the last matching element is gone', async() => {
    const root = document.createElement('div')
    const block = document.createElement('section')
    block.innerHTML = '<p>With <code>inline code</code></p>'
    root.append(block)
    const layer = observeScrollLayer(root, () => true)
    expect(layered(root)).toBe(false)
    const list = document.createElement('ul')
    root.append(list)
    await Promise.resolve()
    block.remove()
    await Promise.resolve()
    expect(layered(root)).toBe(false)
    list.remove()
    await Promise.resolve()
    expect(layered(root)).toBe(true)
    root.append(block)
    await Promise.resolve()
    expect(layered(root)).toBe(false)
    root.replaceChildren('plain text')
    await Promise.resolve()
    expect(layered(root)).toBe(true)
    layer.disconnect()
  })

  it('does not queue per-block records during a document rebuild, then resumes local checks', async() => {
    const root = document.createElement('div')
    const query = vi.spyOn(root, 'querySelector')
    const listen = vi.spyOn(MutationObserver.prototype, 'observe')
    const layer = observeScrollLayer(root, () => true)
    const observer = listen.mock.contexts[0]
    listen.mockRestore()
    try {
      if (!(observer instanceof MutationObserver)) throw new Error('Missing scroll observer')
      const list = document.createElement('ol')
      const first = document.createElement('p')
      root.append(document.createElement('pre'))
      layer.rebuild(() => {
        root.replaceChildren(first)
        for (let i = 1; i < 100; i++) root.append(document.createElement('p'))
        layer.rebuild(() => root.append(list))
        expect(observer.takeRecords()).toHaveLength(0)
      })
      expect(layered(root)).toBe(false)
      await Promise.resolve()
      expect(query).toHaveBeenCalledTimes(2)
      list.remove()
      await Promise.resolve()
      expect(layered(root)).toBe(true)
      first.append(document.createElement('code'))
      await Promise.resolve()
      expect(layered(root)).toBe(false)
    } finally {
      query.mockRestore()
      layer.disconnect()
    }
  })

  it('preserves render failures and does not reattach after teardown', async() => {
    const root = document.createElement('div')
    const layer = observeScrollLayer(root, () => true)
    const failure = new Error('render failed')
    expect(() => layer.rebuild(() => {
      root.append(document.createElement('ul'))
      throw failure
    })).toThrow(failure)
    expect(layered(root)).toBe(false)
    root.replaceChildren()
    await Promise.resolve()
    expect(layered(root)).toBe(true)
    layer.rebuild(() => layer.disconnect())
    layer.refresh()
    expect(layered(root)).toBe(false)
    root.append(document.createElement('pre'))
    await Promise.resolve()
    root.replaceChildren()
    await Promise.resolve()
    expect(layered(root)).toBe(false)
  })

  it('handles markup changes, temporary nodes, preference changes and cleanup', async() => {
    const root = document.createElement('div')
    const figure = document.createElement('figure')
    figure.className = 'mu-table'
    root.append(figure)
    let enabled = true
    const layer = observeScrollLayer(root, () => enabled)
    expect(layered(root)).toBe(true)
    const temporary = document.createElement('code')
    root.append(temporary)
    temporary.remove()
    await Promise.resolve()
    expect(layered(root)).toBe(true)
    figure.className = 'mu-html-block'
    await Promise.resolve()
    layer.refresh()
    expect(layered(root)).toBe(false)
    enabled = false
    figure.className = 'mu-table'
    await Promise.resolve()
    expect(layered(root)).toBe(false)
    enabled = true
    layer.refresh()
    expect(layered(root)).toBe(true)
    const span = document.createElement('span')
    figure.append(span)
    for (const className of ['mu-inline-image', 'mu-inline-footnote-identifier', 'mu-highlight', 'mu-selection']) {
      span.className = className
      await Promise.resolve()
      expect(layered(root), className).toBe(false)
      span.className = ''
      await Promise.resolve()
      expect(layered(root), className).toBe(true)
    }
    layer.disconnect()
    expect(layered(root)).toBe(false)
    root.append(document.createElement('ol'))
    await Promise.resolve()
    root.replaceChildren('done')
    await Promise.resolve()
    expect(layered(root)).toBe(false)
  })

  it('detects a single decorated element in a bulk replacement, including removal and reinsertion', async() => {
    const root = document.createElement('div')
    const layer = observeScrollLayer(root, () => true)
    const blocks = Array.from({ length: 80 }, () => document.createElement('p'))
    root.replaceChildren(...blocks)
    await Promise.resolve()
    expect(layered(root)).toBe(true)
    for (const tag of ['pre', 'ins', 'del', 'ol']) {
      const el = document.createElement(tag)
      for (const block of blocks) block.classList.toggle('mu-active')
      blocks[60].append(el)
      await Promise.resolve()
      expect(layered(root), tag).toBe(false)
      el.remove()
      await Promise.resolve()
      expect(layered(root)).toBe(true)
      blocks[60].append(el)
      await Promise.resolve()
      expect(layered(root)).toBe(false)
      blocks[60].replaceChildren()
      await Promise.resolve()
      expect(layered(root)).toBe(true)
    }
    layer.disconnect()
  })
})
