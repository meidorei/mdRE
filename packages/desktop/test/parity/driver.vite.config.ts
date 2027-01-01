import { defineConfig, mergeConfig, type Plugin } from 'vite'
import { resolve } from 'node:path'
import config from '../../tauri.vite.config'

// Electron specs can reach their main process directly. Give only the test
// bundle equivalent access to the existing menu factory and renderer events.
// Neither the normal Vite entry nor the release binary loads this plugin.
const driver: Plugin = {
  name: 'mdre-windows-spec-driver',
  enforce: 'pre',
  transform(source, id) {
    if (!id.replaceAll('\\', '/').endsWith('/src/renderer/src/host/tauri-entry.ts')) return
    const start = 'const events = desktopEvents()'
    const dispatch = 'events.dispatch(message)'
    const send = 'async(command, payload) => {'
    const mount = "await import('../main')"
    if (![start, dispatch, send, mount].every(text => source.includes(text))) this.error('Desktop entry changed')
    return source
      .replace(start, start + '\n  const errors = []\n  const mocks = new Map()\n  const incoming = new Map()')
      .replace(dispatch, `
    const hook = incoming.get(message.channel)
    const release = () => events.dispatch(message)
    if (hook) hook(release)
    else release()`)
      .replace(send, send + `
    if (mocks.has(payload.channel)) {
      return await mocks.get(payload.channel)(...payload.args)
    }
    if (command === 'desktop_send' && payload.channel === 'mt::handle-renderer-error') {
      errors.push(payload.args[0])
    }`)
      .replace(mount, mount + `
  Object.defineProperty(window, '__mdreSpec', { value: {
    dispatch: events.dispatch, errors, mocks, incoming,
    pasteParsers: async () => ({
      html: (await import('@myre/core/state/htmlToMarkdown')).default.prototype,
      markdown: (await import('@myre/core/state/markdownToState')).MarkdownToState.prototype
    }),
    items: async () => (await import('./applicationMenu')).items(menu, events.dispatch)
  } })`)
  }
}

export default defineConfig(mergeConfig(config, {
  plugins: [driver],
  build: { outDir: resolve(__dirname, '../../dist/tauri-tests') }
}))
