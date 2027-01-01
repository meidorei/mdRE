import { strict as assert } from 'node:assert'
import { existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, isAbsolute } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Browser, ElectronApplication, Page } from 'playwright'
import { launchWindows, markWindowsProfile } from './webview'

type RendererError = { message?: string; name?: string; stack?: string }
interface Entry {
  id?: string
  label?: string
  submenu?: Entry[]
  click?: () => void
}

declare global {
  interface Window {
    __mdreSpec: {
      dispatch: (event: { channel: string; args: unknown[] }) => void
      errors: RendererError[]
      mocks: Map<string, (...args: unknown[]) => unknown>
      incoming: Map<string, (release: () => void) => void>
      pasteParsers: () => Promise<{ html: object; markdown: object }>
      items: () => Promise<Entry[]>
    }
  }
}

const sessions = new WeakMap<ElectronApplication, {
  page: Page
  profile: string
  unhandled: RendererError[]
}>()

export const windowsSession = (app: ElectronApplication) => sessions.get(app)

// WebView2 holds its own profile locks for a short interval after the
// desktop process exits. Keep this synchronization outside application code
// and wait for the specific browser attached to this disposable session.
async function webviewProcess(browser: Browser): Promise<number> {
  const session = await browser.newBrowserCDPSession()
  try {
    const { processInfo } = await session.send('SystemInfo.getProcessInfo')
    const pid = processInfo.find(entry => entry.type === 'browser')?.id
    assert(pid && pid > 0 && Number.isSafeInteger(pid), 'Missing WebView2 process')
    return pid
  } finally {
    await session.detach()
  }
}

async function waitForWebviewExit(pid: number): Promise<void> {
  const deadline = Date.now() + 10000
  for (;;) {
    try {
      process.kill(pid, 0) // Signal 0 probes existence only.
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') return
      throw error
    }
    if (Date.now() > deadline) throw new Error('WebView2 still owns the test profile')
    await delay(40)
  }
}

export const launchWindowsSpec = async(
  exe: string,
  profile: string,
  args: string[],
  env: Record<string, string>
): Promise<{ app: ElectronApplication; page: Page }> => {
  const subdir = relative(tmpdir(), profile)
  assert(subdir && !subdir.startsWith('..') && !isAbsolute(subdir), 'Use a disposable Windows profile')
  mkdirSync(profile, { recursive: true })
  if (!existsSync(join(profile, 'mdre-windows.json'))) markWindowsProfile(profile)
  const { page, child, termination, browser } = await launchWindows(exe, profile, args, env)
  let browserPid: number | undefined
  const unhandled: RendererError[] = []
  page.on('crash', () => unhandled.push({ name: 'Crash', message: 'The editor window crashed' }))
  page.on('pageerror', ({ message, name, stack }) => unhandled.push({ message, name, stack }))
  // Only the methods shared with Electron are available. An Electron-specific
  // test must fail explicitly if it tries to execute main-process JavaScript.
  const app = {
    firstWindow: async() => page,
    waitForEvent: async(event: string) => {
      if (event === 'close') {
        const [code] = await termination
        await browser.close()
        if (browserPid) await waitForWebviewExit(browserPid)
        assert.equal(code, 0)
        return
      }
      assert.equal(event, 'window')
      const opened = await page.context().waitForEvent('page')
      opened.on('pageerror', ({ message, name, stack }) => unhandled.push({ message, name, stack }))
      return opened
    },
    windows: () => browser.contexts().flatMap(context => context.pages()),
    process: () => child,
    close: async() => {
      if (child.exitCode === null) child.kill()
      await termination
      await browser.close()
      if (browserPid) await waitForWebviewExit(browserPid)
    }
  } as unknown as ElectronApplication
  sessions.set(app, { page, profile, unhandled })
  try {
    browserPid = await webviewProcess(browser)
    await page.waitForFunction(() => !!window.__mdreSpec, undefined, { timeout: 15000 })
    return { app, page }
  } catch (error) {
    await app.close()
    throw error
  }
}

export const clickWindowsMenu = async(page: Page, id: string): Promise<void> => {
  await page.evaluate(async menuId => {
    const entries = await window.__mdreSpec.items()
    for (const entry of entries) {
      if (entry.id === menuId && entry.click) {
        entry.click()
        return
      }
      if (entry.submenu) entries.push(...entry.submenu)
    }
    throw new Error('Missing Windows menu entry ' + menuId)
  }, id)
}
