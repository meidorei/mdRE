// Exercise both legacy and signed builds. Automatic updates stay off during
// the online check. This test neither downloads nor installs a release.
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { UpdateStatus } from '../../src/shared/types/ipc'
import { launchWindows, markWindowsProfile } from './webview'

async function run(): Promise<void> {
  const [output, exe, mode] = process.argv.slice(2)
  assert(mode === undefined || mode === '--signed')
  const signed = mode === '--signed'
  const outside = relative(resolve('../..'), output)
  assert(isAbsolute(output) && (outside.startsWith('..') || isAbsolute(outside)))
  assert(isAbsolute(exe))
  mkdirSync(output, { recursive: true })
  const dir = mkdtempSync(join(output, 'updates-'))
  const profile = join(dir, 'profile')
  const note = join(dir, 'note.md')
  console.log(dir)
  mkdirSync(profile)
  markWindowsProfile(profile)
  writeFileSync(note, '# Update check\n')
  writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
    language: 'zh-CN', theme: 'light', titleBarStyle: 'native', followSystemTheme: false, autoSave: false
  }))
  const state = join(profile, 'updates.json')
  writeFileSync(state, JSON.stringify({ seen: '0.0.0', pending: null, automatic: false }))
  const host = await launchWindows(exe, profile, [note])
  const { page } = host
  try {
    await page.locator('.editor-container').waitFor()
    await page.bringToFront()
    const read = () => page.evaluate(() => window.electron.ipcRenderer.invoke('mt::updates::status'))
    const waitFor = async(matches: (state: UpdateStatus) => boolean) => {
      const deadline = Date.now() + 30000
      for (;;) {
        const state = await read()
        if (matches(state)) return state
        assert(Date.now() < deadline, 'Update state timed out at ' + state.phase)
        await delay(100)
      }
    }
    const first = await read()
    assert.equal(first.packaged, true)
    assert.equal(first.signed, signed)
    assert.equal(first.automatic, false)
    const intro = page.getByRole('button', { name: '确定', exact: true })
    await intro.waitFor({ timeout: 8000 })
    await intro.click()
    await page.locator('.update-section').waitFor({ state: 'hidden' })
    assert.equal(await page.evaluate(() => window.electron.ipcRenderer.invoke('mt::updates::intro')), false)
    assert.notEqual(JSON.parse(readFileSync(state, 'utf8')).seen, '0.0.0')
    execFileSync('pwsh.exe', [
      '-NoProfile', '-NonInteractive', '-File', resolve('test/parity/menu.ps1'),
      String(host.child.pid), '帮助|检查更新', '-NativeBar'
    ], { windowsHide: true, timeout: 20000 })
    const panel = page.locator('.update-section')
    await panel.waitFor({ timeout: 7000 })
    const checked = await waitFor(s => !['idle', 'checking'].includes(s.phase))
    console.log('GitHub check', checked.phase)
    await page.locator('.about-dialog .el-dialog').screenshot({ path: join(dir, 'check.png') })
    if (!signed) {
      await panel.locator('.el-switch').click()
      await waitFor(s => s.automatic)
      await panel.locator('.el-switch').click()
      await waitFor(s => !s.automatic)
    }
    assert.equal(JSON.parse(readFileSync(state, 'utf8')).automatic, false)
    await panel.getByRole('button', { name: '新版亮点' }).click()
    await intro.waitFor()
    await page.locator('.about-dialog .el-dialog').screenshot({ path: join(dir, 'intro.png') })
    await intro.click()
    assert.equal(readFileSync(note, 'utf8'), '# Update check\n')
    if (signed) assert.equal(checked.phase, 'current', 'Expected a signed candidate at or above Latest')
    else assert(['current', 'manual'].includes(checked.phase), 'Could not confirm GitHub metadata')
    console.log('PASS Help, GitHub metadata, preferences, highlights and unchanged document')
  } finally {
    await host.close()
  }
  const reopened = await launchWindows(exe, profile, [note])
  try {
    await reopened.page.locator('.editor-container').waitFor()
    const status = await reopened.page.evaluate(() => window.electron.ipcRenderer.invoke('mt::updates::status'))
    assert.equal(status.automatic, false)
    assert.equal(await reopened.page.evaluate(() => window.electron.ipcRenderer.invoke('mt::updates::intro')), false)
    assert.equal(await reopened.page.locator('.update-section').isVisible(), false)
    console.log('PASS automatic checks remain disabled and highlights do not reopen')
  } finally {
    await reopened.close()
  }
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
