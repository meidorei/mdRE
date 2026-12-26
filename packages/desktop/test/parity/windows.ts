// Run from packages/desktop with tsx test/parity/windows.ts <outside repo> <mdre.exe>.
import { strict as assert } from 'node:assert'
import {
  closeSync, copyFileSync, existsSync, fstatSync, mkdirSync, mkdtempSync,
  openSync, readFileSync, renameSync, statSync, writeFileSync
} from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import type { Page } from 'playwright'
import { state, until } from './editor'
import { dropFiles, launchWindows, markWindowsProfile } from './webview'

// Project deletion normally asks the Windows shell for a confirmation and
// moves the item to the Recycle Bin. Test the keyboard routing and both
// responses in the final renderer without ever making that native call.
const verifySidebarKeys = async(page: Page, note: string): Promise<void> => {
  const original = readFileSync(note)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text().slice(0, 250))
  })
  type Sample = { calls: string[]; approve: boolean }
  type Probe = Window & { deletion: Sample }
  type App = { __vue_app__: { config: { globalProperties: {
    $pinia: { state: { value: { layout: { showSideBar: boolean } } } }
    $router: { push(path: string): Promise<unknown> }
  } } } }
  await page.evaluate(() => {
    const ipc = window.electron.ipcRenderer
    const invoke = ipc.invoke.bind(ipc)
    const deletion: Sample = { calls: [], approve: false }
    const { handler } = {
      handler(name: string, ...args: unknown[]) {
        if (name !== 'mt::fs-trash-item') return Reflect.apply(invoke, ipc, [name, ...args])
        deletion.calls.push(String(args[0]))
        return Promise.resolve(deletion.approve)
      }
    }
    Object.defineProperty(ipc, 'invoke', { value: handler })
    Object.defineProperty(window, 'deletion', { value: deletion })
    if (Reflect.get(window.electron.ipcRenderer, 'invoke') !== handler) throw new Error('Cannot isolate trash requests')
    const root = document.getElementById('app') as unknown as App
    root.__vue_app__.config.globalProperties.$pinia.state.value.layout.showSideBar = true
  })
  const file = page.locator('.side-bar-file[title$="second.md"]').first()
  const calls = () => page.evaluate(() => (window as unknown as Probe).deletion.calls)
  const request = async(approve: boolean, count: number) => {
    await file.click()
    await page.waitForFunction(() => !!document.activeElement?.closest('.tree-wrapper'))
    assert.equal(await file.getAttribute('title'), note)
    await page.evaluate(value => { (window as unknown as Probe).deletion.approve = value }, approve)
    await page.keyboard.press('Delete')
    await page.waitForFunction(n => (window as unknown as Probe).deletion.calls.length >= n, count)
    assert.deepEqual(await calls(), Array(count).fill(note))
  }
  await request(false, 1)
  await request(true, 2)
  await page.keyboard.press('Delete')
  assert.deepEqual(await calls(), [note, note])

  await page.evaluate(async() => {
    const root = document.getElementById('app') as unknown as App
    const router = root.__vue_app__.config.globalProperties.$router
    await router.push('/preference')
    await router.push('/editor')
  })
  await request(false, 3)
  await file.dblclick()
  const text = page.locator('.editor-component .mu-paragraph-content').filter({ hasText: '中文📝needle' }).first()
  await text.click()
  await page.keyboard.press('Home')
  await page.keyboard.press('Delete')
  await until(page, 'editor Delete edits text', s => s.name === note && s.dirty &&
    s.text.includes('文📝needle') && !s.text.includes('中文📝needle'))
  await page.keyboard.press('Control+z')
  await until(page, 'editor Delete can be undone', s => s.name === note && !s.dirty && s.text === original.toString('utf8'))
  assert.deepEqual(await calls(), [note, note, note])
  assert.deepEqual(readFileSync(note), original)
  assert.deepEqual(errors, [])
  console.log('PASS sidebar selection, cancelled and accepted prompts, remount and editor focus with isolated trash calls')
}

// An open r+ handle on Windows can share deletion with the app. It still
// represents another writer, so a save must leave both file and draft intact.
const verifyLockedSave = async(page: Page, note: string): Promise<void> => {
  const before = readFileSync(note, 'utf8')
  const text = page.locator('.editor-component .mu-paragraph-content').filter({ hasText: '中文📝needle' }).first()
  await text.click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' pending')
  const expected = before.replace('needle needle', 'needle needle pending')
  const edited = await until(page, 'edited second file after remount', s => s.name === note && s.dirty && s.text === expected)
  const writer = openSync(note, 'r+')
  try {
    const result = await page.evaluate(async() => {
      type Editor = { FILE_SAVE(options: { waitForResult: true }): Promise<{ status: string }> }
      const root = document.getElementById('app') as unknown as {
        __vue_app__: { config: { globalProperties: { $pinia: { _s: Map<string, Editor> } } } }
      }
      return root.__vue_app__.config.globalProperties.$pinia._s.get('editor')?.FILE_SAVE({ waitForResult: true })
    })
    assert.equal(result?.status, 'failed')
    assert.equal(fstatSync(writer, { bigint: true }).ino, statSync(note, { bigint: true }).ino)
    assert.equal(readFileSync(note, 'utf8'), before)
    const draft = await state(page)
    assert(draft.dirty)
    assert.equal(draft.text, edited.text)
    assert.equal(draft.name, note)
  } finally {
    closeSync(writer)
  }
  await page.keyboard.press('Control+s')
  await until(page, 'save again after release of the writer', s => s.name === note && !s.dirty && s.text === expected)
  assert.equal(readFileSync(note, 'utf8'), expected)
  console.log('PASS no replacement under an open writer, original bytes, dirty draft and retry')
}

const run = async() => {
  const [output, exe] = process.argv.slice(2)
  assert(output && isAbsolute(output) && exe && isAbsolute(exe))
  assert(relative(resolve('../..'), output).startsWith('..') || isAbsolute(relative(resolve('../..'), output)))
  mkdirSync(output, { recursive: true })
  const root = mkdtempSync(join(output, 'windows-'))
  console.log('Isolated run', root)
  const folder = join(root, '旅行 #1')
  const profile = join(root, 'profile')
  const file = join(folder, '日记.md')
  const note = join(folder, 'second.md')
  mkdirSync(profile)
  mkdirSync(folder)
  markWindowsProfile(profile)
  writeFileSync(join(profile, 'dataCenter.json'), JSON.stringify({ imageFolderPath: join(root, '材料 + 字节#') }))
  writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
    autoSave: false, openFilesInNewWindow: false, openFolderInNewWindow: false, startUpAction: 'restoreAll',
    trimTrailingNewline: 2, endOfLine: 'crlf'
  }))
  copyFileSync(resolve('static/logo-96px.png'), join(folder, '图 A.png'))
  writeFileSync(file, '\uFEFF# 旅途\r\n\r\n原稿\r\n\r\n![alt](图%20A.png)\r\n')
  writeFileSync(note, '# Second\n中文📝needle needle\n')
  const host = await launchWindows(exe, profile, [folder, file])
  const { page } = host
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', entry => {
    if (entry.type() === 'error') errors.push(entry.text().slice(0, 300))
  })
  try {
    page.setDefaultTimeout(10000)
    await page.locator('.mu-container h1').first().waitFor()
    await until(page, 'loaded file and indexed project', s =>
      s.name === file && s.roots[0]?.status === 'ready' && s.roots[0].files.length === 2)
    const search = async(mode: 'text' | 'files', pattern: string, stopAfterPaths?: number) =>
      page.evaluate(({ mode, pattern, dir, stopAfterPaths }) => {
        const id = 'test-' + mode
        const results: unknown[] = []
        return new Promise<unknown[]>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Search did not settle')), 5000)
          const off = [
            window.ripgrep.onMatch(event => {
              const e = event as { searchId: string; payload: unknown }
              if (e.searchId === id) results.push(e.payload)
            }),
            ...[false, true].map(cancelled => {
              const done = cancelled ? window.ripgrep.onCancelled : window.ripgrep.onDone
              return done(event => {
                if ((event as { searchId: string }).searchId !== id) return
                clearTimeout(timer)
                off.forEach(fn => fn())
                if (cancelled !== (stopAfterPaths !== undefined && results.length >= stopAfterPaths)) {
                  reject(new Error('Unexpected search completion'))
                } else {
                  resolve(results)
                }
              })
            }),
            window.ripgrep.onError(event => reject(new Error(JSON.stringify(event))))
          ]
          void window.ripgrep.start({
            searchId: id, directories: [dir], mode, pattern, options: { inclusions: ['*.md'], stopAfterPaths }
          }).catch(reject)
        })
      }, { mode, pattern, dir: folder, stopAfterPaths })
    assert.deepEqual((await search('files', '')).sort(), [note, file].sort())
    assert.deepEqual(await search('text', 'needle'), [{
      filePath: note, matches: [4, 11].map(start => ({
        matchText: 'needle', lineText: '中文📝needle needle', leadingContextLines: [], trailingContextLines: [],
        range: [[1, start], [1, start + 6]]
      }))
    }])
    console.log('PASS file search and UTF-16 text spans')
    const limited = await search('files', '', 1)
    assert.equal(limited.length, 1)
    assert(limited[0] === note || limited[0] === file)
    assert.deepEqual((await search('files', '', 3)).sort(), [note, file].sort())
    assert.deepEqual(await search('text', 'needle', 1), await search('text', 'needle'))
    console.log('PASS optional file and text path limits, followed by unrestricted searches')
    const image = page.locator('.mu-container img[alt="alt"]').first()
    await image.waitFor({ state: 'attached' })
    const loaded = await image.evaluate(async item => {
      const img = item as HTMLImageElement
      await img.decode()
      const original = await window.electron.clipboard.readImageSource(img.src)
      return { width: img.naturalWidth, size: original.ok ? original.data.length : 0 }
    })
    assert(loaded.width > 0)
    assert.equal(loaded.size, readFileSync(resolve('static/logo-96px.png')).length)
    console.log('PASS image display and clipboard source bytes without touching clipboard')
    const fontList = await page.evaluate(() => window.fonts.list())
    assert(fontList.length > 0)
    assert(fontList.some(name => name.startsWith('"') && name.includes(' ')))
    console.log('PASS localized system fonts')
    await page.evaluate(() => {
      const zone = document.createElement('div')
      zone.id = 'mdre-test-drop'
      zone.style.cssText = 'position:fixed;inset:0;z-index:99999'
      for (const event of ['dragenter', 'dragover']) {
        zone.addEventListener(event, e => e.preventDefault())
      }
      zone.ondrop = event => {
        event.preventDefault()
        event.stopPropagation()
        const file = event.dataTransfer?.files.item(0)
        zone.dataset.path = file ? window.electron.webUtils.getPathForFile(file) : 'no file'
      }
      document.body.appendChild(zone)
    })
    await dropFiles(page, 250, 150, [note])
    await page.waitForFunction(() => document.getElementById('mdre-test-drop')?.hasAttribute('data-path'))
    assert.equal(await page.locator('#mdre-test-drop').getAttribute('data-path'), note)
    await page.evaluate(() => document.getElementById('mdre-test-drop')?.remove())
    console.log('PASS WebView2 file drop resolves original Windows path')
    const attachment = join(root, '材料 + 字节#', 'binary.dat')
    const copied = await page.evaluate(async path => {
      const bytes = Uint8Array.from({ length: 131072 }, (_, i) => i % 256)
      await window.fileUtils.outputFile(path, bytes)
      const loaded = await window.fileUtils.readFile(path)
      const stat = await window.fileUtils.stat(path)
      return typeof loaded !== 'string' && loaded.length === bytes.length && stat.size === bytes.length &&
        loaded.every((n, index) => n === bytes[index])
    }, attachment)
    assert(copied)
    assert.equal(readFileSync(attachment).length, 131072)
    console.log('PASS binary write/read/stat')
    const excluded = join(root, 'outside.md')
    writeFileSync(excluded, 'private fixture')
    const denied = await page.evaluate(async({ excluded, folder }) => {
      const other = folder + '\\..\\not granted.png'
      const results = await Promise.allSettled([
        window.fileUtils.readFile(excluded),
        window.fileUtils.outputFile(other, Uint8Array.of(42)),
        window.electron.ipcRenderer.invoke('mt::fs::output-file', excluded, 'changed'),
        window.ripgrep.start({ searchId: 'outside', directories: [window.path.dirname(excluded)], mode: 'files', pattern: '', options: {} })
      ])
      return results.map(result => result.status)
    }, { excluded, folder })
    assert.deepEqual(denied, ['rejected', 'rejected', 'rejected', 'rejected'])
    assert(!existsSync(join(root, 'not granted.png')))
    assert.equal(readFileSync(excluded, 'utf8'), 'private fixture')
    console.log('PASS unauthorized reads, writes and searches are refused')
    const path = join(folder, 'added.md')
    writeFileSync(path, '# Added\n')
    await until(page, 'detect creation', s => s.roots[0].files.includes('added.md'))
    renameSync(path, join(folder, 'new.md'))
    await until(page, 'detect rename', s => s.roots[0].files.includes('new.md') && !s.roots[0].files.includes('added.md'))
    await host.action('source')
    const cm = page.locator('.CodeMirror').first()
    await cm.waitFor()
    // CodeMirror renders the entire document here. Its cached scroll height
    // must follow the final font metrics even if the pane width never changed.
    const drift = await cm.evaluate(async wrapper => {
      await document.fonts.ready
      await new Promise(resolve => requestAnimationFrame(resolve))
      const lines = wrapper.querySelector<HTMLElement>('.CodeMirror-lines')
      const sizer = wrapper.querySelector<HTMLElement>('.CodeMirror-sizer')
      if (!lines || !sizer) throw new Error('Missing source view')
      return Math.abs(parseFloat(sizer.style.minHeight) - lines.offsetHeight)
    })
    assert(drift <= 1, 'stale source line measurement after loading fonts: ' + drift)
    await cm.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('new text')
    await page.keyboard.press('Control+z')
    await page.waitForFunction(() => !document.querySelector('.CodeMirror-code')?.textContent?.includes('new text'))
    await page.keyboard.press('Control+y')
    await page.waitForFunction(() => document.querySelector('.CodeMirror-code')?.textContent?.includes('new text'))
    await page.keyboard.press('Control+s')
    await until(page, 'flush and save on keyboard shortcut', s => s.text.includes('new text') &&
      !s.dirty && readFileSync(file, 'utf8').includes('new text'))
    const bytes = readFileSync(file, 'utf8')
    assert(bytes.startsWith('\uFEFF# 旅途\r\n\r\n原稿'))
    assert(!/(?<!\r)\n/.test(bytes))
    assert(bytes.includes('![alt](图%20A.png)'))
    assert(!bytes.includes('mdre.localhost'))
    await host.action('source')
    await page.locator('.mu-container h1').first().waitFor()
    writeFileSync(file, '\uFEFF# 外部修改\r\n\r\n自动重载\r\n')
    await until(page, 'reload saved document after external change', s => s.text.includes('自动重载') && !s.dirty)
    await page.keyboard.press('Control+t')
    await until(page, 'new tab', s => s.tabs.length === 2 && !s.name)
    await page.keyboard.press('Control+w')
    await until(page, 'close empty tab', s => s.name === file && s.tabs.length === 1)
    await page.evaluate(path => window.electron.ipcRenderer.send('mt::open-file', path, {
      preview: true, requestId: 1
    }), note)
    await until(page, 'preview sidebar file', s => s.name === note && s.tabs.length === 2)
    const next = join(folder, 'new.md')
    await page.evaluate(path => window.electron.ipcRenderer.send('mt::open-file', path, {
      preview: true, requestId: 2
    }), next)
    await until(page, 'retire only clean preview', s => s.name === next && !s.tabs.includes(note) && s.tabs.length === 2)
    await page.evaluate(({ current, older }) => {
      window.electron.ipcRenderer.send('mt::open-file', older, { preview: true, requestId: 3 })
      window.electron.ipcRenderer.send('mt::open-file', current, { preview: true, requestId: 4 })
    }, { current: note, older: next })
    await until(page, 'latest preview wins', s => s.name === note && s.tabs.length === 2)
    await page.keyboard.press('Control+w')
    await until(page, 'return to original file', s => s.name === file && s.tabs.length === 1)
    await page.evaluate(() => window.electron.ipcRenderer.send('mt::open-help-document', 'user-guide'))
    await until(page, 'open bundled offline help', s => s.name.endsWith('README.md') && s.tabs.length === 2)
    await page.keyboard.press('Control+w')
    await until(page, 'close read-only help', s => s.name === file && s.tabs.length === 1)
    const moved = join(folder, '别名.md')
    await page.evaluate(({ from, to }) => window.fileUtils.move(from, to), { from: file, to: moved })
    await until(page, 'move an open document without losing the tab', s =>
      s.name === moved && !s.dirty && !s.missing && s.text.includes('自动重载'))
    const conflict = await page.evaluate(({ from, to }) =>
      window.fileUtils.move(from, to).then(() => false, () => true), { from: moved, to: note })
    assert(conflict)
    assert(readFileSync(note, 'utf8').includes('# Second'))
    await page.evaluate(({ from, to }) => window.fileUtils.move(from, to), { from: moved, to: file })
    await until(page, 'restore document path and sidebar after move', s => s.name === file &&
      s.roots[0]?.files.includes('日记.md') && !s.roots[0].files.includes('别名.md') && !s.missing)
    const rootInfo = await state(page)
    assert.equal(await page.evaluate(key =>
      window.electron.ipcRenderer.invoke('mt::project-retry-root', key), rootInfo.roots[0].key), true)
    await until(page, 'retry watch and reindex', s => s.roots[0]?.status === 'ready' && s.roots[0].files.length === 3)
    const settings = await host.settings()
    await settings.locator('.pref-general h4').first().waitFor()
    const protectedFiles = await settings.evaluate(async path => {
      const results = await Promise.allSettled([
        window.fileUtils.readFile(path),
        window.electron.ipcRenderer.invoke('mt::fs::read-file', path, 'utf8'),
        window.electron.ipcRenderer.invoke('mt::state::get-window-initialization'),
        window.electron.ipcRenderer.invoke('mt::menu::set-bar', [])
      ])
      return results.map(result => result.status)
    }, file)
    assert.deepEqual(protectedFiles, ['rejected', 'rejected', 'rejected', 'rejected'])
    console.log('PASS settings cannot access editor files, session or menu bar')
    const closed = settings.waitForEvent('close')
    await settings.evaluate(() => window.electron.windowControl.close()).catch(() => {})
    await closed
    assert.deepEqual(errors, [])
  } finally {
    await host.close()
  }
  assert.equal(host.child.exitCode, 0, 'graceful close')
  // Use Muya's canonical block spacing for the clean-undo assertion. Without
  // the blank line, the original editor also normalizes it on the first edit.
  writeFileSync(note, '# Second\n\n中文📝needle needle\n')
  const reopened = await launchWindows(exe, profile, [])
  try {
    await reopened.page.locator('.mu-container h1').first().waitFor()
    await until(reopened.page, 'restore session, folder and document', s =>
      s.name === file && s.text.includes('自动重载') && s.roots[0]?.status === 'ready')
    await verifySidebarKeys(reopened.page, note)
    await verifyLockedSave(reopened.page, note)
  } finally {
    await reopened.close()
  }
  assert.equal(reopened.child.exitCode, 0)
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
