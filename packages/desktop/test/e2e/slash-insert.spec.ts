import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import type { Page } from 'playwright'
import {
  expectNoRendererErrors, getMarkdownContent, launchWithMarkdown, openInEditor,
  pressHistoryShortcut, pressHostKey, sendIpcToRenderer
} from './helpers'

const primary = process.platform === 'darwin' ? 'meta' : 'control'
const quick = (page: Page) => page.locator('.mu-quick-insert')

const beforeLast = async(page: Page, index = 0) => {
  await page.locator('.mu-paragraph-content').nth(index).click()
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowLeft')
}

const findOnly = async(page: Page, query: string, label: string) => {
  await page.keyboard.type('/')
  await page.keyboard.insertText(query)
  const menu = quick(page)
  await expect(menu).toBeInViewport()
  await expect(menu.locator('.item')).toHaveCount(1)
  await expect(menu.locator('.item.active')).toHaveAttribute('data-label', label)
}

test('inline slash commands preserve surrounding text, history, tabs and saved Markdown', async() => {
  const { app, page, filePath } = await launchWithMarkdown('前🙂文后\n', {
    preferences: { language: 'zh-CN', autoSave: false, openFilesInNewWindow: false },
    windowLayout: { showTabBar: true }
  })
  try {
    await beforeLast(page)
    await findOnly(page, 'link', 'link')
    await expect(quick(page).locator('.item .big-title')).toHaveText('超链接')
    await expect(quick(page).locator('.item .short-cut')).toContainText('L')
    await page.keyboard.press('Enter')
    const paragraph = page.locator('.mu-paragraph-content').first()
    await expect(paragraph).toHaveText('前🙂文[]()后')
    await pressHistoryShortcut(app, page, 'undo')
    await expect(paragraph).toHaveText('前🙂文/link后')
    await pressHistoryShortcut(app, page, 'redo')
    await expect(paragraph).toHaveText('前🙂文[]()后')
    await page.keyboard.insertText('./notes.md#目标')
    const markdown = '前🙂文[](./notes.md#目标)后\n'
    await expect(quick(page)).not.toBeInViewport()
    expect(await getMarkdownContent(page, app)).toBe(markdown)
    await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, '# Other\n')
    await expect(page.locator('.tabs-container li')).toHaveCount(2)
    await page.locator('.tabs-container li').first().click()
    await expect(paragraph).toContainText('前🙂文')
    await pressHostKey(app, page, 'S', [primary])
    await expect.poll(() => readFileSync(filePath, 'utf8')).toBe(markdown)
    await pressHostKey(app, page, 'W', [primary])
    await expect(page.locator('.tabs-container li')).toHaveCount(1)
    await openInEditor(app, filePath)
    await expect(page.locator('.tabs-container li')).toHaveCount(2)
    await expect(paragraph).toContainText('前🙂文')
    expect(await getMarkdownContent(page, app)).toBe(markdown)
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('clicking an inline format or an image preserves the insertion point', async() => {
  const { app, page } = await launchWithMarkdown('加粗。\n\n示例。\n', { preferences: { language: 'en' } })
  try {
    await beforeLast(page)
    await findOnly(page, '粗体', 'strong')
    await quick(page).locator('.item').click()
    await page.keyboard.insertText('内容')
    await expect(page.locator('.mu-paragraph-content').first()).toHaveText('加粗**内容**。')
    await beforeLast(page, 1)
    await findOnly(page, '图片', 'image')
    await quick(page).locator('.item').click()
    await expect(page.locator('.mu-image-selector input.src')).toBeFocused()
    await page.keyboard.press('Escape')
    expect(await getMarkdownContent(page, app)).toBe('加粗**内容**。\n\n示例![]()。\n')
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('the format toolbar and slash menu share icons without clipping link delimiters', async() => {
  const { app, page } = await launchWithMarkdown('word\n\n参阅。\n', { preferences: { language: 'zh-CN' } })
  try {
    await page.locator('.mu-paragraph-content').first().click()
    await page.keyboard.press('Home')
    await page.keyboard.press('Shift+End')
    const tools = page.locator('.mu-format-picker .item')
    await expect(tools.first()).toBeInViewport()
    await expect(tools.locator('.icon > svg[aria-hidden="true"]')).toHaveCount(11)
    const linkPath = await page.locator('.mu-format-picker .item.link svg path').getAttribute('d')
    if (!linkPath) throw new Error('Missing toolbar link path')
    await page.locator('.mu-format-picker .item.strong .icon').click()
    await expect.poll(() => getMarkdownContent(page, app)).toBe('**word**\n\n参阅。\n')

    await beforeLast(page, 1)
    await page.keyboard.type('/')
    const menu = quick(page)
    await expect(menu).toBeInViewport()
    await expect(menu.locator('[data-label="link"] svg path')).toHaveAttribute('d', linkPath)
    for (const label of ['auto-link', 'anchor-link', 'reference-link', 'reference-image', 'link-definition']) {
      const icon = menu.locator(`[data-label="${label}"] .icon-container .icon`)
      await expect(icon.locator('svg')).toHaveAttribute('viewBox', '0 0 16 16')
      expect(await icon.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
    await page.keyboard.insertText('自动链接')
    await menu.locator('.item.active .icon').click()
    await expect(page.locator('.mu-paragraph-content').nth(1)).toHaveText('参阅<>。')
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('slash search does not steal input inside URLs or run stale items', async() => {
  const { app, page } = await launchWithMarkdown('访问。\n\n结尾\n')
  try {
    await beforeLast(page)
    await page.keyboard.type('https://example.org/link')
    await expect(quick(page)).not.toBeInViewport()
    await beforeLast(page, 1)
    await page.keyboard.type('/link')
    await expect(quick(page)).toBeInViewport()
    await page.keyboard.press('Escape')
    await expect(quick(page)).not.toBeInViewport()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('/zzzzz')
    await expect(quick(page).locator('.no-result')).toBeInViewport()
    await expect(quick(page).locator('.item.active')).toHaveCount(0)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(page.locator('.mu-link')).toHaveCount(0)
    expect(await getMarkdownContent(page, app)).toContain('访问https://example.org/link。\n\n结/link尾\n\n/zzzzz')
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('inserting a block in the middle keeps the two original halves and supports undo', async() => {
  const { app, page } = await launchWithMarkdown('前后\n')
  try {
    await beforeLast(page)
    await findOnly(page, 'h2', 'atx-heading 2')
    await page.keyboard.press('Enter')
    await expect(page.locator('h2.mu-atx-heading')).toHaveCount(1)
    await expect(page.locator('.mu-paragraph-content')).toHaveText(['前', '后'])
    await pressHistoryShortcut(app, page, 'undo')
    await expect(page.locator('.mu-paragraph-content')).toHaveText(['前/h2后'])
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('pinyin resolves full names, initials and heading numbers as the user types', async() => {
  const { app, page } = await launchWithMarkdown('示例：。\n', { preferences: { language: 'zh-CN' } })
  try {
    await beforeLast(page)
    const menu = quick(page)
    for (const [query, label] of [
      ['lianjie', 'link'],
      ['clj', 'link'],
      ['tp', 'image'],
      ['biaoge', 'table'],
      ['bt2', 'atx-heading 2'],
      ['jiacu', 'strong']
    ]) {
      await page.keyboard.type('/' + query)
      await expect(menu).toBeInViewport()
      await expect(menu.locator('.item')).toHaveCount(1)
      await expect(menu.locator('.item.active')).toHaveAttribute('data-label', label)
      if (query === 'jiacu') break
      await page.keyboard.press('Escape')
      for (let i = 0; i <= query.length; i++) await page.keyboard.press('Backspace')
      await expect(menu).not.toBeInViewport()
    }
    await page.keyboard.press('Enter')
    await page.keyboard.insertText('完成')
    expect(await getMarkdownContent(page, app)).toBe('示例：**完成**。\n')
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('headings and table cells only offer inline commands', async() => {
  const { app, page } = await launchWithMarkdown('# 标题\n\n| A | B |\n| --- | --- |\n| 左右 | 另一格 |\n')
  try {
    for (const leaf of [
      page.locator('.mu-atxheading-content').first(),
      page.locator('.mu-table-cell-content').filter({ hasText: /^左.*右$/ })
    ]) {
      await leaf.click()
      await page.keyboard.press('End')
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.type('/')
      await expect(quick(page)).toBeInViewport()
      await expect(quick(page).locator('[data-label="table"], [data-label="atx-heading 1"]')).toHaveCount(0)
      await page.keyboard.type('jc')
      await page.keyboard.press('Enter')
      await page.keyboard.insertText('内容')
      await expect(leaf).toContainText('**内容**')
    }
    const markdown = await getMarkdownContent(page, app)
    expect(markdown).toContain('# 标**内容**题')
    expect(markdown).toContain('左**内容**右')
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('a pinyin table command only splits a sentence when dimensions are confirmed', async() => {
  const { app, page } = await launchWithMarkdown('前后\n')
  try {
    await beforeLast(page)
    await findOnly(page, 'bg', 'table')
    await page.keyboard.press('Enter')
    const picker = page.locator('.mu-table-picker')
    const paragraphs = page.locator('.mu-paragraph-content')
    await expect(picker).toBeInViewport()
    await expect(paragraphs).toHaveText(['前/bg后'])
    await page.keyboard.press('Escape')
    await expect(picker).not.toBeInViewport()
    await expect(paragraphs).toHaveText(['前/bg后'])
    await page.keyboard.press('Backspace')
    await page.keyboard.type('g')
    await quick(page).locator('[data-label="table"]').click()
    const cell = picker.locator('.mu-table-picker-cell[data-row="2"][data-column="1"]')
    await cell.hover()
    await cell.click()
    await expect(page.locator('table .mu-table-cell-content')).toHaveCount(6)
    await expect(paragraphs).toHaveText(['前', '后'])
    await pressHistoryShortcut(app, page, 'undo')
    await expect(page.locator('table .mu-table-cell-content')).toHaveCount(0)
    await expect(paragraphs).toHaveText(['前/bg后'])
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('special links and enabled block extensions save their Markdown delimiters', async() => {
  const { app, page, filePath } = await launchWithMarkdown('联系。\n\n参阅。\n\n第一句\n\n第二句\n', {
    preferences: { language: 'zh-CN', autoSave: false, fancyLists: true, multilineBlockquote: true }
  })
  try {
    await beforeLast(page)
    await findOnly(page, '邮箱', 'auto-link')
    await page.keyboard.press('Enter')
    await page.keyboard.insertText('reader@example.org')
    await beforeLast(page, 1)
    await findOnly(page, 'mdlj', 'anchor-link')
    await page.keyboard.press('Enter')
    await page.keyboard.insertText('目标')

    for (const [text, query, label, content] of [
      ['第一句', 'lmlb', 'roman-list', '罗马编号'],
      ['第二句', 'dhyy', 'multiline-quote', '多行引用']
    ]) {
      await page.locator('.mu-paragraph-content', { hasText: text }).click()
      await page.keyboard.press('End')
      await findOnly(page, query, label)
      await page.keyboard.press('Enter')
      await page.keyboard.insertText(content)
    }
    await pressHostKey(app, page, 'S', [primary])
    const saved = () => readFileSync(filePath, 'utf8').replaceAll('\r\n', '\n')
    await expect.poll(saved).toContain('>>>\n多行引用\n>>>')
    expect(saved()).toContain('联系<reader@example.org>。\n\n参阅[](#目标)。')
    expect(saved()).toContain('第一句\n\ni. 罗马编号\n\n第二句')
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})
