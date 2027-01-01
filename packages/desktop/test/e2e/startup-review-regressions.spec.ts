import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import type CodeMirror from 'codemirror'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ApplicationState } from '../../src/shared/types/applicationState'
import {
  clickMenuById, enterSourceMode, exitSourceMode, forwardArguments, launchElectron, makeRoomForOutline,
  sendIpcToRenderer, sizeEditor
} from './helpers'
import { windowsSession } from '../parity/specHost'
import { sessionDialogs } from '../parity/sessionDialogs'
import { windowMetrics } from '../parity/geometry'

let directory: string
let profile: string
const running = new Set<ElectronApplication>()

test.beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'mt-review-regression-'))
  profile = join(directory, 'profile')
})
test.afterEach(async() => {
  for (const app of running) await app.close()
  running.clear()
  rmSync(directory, { recursive: true, force: true })
})

const readState = (): ApplicationState =>
  JSON.parse(readFileSync(join(profile, 'state', 'application-state.json'), 'utf8'))

const launch = async(markdown: string, preferences: Record<string, unknown> = {}) => {
  const pathname = join(directory, 'original.md')
  writeFileSync(pathname, markdown)
  const result = await launchElectron([pathname], {
    userDataDir: profile,
    preferences: { language: 'en', autoSave: false, ...preferences },
    suppressErrorDialog: true
  })
  running.add(result.app)
  return { ...result, pathname }
}

const restart = async(app: ElectronApplication) => {
  await app.close()
  running.delete(app)
  const result = await launchElectron([], { userDataDir: profile, suppressErrorDialog: true })
  running.add(result.app)
  return result
}

test('Save As releases the original path so a second-instance request can reopen it', async() => {
  const { app, pathname } = await launch('Original disk text', { openFilesInNewWindow: false })
  const destination = join(windowsSession(app) ? profile : directory, 'renamed.md')
  await sessionDialogs(app, { saves: [destination] })
  await sendIpcToRenderer(app, 'mt::editor-ask-file-save-as')
  await expect
    .poll(() => readState().session.windows[0].documents[0].resource)
    .toMatchObject({
      kind: 'file',
      location: { path: destination }
    })

  const other = join(directory, 'other.md')
  writeFileSync(other, 'Another editor window')
  const opened = app.waitForEvent('window')
  await forwardArguments(app, '--new-window', other)
  const second = await opened
  await expect(second.getByRole('textbox', { name: 'Document', exact: true })).toContainText(
    'Another editor window'
  )
  await forwardArguments(app, pathname)
  await expect
    .poll(() =>
      readState().session.windows.flatMap((window) =>
        window.documents.flatMap((document) =>
          document.resource.kind === 'file' ? [document.resource.location.path] : []
        )
      )
    )
    .toContain(pathname)
})

test('editing without a final newline still captures the current rendered view', async() => {
  const { page } = await launch('Original text', { trimTrailingNewline: 0 })
  const changed = 'Changed without a final newline'
  await page.getByRole('textbox', { name: 'Document', exact: true }).fill(changed)
  await expect.poll(() => readState().session.windows[0].documents[0].content.kind).toBe('recovery')
  const digest = createHash('sha256').update(changed).digest('hex')
  await expect
    .poll(() => readState().session.windows[0].documents[0].view?.contentSha256)
    .toBe(digest)
  expect(readState().session.windows[0].documents[0].view?.renderedSelection).not.toBeNull()
})

test('source scrolling is checkpointed and restored from the visible outer container', async() => {
  const markdown = Array.from(
    { length: 200 },
    (_, index) => `Line ${index} for source scrolling`
  ).join('\n')
  const { app, page } = await launch(markdown)
  await enterSourceMode(page, app)
  const outer = page.locator('.source-code')
  await outer.evaluate((element) => {
    element.scrollTop = 480
  })
  await outer.dispatchEvent('scroll')
  await expect.poll(() => outer.evaluate((element) => element.scrollTop)).toBe(480)
  await expect
    .poll(() => readState().session.windows[0].documents[0].view?.sourceScrollTopPx)
    .toBe(480)
  const restored = await restart(app)
  await expect(restored.page.locator('.source-code')).toBeVisible()
  await expect
    .poll(() => restored.page.locator('.source-code').evaluate((element) => element.scrollTop))
    .toBe(480)
})

const navigateWrappedSource = async() => {
  // Most preceding lines are initially offscreen. CodeMirror underestimates
  // how often these full-width characters wrap in a narrow editor.
  const paragraphs = Array.from({ length: 1200 }, (_, i) => `${i} ${'中'.repeat(120)}`)
  paragraphs[0] = '# Opening section'
  paragraphs[600] = '# Middle destination'
  const { app, page } = await launch(paragraphs.join('\n\n') + '\n')
  await makeRoomForOutline(app, page)
  await enterSourceMode(page, app)
  const heading = page.locator('.side-bar-toc').getByText('Middle destination', { exact: true })
  if (!await heading.isVisible()) await clickMenuById(app, 'tocMenuItem')
  await heading.click()
  return { app, page }
}

const expectAligned = async(view: Page) => {
  // CodeMirror can have a hidden measurement copy while the actual line
  // is still offscreen. Check the displayed code and its 50px top inset.
  const line = view.locator('.source-code .CodeMirror-code .CodeMirror-line').filter({ hasText: 'Middle destination' })
  await expect(line).toBeInViewport()
  await expect.poll(() => line.evaluate(node => {
    const outer = node.closest('.source-code')
    if (!outer) throw new Error('Missing source scroll container')
    return Math.abs(node.getBoundingClientRect().top - outer.getBoundingClientRect().top - 50)
  })).toBeLessThan(2)
}

test('wrapped source keeps its reading line after outline navigation, reflow and restart', async() => {
  const { app, page } = await navigateWrappedSource()
  await expectAligned(page)
  await sizeEditor(app, page, 760, 800)
  await expectAligned(page)
  await expect.poll(() => readState().session.windows[0].documents[0].view?.sourceScrollAnchor?.line)
    .toBe(1200)
  const restored = await restart(app)
  await expectAligned(restored.page)
})

test('resizing during a source outline jump keeps the destination through restart', async() => {
  const { app, page } = await navigateWrappedSource()
  await page.waitForFunction(() => (document.querySelector('.source-code')?.scrollTop ?? 0) > 1)
  await sizeEditor(app, page, 760, 800)
  await expectAligned(page)
  await expect.poll(() => readState().session.windows[0].documents[0].view?.sourceScrollAnchor?.line)
    .toBe(1200)
  const restored = await restart(app)
  await expectAligned(restored.page)
})

test('an explicit TOC position preference moves the live outline and survives restart', async() => {
  const { app, page } = await launch('# Outline position\n', { tocPosition: 'left' })
  await expect(page.locator('.document-outline')).not.toHaveClass(/is-right/)
  const opened = app.waitForEvent('window')
  await page.evaluate(() => window.electron.ipcRenderer.send('mt::open-setting-window'))
  const settings = await opened
  await settings.locator('.pref-sidebar input').fill('tocPosition')
  await settings.locator('.pref-autocomplete').getByText('Default table of contents position', { exact: true }).click()
  const select = settings.locator('.pref-select-item').filter({
    has: settings.getByRole('combobox', { name: 'Default table of contents position', exact: true })
  })
  await select.locator('.el-select__wrapper').click()
  await settings.getByRole('option', { name: 'Right', exact: true }).click()
  await expect(page.locator('.document-outline')).toHaveClass(/is-right/)
  await expect.poll(() => readState().session.windows[0].layout.outline.position).toBe('right')
  const restored = await restart(app)
  await expect(restored.page.locator('.document-outline')).toHaveClass(/is-right/)
})


test('switching editing modes retains each mode reading position across restart', async() => {
  const markdown = Array.from({ length: 150 }, (_, index) => `Paragraph ${index} for reading state.\n`).join('\n')
  const { app, page } = await launch(markdown)
  const rendered = page.getByRole('textbox', { name: 'Document', exact: true })
  await rendered.click()
  await page.keyboard.press('Meta+ArrowDown')
  await page.keyboard.press('Shift+ArrowUp')
  await rendered.evaluate((element) => { element.scrollTop = 1200 })
  await rendered.dispatchEvent('scroll')
  await expect.poll(() => readState().session.windows[0].documents[0].view?.renderedScrollTopPx).toBe(1200)
  await enterSourceMode(page, app)
  await page.locator('.source-code .CodeMirror').evaluate((element) => {
    const cm = (element as unknown as Element & { CodeMirror: CodeMirror.Editor }).CodeMirror
    cm.setSelection({ line: 50, ch: 1 }, { line: 52, ch: 3 }, { scroll: false })
  })
  await page.locator('.source-code').evaluate((element) => { element.scrollTop = 480 })
  await page.locator('.source-code').dispatchEvent('scroll')
  await expect.poll(() => readState().session.windows[0].documents[0].view?.sourceScrollTopPx).toBe(480)
  await exitSourceMode(page, app)
  await expect.poll(() => rendered.evaluate((element) => element.scrollTop)).toBe(1200)
  await enterSourceMode(page, app)
  await expect.poll(() => page.locator('.source-code').evaluate((element) => element.scrollTop)).toBe(480)
  const restored = await restart(app)
  await expect.poll(() => restored.page.locator('.source-code').evaluate((element) => element.scrollTop)).toBe(480)
  await exitSourceMode(restored.page, restored.app)
  await expect.poll(() => restored.page.getByRole('textbox', { name: 'Document', exact: true }).evaluate((element) => element.scrollTop)).toBe(1200)
})


test('a fast resize before maximizing retains normal bounds across restart', async() => {
  test.skip(process.platform === 'linux' && process.env.CI === 'true',
    'The CI Xvfb session has no window manager for native maximization.')
  const { app, page } = await launch('Geometry state')
  const size = { width: 875, height: 700 }
  let normalBounds = size
  if (windowsSession(app)) {
    await windowMetrics(app, { x: 20, y: 20, ...size })
    await page.evaluate(() => window.electron.windowControl.maximize())
  } else {
    const resized = await app.evaluate(({ BrowserWindow }, size) => {
      const native = BrowserWindow.getAllWindows()[0]
      const normal = native.getNormalBounds.bind(native)
      native.getNormalBounds = () => native.isMaximized()
        ? { x: 0, y: 0, width: 1200, height: 800 }
        : normal()
      native.setSize(size.width, size.height)
      const frame = { bounds: normal(), content: native.getContentSize() }
      native.emit('resized')
      native.maximize()
      native.emit('maximize')
      return frame
    }, size)
    // At fractional DPI the Windows frame can be a DIP larger than the
    // content. Keep the immediate resize/maximize in one main-process turn.
    if (process.platform === 'win32') {
      expect(resized.content).toEqual([size.width, size.height])
      normalBounds = resized.bounds
    }
  }
  await expect.poll(() => readState().session.windows[0].geometry).toMatchObject({ normalBounds, maximized: true })
  const restored = await restart(app)
  await restored.page.evaluate(() => window.electron.windowControl.unmaximize())
  await expect.poll(() => readState().session.windows[0].geometry).toMatchObject({ normalBounds, maximized: false })
  await expect.poll(async() => (await windowMetrics(restored.app)).bounds).toMatchObject(normalBounds)
})
