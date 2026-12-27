// Run from packages/desktop with tsx test/parity/capture.ts <output outside repo> [exe].
// The same document, viewport, gestures and measurements are used for both hosts.
import { _electron, type CDPSession, type Page } from 'playwright'
import { strict as assert } from 'node:assert'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { clickMenuById, sendIpcToRenderer, toggleReadingMode } from '../e2e/helpers'
import { emulatedRatio, launchPaintWindow, launchWindows, markWindowsProfile } from './webview'

const markdown = [
  '# 城市手记',
  '',
  '清晨的第一班列车驶过桥面，河水里映着 **白色的光**。 A quiet morning.',
  '',
  '## 途中',
  '',
  '- [x] 备好车票',
  '- [ ] 在旧站台拍照',
  '',
  '> 窗外，梧桐和屋檐向后退去。',
  '',
  '| 车站 | 时间 |',
  '| :--- | ---: |',
  '| 北桥 | 08:12 |',
  '| 南街 | 08:45 |',
  '',
  '## 到达',
  '',
  '在地图上标出 `A12` 和 *A18*。',
  ''
].join('\n')

export interface Session {
  page: Page
  action: (name: 'source' | 'palette' | 'toc') => Promise<void>
  settings: () => Promise<Page>
  close: () => Promise<void>
}

const electron = async(profile: string, file: string): Promise<Session> => {
  // Use the matching local Electron runtime to send main-process key
  // events even when the frozen portable's Node inspector is disabled.
  const baseline = process.env.MDRE_PARITY_ASAR || process.cwd()
  assert(isAbsolute(baseline))
  const app = await _electron.launch({
    executablePath: resolve('node_modules/electron/dist/electron.exe'),
    args: [
      baseline, ...(exactScale ? ['--force-device-scale-factor=' + deviceScaleFactor] : []),
      '--user-data-dir', profile, file
    ]
  })
  const page = await app.firstWindow()
  return {
    page,
    action: async(name) => {
      if (process.env.MDRE_PARITY_KEYS) {
        const win = await app.browserWindow(page)
        await win.evaluate((window, chord) => {
          window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Control', modifiers: ['control'] })
          window.webContents.sendInputEvent({ type: 'keyDown', ...chord })
          window.webContents.sendInputEvent({ type: 'keyUp', ...chord })
          window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Control', modifiers: [] })
        }, {
          keyCode: { source: 'E', toc: 'K', palette: 'P' }[name],
          modifiers: name === 'palette' ? ['control', 'shift'] : ['control']
        })
        return
      }
      if (name === 'palette') await sendIpcToRenderer(app, 'mt::show-command-palette')
      else await clickMenuById(app, name === 'toc' ? 'tocMenuItem' : 'sourceCodeModeMenuItem')
    },
    settings: async() => {
      const opened = app.waitForEvent('window')
      await page.evaluate(() => window.electron.ipcRenderer.send('mt::open-setting-window'))
      return await opened
    },
    close: async() => {
      await app.evaluate(({ app }) => app.exit(0)).catch(() => {})
      await app.close()
    }
  }
}

// Keep both builds at the same emulated pixel ratio without changing Windows display settings.
const deviceScaleFactor = Number(process.env.MDRE_PARITY_SCALE ?? 1)
assert(Number.isFinite(deviceScaleFactor) && deviceScaleFactor > 0, 'Invalid MDRE_PARITY_SCALE')
// Compare exact raster scales separately from the host's normal emulation.
const exactScale = process.env.MDRE_PARITY_EXACT_SCALE === '1'
if (exactScale) assert(deviceScaleFactor === 1 || deviceScaleFactor === 1.5)
const sessions = new WeakMap<Page, { cdp: CDPSession; ratio: number }>()

const dimensions = async(page: Page, width: number, height: number): Promise<void> => {
  let session = sessions.get(page)
  if (!session) {
    const native = await page.evaluate(() => devicePixelRatio)
    if (exactScale) assert.equal(native, deviceScaleFactor)
    const ratio = emulatedRatio(native, deviceScaleFactor)
    session = { cdp: await page.context().newCDPSession(page), ratio }
    sessions.set(page, session)
    await page.addStyleTag({ content: '* { caret-color: transparent !important }' })
  }
  await session.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false })
  assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]), [width, height, session.ratio])
}

// A second CDP session can reset emulation even when requesting 100%
// on a high-DPI desktop. Always capture with the session that set the scale.
const screenshot = async(page: Page, path: string, viewport: number[]): Promise<void> => {
  const [width, height, ratio] = viewport
  const session = sessions.get(page)
  assert(session)
  assert.equal(ratio, session.ratio)
  const png = await session.cdp.send('Page.captureScreenshot', { format: 'png' })
  const bytes = Buffer.from(png.data, 'base64')
  assert.equal(bytes.readUInt32BE(16), Math.round(width * deviceScaleFactor), 'Wrong screenshot width')
  assert.equal(bytes.readUInt32BE(20), Math.round(height * deviceScaleFactor), 'Wrong screenshot height')
  assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]), viewport)
  writeFileSync(path, bytes)
}

const waitForPaint = async(page: Page): Promise<void> => {
  await page.evaluate(async() => {
    await document.fonts.ready
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    await Promise.allSettled(document.getAnimations()
      .filter(a => a.effect?.getTiming().iterations !== Infinity)
      .map(a => a.finished))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  })
}

const settle = async(page: Page): Promise<void> => {
  await page.mouse.move(3, 3)
  await waitForPaint(page)
}

// The P key can be released over the editor or the newly focused search
// field. Only the latter runs handleInput and selects the first command.
// Retain the untouched frame, then compare a fixed selection and hover.
const checkPalette = async(
  page: Page, output: string, open: () => Promise<void>, snapshot: () => Promise<void>
): Promise<void> => {
  const release = await page.evaluateHandle(() => {
    let inSearch = false
    const controller = new AbortController()
    document.addEventListener('keyup', event => {
      if (event.key.toLowerCase() === 'p') {
        inSearch = event.target instanceof HTMLInputElement && event.target.matches('input.search')
      }
    }, { capture: true, signal: controller.signal })
    return () => {
      controller.abort()
      return inSearch
    }
  })
  await open()
  const rows = page.locator('.commands .command-item')
  await rows.first().waitFor()
  await page.waitForFunction(() => document.activeElement?.matches('input.search'))
  await settle(page)
  const inSearch = await release.evaluate(read => read())
  await release.dispose()
  const state = async(selected: number[], hovered: number[]) => {
    const sample = await rows.evaluateAll(items => ({
      viewport: [innerWidth, innerHeight, devicePixelRatio],
      focus: [document.activeElement?.tagName, document.activeElement?.className],
      selected: items.flatMap((item, i) => item.classList.contains('active') ? [i] : []),
      hovered: items.flatMap((item, i) => item.matches(':hover') ? [i] : []),
      labels: items.slice(0, 2).map(item => item.textContent)
    }))
    assert.deepEqual(sample.selected, selected)
    assert.deepEqual(sample.hovered, hovered)
    return sample
  }
  const opened = await state(inSearch ? [0] : [], [])
  await screenshot(page, join(output, 'commands-open.png'), opened.viewport)
  if (!inSearch) await page.keyboard.press('ArrowDown')
  await snapshot()
  const neutral = await state([0], [])
  assert.deepEqual(neutral, { ...opened, selected: [0] })
  await rows.nth(1).hover()
  await waitForPaint(page)
  const hover = await state([0], [1])
  assert.deepEqual(hover, { ...neutral, hovered: [1] })
  await screenshot(page, join(output, 'commands-hover.png'), hover.viewport)
  assert.deepEqual(await state([0], [1]), hover)
  await settle(page)
  assert.deepEqual(await state([0], []), neutral)
  writeFileSync(join(output, 'command-states.json'), JSON.stringify({ inSearch, opened, neutral, hover }, null, 2))
}

const capture = async(session: Session, output: string, start: number): Promise<void> => {
  const { page, action } = session
  const failures: string[] = []
  page.on('pageerror', error => failures.push(error.message))
  page.setDefaultTimeout(12000)
  await page.locator('.mu-container h1').first().waitFor()
  const ready = performance.now() - start
  assert.match(await page.locator('.mu-container h1').first().innerText(), /城市手记/)
  const measurements: Record<string, unknown> = {}
  const snapshot = async(name: string, target = page): Promise<void> => {
    await settle(target)
    const sample = await target.evaluate(() => {
      const selectors = [
        '#app', '.title-bar', '.title-bar .filename', '.editor-container', '.editor-with-tabs', '.document-body', '.tabs-container',
        '.editor-wrapper', '.editor-component', '.editor-tabs', '.document-outline', '.mu-container', '.mu-container h1', '.mu-container h2',
        '.mu-paragraph-content', '.mu-container table', '.CodeMirror', '.CodeMirror-lines',
        '.CodeMirror-scroll', '.CodeMirror-sizer', '.CodeMirror-gutters', '.CodeMirror-line',
        '.source-code', '.document-statistics-trigger', '.side-bar-toc', '.el-dialog', '.commands',
        '.pref-sidebar', '.pref-general', '.pref-general h4', '.pref-appearance', '.pref-editor',
        '.pref-files', '.pref-markdown', '.pref-images', '.pref-keybindings', '.pref-setting', '.pref-setting h4',
        '.pref-images button', '.pref-images .el-switch', '.pref-images .el-button', '.el-input__wrapper'
      ]
      const active = document.activeElement
      const selection = getSelection()
      const heading = document.querySelector('.mu-container h1')
      const anchor = selection?.anchorNode?.parentElement
      return {
        focus: [active?.tagName, active?.className],
        selection: [anchor?.tagName, anchor?.className, selection?.anchorOffset, selection?.focusOffset],
        heading: heading?.textContent,
        marker: heading ? Array.from(heading.querySelectorAll('span')).map(n => [
          n.className, n.getBoundingClientRect().x, n.getBoundingClientRect().width
        ]) : [],
        viewport: [innerWidth, innerHeight, devicePixelRatio],
        theme: document.body.className,
        layout: Object.fromEntries(selectors.map(selector => {
          const node = document.querySelector(selector)
          if (!node) return [selector, null]
          const { x, y, width, height } = node.getBoundingClientRect()
          const { color, backgroundColor, fontFamily, fontSize, lineHeight } = getComputedStyle(node)
          return [selector, { x, y, width, height, color, backgroundColor, fontFamily, fontSize, lineHeight }]
        }))
      }
    })
    measurements[name] = sample
    await screenshot(target, join(output, name + '.png'), sample.viewport)
    if (name === 'source') {
      const sizes = await target.evaluate(() => {
        const root = document.querySelector('.CodeMirror') as HTMLElement & {
          CodeMirror: { defaultTextHeight: () => number; getScrollInfo: () => unknown }
        }
        return {
          cm: root.CodeMirror.getScrollInfo(), height: root.CodeMirror.defaultTextHeight(),
          sizer: root.querySelector('.CodeMirror-sizer')?.getAttribute('style'),
          heights: Array.from(root.querySelectorAll('.CodeMirror-code > div')).map(n => n.getBoundingClientRect().height),
          selection: document.getSelection()?.toString()
        }
      })
      writeFileSync(join(output, 'source.json'), JSON.stringify(sizes))
    }
    console.log('Captured', name)
  }
  await page.bringToFront()
  await dimensions(page, 1120, 800)
  // The desktop can reject foreground requests from an automated process.
  // Keep its unmodified state and compare both states separately via the same
  // store action as the two hosts' window-active-status event.
  const compareStates = process.env.MDRE_PARITY_STATES === '1'
  if (compareStates) {
    await snapshot('native-activation')
    for (const active of [false, true]) {
      await page.evaluate(value => {
        type Store = { SET_WIN_STATUS: (active: boolean) => void }
        const app = document.getElementById('app') as unknown as {
          __vue_app__: { config: { globalProperties: { $pinia: { _s: Map<string, Store> } } } }
        }
        const main = app.__vue_app__.config.globalProperties.$pinia._s.get('main')
        if (!main) throw new Error('Missing window state')
        main.SET_WIN_STATUS(value)
      }, active)
      await page.waitForFunction(value => document.querySelector('.title-bar')?.classList.contains('active') === value, active)
      // A nested 250ms filename transition can continue after its 400ms
      // parent has finished interpolating.
      await page.waitForTimeout(700)
      if (!active) await snapshot('inactive')
    }
  }
  await snapshot('editor')
  await dimensions(page, 740, 600)
  await snapshot('narrow')
  await dimensions(page, 1120, 800)
  if (compareStates) {
    const toggleView = async(mode: string): Promise<void> => {
      await page.evaluate(entry => {
        type Store = {
          TOGGLE_VIEW_MODE: (mode: string) => void
          DISPATCH_EDITOR_VIEW_STATE: (state: Record<string, unknown>) => void
          TOGGLE_LAYOUT_ENTRY: (key: string) => void
          [key: string]: unknown
        }
        const app = document.getElementById('app') as unknown as {
          __vue_app__: { config: { globalProperties: { $pinia: { _s: Map<string, Store> } } } }
        }
        const stores = app.__vue_app__.config.globalProperties.$pinia._s
        if (entry === 'tabs') stores.get('layout')?.TOGGLE_LAYOUT_ENTRY('showTabBar')
        else {
          const prefs = stores.get('preferences')
          if (!prefs) throw new Error('Missing preferences')
          prefs.TOGGLE_VIEW_MODE(entry)
          prefs.DISPATCH_EDITOR_VIEW_STATE({ [entry]: prefs[entry] })
        }
      }, mode)
    }
    for (const mode of ['tabs', 'focus', 'typewriter']) {
      const node = page.locator(mode === 'tabs' ? '.tabs-container' : '.editor-wrapper.' + mode).first()
      const visible = await node.isVisible()
      await toggleView(mode)
      await node.waitFor({ state: visible ? 'hidden' : 'visible' })
      await page.waitForTimeout(400)
      await snapshot(mode)
      await toggleView(mode)
      await node.waitFor({ state: visible ? 'visible' : 'hidden' })
      await page.waitForTimeout(400)
    }
  }
  await toggleReadingMode(page)
  await page.locator('.mu-read-only').waitFor()
  await snapshot('reading')
  await toggleReadingMode(page)
  await action('source')
  await page.locator('.source-code .CodeMirror').waitFor()
  await snapshot('source')
  if (compareStates) {
    await dimensions(page, 740, 600)
    await snapshot('source-narrow')
    await dimensions(page, 1120, 800)
    await snapshot('source-restored')
  }
  await action('source')
  await page.locator('.source-code').waitFor({ state: 'detached' })
  await action('toc')
  await page.locator('.side-bar-toc').first().waitFor()
  await snapshot('outline')
  // Confirm that editor focus and visible Markdown markers have settled
  // after the switch, in addition to checking the first rendered frame.
  await page.waitForTimeout(400)
  await snapshot('outline-settled')
  if (compareStates) {
    await checkPalette(page, output, () => action('palette'), () => snapshot('commands'))
  } else {
    await action('palette')
    await page.locator('.commands .command-item').first().waitFor()
    await snapshot('commands')
  }
  await page.keyboard.press('Escape')
  const settings = await session.settings()
  settings.on('pageerror', error => failures.push(error.message))
  await settings.locator('.pref-general h4').first().waitFor()
  await dimensions(settings, 960, 680)
  await snapshot('preferences', settings)
  if (process.env.MDRE_PARITY_PREFERENCES) {
    for (const tab of ['appearance', 'editor', 'files', 'markdown', 'images', 'keybindings']) {
      await settings.evaluate(section => { location.hash = '#/preference/' + section }, tab)
      await settings.locator('.pref-' + tab).first().waitFor()
      await snapshot('preferences-' + tab, settings)
    }
  }
  assert.deepEqual(failures, [])
  writeFileSync(join(output, 'layout.json'), JSON.stringify(measurements, null, 2))
  writeFileSync(join(output, 'timings.json'), JSON.stringify({ launchToHeadingMs: ready }, null, 2))
}

const run = async(): Promise<void> => {
  const [dir, exe] = process.argv.slice(2)
  assert(dir && isAbsolute(dir), 'Specify an absolute output directory outside the repository')
  const path = relative(resolve('../..'), dir)
  assert(isAbsolute(path) || path.startsWith('..\\') || path.startsWith('../'), 'Use a directory outside the repository')
  mkdirSync(dir, { recursive: true })
  const output = mkdtempSync(join(dir, exe ? 'tauri-' : 'electron-'))
  console.log(output)
  const profile = join(output, 'profile')
  mkdirSync(profile)
  if (exe) markWindowsProfile(profile)
  const theme = process.env.MDRE_PARITY_THEME
  writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
    language: process.env.MDRE_PARITY_LANGUAGE || 'zh-CN',
    // A locally launched frozen ASAR has no bundled binaries. Align the switch
    // with the packaged default when explicitly comparing against its Pandoc.
    ...(process.env.MARKTEXT_PANDOC ? { showPandocConvert: true } : {}),
    ...(theme ? { theme, followSystemTheme: false } : {})
  }))
  // The title bar displays the last three directory names. Use one immutable
  // input across launches, with a fresh profile for each process.
  const documentDir = process.env.MDRE_PARITY_SAMPLE ?? join(dir, 'fixtures', '笔记', '旅行')
  assert(relative(dir, documentDir).startsWith('..') === false && !isAbsolute(relative(dir, documentDir)))
  mkdirSync(documentDir, { recursive: true })
  const file = join(documentDir, '旅行笔记.md')
  if (!existsSync(file)) writeFileSync(file, markdown, { flag: 'wx' })
  assert.equal(readFileSync(file, 'utf8'), markdown)
  const start = performance.now()
  let session: Session
  if (!exe) session = await electron(profile, file)
  else if (exactScale) session = await launchPaintWindow(exe, profile, file, deviceScaleFactor)
  else session = await launchWindows(exe, profile, [file])
  try {
    await capture(session, output, start)
  } catch (error) {
    console.error(await session.page.evaluate(() => ({
      state: document.readyState,
      host: !!window.electron,
      text: document.body.innerText.slice(0, 300),
      scripts: Array.from(document.scripts, script => script.src)
    })).catch(() => null))
    await session.page.screenshot({ path: join(output, 'error.png') }).catch(() => {})
    throw error
  } finally {
    await session.close()
  }
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
