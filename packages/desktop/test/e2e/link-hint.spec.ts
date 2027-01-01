import { expect, test } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { getMarkdownContent, launchWithMarkdown, toggleReadingMode } from './helpers'

const documentWithLinks = [
  '# 常用快捷键',
  '[说明](#常用快捷键)',
  '[说明](./文档/使用%20指南.md#快捷键)',
  '[说明](https://example.org/help?section=keys#shortcut)',
  '正文'
].join('\n\n') + '\n'

test('identical labels preview their destinations without changing the Markdown or the selection', async() => {
  const { app, page } = await launchWithMarkdown(documentWithLinks, { preferences: { language: 'zh-CN' } })
  try {
    const links = page.locator('span.mu-link')
    const hint = page.locator('.link-hint')
    await expect(links).toHaveCount(3)
    const text = page.locator('.mu-paragraph-content').last()
    await text.click()
    const before = await getMarkdownContent(page, app)
    const selection = () => page.evaluate(() => {
      const sel = window.getSelection()
      return [sel?.anchorNode?.textContent, sel?.anchorOffset, sel?.isCollapsed]
    })
    const caret = await selection()
    const bounds = await links.first().boundingBox()
    await links.first().hover()
    await expect(hint).toHaveText('本文 · 常用快捷键')
    await links.nth(1).hover()
    await expect(hint).toHaveText('文档 · 文档/使用 指南.md › 快捷键')
    await links.last().hover()
    await expect(hint).toHaveText('网页 · example.org')
    await expect(page.locator('.mu-link-tools-container')).toBeHidden()
    expect(await selection()).toEqual(caret)
    expect(await links.first().boundingBox()).toEqual(bounds)
    await page.keyboard.press('Escape')
    await expect(hint).toBeHidden()

    await links.nth(1).click()
    const source = page.locator('.mu-link-in-bracket.mu-remove')
    await expect(source).toContainText('指南.md#快捷键')
    await text.hover()
    await links.nth(1).hover()
    await page.waitForTimeout(250)
    await expect(hint).toBeHidden()
    await text.click()
    await expect(source).toBeHidden()
    expect(await getMarkdownContent(page, app)).toBe(before)

    await toggleReadingMode(page)
    await expect(page.locator('.mu-read-only')).toBeVisible()
    await links.first().hover()
    await expect(hint).toHaveText('本文 · 常用快捷键')
    await expect(page.locator('.mu-front-button')).toBeHidden()
    await text.hover()
    await expect(hint).toBeHidden()
    await links.first().focus()
    await page.keyboard.press('Tab')
    await expect(links.nth(1)).toBeFocused()
    await expect(hint).toHaveText('文档 · 文档/使用 指南.md › 快捷键')
  } finally {
    await app.close()
  }
})

test('hiding link popups also hides the destination hint', async() => {
  const { app, page } = await launchWithMarkdown(documentWithLinks, { preferences: { hideLinkPopup: true } })
  try {
    await page.locator('span.mu-link').last().hover()
    await page.waitForTimeout(500)
    await expect(page.locator('.mu-link-tools-container')).toBeHidden()
    await expect(page.locator('.link-hint')).toBeHidden()
  } finally {
    await app.close()
  }
})

test('a document hint matches the file and heading opened in reading mode', async() => {
  const { app, page, filePath } = await launchWithMarkdown('[查看](./README.md#常用快捷键)\n', {
    preferences: { language: 'zh-CN', defaultOpenMode: 'read' }
  })
  try {
    const filler = '段落\n\n'.repeat(50)
    writeFileSync(join(dirname(filePath), 'README.md'), '# 使用指南\n\n' + filler + '## 常用快捷键\n\n' + filler)
    await expect(page.locator('.mu-read-only')).toBeVisible()
    const link = page.locator('.mu-link')
    await link.hover()
    await expect(page.locator('.link-hint')).toHaveText('文档 · README.md › 常用快捷键')
    await link.click()
    await expect(page.locator('.link-hint')).toBeHidden()
    await expect(page.locator('.mu-read-only h2')).toContainText('常用快捷键')
    await expect(page.locator('.mu-read-only h2')).toBeInViewport()
  } finally {
    await app.close()
  }
})

test('revealing a long link in a table preserves the original column width', async() => {
  const { app, page } = await launchWithMarkdown(
    'Before\n\n| Name | Other |\n| --- | --- |\n| [Guide](./docs/very-long-name.md#chapter-three) | Text |\n'
  )
  try {
    const cell = page.locator('.mu-table-inner td').filter({ has: page.locator('.mu-link') })
    const width = () => cell.evaluate(element => element.getBoundingClientRect().width)
    const initial = await width()
    await cell.locator('.mu-link').click()
    await expect(cell.locator('.mu-link-in-bracket')).toBeVisible()
    expect(await width()).toBeCloseTo(initial, 0)
    await page.locator('.mu-paragraph-content').first().click()
    await expect(cell.locator('.mu-link-in-bracket')).toBeHidden()
    expect(await width()).toBeCloseTo(initial, 0)
  } finally {
    await app.close()
  }
})

test('a link hint is dismissed when a reading tab reloads changed content', async() => {
  const { app, page, filePath } = await launchWithMarkdown('[guide](old.md)\n', {
    preferences: { defaultOpenMode: 'read' }
  })
  try {
    await page.locator('.mu-link').hover()
    await expect(page.locator('.link-hint')).toHaveText('Document · old.md')
    writeFileSync(filePath, 'Updated document\n')
    await expect(page.locator('.editor-component')).toContainText('Updated document', { timeout: 8000 })
    await expect(page.locator('.link-hint')).toBeHidden()
  } finally {
    await app.close()
  }
})
