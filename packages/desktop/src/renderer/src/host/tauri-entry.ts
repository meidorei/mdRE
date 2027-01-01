import { createDesktopBridge } from '@shared/host/bridge'
import type { BootInfo } from '@shared/types/ipc'
import { createTransport, desktopEvents, resolveDisplayImage, type NativeMessage } from './transport'
import { installFileDrop } from './fileDrop'
import { MenuState, type SpellingState } from './menuState'
import { filter } from 'fuzzaldrin'

interface TauriCore {
  Channel: new (handler: (event: NativeMessage) => void) => unknown
  invoke: <T>(command: string, payload: Record<string, unknown> | Uint8Array, options?: {
    headers: Record<string, string>
  }) => Promise<T>
}

interface WindowsBoot extends BootInfo {
  browserSettings?: Record<string, string>
  spelling: SpellingState
  keybindings: Readonly<Record<string, string>>
}

// Only a case-only difference in a normalized path needs a synchronous OS check.
// A case-sensitive NTFS directory can contain two distinct names for these.
const sameFile = (a: string, b: string): boolean => {
  const request = new XMLHttpRequest()
  request.open('GET', 'http://mdre.localhost/same-file?' + new URLSearchParams({ a, b }), false)
  request.send()
  return request.status === 200 && request.responseText === 'true'
}

const start = async(): Promise<void> => {
  const { core } = (window as unknown as { __TAURI__: { core: TauriCore } }).__TAURI__
  Object.defineProperty(window, 'resolveDisplayImage', { value: resolveDisplayImage })
  const events = desktopEvents()
  const messages = new core.Channel(message => {
    if (message.channel === 'mt::search-batch') {
      const [{ searchId, start, items }] = message.args as [{ searchId: string; start: number; items: unknown[] }]
      items.forEach((payload, index) => {
        events.dispatch({ channel: 'mt::rg::progress', args: [{ searchId, num: start + index + 1 }] })
        events.dispatch({ channel: 'mt::rg::match', args: [{ searchId, payload }] })
      })
      return
    }
    if (message.channel === 'mt::tree-batch') {
      for (const item of message.args) events.dispatch({ channel: 'mt::update-object-tree', args: [item] })
      return
    }
    events.dispatch(message)
  })
  const boot = await core.invoke<WindowsBoot>('desktop_boot', { messages })
  try {
    if (boot.browserSettings && !localStorage.getItem('mdre-windows-migrated')) {
      for (const key of ['export-settings', 'document-statistics-metric']) {
        if (typeof boot.browserSettings[key] === 'string' && localStorage.getItem(key) === null) {
          localStorage.setItem(key, boot.browserSettings[key])
        }
      }
      localStorage.setItem('mdre-windows-migrated', '1')
    }
  } catch {
    console.warn('Unable to restore local editor settings. Will retry on next launch.')
  }
  const menu = new MenuState(events.dispatch)
  menu.bindings = boot.keybindings
  events.subscribe('mt::keybindings-response', (_, bindings) => { menu.bindings = bindings }, false)
  const transport = createTransport(boot, events, async(command, payload) => {
    if (command === 'desktop_invoke' && payload.channel === 'mt::menu::application-items') return menu.applicationItems()
    if (command === 'desktop_send' && menu.handle(String(payload.channel), payload.args as unknown[])) return
    if (command === 'desktop_send' && payload.channel === 'mt::ask-for-image-auto-path') {
      const [{ id }] = payload.args as [{ id: string }]
      const { files, key } = await core.invoke<{ files: { file: string; type: string }[]; key: string }>(
        'desktop_invoke', payload
      )
      events.dispatch({ channel: 'mt::response-of-image-path-' + id, args: [filter(files, key, { key: 'file' })] })
      return
    }
    if (command === 'desktop_send' && payload.channel === 'mt::response-print') {
      const clear = (): void => {
        window.removeEventListener('afterprint', clear)
        events.dispatch({ channel: 'mt::print-service-clearup', args: [] })
      }
      window.addEventListener('afterprint', clear)
      try {
        await core.invoke(command, payload)
      } catch (error) {
        clear()
        throw error
      }
      return
    }
    const result = await core.invoke(command, payload)
    if (command === 'desktop_send' && payload.channel === 'mt::debug-reload') location.reload()
    return result
  }, sameFile, {
    checkpoint: data => core.invoke('desktop_checkpoint', data),
    image: value => core.invoke('desktop_image', value),
    read: path => core.invoke('desktop_read_file', { path }),
    write: (path, data, createParents) => core.invoke('desktop_write_file', data, {
      headers: { 'x-mdre-file': new URLSearchParams({ path }).toString(), 'x-mdre-parents': createParents ? '1' : '0' }
    })
  })
  const setZoomFactor = (factor: number): void => {
    if (Number.isFinite(factor) && factor > 0) {
      void core.invoke('desktop_zoom', { factor }).catch(console.error)
    }
  }
  const webFrame = { setZoomFactor, setZoomLevel: (level: number) => setZoomFactor(1.2 ** level) }
  const bridge = createDesktopBridge(boot, boot.platform, transport, webFrame, installFileDrop())
  for (const [key, value] of Object.entries(bridge)) {
    Object.defineProperty(window, key, { value, enumerable: true })
  }
  const query = new URLSearchParams(location.search)
  const editor = query.get('type') === 'editor'
  if (editor) {
    try {
      await events.prepareWindow(transport)
    } catch {
      // WindowSession will request a fresh context through the normal path.
      console.warn('Unable to prepare the editor session before mount.')
    }
  }
  // The async bridge can receive the session before the HTML and CSS.
  // Keep Vue, editor layout and cursor restoration behind the original
  // stylesheets, including when one of the stylesheet requests failed.
  if (document.readyState !== 'complete') {
    await new Promise<void>(resolve => window.addEventListener('load', () => resolve(), { once: true }))
  }
  const { installShortcuts } = await import('./shortcuts')
  installShortcuts(events.dispatch, menu.bindings)
  if (editor) {
    document.documentElement.setAttribute('data-webview2', '')
    menu.installEditorMenu(boot.spelling)
  }
  const { router } = await import('../main')
  // Windows preferences have no menu, even when the editor uses a native frame.
  if (editor && query.get('tbs') === 'native') menu.installMenuBar()
  if (!editor) {
    await router.isReady()
    window.electron.ipcRenderer.send('mt::window-initialized')
  }
}

void start().catch(error => {
  console.error('Desktop initialization failed', error)
})
