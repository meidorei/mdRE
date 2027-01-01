import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import { makeRoomForOutline, launchWithMarkdown, clickMenuById } from './helpers'

const DOC = '# A\n\n## B\n\n### B1\n\n## C\n'

// Resolve translucent and mixed theme colors in the same context as the tree.
const themeColors = (page: Page) =>
  page.locator('.side-bar-toc').evaluate(panel => {
    const probe = document.createElement('span')
    panel.appendChild(probe)
    const color = (name: string) => {
      probe.style.color = `var(--${name})`
      return getComputedStyle(probe).color
    }
    const colors = {
      tree: color('sideBarColor'), icon: color('sideBarIconColor'),
      heading: color('ui-ink'), child: color('editorColor'),
      hover: color('ui-rest'), current: color('ui-selected'), focus: color('ui-focus')
    }
    probe.remove()
    return colors
  })

test.describe('#5094 TOC follows the active theme', () => {
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async() => {
    const launched = await launchWithMarkdown(DOC, {
      windowLayout: { showSideBar: true },
      preferences: { theme: 'dark', followSystemTheme: false, tocPosition: 'left' }
    })
    app = launched.app
    page = launched.page
    await makeRoomForOutline(app, page)
    await expect(page.locator('.side-bar-toc .el-tree-node__label')).toHaveText(['A', 'B', 'B1', 'C'])
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  test('heading labels and expand arrows use the active theme colors', async() => {
    const tree = page.locator('.side-bar-toc .el-tree')
    const labels = tree.locator('.el-tree-node__label')
    await labels.last().click()
    await expect(tree.locator('.is-current > .el-tree-node__content')).toHaveText('C')
    const seen: string[] = []

    for (const theme of ['dark', 'light']) {
      await clickMenuById(app, theme)
      await expect(page.locator('#ag-theme')).toHaveAttribute('data-theme', theme)
      const colors = await themeColors(page)
      await expect(tree).toHaveCSS('color', colors.tree)
      await expect(labels.first()).toHaveCSS('color', colors.heading)
      await expect(labels.nth(1)).toHaveCSS('color', colors.child)
      await expect(labels.nth(1)).not.toHaveCSS('color', 'rgb(96, 98, 102)')
      await expect(tree.locator('.el-tree-node__expand-icon').first()).toHaveCSS('color', colors.icon)
      seen.push(colors.child)
    }

    expect(seen[0]).not.toBe(seen[1])
  })

  test('reopening a branch keeps focus separate from hover and the current heading', async() => {
    await clickMenuById(app, 'dark')
    await expect(page.locator('#ag-theme')).toHaveAttribute('data-theme', 'dark')
    await expect(page.locator('html')).not.toHaveClass(/theme-reveal/)
    const colors = await themeColors(page)
    const tree = page.locator('.side-bar-toc .el-tree')
    const parent = tree.locator(':scope > .el-tree-node')
    const row = parent.locator(':scope > .el-tree-node__content')
    const arrow = row.locator('.el-tree-node__expand-icon')
    const current = tree.locator('.is-current > .el-tree-node__content')
    const focused = tree.locator('.el-tree-node:focus-visible > .el-tree-node__content')

    await tree.getByText('B1', { exact: true }).click()
    await expect(current).toHaveText('B1')
    await arrow.click()
    await expect(current).toHaveText('A')
    await arrow.click()
    await expect(current).toHaveText('B1')
    await row.hover()
    await expect(row).toHaveCSS('background-color', colors.hover)
    await page.locator('.outline-title').hover()
    await expect(parent).toBeFocused()
    await expect(row).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(current).toHaveCSS('background-color', colors.current)

    await page.keyboard.press('ArrowDown')
    await expect(focused).toHaveText('B')
    await expect(focused).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(focused).toHaveCSS('outline-style', 'solid')
    await expect(focused).toHaveCSS('outline-color', colors.focus)
    await expect(current).toHaveText('B1')
    for (const theme of ['light', 'dark']) {
      await clickMenuById(app, theme)
      await expect(page.locator('#ag-theme')).toHaveAttribute('data-theme', theme)
      await expect(page.locator('html')).not.toHaveClass(/theme-reveal/)
      const palette = await themeColors(page)
      await expect(focused).toHaveText('B')
      await expect(focused).toHaveCSS('outline-color', palette.focus)
      await expect(focused).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(current).toHaveText('B1')
      await expect(current).toHaveCSS('background-color', palette.current)
    }
    await page.keyboard.press('ArrowDown')
    await expect(focused).toHaveText('B1')
    await expect(focused).toHaveCSS('background-color', colors.current)
    await expect(focused).toHaveCSS('outline-color', colors.focus)
  })
})

test('keyboard navigation continues after the first scroll in a new theme', async() => {
  const body = 'A paragraph for scrolling.\n\n'.repeat(36)
  const { app, page } = await launchWithMarkdown(`# A\n\n${body}## B\n\n## C\n\n${body}`, {
    preferences: { theme: 'dark', followSystemTheme: false, tocPosition: 'left' }
  })
  try {
    await makeRoomForOutline(app, page)
    const tree = page.locator('.side-bar-toc .el-tree')
    const focused = tree.locator('.el-tree-node:focus-visible > .el-tree-node__content')
    const current = tree.locator('.is-current > .el-tree-node__content')
    await page.locator('.outline-bulk-toggle').focus()
    await page.keyboard.press('Tab')
    await expect(focused).toHaveText('A')
    await page.keyboard.press('ArrowDown')
    await expect(focused).toHaveText('B')
    await clickMenuById(app, 'light')
    await expect(page.locator('#ag-theme')).toHaveAttribute('data-theme', 'light')
    await expect(page.locator('html')).not.toHaveClass(/theme-reveal/)
    await expect(focused).toHaveText('B')
    await page.keyboard.press('Enter')
    await expect(page.locator('.mu-editor h2').first()).toBeInViewport()
    await expect(current).toHaveText('B')
    await expect(focused).toHaveText('B')
    await page.keyboard.press('ArrowDown')
    await expect(focused).toHaveText('C')
    await page.keyboard.press('Space')
    await expect(current).toHaveText('C')
    await expect(focused).toHaveText('C')
    await expect(tree.locator('[role="treeitem"][tabindex="0"]')).toHaveCount(1)
    await page.keyboard.press('Tab')
    await expect(page.locator('.outline-resizer')).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(focused).toHaveText('C')
  } finally {
    await app.close()
  }
})
