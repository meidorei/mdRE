// Rounded fills and translucent controls can blend differently on a dedicated
// scrolling layer. Track one matching descendant instead of asking :has()
// to walk a long document after each text edit.
const originalBackground = [
  'ul', 'ol', 'pre', 'code', 'ins', 'del', 'figure:not(.mu-table)',
  '.mu-inline-image', '.mu-inline-footnote-identifier', '.mu-highlight', '.mu-selection'
].join(',')

const findAdded = (root: HTMLElement, changes: MutationRecord[]): Element | null => {
  for (const change of changes) {
    if (change.type === 'attributes') {
      const el = change.target
      if (el !== root && el instanceof Element && root.contains(el) && el.matches(originalBackground)) return el
      continue
    }
    for (const node of change.addedNodes) {
      if (!(node instanceof Element) || !root.contains(node)) continue
      if (node.matches(originalBackground)) return node
      const child = node.querySelector(originalBackground)
      if (child) return child
    }
  }
  return null
}

export const observeScrollLayer = (root: HTMLElement, allowed: () => boolean) => {
  let match = root.querySelector(originalBackground)
  let rebuilding = false
  let disposed = false
  // A fractional zoom can match the 1dppx media query but still blend
  // borders differently. Only promote a true one-to-one pixel mapping.
  const resolution = window.matchMedia?.('(resolution: 1dppx)')
  const refresh = (): void => {
    if (disposed || rebuilding) return
    root.toggleAttribute('data-scroll-layer', window.devicePixelRatio === 1 && !match && allowed())
  }
  const observer = new MutationObserver(changes => {
    if (match && root.contains(match) && match.matches(originalBackground)) return
    // After removing the known match, another one may still be present.
    // A document replacement can also deliver thousands of individual nodes.
    const hadMatch = !!match
    const bulk = changes.length > 20 || changes.some(change => change.addedNodes.length > 20)
    match = hadMatch || bulk ? root.querySelector(originalBackground) : findAdded(root, changes)
    if (hadMatch !== !!match) refresh()
  })
  const listen = (): void => {
    observer.observe(root, { subtree: true, childList: true, attributeFilter: ['class'] })
  }
  // Muya removes and inserts each top-level block during a synchronous
  // document rebuild. Avoid allocating a MutationRecord for every block.
  const rebuild = (render: () => void): void => {
    if (rebuilding || disposed) return render()
    rebuilding = true
    observer.disconnect()
    try {
      render()
    } finally {
      rebuilding = false
      if (!disposed) {
        match = root.querySelector(originalBackground)
        listen()
        refresh()
      }
    }
  }
  const disconnect = (): void => {
    disposed = true
    window.removeEventListener('resize', refresh)
    resolution?.removeEventListener('change', refresh)
    observer.disconnect()
    match = null
    root.removeAttribute('data-scroll-layer')
  }
  window.addEventListener('resize', refresh)
  resolution?.addEventListener('change', refresh)
  listen()
  refresh()
  return { refresh, rebuild, disconnect }
}
