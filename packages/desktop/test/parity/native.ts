// Check the release payload, real Win32 menu ownership and window dimensions.
// tsx test/parity/native.ts <outside repo> <extracted mdre.exe>
import { strict as assert } from 'node:assert'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { Page } from 'playwright'
import { launchWindows, markWindowsProfile } from './webview'

const dimensions = (page: Page) => page.evaluate(() => [outerWidth, outerHeight, innerWidth, innerHeight])

// Exercise the packaged settings window without the command mocks used to
// test detection of external tools in the shared Electron controls.
const checkConversion = async(settings: Page) => {
  await settings.getByRole('button', { name: 'Images & export', exact: true }).click()
  const section = settings.locator('.pref-images .pref-general')
  const toggle = section.getByRole('switch', { name: 'Show document conversion', exact: true })
  await section.waitFor()
  await section.locator('.command-detection').waitFor({ state: 'detached', timeout: 5000 })
  const tool = await settings.evaluate(() => window.electron.ipcRenderer.invoke('mt::pandoc::command'))
  assert.deepEqual(tool, { command: null, native: true })
  assert.match(await section.innerText(), /The converter is built in\./)
  assert(await toggle.isChecked())
  for (const enabled of [false, true]) {
    await toggle.locator('..').click()
    await settings.waitForFunction(async expected => {
      const prefs = await window.electron.ipcRenderer.invoke('mt::preferences::get')
      return prefs.showPandocConvert === expected
    }, enabled, { polling: 50, timeout: 5000 })
    assert.equal(await toggle.isChecked(), enabled)
    assert.equal(await section.locator('.command-detection').count(), 0)
    assert.doesNotMatch(await section.innerText(), /pandoc|\.exe\b/i)
  }
  console.log('PASS built-in conversion preference toggles without an external command or path')
}

const run = async() => {
  const [output, exe] = process.argv.slice(2)
  assert(output && isAbsolute(output) && exe && isAbsolute(exe))
  assert(relative(resolve('../..'), output).startsWith('..') || isAbsolute(relative(resolve('../..'), output)))
  mkdirSync(output, { recursive: true })
  const dir = mkdtempSync(join(output, 'native-'))
  console.log(dir)
  const note = join(dir, 'note.md')
  const profile = join(dir, 'profile')
  mkdirSync(profile)
  writeFileSync(note, '# Menus\n\nNative menu test\n')
  markWindowsProfile(profile)
  writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
    titleBarStyle: 'native', language: 'en', autoSave: false
  }))
  const host = await launchWindows(exe, profile, [note], { ...process.env, NODE_ENV: 'development' })
  const { page, child } = host
  const menus = async(): Promise<string[]> => {
    const { stdout } = await promisify(execFile)('pwsh.exe', [
      '-NoProfile', '-NonInteractive', '-File', resolve('test/parity/geometry.ps1'), String(child.pid), '-MenuBars'
    ], { windowsHide: true, timeout: 15000 })
    const bars: string[] = JSON.parse(stdout)
    return bars.map(bar => bar.replaceAll('&', '')).sort()
  }
  try {
    await page.locator('.mu-paragraph-content').first().waitFor()
    const state = await page.evaluate(() => ({
      origin: location.origin, env: window.process.env.NODE_ENV, arch: window.process.arch,
      testing: '__mdreSpec' in window, folder: window.electron.paths.userData
    }))
    assert.equal(state.env, 'production')
    assert.equal(state.arch, 'x64')
    assert.equal(state.origin, 'http://tauri.localhost')
    assert.equal(state.testing, false)
    assert.equal(state.folder, profile)
    assert.equal(JSON.parse(readFileSync(join(profile, 'mdre-instance.json'), 'utf8')).pid, child.pid)
    console.log('PASS development env ignored, no test hooks, instance and profile isolated')

    // Leave enough time for a pending asynchronous menu rebuild on focus.
    await delay(450)
    const editor = await dimensions(page)
    const bar = await menus()
    console.log('Editor', editor, bar)
    assert.equal(bar.length, 1)
    assert.match(bar[0], /file/i)
    assert.match(bar[0], /paragraph/i)
    const settings = await host.settings()
    await settings.locator('.pref-general h4').first().waitFor()
    await delay(350)
    const bounds = await dimensions(settings)
    const both = await menus()
    console.log('Both', bounds, both)
    assert.deepEqual(both, bar, 'Windows settings must not have an application menu')
    assert(bounds[2] >= 950 && bounds[3] >= 650)
    assert.deepEqual(await dimensions(page), editor)
    await checkConversion(settings)
    await page.bringToFront()
    await delay(300)
    assert.deepEqual(await dimensions(settings), bounds)
    assert.deepEqual(await menus(), bar)
    const closed = settings.waitForEvent('close')
    await settings.evaluate(() => window.electron.windowControl.close()).catch(() => {})
    await closed
    await delay(350)
    assert.deepEqual(await dimensions(page), editor)
    assert.deepEqual(await menus(), bar)
    console.log('PASS only the editor has a menu before, during and after opening Windows preferences')
  } finally {
    await host.close()
  }
  assert.equal(child.exitCode, 0)
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
