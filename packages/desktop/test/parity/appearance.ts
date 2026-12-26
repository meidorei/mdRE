// tsx test/parity/appearance.ts <outside repo> <packaged mdre.exe> <Electron baseline>
// Read the app-colour preference without relying on browser media emulation. Never change system colours.
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Page } from 'playwright'
import type { UserPreferencesPatch } from '../../src/shared/types/preferences'
import { isDarkThemeId } from '../../src/common/theme'
import { markWindowsProfile, startPortable } from './webview'

const read = (page: Page) => page.evaluate(() => window.electron.ipcRenderer.invoke('mt::preferences::get'))
const update = async(page: Page, patch: UserPreferencesPatch) => {
  // Match SET_SINGLE_PREFERENCE from the real theme picker. The recovery
  // settings invoke channel has a different full-snapshot notification.
  await page.evaluate(value => window.electron.ipcRenderer.send('mt::set-user-preference', value), patch)
  await page.waitForFunction(async value => {
    const prefs = await window.electron.ipcRenderer.invoke('mt::preferences::get')
    return Object.entries(value).every(([key, expected]) => Reflect.get(prefs, key) === expected)
  }, patch, { polling: 50, timeout: 5000 })
}

const run = async() => {
  const [root, tauri, electron] = process.argv.slice(2)
  assert([root, tauri, electron].every(p => p && isAbsolute(p)))
  const rel = relative(resolve('../..'), root)
  assert(rel.startsWith('..\\') || isAbsolute(rel))
  const dir = mkdtempSync(join(root, 'appearance-'))
  console.log(dir)
  const note = join(dir, 'note.md')
  writeFileSync(note, '# 主题\n\nA test paragraph.\n')
  const systemDark = execFileSync('pwsh.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    "Get-ItemPropertyValue -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize' " +
    '-Name AppsUseLightTheme -ErrorAction SilentlyContinue; exit 0'
  ], { windowsHide: true, encoding: 'utf8' }).trim() === '0'
  for (const edition of ['electron', 'tauri'] as const) {
    const profile = join(dir, edition)
    mkdirSync(profile)
    if (edition === 'tauri') markWindowsProfile(profile)
    const file = join(profile, 'preferences.json')
    writeFileSync(file, JSON.stringify({
      language: 'zh-CN', theme: 'light', titleBarStyle: 'native', autoSave: false,
      followSystemTheme: true, lightModeTheme: 'ayu-light', darkModeTheme: 'nord',
      customCss: '/* preserve */'
    }))
    const host = await startPortable(edition === 'electron' ? electron : tauri, edition, profile, [note])
    const { page } = host
    try {
      await page.locator('.mu-container h1').first().waitFor()
      const opened = page.context().waitForEvent('page')
      await page.evaluate(() => window.electron.ipcRenderer.send('mt::open-setting-window'))
      const settings = await opened
      try {
        await settings.locator('.pref-general h4').first().waitFor()
        const check = async(theme: string, follow: boolean) => {
          const saved = JSON.parse(readFileSync(file, 'utf8'))
          console.log(edition, { systemDark, theme: saved.theme, follow: saved.followSystemTheme })
          assert.equal(saved.theme, theme)
          assert.equal(saved.followSystemTheme, follow)
          assert.equal(saved.customCss, '/* preserve */')
          for (const view of [page, settings]) {
            const prefs = await read(view)
            assert.equal(prefs.theme, theme)
            assert.equal(prefs.followSystemTheme, follow)
            await view.waitForFunction(dark => document.body.classList.contains('dark') === dark,
              isDarkThemeId(theme), { polling: 60, timeout: 5000 }).catch(async error => {
              console.error(view === page ? 'editor' : 'settings', theme, await view.evaluate(() =>
                [document.body.className, getComputedStyle(document.documentElement).getPropertyValue('--editorBgColor')]))
              throw error
            })
          }
        }
        // Startup preserves a custom theme already in the right colour family.
        await check(systemDark ? 'nord' : 'light', true)
        const fixed = systemDark ? 'solarized-light' : 'dracula'
        await update(settings, { followSystemTheme: false, theme: fixed })
        await check(fixed, false)
        await update(settings, { lightModeTheme: 'graphite', darkModeTheme: 'one-dark' })
        await check(fixed, false)
        await update(settings, { followSystemTheme: true })
        await check(systemDark ? 'one-dark' : 'graphite', true)
        await update(settings, { lightModeTheme: 'solarized-light', darkModeTheme: 'dracula' })
        await check(systemDark ? 'dracula' : 'solarized-light', true)
        await update(settings, { followSystemTheme: false, theme: 'light' })
        await check('light', false)
      } finally {
        const closed = settings.waitForEvent('close')
        await settings.evaluate(() => window.electron.windowControl.close()).catch(() => {})
        await closed
      }
      if (edition === 'tauri') {
        // Exercise both levels through the visible Win32 accessible names.
        await page.bringToFront()
        const selected = systemDark ? 'dracula' : 'solarized-light'
        for (const enabled of [true, false]) {
          await delay(500)
          execFileSync('pwsh.exe', [
            '-NoProfile', '-NonInteractive', '-File', resolve('test/parity/menu.ps1'),
            String(host.child.pid), '主题|跟随系统外观', '-NativeBar'
          ], { windowsHide: true, timeout: 18000 })
          await page.waitForFunction(async value =>
            (await window.electron.ipcRenderer.invoke('mt::preferences::get')).followSystemTheme === value,
          enabled, { polling: 50, timeout: 6000 })
          assert.equal((await read(page)).theme, selected)
          await page.waitForFunction(dark => document.body.classList.contains('dark') === dark, systemDark)
          assert.equal(JSON.parse(readFileSync(file, 'utf8')).followSystemTheme, enabled)
        }
        console.log('PASS accessible native Theme menu in both directions')
      }
    } finally {
      await host.close()
    }
  }
  console.log('PASS startup, fixed, enabled and changing theme pairs in both windows')
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
