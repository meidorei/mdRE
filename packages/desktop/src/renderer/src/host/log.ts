// Match the renderer logger's small API without loading Electron in WebView2.
const transports = { console: { level: false as false | 'info' } }
const write = (level: 'error' | 'warn', args: unknown[]): void => {
  if (transports.console.level) console[level](...args)
  if (level === 'error') {
    const message = args.map(value => value instanceof Error ? value.message : String(value)).join(' ')
    window.electron.ipcRenderer.send('mt::handle-renderer-error', { message })
  }
}

export default {
  transports,
  error: (...args: unknown[]) => write('error', args),
  warn: (...args: unknown[]) => write('warn', args)
}
