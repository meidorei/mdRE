import { expect, test } from '@playwright/test'
import type CodeMirror from 'codemirror'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Page } from 'playwright'
import {
  clickMenuById,
  enterSourceMode,
  exitSourceMode,
  getMarkdownContent,
  launchWithMarkdown,
  makeRoomForOutline,
  openInEditor,
  sendIpcToRenderer,
  sizeEditor
} from './helpers'

const paragraphs = Array.from({ length: 1200 }, (_, i) => `Paragraph ${i} in the source document.`)
paragraphs[0] = '# Opening section'
paragraphs[600] = '# Middle destination'
paragraphs[601] = 'Wrapped marker ' + 'Long text with 中文 for testing reflow. '.repeat(18).trim()
paragraphs[1199] = 'Final paragraph'
const markdown = paragraphs.join('\n\n') + '\n'
const lines = markdown.split('\n').length
const home = process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home'
const end = process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End'
const launch = () => launchWithMarkdown(markdown, {
  windowLayout: { showSideBar: false, showTabBar: true },
  preferences: { autoSave: false, openFilesInNewWindow: false, language: 'en' }
})
const line = (page: Page, text: string) =>
  page.locator('.source-code .CodeMirror-code .CodeMirror-line').filter({ hasText: text })

// Count lines built during the paste, including any full redraw that would
// be invisible to a check of the final DOM. Leave the OS clipboard alone.
const pasteSource = async(page: Page, payload: string) => {
  const painted = await page.locator('.source-code .CodeMirror').evaluate((wrapper, text) => {
    const cm = (wrapper as HTMLElement & { CodeMirror: CodeMirror.Editor }).CodeMirror
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', text)
    let count = 0
    const rendered = () => { count++ }
    cm.on('renderLine', rendered)
    try {
      cm.getInputField().dispatchEvent(new ClipboardEvent('paste', {
        clipboardData, bubbles: true, cancelable: true
      }))
    } finally {
      cm.off('renderLine', rendered)
    }
    return count
  }, payload)
  expect(painted).toBeLessThan(1000)
}

// Compare the user-facing scrollbar with CodeMirror's actual selection and
// measured line range. A moving scrollbar with stale lines must fail too.
const viewport = (page: Page) => page.locator('.source-code').evaluate((outer) => {
  const wrapper = outer.querySelector<HTMLElement & { CodeMirror: CodeMirror.Editor }>('.CodeMirror')
  if (!wrapper) throw new Error('No mounted source editor')
  const cm = wrapper.CodeMirror
  const bounds = outer.getBoundingClientRect()
  const { from, to } = cm.getViewport()
  const top = outer.scrollTop
  const range = outer.scrollHeight - outer.clientHeight
  return {
    lines: cm.lineCount(),
    rendered: to - from,
    workTime: cm.getOption('workTime'),
    workDelay: cm.getOption('workDelay'),
    caret: cm.getCursor().line,
    center: cm.lineAtHeight(bounds.top + bounds.height / 2, 'window'),
    top,
    range,
    remaining: range - top,
    synced: Math.abs(cm.getScrollInfo().top - top) < 2
  }
})

test('long source follows wheel, outer scrollbar and keyboard, then saves and finds the last edit', async() => {
  const { app, page, filePath } = await launch()
  try {
    await enterSourceMode(page, app)
    // MyRE's floating tools inspect the whole hit stack, including elements
    // behind the visible source editor (#4731).
    expect(await page.locator('.source-code').evaluate((pane) => {
      const { left, top, width } = pane.getBoundingClientRect()
      const hits = document.elementsFromPoint(left + width / 2, top + 66)
      return hits.some(node => pane.contains(node)) && !hits.some(node => node.closest('.editor-wrapper'))
    })).toBe(true)
    await line(page, 'Opening section').click()
    await page.keyboard.press(home)
    const initial = await viewport(page)
    expect(initial.lines).toBe(lines)
    expect(initial.rendered).toBeLessThan(200)
    expect(initial.range).toBeGreaterThan(20000)
    expect(initial.caret).toBe(0)
    // Hiding tabs only changes the height, without a window resize.
    await sendIpcToRenderer(app, 'mt::set-view-layout', { showTabBar: false })
    await expect.poll(async() => (await viewport(page)).range).toBeLessThan(initial.range - 10)
    await sendIpcToRenderer(app, 'mt::set-view-layout', { showTabBar: true })
    await expect.poll(async() => (await viewport(page)).range).toBeCloseTo(initial.range, 0)
    await page.mouse.wheel(0, 640)
    await expect.poll(async() => {
      const state = await viewport(page)
      return state.synced && state.top > 100 && state.center > initial.center
    }).toBe(true)

    await page.locator('.source-code').evaluate((outer) => {
      outer.scrollTop = (outer.scrollHeight - outer.clientHeight) / 2
    })
    await expect.poll(async() => {
      const state = await viewport(page)
      return state.synced && Math.abs(state.center - lines / 2) < 50
    }).toBe(true)
    await line(page, 'Wrapped marker').waitFor({ state: 'attached' })

    await page.keyboard.press(end)
    await expect(line(page, 'Final paragraph')).toBeInViewport()
    await expect.poll(() => viewport(page)).toMatchObject({ caret: lines - 1, synced: true })
    expect((await viewport(page)).remaining).toBeLessThan(100)
    // Leave the terminal newline in place while editing the preceding line.
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('End')
    await page.keyboard.type(' viewportNeedle')
    await clickMenuById(app, 'fileSaveMenuItem')
    const expected = markdown.replace('Final paragraph', 'Final paragraph viewportNeedle')
    await expect.poll(async() => (await readFile(filePath, 'utf8')) === expected).toBe(true)
    expect(await getMarkdownContent(page, app)).toBe(expected)

    await page.keyboard.press(home)
    await expect(line(page, 'Opening section')).toBeInViewport()
    await expect.poll(() => viewport(page)).toMatchObject({ caret: 0, synced: true })
    expect((await viewport(page)).top).toBeLessThan(100)
    await exitSourceMode(page, app)
    await sendIpcToRenderer(app, 'mt::editor-edit-action', 'find')
    await page.locator('.search-bar .search input').fill('viewportNeedle')
    await expect(page.locator('.search-bar .search-result')).toContainText('1 / 1')
    await expect(page.locator('.mu-highlight')).toHaveText('viewportNeedle')
    await expect(page.locator('.mu-highlight')).toBeInViewport()
  } finally {
    await app.close()
  }
})

test('outline navigation and wrapping stay aligned across resizes and long/short source tabs', async() => {
  const { app, page, filePath } = await launch()
  try {
    await makeRoomForOutline(app, page)
    await enterSourceMode(page, app)
    await page.locator('.side-bar-toc').getByText('Middle destination', { exact: true }).click()
    const heading = line(page, 'Middle destination')
    const wrapped = line(page, 'Wrapped marker')
    const expectAligned = async() => {
      await expect(heading).toBeInViewport()
      await expect.poll(async() => {
        const offset = await heading.evaluate((node) =>
          node.getBoundingClientRect().top - (node.closest('.source-code')?.getBoundingClientRect().top ?? 0)
        )
        const state = await viewport(page)
        return offset >= -2 && offset < 150 && state.synced && state.caret === 1200
      }).toBe(true)
      await expect(page.locator('.side-bar-toc .is-current > .el-tree-node__content')).toContainText('Middle destination')
    }
    await expectAligned()
    const height = () => wrapped.evaluate((node) => node.getBoundingClientRect().height)
    const wide = await height()
    await sizeEditor(app, page, 760, 800)
    await expect.poll(height).toBeGreaterThan(wide)
    await expectAligned()
    await sizeEditor(app, page, 1600, 800)
    await expect.poll(height).toBeCloseTo(wide, 0)
    await expectAligned()
    for (const codeFontSize of [20, 14]) {
      await page.evaluate(size => {
        window.electron.ipcRenderer.send('mt::set-user-preference', { codeFontSize: size })
      }, codeFontSize)
      await expect(page.locator('.source-code .CodeMirror')).toHaveCSS('font-size', `${codeFontSize}px`)
      await expectAligned()
    }
    const savedTop = (await viewport(page)).top

    const shortPath = join(dirname(filePath), 'short.md')
    await writeFile(shortPath, 'Short source document\n')
    await openInEditor(app, shortPath)
    await expect(line(page, 'Short source document')).toBeInViewport()
    await expect.poll(() => viewport(page)).toMatchObject({ lines: 2, top: 0, range: 0, synced: true })
    await page.locator('.tabs-container > li').filter({ hasText: 'note.md' }).click()
    await expectAligned()
    await expect.poll(async() => Math.abs((await viewport(page)).top - savedTop)).toBeLessThan(2)
    expect(await getMarkdownContent(page, app)).toBe(markdown)
  } finally {
    await app.close()
  }
})

for (const origin of ['editor', 'container'] as const) {
  test(`switching tabs in the same frame preserves the ${origin} scroll and caret`, async() => {
    const { app, page, filePath } = await launch()
    try {
      await enterSourceMode(page, app)
      const shortPath = join(dirname(filePath), 'short.md')
      await writeFile(shortPath, 'Short source document\n')
      await openInEditor(app, shortPath)
      const short = line(page, 'Short source document')
      const original = page.locator('.tabs-container > li').filter({ hasText: 'note.md' })
      await expect(short).toBeInViewport()
      await original.click()
      await line(page, 'Opening section').click()
      await page.keyboard.press(home)
      await expect.poll(() => viewport(page)).toMatchObject({ caret: 0, top: 0, synced: true })

      // Native scroll events run later. Leave before either pane can notify
      // the other, as happens when a navigation key is followed by Ctrl+Tab.
      const top = await page.locator('.source-code').evaluate((outer, origin) => {
        const wrapper = outer.querySelector<HTMLElement & { CodeMirror: CodeMirror.Editor }>('.CodeMirror')
        const tab = Array.from(document.querySelectorAll<HTMLElement>('.tabs-container > li'))
          .find(node => node.textContent?.includes('short.md'))
        if (!wrapper || !tab) throw new Error('Missing source editor or second tab')
        const cm = wrapper.CodeMirror
        if (origin === 'editor') cm.execCommand('goDocEnd')
        else outer.scrollTop = outer.scrollHeight
        const top = origin === 'editor' ? cm.getScrollInfo().top : outer.scrollTop
        tab.click()
        return top
      }, origin)
      expect(top).toBeGreaterThan(20000)
      await expect(short).toBeInViewport()
      await original.click()
      await expect(line(page, 'Final paragraph')).toBeInViewport()
      await expect.poll(async() => {
        const state = await viewport(page)
        return state.synced && state.remaining < 100 && state.caret === (origin === 'editor' ? lines - 1 : 0)
      }).toBe(true)
      expect(await getMarkdownContent(page, app)).toBe(markdown)
    } finally {
      await app.close()
    }
  })
}

test('a distant source caret gets the correct fence context and detached editors stop highlighting', async() => {
  const body = Array.from({ length: 4096 }, () => 'Example line')
  const text = ['~~~', ...body, '# Inside fence', '~~~', '', '# Outside fence', ''].join('\n')
  const { app, page } = await launchWithMarkdown(text, { preferences: { autoSave: false } })
  try {
    await enterSourceMode(page, app)
    await line(page, 'Example line').first().click()
    await page.keyboard.press(end)
    await expect(line(page, 'Outside fence')).toBeInViewport()
    await expect(line(page, 'Outside fence').locator('.cm-header').first()).toBeVisible()
    await expect(line(page, 'Inside fence')).toBeInViewport()
    await expect(line(page, 'Inside fence').locator('.cm-header')).toHaveCount(0)
    expect(await viewport(page)).toMatchObject({ workTime: 6, workDelay: 10 })
    const outgoing = await page.locator('.source-code .CodeMirror').evaluateHandle(wrapper =>
      (wrapper as HTMLElement & { CodeMirror: CodeMirror.Editor }).CodeMirror
    )
    try {
      await exitSourceMode(page, app)
      expect(await outgoing.evaluate(cm => ({
        connected: cm.getWrapperElement().isConnected,
        viewport: cm.getViewport(),
        cursor: cm.getCursor().line,
        markdown: cm.getValue()
      }))).toEqual({
        connected: false,
        viewport: { from: 0, to: 0 },
        cursor: text.split('\n').length - 1,
        markdown: text
      })
    } finally {
      await outgoing.dispose()
    }
  } finally {
    await app.close()
  }
})

test('restoring extra trailing newlines keeps the source caret at the mode handoff', async() => {
  const { app, page } = await launchWithMarkdown(markdown, {
    preferences: { autoSave: false, trimTrailingNewline: 1 }
  })
  try {
    await enterSourceMode(page, app)
    await line(page, 'Opening section').click()
    await page.keyboard.press(end)
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    const literal = markdown + '\n\n'
    expect(await getMarkdownContent(page, app)).toBe(literal)

    const target = paragraphs[500]
    await page.locator('.source-code .CodeMirror').evaluate((wrapper, ch) => {
      const cm = (wrapper as HTMLElement & { CodeMirror: CodeMirror.Editor }).CodeMirror
      cm.setCursor({ line: 1000, ch })
    }, target.length)
    await expect(line(page, target)).toBeInViewport()
    await exitSourceMode(page, app)
    await enterSourceMode(page, app)
    await expect.poll(() => viewport(page)).toMatchObject({ lines: lines + 2, caret: 1000, synced: true })
    await expect(line(page, target)).toBeInViewport()
    await page.keyboard.type(' handoff')
    expect(await getMarkdownContent(page, app)).toBe(literal.replace(target, target + ' handoff'))
    await clickMenuById(app, 'undoMenuItem')
    expect(await getMarkdownContent(page, app)).toBe(literal)
  } finally {
    await app.close()
  }
})

test('deleting a long selection and undoing it restores the entire source and its scroll range', async() => {
  const { app, page } = await launch()
  try {
    await enterSourceMode(page, app)
    await line(page, 'Opening section').click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('Backspace')
    await expect.poll(() => viewport(page)).toMatchObject({ lines: 1, range: 0, top: 0 })
    expect(await getMarkdownContent(page, app)).toBe('')
    await clickMenuById(app, 'undoMenuItem')
    await expect.poll(async() => (await viewport(page)).lines).toBe(lines)
    expect(await getMarkdownContent(page, app)).toBe(markdown)
    await page.keyboard.press(end)
    await expect(line(page, 'Final paragraph')).toBeInViewport()
    await expect.poll(() => viewport(page)).toMatchObject({ caret: lines - 1, synced: true })
    expect((await viewport(page)).rendered).toBeLessThan(200)
  } finally {
    await app.close()
  }
})

test('pasting into a short source shows the new caret, undoes to the short view and saves a second paste', async() => {
  const seed = 'Short note'
  const { app, page, filePath } = await launchWithMarkdown(seed + '\n', { preferences: { autoSave: false } })
  try {
    await enterSourceMode(page, app)
    const { workTime, workDelay } = await viewport(page)
    expect(workTime).toBeGreaterThan(6)
    const paste = async(marker: string) => {
      await line(page, seed).click()
      await page.keyboard.press('End')
      const payload = '\n' + 'row\n'.repeat(2047) + marker
      await pasteSource(page, payload)
      return seed + payload + '\n'
    }

    const first = await paste('First paste end')
    // No navigation key or programmatic scroll should be needed after paste.
    await expect(line(page, 'First paste end')).toBeInViewport()
    await expect.poll(() => viewport(page)).toMatchObject({ lines: 2050, caret: 2048, synced: true, workTime: 6, workDelay: 10 })
    const { top, range } = await viewport(page)
    expect(range).toBeGreaterThan(20000)
    expect(top).toBeGreaterThan(range * 0.95)
    expect(await getMarkdownContent(page, app)).toBe(first)

    await clickMenuById(app, 'undoMenuItem')
    await expect.poll(() => viewport(page)).toMatchObject({ lines: 2, range: 0, top: 0, synced: true, workTime, workDelay })
    expect(await getMarkdownContent(page, app)).toBe(seed + '\n')
    const second = await paste('Second paste 已保存')
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(async() => (await readFile(filePath, 'utf8')) === second).toBe(true)
    await expect(line(page, 'Second paste 已保存')).toBeInViewport()
  } finally {
    await app.close()
  }
})

test('undo and redo keep the caret visible after a large paste in the middle of 800 source lines', async() => {
  const target = 'Undo destination'
  const marker = 'End of the inserted rows'
  const seed = Array.from({ length: 400 }, (_, i) => i === 100 ? target : `Paragraph ${i}`).join('\n\n') + '\n'
  const payload = '\n' + 'row\n'.repeat(2047) + marker
  const pasted = seed.replace(target, target + payload)
  const { app, page } = await launchWithMarkdown(seed, { preferences: { autoSave: false } })
  try {
    await enterSourceMode(page, app)
    await line(page, target).click()
    await page.keyboard.press('End')
    await expect.poll(() => viewport(page)).toMatchObject({ lines: 800, caret: 200 })

    const expectPasted = async() => {
      await expect(line(page, marker)).toBeInViewport()
      await expect.poll(() => viewport(page)).toMatchObject({ lines: 2848, caret: 2248, synced: true })
      expect((await viewport(page)).rendered).toBeLessThan(200)
      expect(await getMarkdownContent(page, app)).toBe(pasted)
    }
    await pasteSource(page, payload)
    await expectPasted()

    // The original document renders all its lines but still scrolls. Undo
    // must reveal the caret without a click or a navigation key to help it.
    await clickMenuById(app, 'undoMenuItem')
    await expect.poll(() => viewport(page)).toMatchObject({ lines: 800, caret: 200 })
    await expect(line(page, target)).toBeInViewport()
    expect(await getMarkdownContent(page, app)).toBe(seed)

    await clickMenuById(app, 'redoMenuItem')
    await expectPasted()
  } finally {
    await app.close()
  }
})
