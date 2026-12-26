// The Electron-only test can exercise the OS clipboard when explicitly
// running that fixture. WebView2 has no ElectronApplication.evaluate, so
// intercept the bridge and capture the editor's real copy event payload.
import type { ElectronApplication, Page } from 'playwright'
import { windowsSession } from './specHost'

type Samples = Window & { readingCopies: { text: string; html: string }[] }

export const readingClipboard = async(app: ElectronApplication, page: Page) => {
  const windows = windowsSession(app)
  if (!windows && process.env.MDRE_TEST_ISOLATE_CLIPBOARD !== '1') {
    return {
      anchor: () => app.evaluate(({ clipboard }) => clipboard.readText()),
      copy: () => page.keyboard.press(process.platform === 'darwin' ? 'Meta+c' : 'Control+c'),
      text: () => app.evaluate(({ clipboard }) => clipboard.readText()),
      html: () => app.evaluate(async({ clipboard }) => {
        const items = await clipboard.read()
        const item = items.find(entry => entry.types.includes('text/html'))
        return item ? (await item.getType('text/html')).text() : ''
      })
    }
  }

  // These fixtures own one temporary process each. The heading sends its
  // slug through IPC, whereas copy-as-rich uses Muya's copy listener.
  if (windows) {
    await page.evaluate(() => {
      let anchor = ''
      window.__mdreSpec.mocks.set('mt::clipboard::write-text', text => {
        anchor = String(text)
        return true
      })
      Object.defineProperty(window, 'readingAnchor', { get: () => anchor })
    })
  } else {
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('mt::clipboard::write-text')
      ipcMain.handle('mt::clipboard::write-text', (_event, text: string) => {
        Reflect.set(globalThis, 'readingAnchor', text)
        return true
      })
    })
  }

  await page.evaluate(() => {
    const samples: Samples['readingCopies'] = []
    Object.defineProperty(window, 'readingCopies', { value: samples })
    Object.defineProperty(navigator, 'clipboard', { value: undefined })
    Object.defineProperty(document, 'execCommand', {
      value(command: string) {
        if (command !== 'copy') throw new Error('Unexpected clipboard command ' + command)
        const clipboardData = new DataTransfer()
        const event = new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true })
        document.dispatchEvent(event)
        if (!event.defaultPrevented) throw new Error('The editor did not handle the selection')
        samples.push({ text: clipboardData.getData('text/plain'), html: clipboardData.getData('text/html') })
        return true
      }
    })
  })
  return {
    anchor: () => windows
      ? page.evaluate(() => Reflect.get(window, 'readingAnchor'))
      : app.evaluate(() => Reflect.get(globalThis, 'readingAnchor')),
    copy: () => page.evaluate(() => { document.execCommand('copy') }),
    text: () => page.evaluate(() => (window as unknown as Samples).readingCopies[0]?.text ?? ''),
    html: () => page.evaluate(() => (window as unknown as Samples).readingCopies[1]?.html ?? '')
  }
}
