import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import { sizeEditor, clickMenuById, launchWithMarkdown, makeRoomForOutline, sendIpcToRenderer, toggleReadingMode } from './helpers'

const MARKDOWN = '## A\n\n#### B\n\n##### B1\n\n## C\n\n### C1\n\n# D\n\n## D1\n'
const ALL_LABELS = ['A', 'B', 'B1', 'C', 'C1', 'D', 'D1']
const ROOT_LABELS = ['A', 'C', 'D']
const visibleLabels = (page: Page): Promise<string[]> =>
  page.locator('.side-bar-toc .el-tree-node__label:visible').allTextContents()
const command = (app: ElectronApplication, action: 'collapse' | 'expand'): Promise<void> =>
  sendIpcToRenderer(app, 'mt::execute-command-by-id', `view.outline-${action}-all`)
const toggleNode = async(page: Page, label: string): Promise<void> => {
  await page.locator('.side-bar-toc .el-tree-node__content').filter({
    has: page.locator('.el-tree-node__label', { hasText: new RegExp(`^${label}$`) })
  }).locator(':scope > .el-tree-node__expand-icon').click()
}
const clickBulkToggle = async(page: Page): Promise<void> => {
  await page.locator('.outline-toggle').hover()
  await page.locator('.outline-bulk-toggle').click()
}

let app: ElectronApplication
let page: Page

test.beforeEach(async() => {
  ;({ app, page } = await launchWithMarkdown(MARKDOWN, { preferences: { language: 'en' } }))
  await makeRoomForOutline(app, page)
  await expect.poll(() => visibleLabels(page)).toEqual(ALL_LABELS)
})
test.afterEach(async() => { await app?.close() })

test('one button recursively folds all branches and expands hidden descendants', async() => {
  const button = page.locator('.outline-bulk-toggle')
  await expect(button).toHaveCount(1)
  await expect(button).toHaveAccessibleName('Collapse all')
  const expanded = page.locator('.side-bar-toc [aria-expanded="true"] > .el-tree-node__content .el-tree-node__label')
  await expect(expanded).toHaveText(['A', 'B', 'C', 'D'])
  await toggleNode(page, 'B')
  await expect(button).toHaveAccessibleName('Collapse all')
  await clickBulkToggle(page)
  await expect.poll(() => visibleLabels(page)).toEqual(ROOT_LABELS)
  await expect(button).toHaveAccessibleName('Expand all')

  await toggleNode(page, 'A')
  await expect.poll(() => visibleLabels(page)).toEqual(['A', 'B', 'C', 'D'])
  await expect(button).toHaveAccessibleName('Collapse all')
  await command(app, 'expand')
  await expect.poll(() => visibleLabels(page)).toEqual(ALL_LABELS)
  await expect(expanded).toHaveText(['A', 'B', 'C', 'D'])
  await clickBulkToggle(page)
  await clickBulkToggle(page)
  await expect.poll(() => visibleLabels(page)).toEqual(ALL_LABELS)
})

test('bulk folds survive tab switches, content edits and source mode', async() => {
  await command(app, 'collapse')
  await expect.poll(() => visibleLabels(page)).toEqual(ROOT_LABELS)
  await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, MARKDOWN)
  await expect.poll(() => visibleLabels(page)).toEqual(ALL_LABELS)
  await sendIpcToRenderer(app, 'mt::switch-tab-by-index', 0)
  await expect.poll(() => visibleLabels(page)).toEqual(ROOT_LABELS)
  await clickMenuById(app, 'sourceCodeModeMenuItem')
  await expect(page.locator('.source-code .CodeMirror')).toBeVisible()
  await page.evaluate(() => {
    const cm = document.querySelector('.CodeMirror') as Element & {
      CodeMirror: { replaceRange(text: string, pos: { line: number; ch: number }): void }
    }
    cm.CodeMirror.replaceRange('Body\n\n', { line: 2, ch: 0 })
  })
  await expect.poll(() => visibleLabels(page)).toEqual(ROOT_LABELS)
  await command(app, 'expand')
  await expect.poll(() => visibleLabels(page)).toEqual(ALL_LABELS)
  await command(app, 'collapse')
  await expect.poll(() => visibleLabels(page)).toEqual(ROOT_LABELS)
  await clickMenuById(app, 'sourceCodeModeMenuItem')
  await expect.poll(() => visibleLabels(page)).toEqual(ROOT_LABELS)
})

test('commands reveal a hidden outline without modifying or scrolling the document', async() => {
  const editor = page.locator('.mu-editor')
  const heading = editor.locator('.mu-atx-heading').first()
  await heading.locator('.mu-plain-text').click()
  await expect(heading).toHaveClass(/mu-active/)
  const before = await editor.evaluate(el => ({ html: el.innerHTML, scroll: el.scrollTop }))
  await clickMenuById(app, 'tocMenuItem')
  await page.mouse.move(1200, 500)
  await expect(page.locator('.outline-body')).toBeHidden()
  for (let i = 0; i < 2; i++) await command(app, 'collapse')
  await expect.poll(() => visibleLabels(page)).toEqual(ROOT_LABELS)
  expect(await editor.evaluate(el => ({ html: el.innerHTML, scroll: el.scrollTop }))).toEqual(before)
  await expect(page.locator('.tabs-container > li.active')).not.toHaveClass(/unsaved/)
  await toggleReadingMode(page)
  await command(app, 'expand')
  await expect.poll(() => visibleLabels(page)).toEqual(ALL_LABELS)
})

test('command palette exposes both actions without default shortcuts', async() => {
  await sendIpcToRenderer(app, 'mt::show-command-palette')
  const collapse = page.locator('.commands > li').filter({ hasText: 'Outline: Collapse All' })
  const expand = page.locator('.commands > li').filter({ hasText: 'Outline: Expand All' })
  await expect(collapse).toBeVisible()
  await expect(expand).toBeVisible()
  await expect(collapse.locator('kbd')).toHaveCount(0)
  await expect(expand.locator('kbd')).toHaveCount(0)
  await collapse.click()
  await expect.poll(() => visibleLabels(page)).toEqual(ROOT_LABELS)
})

test('floating toolbar stays inside the card and supports keyboard activation', async() => {
  await sendIpcToRenderer(app, 'mt::user-preference', { tocPosition: 'left' })
  await expect(page.locator('.outline-resizer')).toBeVisible()
  await sizeEditor(app, page, 850, 800)
  await clickMenuById(app, 'tocMenuItem')
  await page.mouse.move(800, 500)
  const outline = page.locator('.document-outline')
  await expect(outline).toHaveClass(/is-floating/)
  await expect(page.locator('.outline-body')).toBeHidden()
  await page.locator('.outline-toggle').focus()
  const button = page.locator('.outline-bulk-toggle')
  await expect(button).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(button).toBeFocused()
  await expect(button).toHaveCSS('outline-width', '2px')
  for (const [target, size] of [['.outline-toggle', '18px'], ['.outline-bulk-toggle', '16px']]) {
    await expect(page.locator(target)).toHaveCSS('width', '32px')
    await expect(page.locator(target)).toHaveCSS('height', '32px')
    await expect(page.locator(target + ' svg')).toHaveCSS('width', size)
  }
  const card = await page.locator('.outline-body').boundingBox()
  const bounds = await button.boundingBox()
  expect(card && bounds && bounds.x >= card.x && bounds.x + bounds.width <= card.x + card.width).toBe(true)
  await expect.poll(async() => {
    const card = await page.locator('.outline-body').boundingBox()
    const button = await page.locator('.outline-bulk-toggle').boundingBox()
    const firstRow = await page.locator('.side-bar-toc .el-tree-node__content').first().boundingBox()
    if (!card || !button || !firstRow) return null
    return [Math.round(button.y - card.y), Math.round(firstRow.y - button.y - button.height)]
  }).toEqual([8, 8])
  await page.keyboard.press('Enter')
  await expect.poll(() => visibleLabels(page)).toEqual(ROOT_LABELS)
  await expect(outline).toHaveClass(/is-visible/)
  await page.keyboard.press('Space')
  await expect.poll(() => visibleLabels(page)).toEqual(ALL_LABELS)
})

test('arrow keys skip every descendant of a collapsed heading in both directions', async() => {
  const roots = page.locator('.side-bar-toc .el-tree > .el-tree-node')
  const first = roots.first()
  const second = roots.nth(1)
  await toggleNode(page, 'A')
  await expect.poll(() => visibleLabels(page)).toEqual(['A', 'C', 'C1', 'D', 'D1'])
  await first.focus()
  await page.keyboard.press('ArrowDown')
  await expect(second).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(first).toBeFocused()

  await toggleNode(page, 'A')
  await expect.poll(() => visibleLabels(page)).toEqual(ALL_LABELS)
  await first.focus()
  await page.keyboard.press('ArrowDown')
  const child = first.locator('.el-tree-node').first()
  await expect(child).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(child.locator('.el-tree-node')).toBeFocused()
})

test('left and right navigate and fold the focused branch without jumping to it', async() => {
  const tree = page.locator('.side-bar-toc .el-tree')
  const focused = tree.locator('.el-tree-node:focus > .el-tree-node__content')
  const current = tree.locator('.is-current > .el-tree-node__content')
  await tree.getByText('C1', { exact: true }).click()
  await expect(current).toHaveText('C1')
  await tree.locator('.el-tree-node').first().focus()
  await page.keyboard.press('ArrowDown')
  await expect(focused).toHaveText('B')
  await page.keyboard.press('ArrowLeft')
  await expect.poll(() => visibleLabels(page)).toEqual(['A', 'B', 'C', 'C1', 'D', 'D1'])
  await expect(focused).toHaveText('B')
  await page.keyboard.press('ArrowLeft')
  await expect(focused).toHaveText('A')
  await page.keyboard.press('ArrowRight')
  await expect(focused).toHaveText('B')
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => visibleLabels(page)).toEqual(ALL_LABELS)
  await expect(focused).toHaveText('B')
  await page.keyboard.press('ArrowRight')
  await expect(focused).toHaveText('B1')
  await page.keyboard.press('ArrowLeft')
  await expect(focused).toHaveText('B')
  await expect(current).toHaveText('C1')
})

test('Enter and Space jump to the focused heading', async() => {
  const tree = page.locator('.side-bar-toc .el-tree')
  const current = tree.locator('.is-current > .el-tree-node__content')
  for (const [key, heading] of [['Enter', 'B1'], ['Space', 'C1']]) {
    await tree.getByRole('treeitem', { name: heading, exact: true }).focus()
    await page.keyboard.press(key)
    await expect(current).toHaveText(heading)
    await expect.poll(() => visibleLabels(page)).toEqual(ALL_LABELS)
  }
})

test('a leaf gains and loses its branch when a sibling changes level', async() => {
  await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, '# One\n\n# Two\n')
  const parent = page.locator('.side-bar-toc .el-tree > .el-tree-node').first()
  const roots = page.locator('.side-bar-toc .el-tree > .el-tree-node')
  await expect(roots).toHaveCount(2)
  await page.locator('.mu-editor h1').last().click()
  await clickMenuById(app, 'heading2MenuItem')
  await expect(roots).toHaveCount(1)
  await expect(parent).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(() => visibleLabels(page)).toEqual(['One', 'Two'])
  await command(app, 'collapse')
  await expect.poll(() => visibleLabels(page)).toEqual(['One'])
  await command(app, 'expand')
  await expect.poll(() => visibleLabels(page)).toEqual(['One', 'Two'])

  await page.locator('.mu-editor h2').click()
  await clickMenuById(app, 'heading1MenuItem')
  await expect(roots).toHaveCount(2)
  await expect(parent).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('.outline-bulk-toggle')).toBeDisabled()
  await expect.poll(() => visibleLabels(page)).toEqual(['One', 'Two'])
})

test('flat outlines disable the button and heading-free documents show an empty pane', async() => {
  await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, '# One\n\n# Two\n')
  await expect.poll(() => visibleLabels(page)).toEqual(['One', 'Two'])
  await expect(page.locator('.outline-bulk-toggle')).toBeDisabled()
  await expect(page.locator('.side-bar-toc .el-tree-node[aria-expanded="true"]')).toHaveCount(0)
  await expect(page.locator('.side-bar-toc .el-tree-node__children')).toHaveCount(0)
  await command(app, 'collapse')
  await expect.poll(() => visibleLabels(page)).toEqual(['One', 'Two'])
  await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, 'Plain paragraph')
  await expect(page.locator('.outline-empty')).toBeVisible()
  await expect(page.locator('.outline-bulk-toggle')).toBeHidden()
  await command(app, 'expand')
  await expect(page.locator('.outline-empty')).toBeVisible()
})
