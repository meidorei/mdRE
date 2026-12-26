// Generate real, disposable Chromium storage and an interrupted Electron session.
// Never point either host at a normal mdRE profile in tests.
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { launchElectron, expectNoRendererErrors } from '../e2e/helpers'
import { launchWindows, launchWindowsDefault } from './webview'

const fingerprint = (root: string): Record<string, string> => {
  const files: Record<string, string> = {}
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const file = join(entry.parentPath, entry.name)
    files[relative(root, file)] = createHash('sha256').update(readFileSync(file)).digest('hex')
  }
  return files
}

const read = (root: string, file: string) => JSON.parse(readFileSync(join(root, file), 'utf8'))
const waitUntil = async(check: () => boolean) => {
  const deadline = Date.now() + 15000
  while (!check()) {
    if (Date.now() >= deadline) throw new Error('Recovery data not committed')
    await delay(100)
  }
}

const testProfileDiscovery = async(base: string, exe: string) => {
  const dir = join(base, '路径 discovery')
  const program = join(dir, 'program')
  const roaming = join(dir, 'Roaming')
  mkdirSync(program, { recursive: true })
  mkdirSync(join(dir, 'Local'))
  writeFileSync(join(dir, '.mdre-test'), '')
  // Copy only verified package entries, never adjacent user data.
  const manifest = 'resources/mdre-package.json'
  const { files } = read(dirname(exe), manifest)
  for (const name of [...Object.keys(files), manifest]) {
    assert(!/(?:\.\.|:|^\/|\\|user-data)/i.test(name))
    const target = join(program, name)
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(join(dirname(exe), name), target)
  }
  for (const portable of [false, true]) {
    const old = portable ? join(program, 'mdre-user-data') : join(roaming, 'mdre')
    const next = portable ? join(program, 'mdre-tauri-user-data') : join(roaming, 'mdre-tauri')
    const fontSize = portable ? 19 : 22
    mkdirSync(old, { recursive: true })
    writeFileSync(join(old, 'preferences.json'), JSON.stringify({ fontSize, autoSave: false }))
    const before = fingerprint(old)
    assert(!existsSync(next))
    for (let i = 0; i < 2; i++) {
      const win = await launchWindowsDefault(dir, portable)
      try {
        await win.page.locator('.mu-container').first().waitFor()
        assert.equal(new URL(win.page.url()).searchParams.get('udp'), next)
        assert.equal(read(next, 'mdre-windows.json').migrated, true)
        const prefs = await win.page.evaluate(() => window.electron.ipcRenderer.invoke('mt::preferences::get'))
        assert.equal(prefs.fontSize, i ? fontSize + 1 : fontSize)
        if (!i) {
          await win.page.evaluate(value =>
            window.electron.ipcRenderer.invoke('mt::preferences::update', { fontSize: value }), fontSize + 1)
          await waitUntil(() => read(next, 'preferences.json').fontSize === fontSize + 1)
        }
      } finally {
        await win.close()
      }
      assert.equal(win.child.exitCode, 0)
      assert.deepEqual(fingerprint(old), before)
    }
    assert.equal(read(join(roaming, 'mdre-tauri'), 'preferences.json').fontSize, 23)
    console.log('PASS automatic profile discovery and independent changes', portable ? 'portable' : 'roaming')
  }
}

const main = async() => {
  const [output, exe] = process.argv.slice(2)
  assert(output && isAbsolute(output) && exe && isAbsolute(exe))
  assert(relative(resolve('../..'), output).startsWith('..') || isAbsolute(relative(resolve('../..'), output)))
  mkdirSync(output, { recursive: true })
  const base = mkdtempSync(join(output, 'migration-'))
  const legacy = join(base, 'electron')
  const next = legacy + '-tauri'
  const state = 'state/application-state.json'
  const draft = '自动恢复的草稿 📝 unsaved text'
  const settings = JSON.stringify({ custom: '标题与页脚', version: 1 })
  console.log('Isolated run', base)
  if (existsSync(join(dirname(exe), 'resources/mdre-package.json'))) await testProfileDiscovery(base, exe)
  const { app, page } = await launchElectron([], {
    userDataDir: legacy, suppressErrorDialog: true,
    preferences: { language: 'en', fontSize: 21, startUpAction: 'restoreAll', autoSave: false },
    userDataFiles: { 'keybindings.json': JSON.stringify({ 'file.new-tab': 'Ctrl+Alt+T' }) }
  })
  try {
    await page.evaluate(data => {
      localStorage.setItem('document-statistics-metric', 'character')
      localStorage.setItem('export-settings', data)
      localStorage.setItem('unrelated', 'should stay in Electron')
    }, settings)
    await page.getByRole('textbox', { name: 'Document', exact: true }).fill(draft)
    await waitUntil(() => existsSync(join(legacy, state)) &&
      read(legacy, state).session.windows[0]?.documents[0]?.content.kind === 'recovery')
    await expectNoRendererErrors(app)
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {})
    await app.close()
  }
  const oldWindow = read(legacy, state).session.windows[0]
  const { id } = oldWindow.documents[0]
  const record = join('recovery', oldWindow.id, id + '.json')
  assert(read(legacy, record).markdown.includes(draft))
  const themePath = 'themes/export/example.css'
  const css = 'article { line-height: 1.6 }'
  mkdirSync(join(legacy, 'themes/export'), { recursive: true })
  writeFileSync(join(legacy, themePath), css)
  mkdirSync(join(legacy, 'images'), { recursive: true })
  writeFileSync(join(legacy, 'images', 'test.png'), Buffer.from([0, 4, 255]))
  const before = fingerprint(legacy)
  assert(!existsSync(next))
  for (let attempt = 0; attempt < 2; attempt++) {
    const win = await launchWindows(exe, legacy, [])
    try {
      const { page } = win
      await page.getByRole('textbox', { name: 'Document', exact: true }).waitFor({ timeout: 15000 })
      assert((await page.locator('.mu-container').first().innerText()).includes(draft))
      assert.equal(read(next, 'mdre-windows.json').migrated, true)
      assert.equal(read(next, state).session.windows[0].id, oldWindow.id)
      assert.equal(read(next, record).documentId, id)
      assert.equal(read(next, 'dataCenter.json').imageFolderPath, join(next, 'images'))
      assert.equal(readFileSync(join(next, themePath), 'utf8'), css)
      assert.deepEqual(readFileSync(join(next, 'images', 'test.png')), Buffer.from([0, 4, 255]))
      const result = await page.evaluate(async() => ({
        preference: (await window.electron.ipcRenderer.invoke('mt::preferences::get')).fontSize,
        binding: (await window.electron.ipcRenderer.invoke('mt::keybinding-get-pref-keybindings'))
          .userKeybindings.get('file.new-tab'),
        stats: localStorage.getItem('document-statistics-metric'),
        settings: localStorage.getItem('export-settings'),
        other: localStorage.getItem('unrelated')
      }))
      assert.deepEqual(result, {
        preference: attempt === 0 ? 21 : 18, binding: 'Ctrl+Alt+T', stats: 'character', settings, other: null
      })
      if (attempt === 0) {
        await page.evaluate(() => window.electron.ipcRenderer.invoke('mt::preferences::update', { fontSize: 18 }))
        await waitUntil(() => read(next, 'preferences.json').fontSize === 18)
      }
    } finally {
      // Simulate a crash while the untitled buffer is still dirty.
      if (win.child.exitCode === null) win.child.kill()
      await win.termination
      await win.browser.close()
    }
    assert.deepEqual(fingerprint(legacy), before)
    console.log(attempt ? 'PASS repeated launch and independent changes' : 'PASS full migration and original byte integrity')
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
