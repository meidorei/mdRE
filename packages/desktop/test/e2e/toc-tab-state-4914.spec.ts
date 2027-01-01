import { expect, test } from '@playwright/test'
import type CodeMirror from 'codemirror'
import type { ElectronApplication, Page } from 'playwright'
import {
  clickMenuById, enterSourceMode, exitSourceMode, launchWithMarkdown, makeRoomForOutline,
  pressHistoryShortcut, sendIpcToRenderer
} from './helpers'

const MARKDOWN = '# A\n\n## B\n\n### B1\n\n#### B2\n\n## C\n\n### C1\n'
const ALL_LABELS = ['A', 'B', 'B1', 'B2', 'C', 'C1']

const visibleLabels = (page: Page): Promise<string[]> =>
  page.locator('.side-bar-toc .el-tree-node__label:visible').allTextContents()

const toggleNode = async(page: Page, label: string): Promise<void> => {
  const content = page.locator('.side-bar-toc .el-tree-node__content').filter({
    has: page.locator('.el-tree-node__label', { hasText: new RegExp(`^${label}$`) })
  })
  await content.locator(':scope > .el-tree-node__expand-icon').click()
}

const switchTab = async(app: ElectronApplication, page: Page, index: number): Promise<void> => {
  await sendIpcToRenderer(app, 'mt::switch-tab-by-index', index)
  await expect(page.locator('.tabs-container > li').nth(index)).toHaveClass(/active/)
}

test.describe('TOC state belongs to each open tab (#4914)', () => {
  let app: ElectronApplication
  let page: Page
  let filePath: string

  test.beforeEach(async() => {
    const launched = await launchWithMarkdown(MARKDOWN)
    app = launched.app
    page = launched.page
    filePath = launched.filePath
    await makeRoomForOutline(app, page)
    await expect.poll(() => visibleLabels(page)).toEqual(ALL_LABELS)
  })

  test.afterEach(async() => {
    if (app) await app.close()
  })

  test('restores opposite nested states for tabs with identical headings', async() => {
    await toggleNode(page, 'B')
    await expect.poll(() => visibleLabels(page)).toEqual(['A', 'B', 'C', 'C1'])

    await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, MARKDOWN)
    await expect.poll(() => visibleLabels(page)).toEqual(ALL_LABELS)
    await toggleNode(page, 'B1')
    await toggleNode(page, 'C')
    await expect.poll(() => visibleLabels(page)).toEqual(['A', 'B', 'B1', 'C'])

    for (let i = 0; i < 3; i++) {
      await switchTab(app, page, 0)
      await expect.poll(() => visibleLabels(page)).toEqual(['A', 'B', 'C', 'C1'])
      await switchTab(app, page, 1)
      await expect.poll(() => visibleLabels(page)).toEqual(['A', 'B', 'B1', 'C'])
    }

    await toggleNode(page, 'A')
    await expect.poll(() => visibleLabels(page)).toEqual(['A'])
    await switchTab(app, page, 0)
    await switchTab(app, page, 1)
    await expect.poll(() => visibleLabels(page)).toEqual(['A'])
    await toggleNode(page, 'A')
    await expect.poll(() => visibleLabels(page)).toEqual(['A', 'B', 'B1', 'C'])
  })

  test('renaming a heading keeps its row and saves the fold under the new name', async() => {
    const labels = page.locator('.side-bar-toc .el-tree-node__label')
    const heading = page.locator('.mu-editor h2').first()
    await heading.click()
    await page.keyboard.press('End')
    const row = await labels.nth(1).elementHandle()
    if (!row) throw new Error('Expected the B outline entry')
    await page.keyboard.insertText('2 **计划**')
    const renamed = ['A', 'B2 计划', 'B1', 'B2', 'C', 'C1']
    await expect.poll(() => visibleLabels(page)).toEqual(renamed)
    await expect(labels.nth(1).locator('strong')).toHaveText('计划')
    await expect(labels.nth(1)).toHaveAttribute('title', 'B2 计划')
    await expect(labels.nth(1)).toHaveAttribute('data-toc-key', '["b2-计划",0]')
    expect(await row.evaluate(el => el.isConnected && el.textContent)).toBe('B2 计划')
    await pressHistoryShortcut(app, page, 'undo')
    await expect.poll(() => visibleLabels(page)).toEqual(ALL_LABELS)
    await expect(labels.nth(1)).toHaveAttribute('data-toc-key', '["b",0]')
    await pressHistoryShortcut(app, page, 'redo')
    await expect.poll(() => visibleLabels(page)).toEqual(renamed)
    expect(await row.evaluate(el => el.isConnected && el.textContent)).toBe('B2 计划')
    await row.dispose()

    await toggleNode(page, 'B2 计划')
    const folded = ['A', 'B2 计划', 'C', 'C1']
    await expect.poll(() => visibleLabels(page)).toEqual(folded)
    await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, MARKDOWN)
    await expect.poll(() => visibleLabels(page)).toEqual(ALL_LABELS)
    await switchTab(app, page, 0)
    await expect.poll(() => visibleLabels(page)).toEqual(folded)
    await toggleNode(page, 'B2 计划')
    await expect.poll(() => visibleLabels(page)).toEqual(renamed)
  })

  for (const folded of ['B', 'C']) {
    test(`the fold follows ${folded} when the first section takes the second section's name`, async() => {
      const before = folded === 'B' ? ['A', 'B', 'C', 'C1'] : ['A', 'B', 'B1', 'B2', 'C']
      const renamed = before.map(label => label === 'B' ? 'C' : label)
      await toggleNode(page, folded)
      await expect.poll(() => visibleLabels(page)).toEqual(before)

      const first = page.locator('.mu-editor h2').first()
      await first.click()
      await page.keyboard.press('End')
      await page.keyboard.press('Shift+ArrowLeft')
      await page.keyboard.insertText('C')
      const headings = page.locator('.side-bar-toc .el-tree-node__label:visible').filter({ hasText: /^C$/ })
      await expect(headings).toHaveCount(2)
      await expect(headings.first()).toHaveAttribute('data-toc-key', '["c",0]')
      await expect(headings.last()).toHaveAttribute('data-toc-key', '["c",1]')
      await expect.poll(() => visibleLabels(page)).toEqual(renamed)

      await pressHistoryShortcut(app, page, 'undo')
      await expect.poll(() => visibleLabels(page)).toEqual(before)
      await pressHistoryShortcut(app, page, 'redo')
      await expect.poll(() => visibleLabels(page)).toEqual(renamed)
      await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, MARKDOWN)
      await expect.poll(() => visibleLabels(page)).toEqual(ALL_LABELS)
      await switchTab(app, page, 0)
      await expect.poll(() => visibleLabels(page)).toEqual(renamed)
    })
  }

  for (const selection of ['paragraph end', 'next heading', 'source mode']) {
    test(`deleting the first folded section leaves its namesake expanded (${selection})`, async() => {
      const markdown = '# 章节\n\n## 甲\n\n第一段\n\n# 章节\n\n## 乙\n\n第二段\n'
      await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, markdown)
      await expect.poll(() => visibleLabels(page)).toEqual(['章节', '甲', '章节', '乙'])
      await page.locator('.side-bar-toc .el-tree-node__expand-icon').first().click()
      await expect.poll(() => visibleLabels(page)).toEqual(['章节', '章节', '乙'])

      if (selection === 'source mode') {
        await enterSourceMode(page, app)
        await page.locator('.CodeMirror').evaluate(el => {
          const cm = (el as HTMLElement & { CodeMirror: CodeMirror.Editor }).CodeMirror
          cm.replaceRange('', { line: 0, ch: 0 }, { line: 6, ch: 0 })
        })
        await exitSourceMode(page, app)
      } else {
        const mac = process.platform === 'darwin'
        if (selection === 'next heading') {
          await page.locator('.mu-editor h1').last().click()
          await page.keyboard.press(mac ? 'Meta+ArrowLeft' : 'Home')
        } else {
          await page.locator('.mu-editor .mu-paragraph-content').first().click()
          await page.keyboard.press(mac ? 'Meta+ArrowRight' : 'End')
        }
        await page.keyboard.press(mac ? 'Meta+Shift+ArrowUp' : 'Control+Shift+Home')
        await page.keyboard.press('Backspace')
      }
      await expect(page.locator('.mu-editor h1')).toHaveCount(1)
      await expect(page.locator('.mu-editor h2')).toContainText('乙')
      await expect(page.locator('.side-bar-toc .el-tree > .el-tree-node')).toHaveAttribute('aria-expanded', 'true')
      await expect.poll(() => visibleLabels(page)).toEqual(['章节', '乙'])

      await switchTab(app, page, 0)
      await expect.poll(() => visibleLabels(page)).toEqual(ALL_LABELS)
      await switchTab(app, page, 1)
      await expect.poll(() => visibleLabels(page)).toEqual(['章节', '乙'])
    })
  }

  for (const folded of [0, 1]) {
    test(`deleting the first of two identical sections in source mode with section ${folded + 1} folded`, async() => {
      const section = '# Chapter\n\n## Details\n\nSame text\n\n'
      await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, section.repeat(2).trimEnd() + '\n')
      const roots = page.locator('.side-bar-toc .el-tree > .el-tree-node')
      await expect(roots).toHaveCount(2)
      await roots.nth(folded).locator(':scope > .el-tree-node__content .el-tree-node__expand-icon').click()
      await expect(roots.nth(folded)).toHaveAttribute('aria-expanded', 'false')

      await enterSourceMode(page, app)
      await page.locator('.CodeMirror').evaluate(el => {
        const cm = (el as HTMLElement & { CodeMirror: CodeMirror.Editor }).CodeMirror
        cm.setSelection({ line: 0, ch: 0 }, { line: 6, ch: 0 })
        cm.focus()
      })
      await page.keyboard.press('Backspace')
      const expanded = String(folded !== 1)
      const checkHistory = async(): Promise<void> => {
        await pressHistoryShortcut(app, page, 'undo')
        await expect(roots).toHaveCount(2)
        await expect(roots.first()).toHaveAttribute('aria-expanded', 'true')
        await expect(roots.last()).toHaveAttribute('aria-expanded', expanded)
        await pressHistoryShortcut(app, page, 'redo')
        await expect(roots).toHaveCount(1)
        await expect(roots).toHaveAttribute('aria-expanded', expanded)
      }
      await expect(roots).toHaveCount(1)
      await expect(roots).toHaveAttribute('aria-expanded', expanded)
      await checkHistory()
      await exitSourceMode(page, app)
      await expect(roots).toHaveAttribute('aria-expanded', expanded)
      await expect(page.locator('.mu-editor h1')).toHaveCount(1)
      await page.locator('.mu-editor h2').click()
      await checkHistory()
    })
  }

  test('keeps folds separate from document contents without dirtying the document', async() => {
    await toggleNode(page, 'B')
    const state = await page.evaluate(() => {
      const root = document.querySelector('#app') as Element & {
        __vue_app__: { config: { globalProperties: { $pinia: {
          _s: Map<string, {
            currentFile: { tocCollapsedKeys?: string[]; isSaved: boolean; markdown: string }
          }>
        } } } }
      }
      const store = root.__vue_app__.config.globalProperties.$pinia._s.get('editor')
      if (!store) throw new Error('Editor store is unavailable')
      return {
        collapsed: store.currentFile.tocCollapsedKeys,
        saved: store.currentFile.isSaved,
        markdown: store.currentFile.markdown
      }
    })
    expect(state.collapsed).toHaveLength(1)
    expect(state.saved).toBe(true)
    expect(state.markdown.trim()).toBe(MARKDOWN.trim())

    await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, MARKDOWN)
    await expect.poll(() => visibleLabels(page)).toEqual(ALL_LABELS)
  })

  test('keeps folds through outline visibility and editor mode changes', async() => {
    await toggleNode(page, 'B')
    const folded = ['A', 'B', 'C', 'C1']
    await clickMenuById(app, 'tocMenuItem')
    await page.mouse.move(1200, 500)
    await expect(page.locator('.outline-body')).toBeHidden()
    await clickMenuById(app, 'tocMenuItem')
    await expect.poll(() => visibleLabels(page)).toEqual(folded)

    await clickMenuById(app, 'sourceCodeModeMenuItem')
    await expect(page.locator('.source-code .CodeMirror')).toBeVisible()
    await expect.poll(() => visibleLabels(page)).toEqual(folded)
    await clickMenuById(app, 'sourceCodeModeMenuItem')
    await expect(page.locator('.source-code .CodeMirror')).toHaveCount(0)
    await expect.poll(() => visibleLabels(page)).toEqual(folded)
  })

  test('starts expanded when a closed file is reopened', async() => {
    await toggleNode(page, 'B')
    const originalId = await page.locator('.tabs-container > li.active').getAttribute('data-id')
    await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, '# Another document\n')
    await expect.poll(() => visibleLabels(page)).toEqual(['Another document'])
    await switchTab(app, page, 0)
    await expect.poll(() => visibleLabels(page)).toEqual(['A', 'B', 'C', 'C1'])
    await sendIpcToRenderer(app, 'mt::editor-close-tab')
    await expect(page.locator('.tabs-container > li')).toHaveCount(1)

    await page.evaluate(pathname => {
      window.electron.ipcRenderer.send('mt::open-file', pathname, {})
    }, filePath)
    await expect.poll(() => visibleLabels(page)).toEqual(ALL_LABELS)
    await expect(page.locator('.tabs-container > li.active')).not.toHaveAttribute('data-id', originalId ?? '')
  })
})
