import type { ElectronApplication, Page } from 'playwright'
import { windowsSession } from '../parity/specHost'

// These fixtures own their application process. A synthetic paste may
// still ask Windows for a file path, so isolate that IPC as well.
export const pasteFromMemory = async(app: ElectronApplication, page: Page, text: string, html?: string) => {
  if (windowsSession(app)) {
    await page.evaluate(() => {
      window.__mdreSpec.mocks.set('mt::clipboard::guess-file-path', () => '')
    })
  } else {
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('mt::clipboard::guess-file-path')
      ipcMain.handle('mt::clipboard::guess-file-path', () => '')
    })
  }
  await page.locator('.editor-component[contenteditable="true"]').evaluate((editor, content) => {
    const clipboardData = new DataTransfer()
    if (content.html) clipboardData.setData('text/html', content.html)
    clipboardData.setData('text/plain', content.text)
    const paste = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
    if (editor.dispatchEvent(paste)) throw new Error('The active editor did not handle the paste')
  }, { text, html })
}

type ClipboardSnapshot = Array<Record<string, Blob | Electron.ClipboardBookmark>>

export const backupClipboard = (app: ElectronApplication): Promise<void> =>
  app.evaluate(async({ clipboard }) => {
    const state = globalThis as typeof globalThis & { clipboardBackup?: ClipboardSnapshot }
    const items = await clipboard.read()
    state.clipboardBackup = []
    for (const item of items) {
      if (item.types.length === 0) continue
      const data: ClipboardSnapshot[number] = {}
      for (const type of item.types) data[type] = await item.getType(type)
      state.clipboardBackup.push(data)
    }
  })

export const restoreClipboard = (app: ElectronApplication): Promise<void> =>
  app.evaluate(async({ clipboard, ClipboardItem }) => {
    const state = globalThis as typeof globalThis & { clipboardBackup?: ClipboardSnapshot }
    const items = state.clipboardBackup ?? []
    if (items.length) {
      await clipboard.write(items.map((data) => new ClipboardItem(data)))
    } else {
      clipboard.clear()
    }
    delete state.clipboardBackup
  })

export const readClipboardState = (app: ElectronApplication) =>
  app.evaluate(async({ clipboard, nativeImage }) => {
    const items = await clipboard.read()
    const png = items.find((item) => item.types.includes('image/png'))
    const html = items.find((item) => item.types.includes('text/html'))
    const image = png
      ? nativeImage.createFromBuffer(
        Buffer.from(await (await png.getType('image/png')).arrayBuffer())
      )
      : nativeImage.createEmpty()
    const bitmap = image.toBitmap()
    return {
      text: await clipboard.readText(),
      html: html ? await (await html.getType('text/html')).text() : '',
      formats: items.flatMap((item) => item.types),
      size: image.getSize(),
      firstAlpha: bitmap[3],
      lastAlpha: bitmap[bitmap.length - 1]
    }
  })
