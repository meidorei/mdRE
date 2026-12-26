interface FileBridge {
  addEventListener(type: 'message', callback: (event: MessageEvent) => void): void
}

// WebView2 transfers File objects out of band. Replay only physical file drops
// after their paths are known. Internal tree moves and text drags stay native.
export const installFileDrop = () => {
  const paths = new WeakMap<File, string>()
  const webview = (window as unknown as { chrome?: { webview?: FileBridge } }).chrome?.webview
  const getPathForFile = (file: File): string => paths.get(file) ?? ''
  const { mdrePostFiles } = window as unknown as { mdrePostFiles?: (id: number, files: File[]) => void }
  if (!webview || !mdrePostFiles) return { getPathForFile }
  let sequence = 0
  const pending = new Map<number, (names: string[]) => void>()
  webview.addEventListener('message', event => {
    const { mdreFileDrop, paths } = event.data ?? {}
    if (typeof mdreFileDrop === 'number' && Array.isArray(paths)) pending.get(mdreFileDrop)?.(paths)
  })
  window.addEventListener('drop', event => {
    const original = event.dataTransfer
    if (!event.isTrusted || !original?.files.length || !(event.target instanceof Element)) return
    const target = event.target
    const files = Array.from(original.files)
    const transfer = new DataTransfer()
    for (const type of original.types) {
      if (type !== 'Files') transfer.setData(type, original.getData(type))
    }
    for (const file of files) transfer.items.add(file)
    const id = ++sequence
    const { clientX, clientY, screenX, screenY, altKey, ctrlKey, shiftKey, metaKey } = event
    const timer = window.setTimeout(() => pending.delete(id), 10000)
    pending.set(id, names => {
      clearTimeout(timer)
      pending.delete(id)
      if (!target.isConnected || names.length !== files.length) return
      for (const [index, file] of Array.from(transfer.files).entries()) {
        if (typeof names[index] === 'string') paths.set(file, names[index])
      }
      target.dispatchEvent(new DragEvent('drop', {
        bubbles: true, cancelable: true, composed: true, dataTransfer: transfer,
        clientX, clientY, screenX, screenY, altKey, ctrlKey, shiftKey, metaKey
      }))
    })
    try {
      mdrePostFiles(id, files)
      event.preventDefault()
      event.stopImmediatePropagation()
    } catch {
      clearTimeout(timer)
      pending.delete(id)
    }
  }, true)
  return { getPathForFile }
}
