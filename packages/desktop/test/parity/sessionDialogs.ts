// Program only the OS questions. Both test hosts still perform the real
// checkpoints, writes, hand-offs, native close and recovery on next launch.
import { strict as assert } from 'node:assert'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { windowsSession } from './specHost'

type Plan = { choices?: (0 | 1 | 2)[]; saves?: (string | null)[] }
type DialogState = typeof globalThis & {
  prompts: string[][]
  details: string[]
  saveCalls: number
  waiting: boolean
  resumeSave?: (value: Electron.SaveDialogReturnValue) => void
}

export const chooseFolders = async(app: ElectronApplication, folders: string[]): Promise<void> => {
  const windows = windowsSession(app)
  if (windows) {
    const answers = join(windows.profile, 'test-dialogs-' + app.process().pid)
    mkdirSync(answers, { recursive: true })
    folders.forEach((folder, index) => {
      const path = relative(join(windows.profile, 'workspace-fixtures'), folder)
      assert(path && !path.startsWith('..') && !isAbsolute(path))
      writeFileSync(join(answers, 'folder-' + (index + 1) + '.answer'), path, { flag: 'wx' })
    })
    writeFileSync(join(answers, '.mdre-test'), '')
    return
  }
  await app.evaluate(({ dialog }, choices) => {
    dialog.showOpenDialog = async() => {
      const selected = choices.shift()
      return selected ? { canceled: false, filePaths: [selected] } : { canceled: true, filePaths: [] }
    }
  }, folders)
}

export const sessionDialogs = async(app: ElectronApplication, { choices = [], saves = [] }: Plan = {}) => {
  const windows = windowsSession(app)
  if (windows) {
    const directory = join(windows.profile, 'test-dialogs-' + app.process().pid)
    mkdirSync(directory, { recursive: true })
    const current = readdirSync(directory)
    const saveOffset = current.filter(file => /^save-\d+\.requested$/.test(file)).length
    const promptOffset = current.filter(file => /^choice-\d+\.requested$/.test(file)).length
    const save = (destination: string | null, index: number) => {
      if (destination !== null) {
        assert.equal(resolve(dirname(destination)), resolve(windows.profile))
        assert(!existsSync(destination))
      }
      const answer = destination === null ? 'cancel' : basename(destination)
      writeFileSync(join(directory, 'save-' + (saveOffset + index + 1) + '.answer'), answer, { flag: 'wx' })
    }
    choices.forEach((choice, index) => writeFileSync(join(directory, 'choice-' + (promptOffset + index + 1) + '.answer'), String(choice)))
    saves.forEach(save)
    writeFileSync(join(directory, '.mdre-test'), '')
    const requests = (kind: 'choice' | 'save', offset: number) => readdirSync(directory)
      .filter(file => file.startsWith(kind + '-') && file.endsWith('.requested'))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
      .slice(offset)
    const prompts = (): Array<{ buttons: string[]; detail: string }> => requests('choice', promptOffset)
      .map(file => JSON.parse(readFileSync(join(directory, file), 'utf8')))
    return {
      count: async() => requests('choice', promptOffset).length,
      buttons: async() => prompts().map(prompt => prompt.buttons),
      details: async() => prompts().map(prompt => prompt.detail),
      saveCount: async() => requests('save', saveOffset).length,
      waiting: async() => existsSync(join(directory, 'save-' + (saveOffset + 1) + '.requested')),
      finish: async(destination: string) => save(destination, 0)
    }
  }
  await app.evaluate(({ dialog }, { choices, saves }) => {
    const state = globalThis as DialogState
    state.prompts = []
    state.details = []
    state.saveCalls = 0
    state.waiting = false
    dialog.showMessageBox = async(windowOrMessage: Electron.BaseWindow | Electron.MessageBoxOptions, options?: Electron.MessageBoxOptions) => {
      const message = options ?? windowOrMessage as Electron.MessageBoxOptions
      const response = choices[state.prompts.length] ?? 2
      state.prompts.push(message.buttons ?? [])
      state.details.push(message.detail ?? '')
      return { response, checkboxChecked: false }
    }
    dialog.showSaveDialog = async() => {
      state.saveCalls++
      const filePath = saves.shift()
      if (filePath === null) return { canceled: true, filePath: '' }
      if (filePath) return { canceled: false, filePath }
      return new Promise<Electron.SaveDialogReturnValue>(resolve => {
        state.waiting = true
        state.resumeSave = resolve
      })
    }
  }, { choices, saves })
  return {
    count: () => app.evaluate(() => (globalThis as DialogState).prompts.length),
    buttons: () => app.evaluate(() => (globalThis as DialogState).prompts),
    details: () => app.evaluate(() => (globalThis as DialogState).details),
    saveCount: () => app.evaluate(() => (globalThis as DialogState).saveCalls),
    waiting: () => app.evaluate(() => (globalThis as DialogState).waiting),
    finish: (destination: string) => app.evaluate((_electron, filePath) => {
      const resume = (globalThis as DialogState).resumeSave
      if (!resume) throw new Error('No Save As request in progress')
      resume({ canceled: false, filePath })
    }, destination)
  }
}

// Hold delivery of the final checkpoint in one editor. Other windows must
// still be able to edit while quit is waiting for the renderer to respond.
export const holdFinalCheckpoint = async(app: ElectronApplication, page: Page) => {
  if (windowsSession(app)) {
    const state = await page.evaluateHandle(() => {
      const state = { count: 0, release: null as null | (() => void) }
      window.__mdreSpec.incoming.set('mt::state::prepare-close', release => {
        if (++state.count === 2) state.release = release
        else release()
      })
      return state
    })
    return {
      held: () => state.evaluate(s => !!s.release),
      release: () => state.evaluate(s => s.release?.())
    }
  }
  const native = await app.browserWindow(page)
  const state = await native.evaluateHandle(window => {
    const state = { count: 0, release: null as null | (() => void) }
    const send = window.webContents.send.bind(window.webContents)
    window.webContents.send = (channel: string, ...args: unknown[]) => {
      if (channel === 'mt::state::prepare-close' && ++state.count === 2) {
        state.release = () => send(channel, ...args)
        return
      }
      send(channel, ...args)
    }
    return state
  })
  return {
    held: () => state.evaluate(s => !!s.release),
    release: () => state.evaluate(s => s.release?.())
  }
}

export const requestQuit = async(app: ElectronApplication): Promise<void> => {
  const windows = windowsSession(app)
  if (windows) {
    await windows.page.evaluate(() => window.electron.ipcRenderer.send('mt::app-try-quit'))
  } else {
    await app.evaluate(({ app }) => app.quit())
  }
}
