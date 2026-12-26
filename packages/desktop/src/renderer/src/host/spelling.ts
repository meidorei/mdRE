// WebView2 exposes no per-editor dictionary. Paint the host's UTF-16 ranges
// using Highlight so a spelling change never rewrites editor DOM or history.
const selector = '.mu-editor[contenteditable="true"] .mu-content'
const name = 'mdre-spelling'

export const markSpelling = (): (() => void) => {
  const ranges = new Map<Element, Range[]>()
  const visible = new Set<Element>()
  const pending = new Set<Element>()
  const style = new CSSStyleSheet()
  style.replaceSync(
    '.mu-editor::spelling-error,.mu-editor ::spelling-error {text-decoration:none !important}' +
    '.mu-editor:not(.mu-hide-spelling-marks) ::highlight(' + name + ') {text-decoration:underline wavy red}'
  )
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, style]
  let disposed = false
  let running = false
  let timeout = 0

  const repaint = (): void => {
    if (disposed) return
    const marks = new Highlight()
    for (const group of ranges.values()) {
      for (const range of group) marks.add(range)
    }
    CSS.highlights.set(name, marks)
  }

  const update = async(): Promise<void> => {
    if (running || disposed) return
    running = true
    const batch = [...pending]
    pending.clear()
    const segments: Array<{ block: Element; node: Text; text: string; start: number }> = []
    let content = ''
    const check = async(): Promise<void> => {
      const found = await window.electron.ipcRenderer.invoke('mt::spellchecker-check', content)
      if (disposed) return
      let index = 0
      for (const [start, length] of found) {
        while (index + 1 < segments.length && segments[index + 1].start <= start) index++
        const segment = segments[index]
        if (!segment || !visible.has(segment.block) || !segment.node.isConnected ||
          segment.text !== segment.node.data) continue
        const left = start - segment.start
        if (left < 0 || length <= 0 || left + length > segment.text.length) continue
        const range = new Range()
        range.setStart(segment.node, left)
        range.setEnd(segment.node, left + length)
        ranges.get(segment.block)?.push(range)
      }
      content = ''
      segments.length = 0
    }
    try {
      for (const block of batch) {
        if (disposed) return
        ranges.delete(block)
        if (!visible.has(block) || !block.matches(selector)) continue
        ranges.set(block, [])
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
        for (let item = walker.nextNode(); item; item = walker.nextNode()) {
          const node = item as Text
          const text = node.data
          if (!text.trim() || text.length > 32000 || node.parentElement?.closest('[contenteditable="false"],[spellcheck="false"]')) continue
          if (content.length + text.length > 32000) await check()
          segments.push({ block, text, node, start: content.length })
          content += text + '\n'
        }
      }
      if (content) await check()
    } catch (error) {
      console.error('Spell checker', error)
    } finally {
      running = false
      repaint()
      if (pending.size && !disposed) schedule()
    }
  }

  const schedule = (): void => {
    clearTimeout(timeout)
    timeout = window.setTimeout(() => { void update() }, 240)
  }
  const visibility = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const block = entry.target
      if (entry.isIntersecting) {
        visible.add(block)
        pending.add(block)
      } else {
        visible.delete(block)
        pending.delete(block)
        ranges.delete(block)
        if (!block.isConnected) visibility.unobserve(block)
      }
    }
    schedule()
  }, { rootMargin: '150px' })

  const watchBlocks = (node: Node, add: boolean): void => {
    if (!(node instanceof Element)) return
    const observe = (block: Element): void => {
      if (add) visibility.observe(block)
      else {
        visibility.unobserve(block)
        visible.delete(block)
        pending.delete(block)
        ranges.delete(block)
      }
    }
    if (node.matches('.mu-content')) observe(node)
    node.querySelectorAll('.mu-content').forEach(observe)
  }
  const changes = new MutationObserver(records => {
    for (const record of records) {
      const parent = record.target instanceof Element ? record.target : record.target.parentElement
      const block = parent?.closest('.mu-content')
      if (block && visible.has(block)) pending.add(block)
      if (record.type === 'attributes' && parent?.matches('.mu-editor')) {
        for (const item of visible) pending.add(item)
      }
      record.removedNodes.forEach(node => watchBlocks(node, false))
      record.addedNodes.forEach(node => watchBlocks(node, true))
    }
    if (pending.size) schedule()
  })
  changes.observe(document.body, {
    subtree: true, characterData: true, childList: true, attributeFilter: ['spellcheck', 'contenteditable']
  })
  watchBlocks(document.body, true)
  return () => {
    disposed = true
    clearTimeout(timeout)
    changes.disconnect()
    visibility.disconnect()
    CSS.highlights.delete(name)
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== style)
  }
}
