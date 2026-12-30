import type { IpcMainEventChannels } from '../../src/shared/types/ipc'
import { expect } from '@playwright/test'
import { _electron, type ElectronApplication, type Page } from 'playwright'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { clickWindowsMenu, launchWindowsSpec, windowsSession } from '../parity/specHost'

// WebView2 displays a local URL through the dedicated image protocol.
// Verify both the transport and the exact underlying file URL.
export const localSource = (src: string): string => {
  if (!process.env.MDRE_E2E_WINDOWS_PATH) return src
  const display = new URL(src)
  expect(display.origin + display.pathname).toBe('http://mdre.localhost/image')
  expect(Array.from(display.searchParams.keys())).toEqual(['src'])
  const raw = display.searchParams.get('src')
  expect(raw).toMatch(/^file:\/\//)
  return raw as string
}

const projectRoot = path.resolve(__dirname, '../..')

const getDateAsFilename = (): string => {
  const date = new Date()
  return '' + date.getFullYear() + (date.getMonth() + 1) + date.getDate()
}

const getTempPath = (suffix = ''): string => {
  const name =
    'marktext-e2etest-' +
    getDateAsFilename() +
    '-' +
    Math.random().toString(36).slice(2, 8) +
    suffix
  return path.join(os.tmpdir(), name)
}

export const getElectronPath = (): string => {
  if (process.env.MDRE_E2E_ELECTRON_PATH) {
    return path.resolve(process.env.MDRE_E2E_ELECTRON_PATH)
  }
  if (process.platform === 'win32') {
    return path.resolve(path.join('node_modules', '.bin', 'electron.cmd'))
  }
  const pathTxt = path.join(projectRoot, 'node_modules/electron/path.txt')
  const relPath = fs.readFileSync(pathTxt, 'utf-8').trim()
  return path.join(projectRoot, 'node_modules/electron/dist', relPath)
}

// Track every temp directory we create so we can sweep them on process exit
// (Playwright workers persist across specs but die when the run ends).
const createdTempDirs = new Set<string>()
const trackTempDir = (dir: string): string => {
  createdTempDirs.add(dir)
  return dir
}
process.on('exit', () => {
  for (const dir of createdTempDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
})

export interface LaunchResult {
  app: ElectronApplication
  page: Page
}

export interface LaunchOptions {
  windowLayout?: { showSideBar?: boolean; showTabBar?: boolean }
  userDataDir?: string
  // When true, sets MARKTEXT_ERROR_INTERACTION=1 in the launch env so
  // src/main/exceptionHandler.ts suppresses the modal "Unexpected error"
  // dialog. Only crash-guard specs that explicitly call expectNoRendererErrors
  // should opt in — otherwise existing specs would silently ignore renderer
  // exceptions that previously surfaced as a dialog (a hidden regression risk).
  suppressErrorDialog?: boolean
  // Variables that override the inherited environment of the app process.
  env?: Record<string, string>
  // Preferences seeded into the throwaway user data directory before launch.
  preferences?: Record<string, unknown>
  // Most UI assertions use English. Startup language tests use the app default.
  useAppDefaultLanguage?: boolean
  // Extra files written into the throwaway user data directory before launch.
  userDataFiles?: Record<string, string>
}

export const launchElectron = async(
  userArgs?: string[],
  options: LaunchOptions = {}
): Promise<LaunchResult> => {
  userArgs = userArgs || []
  const executablePath = getElectronPath()
  // Pass project root as entry so Electron reads package.json and getAppPath() returns project root.
  // Passing out/main/index.js directly bypasses package.json and breaks __static path resolution.
  const userDataDir = options.userDataDir ?? trackTempDir(getTempPath())
  const preferencesPath = path.join(userDataDir, 'preferences.json')
  const needsEnglishFixture =
    !options.useAppDefaultLanguage &&
    !fs.existsSync(preferencesPath) &&
    !Object.hasOwn(options.userDataFiles ?? {}, 'preferences.json')
  if (options.preferences || needsEnglishFixture) {
    const defaults = options.useAppDefaultLanguage ? {} : { language: 'en' }
    fs.mkdirSync(userDataDir, { recursive: true })
    fs.writeFileSync(
      preferencesPath,
      JSON.stringify({ ...defaults, ...options.preferences }, null, 2),
      'utf-8'
    )
  }
  if (options.userDataFiles) {
    fs.mkdirSync(userDataDir, { recursive: true })
    for (const [fileName, content] of Object.entries(options.userDataFiles)) {
      fs.mkdirSync(path.dirname(path.join(userDataDir, fileName)), { recursive: true })
      fs.writeFileSync(path.join(userDataDir, fileName), content, 'utf-8')
    }
  }
  const args = [projectRoot, '--user-data-dir', userDataDir].concat(userArgs)
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
  if (options.suppressErrorDialog) env.MARKTEXT_ERROR_INTERACTION = '1'
  Object.assign(env, options.env)
  if (process.env.MDRE_E2E_WINDOWS_PATH) {
    const { app, page } = await launchWindowsSpec(process.env.MDRE_E2E_WINDOWS_PATH, userDataDir, userArgs, env)
    await prepareWindow(app, page, options)
    return { app, page }
  }
  const app = await _electron.launch({
    executablePath,
    args,
    cwd: projectRoot,
    env,
    timeout: 30000
  })
  // Fixture cleanup must not wait for save prompts. Test user-driven shutdown
  // through BrowserWindow.close() or app.quit() instead of app.close().
  const closeApp = app.close.bind(app)
  app.close = async() => {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {})
    await closeApp()
  }
  if (options.suppressErrorDialog) await installRendererErrorCounter(app)
  const page = await app.firstWindow()
  await prepareWindow(app, page, options)
  return { app, page }
}

const prepareWindow = async(app: ElectronApplication, page: Page, options: LaunchOptions): Promise<void> => {
  await page.waitForLoadState('domcontentloaded')
  await new Promise((resolve) => setTimeout(resolve, 500))
  if (options.windowLayout) {
    await page.waitForFunction(() => {
      const root = document.querySelector('#app') as Element & {
        __vue_app__?: {
          config: { globalProperties: { $pinia: { _s: Map<string, { currentFile?: unknown }> } } }
        }
      }
      return !!root?.__vue_app__?.config.globalProperties.$pinia._s.get('editor')?.currentFile
    })
    await sendIpcToRenderer(app, 'mt::set-view-layout', options.windowLayout)
  }
}

// Capture renderer-process errors that would otherwise pop the "Unexpected
// error" dialog. We attach a parallel listener to the same IPC channel
// (`mt::handle-renderer-error`) that exceptionHandler.ts listens on, and
// accumulate the count in a shared global so specs can read it back via
// `getRendererErrors`. Multiple listeners are allowed on ipcMain.
const installRendererErrorCounter = async(app: ElectronApplication): Promise<void> => {
  await app.evaluate(({ ipcMain }) => {
    const g = global as unknown as {
      __mt_renderer_errors__?: Array<{ message?: string; name?: string; stack?: string }>
    }
    if (!g.__mt_renderer_errors__) {
      const sink: Array<{ message?: string; name?: string; stack?: string }> = []
      g.__mt_renderer_errors__ = sink
      ipcMain.on('mt::handle-renderer-error', (_e, error) => {
        sink.push(error)
      })
    }
  })
}

export const getRendererErrors = async(
  app: ElectronApplication
): Promise<Array<{ message?: string; name?: string; stack?: string }>> => {
  const session = windowsSession(app)
  if (session) return session.unhandled.concat(await session.page.evaluate(() => window.__mdreSpec.errors.slice()))
  return await app.evaluate(() => {
    const g = global as unknown as {
      __mt_renderer_errors__?: Array<{ message?: string; name?: string; stack?: string }>
    }
    return (g.__mt_renderer_errors__ || []).slice()
  })
}

export const clearRendererErrors = async(app: ElectronApplication): Promise<void> => {
  const session = windowsSession(app)
  if (session) {
    session.unhandled.length = 0
    await session.page.evaluate(() => { window.__mdreSpec.errors.length = 0 })
    return
  }
  await app.evaluate(() => {
    const g = global as unknown as {
      __mt_renderer_errors__?: Array<unknown>
    }
    if (g.__mt_renderer_errors__) g.__mt_renderer_errors__.length = 0
  })
}

// Assert that no renderer-process error has been captured since the last clear.
// On failure, prints the captured stacks so the spec output is actionable.
export const expectNoRendererErrors = async(app: ElectronApplication): Promise<void> => {
  const errors = await getRendererErrors(app)
  if (errors.length > 0) {
    const summary = errors
      .map((e) => `- ${e.name ?? 'Error'}: ${e.message}\n${e.stack ?? ''}`)
      .join('\n\n')
    throw new Error(`Expected no renderer errors, captured ${errors.length}:\n\n${summary}`)
  }
  expect(errors.length).toBe(0)
}

// Poll until a renderer error matching `predicate` is captured (or timeout).
// Prefer this over a fixed `waitForTimeout` when waiting for an error to
// surface — IPC delivery time varies on slower CI runners.
export const waitForRendererError = async(
  app: ElectronApplication,
  predicate: (e: { message?: string; name?: string; stack?: string }) => boolean,
  timeoutMs = 5000,
  pollMs = 50
): Promise<{ message?: string; name?: string; stack?: string } | null> => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const errors = await getRendererErrors(app)
    const match = errors.find(predicate)
    if (match) return match
    await new Promise((resolve) => setTimeout(resolve, pollMs))
  }
  return null
}

export const waitForMenuReady = async(
  app: ElectronApplication,
  timeout = 10000
): Promise<void> => {
  const session = windowsSession(app)
  if (session) {
    await session.page.waitForFunction(async() => (await window.__mdreSpec.items()).length > 0, undefined, { timeout })
    return
  }
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const ready = await app.evaluate(({ Menu }) => !!Menu.getApplicationMenu())
    if (ready) return
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error('Application menu was not built within timeout')
}

export interface ApplicationMenuItem {
  id?: string
  type?: string
  role?: string
  label: string
  accelerator?: string
  enabled: boolean
  checked: boolean
  submenu?: ApplicationMenuItem[]
}

// Read what each desktop actually presents. Electron maintains a live Menu
// object. Windows rebuilds its native popup from the current editor state.
export const readApplicationMenu = async(app: ElectronApplication) => {
  const session = windowsSession(app)
  const items: ApplicationMenuItem[] = session
    ? await session.page.evaluate(async() => JSON.parse(JSON.stringify(await window.__mdreSpec.items())))
    : await app.evaluate(({ Menu }) => {
      function copy(menu: Electron.Menu): ApplicationMenuItem[] {
        return menu.items.map(item => ({
          id: item.id,
          type: item.type,
          role: item.role,
          label: item.label,
          enabled: item.enabled,
          checked: item.checked,
          accelerator: item.accelerator ?? undefined,
          submenu: item.submenu ? copy(item.submenu) : undefined
        }))
      }
      const application = Menu.getApplicationMenu()
      return application ? copy(application) : []
    })
  const index = new Map<string, ApplicationMenuItem>()
  const visit = (entries: ApplicationMenuItem[]): void => {
    for (const item of entries) {
      if (item.id) index.set(item.id, item)
      if (item.submenu) visit(item.submenu)
    }
  }
  visit(items)
  return { items, getMenuItemById: (id: string) => index.get(id) }
}

export const clickMenuById = async(app: ElectronApplication, id: string): Promise<void> => {
  const session = windowsSession(app)
  if (session) return await clickWindowsMenu(session.page, id)
  await app.evaluate(({ Menu, BrowserWindow }, menuId) => {
    const menu = Menu.getApplicationMenu()
    if (!menu) throw new Error('Application menu is not built yet')
    const item = menu.getMenuItemById(menuId)
    if (!item) throw new Error('Menu id not found: ' + menuId)
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]
    // Electron auto-toggles `checked` for checkbox/radio items on a real
    // click. Replicate that here so handlers that read `menuItem.checked`
    // (e.g. theme `follow-system-theme`) behave the same under tests.
    if (item.type === 'checkbox') {
      item.checked = !item.checked
    } else if (item.type === 'radio') {
      item.checked = true
    }
    // MenuItem.click signature: (event, focusedWindow, focusedWebContents).
    // Electron synthesizes the menuItem argument for template handlers via
    // _executeCommand, so we only need to forward window/webContents.
    // Do not call win.focus() — on xvfb that can collapse the renderer's
    // current DOM selection, breaking format/selection-driven menu actions.
    item.click(undefined, win, win ? win.webContents : undefined)
  }, id)
}

export const clickMenuByLabel = async(app: ElectronApplication, label: string): Promise<void> => {
  const session = windowsSession(app)
  if (session) {
    await session.page.evaluate(async label => {
      const groups = await window.__mdreSpec.items()
      const item = groups.flatMap(entry => entry.submenu ?? []).find(item => item.label === label)
      if (!item?.click) throw new Error('Menu item missing: ' + label)
      item.click()
    }, label)
    return
  }
  await app.evaluate(({ Menu, BrowserWindow }, label) => {
    const menu = Menu.getApplicationMenu()
    const item = menu?.items.flatMap(entry => entry.submenu?.items ?? []).find(item => item.label === label)
    if (!item) throw new Error('Menu item missing: ' + label)
    const target = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    item.click(undefined, target, target?.webContents)
  }, label)
}

// Resolve the renderer's serialized popup without relying on OS focus.
// This exercises the real popup callbacks and keeps native dialog tests separate.
export const choosePopupItem = async(
  app: ElectronApplication, prefix: string, delayMs = 30
): Promise<void> => {
  const session = windowsSession(app)
  if (session) {
    await session.page.evaluate(({ prefix, delayMs }) => {
      window.__mdreSpec.mocks.set('mt::menu::popup', template => {
        const items = [...template as ApplicationMenuItem[]]
        for (const item of items) {
          if (item.submenu) items.push(...item.submenu)
        }
        const id = items.find(item => item.id?.startsWith(prefix))?.id
        if (!id) throw new Error('Missing popup item ' + prefix)
        setTimeout(() => {
          window.__mdreSpec.dispatch({ channel: 'mt::menu::click', args: [{ id }] })
          window.__mdreSpec.dispatch({ channel: 'mt::menu::closed', args: [] })
        }, delayMs)
      })
    }, { prefix, delayMs })
    return
  }
  await app.evaluate(({ ipcMain }, { prefix, delayMs }) => {
    ipcMain.removeAllListeners('mt::menu::popup')
    ipcMain.on('mt::menu::popup', (event, template: ApplicationMenuItem[]) => {
      const items = [...template]
      for (const item of items) {
        if (item.submenu) items.push(...item.submenu)
      }
      const id = items.find(item => item.id?.startsWith(prefix))?.id
      if (!id) throw new Error('Missing popup item ' + prefix)
      setTimeout(() => {
        if (event.sender.isDestroyed()) return
        event.sender.send('mt::menu::click', { id })
        event.sender.send('mt::menu::closed')
      }, delayMs)
    })
  }, { prefix, delayMs })
}

export const openPreferencesWindow = async(app: ElectronApplication): Promise<Page> => {
  const editor = await app.firstWindow()
  const opened = app.waitForEvent('window')
  await editor.evaluate(() => window.electron.ipcRenderer.send('mt::open-setting-window'))
  return opened
}

export const openInEditor = async(app: ElectronApplication, path: string): Promise<void> => {
  const session = windowsSession(app)
  if (session) {
    await session.page.evaluate(file => window.electron.ipcRenderer.send('mt::open-file', file), path)
    return
  }
  await app.evaluate(({ BrowserWindow, ipcMain }, target) => {
    const win = BrowserWindow.getAllWindows()[0]
    ipcMain.emit('app-open-file-by-id', win.id, target)
  }, path)
}

export const profilePath = async(app: ElectronApplication): Promise<string> =>
  windowsSession(app)?.profile ?? app.evaluate(({ app }) => app.getPath('userData'))

export const forwardArguments = async(app: ElectronApplication, ...args: string[]): Promise<void> =>
  forwardFrom(app, '/', ...args)

export const forwardFrom = async(app: ElectronApplication, workingDirectory: string, ...args: string[]): Promise<void> => {
  const session = windowsSession(app)
  if (session) {
    const exe = process.env.MDRE_E2E_WINDOWS_PATH
    if (!exe) throw new Error('Missing Windows executable')
    await promisify(execFile)(exe, ['--user-data-dir', session.profile, ...args], {
      cwd: workingDirectory === '/' ? projectRoot : workingDirectory,
      timeout: 20000, windowsHide: true, env: { ...process.env, MDRE_TEST_DISABLE_SHELL_HISTORY: '1' }
    })
  } else {
    await app.evaluate(({ app }, { args, workingDirectory }) => {
      const argv = ['marktext', ...args]
      app.emit('second-instance', {}, argv, workingDirectory, { argv })
    }, { args, workingDirectory })
  }
}

export const focusWindow = async(app: ElectronApplication, page: Page): Promise<void> => {
  if (windowsSession(app)) return page.bringToFront()
  const native = await app.browserWindow(page)
  await native.evaluate(window => window.focus())
}

export const waitForEditor = async(page: Page, timeout = 15000): Promise<void> => {
  await page.waitForSelector('.editor-component', { state: 'attached', timeout })
  await page.waitForFunction(
    () => {
      const el = document.querySelector('.editor-component')
      return el && el.children.length > 0
    },
    null,
    { timeout }
  )
}

export const delaySessionStateWrites = async(app: ElectronApplication, delayMs: number): Promise<void> => {
  const session = windowsSession(app)
  if (session) {
    fs.writeFileSync(path.join(session.profile, 'test-metadata-delay-ms'), String(delayMs))
    return
  }
  await app.evaluate(({ ipcMain }, milliseconds) => {
    const filesystem = process.getBuiltinModule('fs') as typeof fs
    const rename = filesystem.rename
    filesystem.rename = ((source, target, callback) => {
      if (String(target).endsWith('application-state.json')) {
        ipcMain.emit('test-session-state-write', source)
        setTimeout(() => rename(source, target, callback), milliseconds)
      } else {
        rename(source, target, callback)
      }
    }) as typeof rename
  }, delayMs)
}

/**
 * Opens `root` as the project folder of the running window and waits until
 * `marker` (a markdown file inside `root`) appears in the tree.
 *
 * A launch argument cannot be used: the launcher passes the app path first, so
 * a second directory would open a second window. This uses the same internal
 * channel as the side bar's "Open Folder" dialog, which starts the watcher.
 */
export const openProjectFolder = async(
  app: ElectronApplication,
  page: Page,
  root: string,
  marker: string,
  timeout = 20000
): Promise<void> => {
  if (windowsSession(app)) {
    await page.evaluate(folder => window.electron.ipcRenderer.send('mt::open-file', folder), root)
  } else {
    await app.evaluate(({ BrowserWindow, ipcMain }, target) => {
      const win = BrowserWindow.getAllWindows()[0]
      if (!win) throw new Error('no editor window')
      ipcMain.emit('app-open-directory-by-id', win.id, target, true)
    }, root)
  }
  await page.locator('.tree-wrapper').getByTitle(marker, { exact: true }).waitFor({ timeout })
}

export const toggleReadingMode = async(page: Page): Promise<void> => {
  await page.locator('.document-statistics-trigger').hover()
  const panel = page.locator('.document-statistics-popover')
  const toggle = panel.getByRole('switch')
  await expect(panel).toBeVisible()
  const checked = await toggle.getAttribute('aria-checked')
  await panel.locator('.document-statistics__mode-switch').click()
  await expect(toggle).toHaveAttribute('aria-checked', checked === 'true' ? 'false' : 'true')
  await page.keyboard.press('Escape')
  await page.mouse.move(2, 200)
  await expect(panel).toBeHidden()
}

export const enterSourceMode = async(page: Page, app: ElectronApplication): Promise<void> => {
  const already = await page.evaluate(() => !!document.querySelector('.source-code .CodeMirror'))
  if (already) return
  await clickMenuById(app, 'sourceCodeModeMenuItem')
  await page.waitForSelector('.source-code .CodeMirror', { state: 'attached', timeout: 10000 })
  await page.waitForFunction(
    () => {
      const cm = document.querySelector('.source-code .CodeMirror') as
        (Element & { CodeMirror?: unknown }) | null
      return cm && cm.CodeMirror
    },
    null,
    { timeout: 10000 }
  )
}

export const exitSourceMode = async(page: Page, app: ElectronApplication): Promise<void> => {
  const inSource = await page.evaluate(() => !!document.querySelector('.source-code .CodeMirror'))
  if (!inSource) return
  await clickMenuById(app, 'sourceCodeModeMenuItem')
  await page.waitForFunction(() => !document.querySelector('.source-code'), null, {
    timeout: 10000
  })
}

export const getMarkdownContent = async(page: Page, app: ElectronApplication): Promise<string> => {
  const wasInSource = await page.evaluate(
    () => !!document.querySelector('.source-code .CodeMirror')
  )
  if (!wasInSource) await enterSourceMode(page, app)
  const value = await page.evaluate(() => {
    const cm = document.querySelector('.source-code .CodeMirror') as
      (Element & { CodeMirror?: { getValue(): string } }) | null
    return cm && cm.CodeMirror ? cm.CodeMirror.getValue() : ''
  })
  if (!wasInSource) await exitSourceMode(page, app)
  return value
}

export const typeIntoEditor = async(page: Page, text: string): Promise<void> => {
  await page.click('.editor-component', { timeout: 5000 })
  await page.keyboard.type(text, { delay: 0 })
}

// The @muyajs/core engine wraps editable paragraph text in
// `span.mu-paragraph-content` (inside `p.mu-paragraph`). Selecting the inner
// content span is what the engine's selection logic expects, so we target it.
// Place a selection inside the first non-empty paragraph content span and let
// the engine commit it to its model. The @muyajs/core engine derives its
// `activeContentBlock` from `click`/`input`/`keydown`/`keyup` events on the
// editor root (see editor/index.ts), so a bare `selectionchange` is not enough
// — we dispatch a synthetic `keyup` on the editor so the active block updates.
const commitSelection = (collapse: boolean) => {
  const root = document.querySelector('.editor-component') as HTMLElement | null
  if (!root) return false
  root.focus()
  const spans = root.querySelectorAll('span.mu-paragraph-content')
  let target: Element | null = null
  for (const span of spans) {
    if (span.textContent && span.textContent.trim().length > 0) {
      target = span
      break
    }
  }
  target = target || spans[0] || null
  if (!target) return false
  const range = document.createRange()
  range.selectNodeContents(target)
  if (collapse) range.collapse(false)
  const sel = window.getSelection()
  if (!sel) return false
  sel.removeAllRanges()
  sel.addRange(range)
  document.dispatchEvent(new Event('selectionchange'))
  root.dispatchEvent(
    new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true, cancelable: true })
  )
  return true
}

export const focusEditor = async(page: Page): Promise<void> => {
  await page.evaluate(commitSelection, false)
  // Allow muya's selectionchange listener to commit the selection to its model.
  await page.waitForTimeout(150)
}

export const placeCaretInEditor = async(page: Page): Promise<void> => {
  await page.evaluate(commitSelection, true)
  await page.waitForTimeout(150)
}

export const setSourceMarkdown = async(
  page: Page,
  app: ElectronApplication,
  markdown: string
): Promise<void> => {
  await enterSourceMode(page, app)
  await page.evaluate((value) => {
    const cm = document.querySelector('.source-code .CodeMirror') as
      (Element & { CodeMirror?: { setValue(v: string): void } }) | null
    if (cm && cm.CodeMirror) cm.CodeMirror.setValue(value)
  }, markdown)
  await exitSourceMode(page, app)
}

export const writeTempMarkdown = (content: string): string => {
  const dir = trackTempDir(getTempPath('-doc'))
  fs.mkdirSync(dir, { recursive: true })
  const filePath = path.join(dir, 'note.md')
  fs.writeFileSync(filePath, content, 'utf-8')
  return filePath
}

export const launchWithDoc = async(
  relativeFixture: string,
  options: LaunchOptions = {}
): Promise<LaunchResult> => {
  const { app, page } = await launchElectron([relativeFixture], options)
  await waitForEditor(page)
  await waitForMenuReady(app)
  return { app, page }
}

export interface LaunchWithMarkdownResult extends LaunchResult {
  filePath: string
}

export const launchWithMarkdown = async(
  markdown = '',
  options: LaunchOptions = {}
): Promise<LaunchWithMarkdownResult> => {
  const filePath = writeTempMarkdown(markdown)
  const { app, page } = await launchElectron([filePath], options)
  await waitForEditor(page)
  await waitForMenuReady(app)
  return { app, page, filePath }
}

export const sendToWindow = async<K extends keyof IpcMainEventChannels>(
  app: ElectronApplication, page: Page, channel: K, ...args: IpcMainEventChannels[K]
): Promise<void> => {
  if (windowsSession(app)) {
    await page.evaluate(payload => window.__mdreSpec.dispatch(payload), { channel, args })
  } else {
    const native = await app.browserWindow(page)
    await native.evaluate((win, { channel, args }) => win.webContents.send(channel, ...args), { channel, args })
  }
}

export const sendIpcToRenderer = async<K extends keyof IpcMainEventChannels>(
  app: ElectronApplication,
  channel: K,
  ...args: IpcMainEventChannels[K]
): Promise<void> => {
  const session = windowsSession(app)
  if (session) {
    await session.page.evaluate(payload => window.__mdreSpec.dispatch(payload), { channel, args })
    return
  }
  await app.evaluate(
    ({ BrowserWindow }, payload) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.webContents.send(payload.channel, ...payload.args)
    },
    { channel, args }
  )
}

export const reportExternalChange = async(
  app: ElectronApplication,
  pathname: string,
  markdown: string
): Promise<void> => {
  // Both hosts verify checkpoint content against an observed disk baseline.
  // A fabricated change event leaves the old file and its baseline intact.
  if (!createdTempDirs.has(path.dirname(pathname)) || path.basename(pathname) !== 'note.md')
    throw new Error('Expected a temporary note')
  const editor = windowsSession(app)?.page ?? await app.firstWindow()
  const { state } = await import('../parity/editor')
  fs.writeFileSync(pathname, markdown, 'utf8')
  await expect.poll(async() => (await state(editor)).text).toBe(markdown)
  expect(fs.readFileSync(pathname, 'utf8')).toBe(markdown)
}

export const sizeEditor = async(
  app: ElectronApplication, page: Page, width: number, height: number
): Promise<void> => {
  if (windowsSession(app)) return page.setViewportSize({ width, height })
  const window = await app.browserWindow(page)
  await window.evaluate((native, size) => native.setContentSize(size.width, size.height), { width, height })
}

// Electron intercepts accelerators before input reaches the DOM. WebView2
// dispatches them to the real capture handler on the editor window.
export const pressHostKey = async(
  app: ElectronApplication, page: Page, keyCode: string, modifiers: string[]
): Promise<void> => {
  if (windowsSession(app)) {
    const keys = modifiers.map(key => key[0].toUpperCase() + key.slice(1))
    const code = /^[A-Z]$/.test(keyCode) ? 'Key' + keyCode : keyCode
    await page.keyboard.press([...keys, code].join('+'))
    return
  }
  const window = await app.browserWindow(page)
  await window.evaluate((native, chord) => {
    native.webContents.sendInputEvent({ type: 'keyDown', ...chord })
    native.webContents.sendInputEvent({ type: 'keyUp', ...chord })
  }, { keyCode, modifiers })
}

// CDP keyboard events can skip Electron's native menu accelerators.
export const pressHistoryShortcut = async(
  app: ElectronApplication, page: Page, action: 'undo' | 'redo'
): Promise<void> => {
  const primary = process.platform === 'darwin' ? 'meta' : 'control'
  if (action === 'undo') await pressHostKey(app, page, 'Z', [primary])
  else if (process.platform === 'win32') await pressHostKey(app, page, 'Y', ['control'])
  else await pressHostKey(app, page, 'Z', [primary, 'shift'])
}

export const makeRoomForOutline = async(app: ElectronApplication, page: Page): Promise<void> => {
  await sizeEditor(app, page, 1600, await page.evaluate(() => globalThis.innerHeight))
}
