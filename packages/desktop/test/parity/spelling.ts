import { strict as assert } from 'node:assert'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { launchWindows, markWindowsProfile } from './webview'

const run = async() => {
  const [output, exe] = process.argv.slice(2)
  const inside = relative(resolve('../..'), output)
  assert(isAbsolute(output) && isAbsolute(exe) && (inside.startsWith('..') || isAbsolute(inside)))
  mkdirSync(output, { recursive: true })
  const root = mkdtempSync(join(output, 'spelling-'))
  const profile = join(root, 'profile')
  const note = join(root, '中文测试.md')
  const body = '中文📝 Hello mispeling and water.\n'
  mkdirSync(profile)
  writeFileSync(note, body)
  markWindowsProfile(profile)
  writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
    spellcheckerEnabled: true, spellcheckerLanguage: 'en-US', language: 'zh-CN', autoSave: false
  }))
  const host = await launchWindows(exe, profile, [note])
  const { page, child } = host
  const highlight = async(word: string) => page.waitForFunction(expected => {
    const marks = CSS.highlights.get('mdre-spelling')
    return !!marks && Array.from(marks).map(range => range.toString()).join() === expected
  }, word)
  const choose = async(item: string) => {
    const point = await page.evaluate(() => {
      const mark = CSS.highlights.get('mdre-spelling')?.values().next().value as Range | undefined
      if (!mark) throw new Error('Missing marked word')
      const rect = mark.getBoundingClientRect()
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    })
    await page.mouse.click(point.x, point.y, { button: 'right' })
    await promisify(execFile)('pwsh.exe', [
      '-NoProfile', '-NonInteractive', '-File', resolve('test/parity/menu.ps1'),
      String(child.pid), '拼写…|' + item
    ], { timeout: 20000, windowsHide: true })
  }
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', m => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 240))
  })
  try {
    page.setDefaultTimeout(9000)
    await page.locator('.mu-paragraph-content').first().waitFor()
    const choices = await page.evaluate(() =>
      window.electron.ipcRenderer.invoke('mt::spellchecker-get-available-dictionaries'))
    const expected = Object.keys(JSON.parse(readFileSync('src-tauri/dictionaries.json', 'utf8')))
    assert.equal(choices.length, 57)
    assert.deepEqual(choices, expected)
    await highlight('mispeling')
    assert.deepEqual(await page.evaluate(() =>
      window.electron.ipcRenderer.invoke('mt::spellchecker-check', '中文📝 mispeling')), [[5, 9]])
    console.log('PASS original language choices and UTF16 error position')
    await choose('misspelling')
    await page.getByText('Hello misspelling', { exact: false }).first().waitFor()
    await highlight('')
    await page.keyboard.press('Control+z')
    await highlight('mispeling')
    console.log('PASS real spelling menu replacement and undo')
    await choose('添加到词典')
    await highlight('')
    const custom = await page.evaluate(() => window.electron.ipcRenderer.invoke('mt::spellchecker-get-custom-dictionary-words'))
    assert.deepEqual(custom, ['mispeling'])
    await page.evaluate(() => window.electron.ipcRenderer.invoke('mt::spellchecker-remove-word', 'mispeling'))
    await highlight('mispeling')
    console.log('PASS custom dictionary addition and removal')
    await page.evaluate(() => window.electron.ipcRenderer.invoke('mt::preferences::update', { spellcheckerNoUnderline: true }))
    await page.locator('.mu-editor.mu-hide-spelling-marks').waitFor()
    await highlight('mispeling')
    await page.evaluate(() => window.electron.ipcRenderer.invoke('mt::spellchecker-switch-language', 'fr-FR'))
    assert.deepEqual(await page.evaluate(() =>
      window.electron.ipcRenderer.invoke('mt::spellchecker-check', 'eau école')), [])
    await page.evaluate(() => window.electron.ipcRenderer.invoke('mt::preferences::update', { spellcheckerEnabled: false }))
    await page.waitForFunction(() => !CSS.highlights.has('mdre-spelling'))
    assert.equal(await page.evaluate(() => window.electron.ipcRenderer.invoke('mt::spellchecker-suggest', 'mispeling')), null)
    console.log('PASS hidden marks, French dictionary and disable')
    assert.deepEqual(errors, [])
    assert.equal(readFileSync(note, 'utf8'), body)
  } finally {
    await host.close()
  }
  assert.equal(host.child.exitCode, 0)
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
