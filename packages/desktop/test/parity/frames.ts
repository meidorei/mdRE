// Compare the two desktop shells on the same Windows display, including the
// editor's client layout. Only the disposable application windows are targeted.
// tsx test/parity/frames.ts <outside repo> <packaged mdre.exe> <Electron baseline>
import { strict as assert } from 'node:assert'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { Page } from 'playwright'
import { nativeBounds } from './geometry'
import { markWindowsProfile, startPortable } from './webview'

const layout = async(page: Page) => page.evaluate(async() => {
  await document.fonts.ready
  await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  const [title, heading, editor] = ['.title-bar', '.mu-container h1', '.mu-container'].map(selector => {
    const element = document.querySelector(selector)
    if (!element) return null
    const { x, y, width, height } = element.getBoundingClientRect()
    return [x, y, width, height]
  })
  return {
    viewport: [innerWidth, innerHeight],
    scale: devicePixelRatio,
    title, heading, editor,
    maximized: await window.electron.windowControl.isMaximized(),
    fullscreen: await window.electron.windowControl.isFullScreen()
  }
})

const measure = async(
  dir: string, exe: string, edition: 'tauri' | 'electron', titleBarStyle: 'custom' | 'native', note: string
) => {
  const profile = join(dir, edition + '-' + titleBarStyle)
  mkdirSync(profile)
  if (edition === 'tauri') markWindowsProfile(profile)
  writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
    titleBarStyle, autoSave: false, language: 'zh-CN', theme: 'light', followSystemTheme: false
  }))
  const host = await startPortable(exe, edition, profile, [note])
  const { page, child } = host
  try {
    const pid = child.pid
    assert(pid)
    await page.locator('.mu-container h1').first().waitFor()
    const frames: Record<string, Awaited<ReturnType<typeof layout>>> = {}
    const record = async(state: string) => {
      await delay(550)
      const position = frames[state] = await layout(page)
      assert(position.heading && position.editor)
      assert.equal(position.fullscreen, state.startsWith('full'))
      assert.equal(position.maximized, state === 'maximized')
      console.log(titleBarStyle, edition, state, position.viewport, position.heading)
      assert.equal(await page.locator('.mu-container h1').first().textContent(), '# Hello')
    }
    await record('initial')
    const { bounds: initialBounds, pixels: initialPixels } = await nativeBounds(pid)
    console.log(titleBarStyle, edition, 'initial outer bounds', initialBounds)
    await nativeBounds(pid, { x: 32, y: 32, width: 970, height: 628 })
    await record('resized')
    await page.evaluate(() => window.electron.windowControl.maximize())
    await record('maximized')
    await page.evaluate(() => window.electron.windowControl.unmaximize())
    await record('restored')
    const control = (...args: string[]) => promisify(execFile)('pwsh.exe', [
      '-NoProfile', '-NonInteractive', '-File', resolve('test/parity/geometry.ps1'), String(pid), ...args
    ], { windowsHide: true, timeout: 15000 })
    const handle = (await control('-EditorHandle')).stdout.trim()
    assert.match(handle, /^\d+$/)
    await page.evaluate(() => window.electron.windowControl.minimize())
    await delay(500)
    // IsIconic must report the original HWND minimized before restoring it.
    await control('-RestoreMinimized', handle, '-SystemMenuRestore')
    await record('systemRestore')
    await page.evaluate(() => window.electron.windowControl.setFullScreen(true))
    await record('fullscreenSystem')
    await page.evaluate(() => window.electron.windowControl.setFullScreen(false))
    await record('systemExit')
    await page.evaluate(() => window.electron.windowControl.minimize())
    await delay(500)
    // Programmatic restoration does not deliver WM_SYSCOMMAND/SC_RESTORE.
    await control('-RestoreMinimized', handle)
    await record('unminimized')
    await page.evaluate(() => window.electron.windowControl.setFullScreen(true))
    await record('fullscreen')
    // A theme change rebuilds the decorated application menu.
    await page.evaluate(() => window.electron.ipcRenderer.send('mt::set-user-preference', { theme: 'nord' }))
    await page.waitForFunction(() => document.body.classList.contains('dark'))
    await record('fullscreenDark')
    // Nord has a narrower editor area in the original app. Compare the
    // complete dark layout across shells and return to light before restoring.
    await page.evaluate(() => window.electron.ipcRenderer.send('mt::set-user-preference', { theme: 'light' }))
    await page.waitForFunction(() => !document.body.classList.contains('dark'))
    await record('fullscreenLight')
    await page.evaluate(() => window.electron.windowControl.setFullScreen(false))
    await record('exit')
    assert.deepEqual(frames.restored, frames.resized)
    assert.deepEqual(frames.systemRestore, frames.resized)
    assert.deepEqual(frames.systemExit, frames.resized)
    assert.deepEqual(frames.fullscreenSystem, frames.fullscreen)
    assert.deepEqual(frames.unminimized, frames.resized)
    assert.deepEqual(frames.fullscreenDark.viewport, frames.fullscreen.viewport)
    assert.deepEqual(frames.fullscreenLight, frames.fullscreen)
    assert.deepEqual(frames.exit, frames.resized)
    writeFileSync(join(dir, edition + '-' + titleBarStyle + '.json'), JSON.stringify(frames, null, 2))
    return { frames, initialBounds, initialPixels }
  } finally {
    await host.close()
  }
}

// Two adjacent physical sizes may share the same rounded session bounds.
// Resize the disposable window to an odd width and restore it twice.
const verifyRestoredFrame = async(
  dir: string, exe: string, titleBarStyle: 'custom' | 'native', note: string
) => {
  const profile = join(dir, 'restore-' + titleBarStyle)
  mkdirSync(profile)
  markWindowsProfile(profile)
  writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
    titleBarStyle, startUpAction: 'restoreAll', language: 'zh-CN', theme: 'light', followSystemTheme: false
  }))
  type Frame = Pick<Awaited<ReturnType<typeof nativeBounds>>, 'bounds' | 'pixels'>
  const samples: Array<Frame & { layout: Awaited<ReturnType<typeof layout>> }> = []
  for (let i = 0; i < 3; i++) {
    const host = await startPortable(exe, 'tauri', profile, i ? [] : [note])
    try {
      const { page, child } = host
      const pid = child.pid
      assert(pid)
      await page.locator('.mu-container h1').first().waitFor()
      if (!i) await nativeBounds(pid, { x: 39, y: 43, width: 901, height: 605 })
      await delay(550)
      const { bounds, pixels } = await nativeBounds(pid)
      const current = { bounds, pixels, layout: await layout(page) }
      assert.equal(await page.locator('.mu-container h1').first().textContent(), '# Hello')
      if (i) assert.deepEqual(current, samples[0])
      else assert.deepEqual(bounds, { x: 39, y: 43, width: 901, height: 605 })
      samples.push(current)
      writeFileSync(join(dir, 'restored-' + titleBarStyle + '.json'), JSON.stringify(samples, null, 2))
    } finally {
      await host.close()
    }
  }
  console.log('PASS', titleBarStyle, 'restored physical bounds and layout twice', samples[0].pixels)
}

const run = async() => {
  const [root, tauri, electron] = process.argv.slice(2)
  assert([root, tauri, electron].every(p => p && isAbsolute(p)))
  const rel = relative(resolve('../..'), root)
  assert(rel.startsWith('..\\') || isAbsolute(rel))
  const dir = mkdtempSync(join(root, 'frames-'))
  console.log(dir)
  const note = join(dir, 'note.md')
  writeFileSync(note, '# Hello\n\n测试布局\n')
  for (const style of ['custom', 'native'] as const) {
    const oldFrame = await measure(dir, electron, 'electron', style, note)
    const newFrame = await measure(dir, tauri, 'tauri', style, note)
    assert.deepEqual(newFrame, oldFrame)
    await verifyRestoredFrame(dir, tauri, style, note)
  }
  console.log('PASS identical layouts in twelve window states with both title bars')
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
