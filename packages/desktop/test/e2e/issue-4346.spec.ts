// Regression guard for issue #4346: Cannot destructure property
// 'bulletMarkerOrDelimiter' of 'block2.children[0]' as it is undefined.
//
// Adjacent-stack reproduction covers the same null-block-guard family the
// original stack lives in (Muya.dispatchChange -> getMarkdown ->
// ExportMarkdown.generate). The bug surface is list/backspace mutation in
// packages/muyajs/lib/contentState/ + packages/muyajs/lib/utils/exportMarkdown.js.
import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import {
  launchWithMarkdown,
  placeCaretInEditor,
  pressHostKey,
  setSourceMarkdown,
  clearRendererErrors,
  expectNoRendererErrors
} from './helpers'
import { pasteFromMemory } from './clipboardHelpers'

test.describe('Issue #4346: list-block null guards', () => {
  let app: ElectronApplication
  let page: Page

  test.beforeEach(async() => {
    const launched = await launchWithMarkdown('# Repro\n\ntarget\n', { suppressErrorDialog: true })
    app = launched.app
    page = launched.page
    await placeCaretInEditor(page)
    await clearRendererErrors(app)
  })

  test.afterEach(async() => {
    if (app) await app.close()
  })

  test('select-all delete inside a single-item list does not crash', async() => {
    await setSourceMarkdown(page, app, '# Doc\n\n- only item\n')
    const item = page.locator('.editor-component li span.mu-paragraph-content')
    await expect(item).toHaveText('only item')
    await item.click()
    await pressHostKey(app, page, 'A', [process.platform === 'darwin' ? 'meta' : 'control'])
    await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toContain('only item')
    await page.keyboard.press('Delete')
    await expect(page.locator('.editor-component')).not.toContainText('only item')
    await page.keyboard.type(' ok', { delay: 10 })
    await expect(page.locator('.editor-component')).toContainText('ok')
    await page.waitForTimeout(300)
    await expectNoRendererErrors(app)
  })

  test('backspace through every list item until list is empty does not crash', async() => {
    await setSourceMarkdown(page, app, '# Doc\n\n- a\n- b\n- c\n')
    const items = page.locator('.editor-component li span.mu-paragraph-content')
    await expect(items).toHaveCount(3)
    await expect(items.last()).toHaveText('c')
    await items.last().click()
    await page.keyboard.press('End')
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('Backspace')
      await page.waitForTimeout(20)
    }
    await page.keyboard.type('x', { delay: 10 })
    await expect(page.locator('.editor-component li')).toHaveCount(0)
    await expect(page.locator('.editor-component')).toContainText('x')
    await page.waitForTimeout(300)
    await expectNoRendererErrors(app)
  })

  test('task list to bullet list transitions do not crash', async() => {
    await setSourceMarkdown(page, app, '# Doc\n\n- [ ] task one\n- [x] task two\n- regular item\n')
    const items = page.locator('.editor-component li span.mu-paragraph-content')
    await expect(items).toHaveCount(3)
    await expect(items.last()).toHaveText('regular item')
    await items.last().click()
    await page.keyboard.press('Home')
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press('Backspace')
      await page.waitForTimeout(15)
    }
    await page.keyboard.type('z', { delay: 5 })
    await expect(page.locator('.editor-component')).toContainText('z')
    await page.waitForTimeout(300)
    await expectNoRendererErrors(app)
  })

  test('paste HTML with empty list does not crash', async() => {
    const html = '<p>Before</p><ul></ul><ul><li></li></ul><ol></ol><p>After</p>'
    await expect(page.locator('.editor-component span.mu-paragraph-content')).toHaveText('target')
    await pasteFromMemory(app, page, 'plain text fallback', html)
    await expect(page.locator('.editor-component')).toContainText('Before')
    await expect(page.locator('.editor-component')).toContainText('After')
    await page.keyboard.type(' more', { delay: 5 })
    await expect(page.locator('.editor-component')).toContainText('After more')
    await page.waitForTimeout(300)
    await expectNoRendererErrors(app)
  })
})
