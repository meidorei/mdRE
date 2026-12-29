import { strict as assert } from 'node:assert'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { state, until } from './editor'
import { launchWindows, markWindowsProfile } from './webview'

const run = async() => {
  const [output, exe] = process.argv.slice(2)
  assert(isAbsolute(output) && isAbsolute(exe))
  const local = relative(resolve('../..'), output)
  assert(isAbsolute(local) || local.startsWith('..'))
  mkdirSync(output, { recursive: true })
  const root = mkdtempSync(join(output, 'instances-'))
  const profile = join(root, '用户资料')
  const project = join(root, 'Project 1')
  const other = join(root, 'Project 2')
  for (const path of [profile, project, other]) mkdirSync(path)
  markWindowsProfile(profile)
  writeFileSync(join(profile, 'preferences.json'), JSON.stringify({ autoSave: false, openFilesInNewWindow: false }))
  const a = join(project, '第一个.md')
  const b = join(project, 'second #1.md')
  const c = join(other, 'third.md')
  const d = join(project, 'new.md')
  const e = join(other, 'more.txt')
  for (const path of [a, b, c, e]) writeFileSync(path, '# Local\n\nDraft\n')
  const launch = async(...files: string[]) => {
    await promisify(execFile)(exe, ['--user-data-dir', profile, ...files], {
      cwd: root, timeout: 20000, windowsHide: true, env: { ...process.env, MDRE_TEST_DISABLE_SHELL_HISTORY: '1' }
    })
  }
  const host = await launchWindows(exe, profile, [project, a])
  const { page, browser } = host
  const editors = () => browser.contexts().flatMap(c => c.pages())
    .filter(p => new URL(p.url()).searchParams.get('type') === 'editor')
  const windows = async(count: number) => {
    for (let i = 0; i < 180; i++) {
      if (editors().length === count) return editors()
      await delay(65)
    }
    throw new Error('Expected ' + count + ' editors, found ' + editors().length)
  }
  try {
    await page.locator('.mu-paragraph-content').last().click()
    await page.keyboard.press('End')
    await page.keyboard.type(' pending')
    await launch('--read-only', relative(root, b))
    await until(page, 'relative read-only file forwarded into active window', s =>
      s.name === b && s.readOnly && s.tabs.length === 2)
    await launch(a, a)
    await until(page, 'activate existing tab and retain pending edit', s =>
      s.name === a && s.tabs.length === 2 && s.dirty && s.text.includes('pending'))
    assert(!readFileSync(a, 'utf8').includes('pending'))
    await page.keyboard.press('Control+s')
    await until(page, 'forwarding left the draft saveable', s => !s.dirty)
    assert(readFileSync(a, 'utf8').includes('pending'))

    // A second launch during renderer reload must wait for the new context.
    // The previous tab switch commits the draft through the native checkpoint.
    await page.locator('.mu-paragraph-content').last().click()
    await page.keyboard.press('End')
    await page.keyboard.insertText(' 重载')
    const draft = await until(page, 'edit before reload', s => s.dirty && s.text.endsWith(' 重载\n'))
    await launch(b)
    await until(page, 'checkpoint before reload', s => s.name === b && s.readOnly)
    await page.reload({ waitUntil: 'commit' })
    await page.waitForFunction(() => performance.getEntriesByType('resource').some(r => r.name.endsWith('/desktop_invoke')))
    await launch(a)
    await page.locator('.mu-editor .mu-content').first().waitFor()
    await until(page, 'forwarding after reload preserves the original draft', s =>
      s.name === a && s.tabs.length === 2 && s.dirty && s.text === draft.text)
    assert(!readFileSync(a, 'utf8').includes('重载'))
    await page.locator('.mu-paragraph-content').last().click()
    await page.keyboard.press('Control+s')
    await until(page, 'new context can save the recovered draft', s => s.name === a && !s.dirty)
    assert.equal(readFileSync(a, 'utf8'), draft.text)
    assert.equal(readFileSync(b, 'utf8'), '# Local\n\nDraft\n')

    await launch('--new-window', other, project, c, e)
    const second = (await windows(2)).find(p => p !== page)
    assert(second)
    await second.locator('.mu-container h1').first().waitFor()
    await until(second, 'new window uses first folder and all files', s =>
      s.roots.length === 1 && s.roots[0].key === other && s.tabs.includes(c) && s.tabs.includes(e))
    await launch(d)
    await until(page, 'project routing and a missing Markdown file', s => s.name === d && s.tabs.length === 3)
    await launch(other)
    await launch()
    await delay(200)
    assert.equal(editors().length, 2)
    assert.deepEqual((await state(second)).tabs, [c, e])
    console.log('PASS folder activation and empty second launch')
    await second.evaluate(() => window.electron.windowControl.close())
    await windows(1)
    await page.evaluate(() => window.electron.ipcRenderer.invoke('mt::preferences::update', { openFilesInNewWindow: true }))
    await Promise.all([launch(c), launch(e)])
    const separate = (await windows(3)).filter(p => p !== page)
    for (const next of separate) await next.locator('.mu-container h1').first().waitFor()
    assert.deepEqual((await Promise.all(separate.map(state))).map(s => s.name).sort(), [c, e].sort())
    console.log('PASS concurrent second launches using separate editors')
    for (const next of separate) await next.evaluate(() => window.electron.windowControl.close())
    await windows(1)
  } finally {
    await host.close()
  }
  assert.equal(host.child.exitCode, 0)

  // Race a second launch against the first import, before mdre.lock exists.
  const old = join(root, 'first launch')
  mkdirSync(join(old, 'images'), { recursive: true })
  const prefs = JSON.stringify({ autoSave: false, openFilesInNewWindow: false })
  writeFileSync(join(old, 'preferences.json'), prefs)
  for (let i = 0; i < 100; i++) {
    writeFileSync(join(old, 'images', i + '.png'), Buffer.alloc(32768, i))
  }
  const opening = launchWindows(exe, old, [a])
  const deadline = Date.now() + 8000
  while (Date.now() < deadline && !readdirSync(root).some(name => name.startsWith('.mdre-migration-'))) {
    await delay(5)
  }
  const duringImport = readdirSync(root).some(name => name.startsWith('.mdre-migration-'))
  const second = promisify(execFile)(exe, ['--user-data-dir', old, b, d, '--read-only'], {
    cwd: root, timeout: 20000, windowsHide: true, env: { ...process.env, MDRE_TEST_DISABLE_SHELL_HISTORY: '1' }
  }).then(() => null, (error: Error) => error)
  const first = await opening
  try {
    assert(duringImport, 'Did not observe the first migration in progress')
    assert.equal(await second, null)
    await first.page.locator('.mu-container h1').first().waitFor()
    await until(first.page, 'one migration, both launch requests, read-only after path', s =>
      s.name === b && s.readOnly && s.tabs.length === 2 && s.tabs.includes(a))
    assert.equal(readFileSync(join(old, 'preferences.json'), 'utf8'), prefs)
    assert.deepEqual(readdirSync(old).sort(), ['images', 'preferences.json'])
    assert.equal(readdirSync(join(old + '-tauri', 'images')).length, 100)
    assert(!readdirSync(root).some(name => name.startsWith('.mdre-migration-')))
    console.log('PASS concurrent first launch and isolated profile')
  } finally {
    await first.close()
  }
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
