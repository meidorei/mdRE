import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import MarkdownPrint from '@/services/printService'

// PDF / print render into an `<article class="print-container">` appended to
// `document.body` (a sibling of `.editor-wrapper`), and `innerHTML = html`
// discards the outer `<html dir="rtl">` shell produced by the exporter. Without
// propagating the direction onto the container itself, RTL documents print LTR
// (#4833). These specs pin that the container carries the direction.
describe('MarkdownPrint — text direction on the print container', () => {
  beforeEach(() => {
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { load: vi.fn().mockResolvedValue([]), ready: Promise.resolve() }
    })
  })
  afterEach(() => {
    document.body.querySelectorAll('article.print-container').forEach((n) => n.remove())
  })

  const article = '<article class="markdown-body"><p>سلام</p></article>'

  it('sets dir="rtl" on the print container for an RTL export', async() => {
    await new MarkdownPrint().renderMarkdown(article, 'rtl')
    const container = document.body.querySelector('article.print-container')
    expect(container?.getAttribute('dir')).toBe('rtl')
  })

  it('sets dir="auto" on the print container for an auto export', async() => {
    await new MarkdownPrint().renderMarkdown(article, 'auto')
    const container = document.body.querySelector('article.print-container')
    expect(container?.getAttribute('dir')).toBe('auto')
  })

  it('leaves the container without a dir attribute for LTR (unchanged default)', async() => {
    await new MarkdownPrint().renderMarkdown(article, 'ltr')
    const container = document.body.querySelector('article.print-container')
    expect(container?.hasAttribute('dir')).toBe(false)
  })

  it('leaves the container without a dir attribute when no direction is passed', async() => {
    await new MarkdownPrint().renderMarkdown(article)
    const container = document.body.querySelector('article.print-container')
    expect(container?.hasAttribute('dir')).toBe(false)
  })

  it('resolves local images in the hidden article and awaits decoding even if one image fails', async() => {
    const local = 'file:///notes/%E5%9B%BE%20%231.png'
    const display = 'http://mdre.localhost/image?' + new URLSearchParams({ src: local })
    const embedded = 'data:image/png;base64,QQ=='
    let resolve: (() => void) | undefined
    const promise = new Promise<void>(finish => { resolve = finish })
    const original = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'decode')
    const sources: Array<string | null> = []
    vi.stubGlobal('resolveDisplayImage', (src: string) => src === local ? display : src)
    Object.defineProperty(HTMLImageElement.prototype, 'decode', {
      configurable: true,
      value(this: HTMLImageElement) {
        sources.push(this.getAttribute('src'))
        return this.src === display ? promise : Promise.reject(new Error('unreadable image'))
      }
    })
    const printer = new MarkdownPrint()
    try {
      let complete = false
      const rendering = printer.renderMarkdown(
        `<img src="${local}"><img src="${embedded}">`, 'rtl'
      ).then(() => { complete = true })
      await vi.waitFor(() => expect(sources).toEqual([display, embedded]))
      expect(complete).toBe(false)
      expect(document.querySelector('.print-container')?.getAttribute('dir')).toBe('rtl')
      resolve?.()
      await rendering
      expect(complete).toBe(true)
    } finally {
      resolve?.()
      printer.clearup()
      vi.unstubAllGlobals()
      if (original) Object.defineProperty(HTMLImageElement.prototype, 'decode', original)
      else Reflect.deleteProperty(HTMLImageElement.prototype, 'decode')
    }
  })

  it('waits for notation fonts before allowing PDF export', async() => {
    let finishLoading!: () => void
    const loading = new Promise<void>((resolve) => {
      finishLoading = resolve
    })
    vi.mocked(document.fonts.load).mockImplementation(() => loading.then(() => []))
    let ready = false
    const rendering = new MarkdownPrint().renderMarkdown(article).then(() => {
      ready = true
    })
    await Promise.resolve()
    expect(ready).toBe(false)
    expect(document.fonts.load).toHaveBeenCalledWith('16px "Noto Music"', '𝅗𝅥𝅘𝅥𝅯')
    expect(document.fonts.load).toHaveBeenCalledWith('16px "Noto Sans Math"', '⏜⏝')
    finishLoading()
    await rendering
    expect(ready).toBe(true)
  })
})
