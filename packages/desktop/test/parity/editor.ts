import type { Page } from 'playwright'
import { setTimeout as delay } from 'node:timers/promises'

// A synthetic DataTransfer still triggers Muya's optional Windows file lookup.
// Keep these text/HTML fixtures independent of the system clipboard.
export const isolatePasteFiles = async(page: Page): Promise<void> => {
  await page.evaluate(() => {
    const clipboard = window.electron.clipboard
    const substitute = { async guessFilePath() { return '' } }
    Object.assign(clipboard, substitute)
    if (clipboard.guessFilePath !== substitute.guessFilePath) throw new Error('Cannot isolate clipboard file lookup')
  })
}

interface Tab {
  pathname: string
  markdown: string
  isSaved: boolean
  readOnly: boolean
  diskConflict?: boolean
  diskMissing?: boolean
}
interface Root {
  key: string
  status: string
  tree: { files: { name: string }[] }
}
interface State {
  editor: { currentFile: Tab; tabs: Tab[] }
  project: { roots: Root[] }
  layout: { showTabBar: boolean }
}

export const state = async(page: Page) => page.evaluate(() => {
  const app = document.getElementById('app') as unknown as {
    __vue_app__: { config: { globalProperties: { $pinia: { state: { value: State } } } } }
  }
  const { editor, project } = app.__vue_app__.config.globalProperties.$pinia.state.value
  const file = editor.currentFile
  return {
    text: file?.markdown,
    name: file?.pathname,
    readOnly: file?.readOnly,
    dirty: file && !file.isSaved,
    missing: file?.diskMissing,
    conflict: file?.diskConflict,
    tabs: editor.tabs.map(tab => tab.pathname),
    roots: project.roots.map(root => ({ key: root.key, status: root.status, files: root.tree.files.map(f => f.name) }))
  }
})

export const until = async(page: Page, name: string, check: (snapshot: Awaited<ReturnType<typeof state>>) => boolean) => {
  const deadline = Date.now() + 10000
  for (;;) {
    const current = await state(page)
    if (check(current)) {
      console.log('PASS', name)
      return current
    }
    if (Date.now() >= deadline) throw new Error(name + ' failed ' + JSON.stringify(current).slice(0, 750))
    await delay(70)
  }
}

export const settle = async(page: Page) => page.evaluate(async() => {
  await document.fonts.ready
  await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
})

export const showBenchmarkTabs = async(page: Page) => {
  await page.evaluate(() => {
    const app = document.getElementById('app') as unknown as {
      __vue_app__: { config: { globalProperties: { $pinia: { state: { value: State } } } } }
    }
    app.__vue_app__.config.globalProperties.$pinia.state.value.layout.showTabBar = true
  })
  await settle(page)
}

export const openBenchmarkFile = async(page: Page, pathname: string) =>
  page.evaluate(path => window.electron.ipcRenderer.send('mt::open-file', path, {}), pathname)

export const tableDocument = (): string => {
  const section = [
    '## Section', '', '| Name | Description |', '| --- | --- |',
    ...Array.from({ length: 20 }, (_, i) => '| Row ' + i + ' | ' + 'Long **formatted** cell with 中文 text. '.repeat(4) + ' |'), ''
  ].join('\n')
  return Array.from({ length: 55 }, () => section).join('\n')
}
