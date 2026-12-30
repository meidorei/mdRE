// Headings copy through the desktop IPC bridge. Selection copies go through
// MyRE's copy listener, which writes both plain text and HTML.
import type { ElectronApplication, Page } from 'playwright'
import { windowsSession } from './specHost'

type Samples = Window & { readingCopies: { text: string; html: string }[] }

// Exercise the normal Electron clipboard unless the fixture explicitly
// requests isolation. Each isolated fixture owns its window and process.
export const headingClipboard = async(app: ElectronApplication, page: Page) => {
  const windows = windowsSession(app)
  if (!windows && process.env.MDRE_TEST_ISOLATE_CLIPBOARD !== '1') {
    return {
      isolated: false,
      read: () => app.evaluate(({ clipboard }) => clipboard.readText()),
      seed: (text: string) => app.evaluate(({ clipboard }, value) => clipboard.writeText(value), text)
    }
  }

  const captured = windows
    ? await page.evaluateHandle(() => {
      const state = { text: '' }
      window.__mdreSpec.mocks.set('mt::clipboard::write-text', text => {
        state.text = String(text)
        return true
      })
      return state
    })
    : await app.evaluateHandle(({ ipcMain }) => {
      const state = { text: '' }
      ipcMain.removeHandler('mt::clipboard::write-text')
      ipcMain.handle('mt::clipboard::write-text', (_event, text: string) => {
        state.text = text
        return true
      })
      return state
    })
  return {
    isolated: true,
    read: () => captured.evaluate(state => state.text),
    seed: (text: string) => captured.evaluate((state, value) => { state.text = value }, text)
  }
}

export const readingClipboard = async(app: ElectronApplication, page: Page) => {
  const { read: anchor, isolated } = await headingClipboard(app, page)
  if (!isolated) {
    return {
      anchor,
      copy: () => page.keyboard.press(process.platform === 'darwin' ? 'Meta+c' : 'Control+c'),
      text: () => app.evaluate(({ clipboard }) => clipboard.readText()),
      html: () => app.evaluate(async({ clipboard }) => {
        const items = await clipboard.read()
        const item = items.find(entry => entry.types.includes('text/html'))
        return item ? (await item.getType('text/html')).text() : ''
      })
    }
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
    anchor,
    copy: () => page.evaluate(() => { document.execCommand('copy') }),
    text: () => page.evaluate(() => (window as unknown as Samples).readingCopies[0]?.text ?? ''),
    html: () => page.evaluate(() => (window as unknown as Samples).readingCopies[1]?.html ?? '')
  }
}
