// The viewer asks the host for a ticket before rasterising the diagram. On
// Windows an image uses binary IPC, so mocking the JSON channel alone would
// still write to the system clipboard.
import type { ElectronApplication, Page } from 'playwright'
import type { ClipboardImageWriteOptions } from '../../src/shared/types/ipc'
import { windowsSession } from './specHost'

interface ImageCopy {
  ticket?: number
  png?: number[]
  finished?: boolean
}

export const diagramClipboard = async(app: ElectronApplication, page: Page) => {
  const windows = windowsSession(app)
  if (!windows && process.env.MDRE_TEST_ISOLATE_CLIPBOARD !== '1') {
    await app.evaluate(({ clipboard }) => clipboard.clear())
    return { hasImage: () => app.evaluate(({ clipboard }) => clipboard.has('image/png')) }
  }

  // The spec owns the process. Reset the capture before each copy so a
  // previous click cannot satisfy the next assertion.
  const copy = windows
    ? await page.evaluateHandle(() => {
      const state: ImageCopy = {}
      const isolated = {
        async beginImageCopy() {
          state.ticket = Date.now()
          return state.ticket
        },
        async writeImage(png: Uint8Array, options?: ClipboardImageWriteOptions) {
          if (!state.ticket || state.finished || options?.ticket !== state.ticket) return false
          state.png = Array.from(png)
          return true
        },
        async cancelImageCopy(ticket: number) {
          if (ticket === state.ticket) state.finished = true
        }
      }
      const target = window.electron.clipboard
      Object.assign(target, isolated)
      if (Object.entries(isolated).some(([name, fn]) => Reflect.get(target, name) !== fn)) {
        throw new Error('Cannot isolate diagram clipboard')
      }
      return state
    })
    : await app.evaluateHandle(({ ipcMain }) => {
      const state: ImageCopy = {}
      const begin = 'mt::clipboard::begin-image-copy'
      const write = 'mt::clipboard::write-image'
      const cancel = 'mt::clipboard::cancel-image-copy'
      for (const name of [begin, write, cancel]) ipcMain.removeHandler(name)
      ipcMain.handle(begin, () => {
        state.ticket = Date.now()
        return state.ticket
      })
      ipcMain.handle(write, (_event, png: Uint8Array, options?: ClipboardImageWriteOptions) => {
        if (!state.ticket || state.finished || options?.ticket !== state.ticket) return false
        state.png = Array.from(png)
        return true
      })
      ipcMain.handle(cancel, (_event, ticket: number) => {
        if (ticket === state.ticket) state.finished = true
      })
      return state
    })

  return {
    hasImage: () => copy.evaluate(state => !!state.finished && !!state.png?.length),
    png: async() => Buffer.from(await copy.evaluate(state => state.png ?? []))
  }
}
