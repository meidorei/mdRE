import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import { launchWithMarkdown, sendIpcToRenderer } from './helpers'

test.describe('Command palette', () => {
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async() => {
    const launched = await launchWithMarkdown('# Palette\n', {
      preferences: { language: 'en' }
    })
    app = launched.app
    page = launched.page
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  test('IPC opens the palette', async() => {
    await sendIpcToRenderer(app, 'mt::show-command-palette')
    // The el-dialog renders a search input. It may be teleported outside
    // the .command-palette wrapper; locate by the search-wrapper or input.search.
    const searchInput = page.locator('.search-wrapper input.search, input.search').first()
    await expect(searchInput).toBeVisible({ timeout: 5000 })
    await expect(searchInput).toBeFocused()
    // Ctrl+Shift+P may be released after the dialog takes focus.
    const items = page.locator('.command-palette .command-item')
    await expect(items.first()).toBeVisible()
    await expect(items.first()).not.toHaveClass(/active/)
    await searchInput.dispatchEvent('keyup', { key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true })
    await expect(items.first()).not.toHaveClass(/active/)
    await searchInput.press('ArrowDown')
    await expect(items.first()).toHaveClass(/active/)
  })

  test('Escape closes the palette', async() => {
    await page.keyboard.press('Escape')
    await page.waitForFunction(
      () => {
        const inputs = document.querySelectorAll('input.search')
        for (const i of inputs) {
          const r = i.getBoundingClientRect()
          if (r.width > 0 && r.height > 0) return false
        }
        return true
      },
      null,
      { timeout: 5000 }
    )
  })

  test('opens both bundled guides in reading mode', async() => {
    const palette = page.locator('.command-palette')
    for (const [label, filename] of [
      ['User Guide', 'README.md'],
      ['Markdown Syntax', 'MARKDOWN_SYNTAX.md']
    ]) {
      await sendIpcToRenderer(app, 'mt::show-command-palette')
      const command = palette.getByText(label, { exact: true })
      await expect(command).toBeVisible()
      await expect(palette.getByText('Check for Updates', { exact: true })).toHaveCount(0)
      await command.click()
      await expect.poll(() => page.title()).toContain(filename)
      await expect(page.locator('.mu-read-only')).toBeVisible()
    }
  })
})
