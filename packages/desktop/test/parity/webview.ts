import { chromium, type Browser, type Page } from 'playwright'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import type { Session } from './capture'
import { version } from '../../package.json'

export const chooseTitleMenu = async(page: Page, ...labels: string[]): Promise<void> => {
  await page.locator('.frameless-titlebar-menu').click()
  let menu = page.locator('body > .quick-menu')
  for (const label of labels) {
    await menu.locator(':scope > .menu-row > button').getByText(label, { exact: true }).click()
    menu = page.getByRole('menu', { name: label, exact: true })
  }
}

// WebView2 applies a single-precision scale relative to the native display.
// On a 150% desktop a 100% override reports 1.0000000298023224. Predict
// this exact value without rounding measurements or relaxing PNG checks.
export const emulatedRatio = (native: number, requested: number): number =>
  native * Math.fround(requested / native)

// A seeded profile with just preferences.json belongs to Electron until
// it has the Windows marker. Migration tests intentionally omit this.
export const markWindowsProfile = (profile: string): void => {
  writeFileSync(join(profile, 'mdre-windows.json'), JSON.stringify({ schemaVersion: 1, migrated: false }), { flag: 'wx' })
  // Long-running tests must not contact GitHub or start an update while
  // measuring editor work. The update-specific scenario supplies its own state.
  const updates = join(profile, 'updates.json')
  if (!existsSync(updates)) {
    writeFileSync(updates, JSON.stringify({ automatic: false, seen: version, pending: null }), { flag: 'wx' })
  }
}

// Ask Chromium for a free port atomically. Releasing a reservation and then
// starting WebView2 has a race with other applications using loopback.
// Profiles survive reopen and migration tests. Never attach to a stale target.
function debugEndpoint(profile: string, edition: 'electron' | 'tauri') {
  const files = edition === 'electron'
    ? [join(profile, 'DevToolsActivePort')]
    : [profile, profile + '-tauri'].map(p => join(p, 'WebView2', 'EBWebView', 'DevToolsActivePort'))
  // Poll metadata only. Repeatedly opening a stale DevToolsActivePort can
  // deny Chromium's overwrite on Windows when reopening the same profile.
  const stamp = (file: string) => {
    try {
      const stat = statSync(file, { throwIfNoEntry: false })
      return stat?.size ? [stat.ino, stat.mtimeMs, stat.size].join(':') : undefined
    } catch (error) {
      if (!['ENOENT', 'EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '')) throw error
    }
  }
  const address = (port: string, path: string): string | undefined => {
    if (!/^\d+$/.test(port) || +port < 1 || +port > 65535 || !/^\/devtools\/browser\/[\w-]+$/.test(path)) return
    return 'ws://127.0.0.1:' + port + path
  }
  const read = (file: string) => {
    try {
      const [port, path] = readFileSync(file, 'utf8').trim().split(/\r?\n/)
      return address(port, path)
    } catch (error) {
      if (!['ENOENT', 'EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '')) throw error
    }
  }
  const initial = new Map(files.map(file => [file, stamp(file)]))
  const previous = new Set(files.map(read))
  return async(check: () => void, stderr?: () => string): Promise<Browser> => {
    for (;;) {
      check()
      // The pipe belongs to the launched child. Electron reports the fresh
      // loopback endpoint there even when Windows blocks the port file.
      const match = stderr?.().match(/^DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)(\/devtools\/browser\/[\w-]+)\r?\n/m)
      let endpoint = match && address(match[1], match[2])
      if (!endpoint) {
        for (const file of files) {
          const current = stamp(file)
          if (!current || current === initial.get(file)) continue
          endpoint = read(file)
          if (endpoint && !previous.has(endpoint)) break
        }
      }
      if (endpoint && !previous.has(endpoint)) return chromium.connectOverCDP(endpoint, { timeout: 15000 })
      await delay(10)
    }
  }
}

// A synthetic DragEvent doesn't supply WebView2's native file objects.
// Send a desktop drag transaction through the browser's input pipeline.
export const dropFiles = async(page: Page, x: number, y: number, files: string[]): Promise<void> => {
  const session = await page.context().newCDPSession(page)
  try {
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
      await session.send('Input.dispatchDragEvent', {
        type, x, y, data: { items: [], files, dragOperationsMask: 1 }
      })
    }
  } finally {
    await session.detach()
  }
}

const findPage = async(browser: Browser, kind: string): Promise<Page> => {
  const until = Date.now() + 15000
  do {
    const pages = browser.contexts().flatMap(context => context.pages())
    const page = pages.find(page => {
      const url = new URL(page.url())
      return url.hostname === 'tauri.localhost' && url.searchParams.get('type')?.startsWith(kind)
    })
    if (page) return page
    await delay(30)
  } while (Date.now() < until)
  throw new Error('No ' + kind + ' webview')
}

export const launchWindows = async(
  exe: string, profile: string, files: string[], environment: NodeJS.ProcessEnv = process.env
) => {
  return startWindows(exe, profile, ['--user-data-dir', profile, ...files], environment)
}

// A CDP override from 150% to 100% can report a ratio just above 1,
// bypassing the one-to-one rendering that paint tests must exercise.
// Only the paint comparisons launch a process with this exact raster scale.
// Window geometry, transitions, ordinary captures and timings keep the host DPI.
export const launchPaintWindow = async(exe: string, profile: string, file: string, scale: number) => {
  assert(scale === 1 || scale === 1.5)
  return startWindows(exe, profile, ['--user-data-dir', profile, file], process.env, scale)
}

// Only a newly assembled test copy with its own roaming folder may exercise
// automatic discovery. All ordinary tests must pass --user-data-dir.
export const launchWindowsDefault = async(folder: string, portable: boolean) => {
  assert(isAbsolute(folder) && existsSync(join(folder, '.mdre-test')))
  const roaming = join(folder, 'Roaming')
  const exe = join(folder, 'program', 'mdre.exe')
  const profile = portable ? join(dirname(exe), 'mdre-tauri-user-data') : join(roaming, 'mdre-tauri')
  const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    !['APPDATA', 'LOCALAPPDATA', 'WEBVIEW2_USER_DATA_FOLDER'].includes(name.toUpperCase())))
  return startWindows(exe, profile, [], {
    ...environment, APPDATA: roaming, LOCALAPPDATA: join(folder, 'Local')
  })
}

const startWindows = async(
  exe: string, profile: string, args: string[], environment: NodeJS.ProcessEnv, paintScale?: number
) => {
  assert(isAbsolute(exe) && isAbsolute(profile))
  const connect = debugEndpoint(profile, 'tauri')
  const child = spawn(exe, args, {
    env: {
      ...environment,
      MDRE_TEST_DISABLE_SHELL_HISTORY: '1',
      // Only the disposable test process exposes devtools, on an ephemeral loopback port.
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: [
        '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
        ...(paintScale === undefined ? [] : ['--force-device-scale-factor=' + paintScale])
      ].join(' ')
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  })
  child.stdout.on('data', data => process.stdout.write(data))
  child.stderr.on('data', data => process.stderr.write(data))
  const termination = once(child, 'exit')
  try {
    const deadline = Date.now() + 25000
    const browser = await connect(() => {
      if (child.exitCode !== null) throw new Error('mdRE exited with code ' + child.exitCode)
      if (Date.now() > deadline) throw new Error('WebView2 did not expose the test port')
    })
    const page = await findPage(browser, 'editor')
    page.on('console', message => {
      if (message.type() === 'error' || message.type() === 'warning') {
        console.warn(message.type(), message.text().slice(0, 600))
      }
    })
    page.on('pageerror', error => console.error('WebView2', error.message))
    const action: Session['action'] = async name => {
      if (process.env.MDRE_PARITY_MENU) {
        const label = { source: '源码模式', toc: '显示目录', palette: '命令面板' }[name]
        await chooseTitleMenu(page, '视图', label)
        return
      }
      await page.keyboard.press({ source: 'Control+e', toc: 'Control+k', palette: 'Control+Shift+p' }[name])
    }
    const settings = async(): Promise<Page> => {
      await page.evaluate(() => window.electron.ipcRenderer.send('mt::open-setting-window'))
      return await findPage(browser, 'settings')
    }
    const close = async(): Promise<void> => {
      try {
        if (child.exitCode === null) {
          const request = page.evaluate(() => window.electron.windowControl.close()).catch(() => {})
          await Promise.race([request.then(() => termination), delay(5000, null, { ref: false })])
        }
      } finally {
        if (child.exitCode === null) child.kill()
        await browser.close()
        await termination
      }
    }
    return { page, action, settings, close, child, browser, termination }
  } catch (error) {
    if (child.exitCode === null) child.kill()
    throw error
  }
}

// Packaged Electron can disable the Node inspector. Connect only to the
// disposable renderer for release measurements and visual comparisons.
export const startPortable = async(
  exe: string, edition: 'electron' | 'tauri', dir: string, files: string[] = []
) => {
  assert(isAbsolute(exe) && isAbsolute(dir))
  // Keep desktop and memory checks outside both the startup timer and the port race.
  const quiet = process.env.MDRE_PARITY_IDLE_SECONDS
  const margin = process.env.MDRE_PARITY_MIN_COMMIT_MIB
  if (quiet || margin) {
    if (quiet) assert(/^\d+$/.test(quiet) && Number(quiet) >= 1 && Number(quiet) <= 3600)
    if (margin) assert(/^\d+$/.test(margin) && Number(margin) >= 1 && Number(margin) <= 2147483647)
    await promisify(execFile)('pwsh.exe', [
      '-NoProfile', '-NonInteractive', '-File', resolve('test/parity/idle.ps1'), quiet || '0', margin || '0'
    ], { windowsHide: true })
  }
  const connect = debugEndpoint(dir, edition)
  const debug = ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0']
  const args = ['--user-data-dir', dir]
  const env = { ...process.env, MARKTEXT_ERROR_INTERACTION: '1' }
  if (edition === 'electron') args.push(...debug)
  else Object.assign(env, { MDRE_TEST_DISABLE_SHELL_HISTORY: '1', WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: debug.join(' ') })
  args.push(...files)
  const t0 = performance.now()
  const child = spawn(exe, args, {
    env, windowsHide: true, cwd: dir, stdio: ['ignore', 'ignore', 'pipe']
  })
  const done = once(child, 'exit')
  let error = ''
  child.stderr.on('data', data => { error = (error + data.toString()).slice(-600) })
  try {
    const check = () => {
      if (child.exitCode !== null || performance.now() - t0 > 25000) {
        throw new Error('Startup failed ' + child.exitCode + ' ' + error)
      }
    }
    const browser = await connect(check, edition === 'electron' ? () => error : undefined)
    const find = () => browser.contexts().flatMap(c => c.pages()).find(page =>
      page.url().includes('index.html') && page.url().includes('type=editor'))
    while (!find()) {
      check()
      await delay(10)
    }
    const page = find() as Page
    page.setDefaultTimeout(30000)
    await page.waitForFunction(() => !!document.querySelector('.mu-editor[contenteditable="true"] .mu-content'))
    const startup = performance.now() - t0
    const close = async() => {
      try {
        if (child.exitCode === null) {
          // Include the close request itself in the deadline. A stalled
          // renderer can leave page.evaluate() pending indefinitely.
          const request = page.evaluate(() => window.electron.windowControl.close()).catch(() => {})
          await Promise.race([request.then(() => done), delay(6000, undefined, { ref: false })])
        }
      } finally {
        if (child.exitCode === null) child.kill()
        await browser.close()
        await done
      }
      assert.equal(child.exitCode, 0, error)
    }
    return { child, page, browser, startup, close }
  } catch (e) {
    if (child.exitCode === null) child.kill()
    throw e
  }
}
