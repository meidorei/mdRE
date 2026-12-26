import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { clickMenuById, launchElectron, openProjectFolder, sendIpcToRenderer, openInEditor as openFile, readApplicationMenu, clickMenuByLabel } from './helpers'

const expectTabBar = async(app: ElectronApplication, page: Page, visible: boolean) => {
  await expect(page.locator('.editor-tabs')).toBeVisible({ visible })
  await expect.poll(async() => (await readApplicationMenu(app)).getMenuItemById('tabBarMenuItem')?.checked).toBe(visible)
}


test.describe('Issue #5581 tab bar visibility', () => {
  let app: ElectronApplication
  let page: Page
  let directory: string

  test.beforeEach(async() => {
    directory = mkdtempSync(path.join(tmpdir(), 'marktext-5581-'))
    for (const filename of ['first.md', 'second.md']) {
      writeFileSync(path.join(directory, filename), `# ${filename}\n`)
    }
    const launched = await launchElectron([path.join(directory, 'first.md')], { windowLayout: { showTabBar: true },
      preferences: {
        language: 'en',
        restoreLayoutState: true,
        openFilesInNewWindow: false,
        openFilesInPreviewMode: false
      }
    })
    app = launched.app
    page = launched.page
    await expect(page.locator('.tabs-container > li')).toHaveCount(1)
  })

  test.afterEach(async() => {
    if (app) await app.close()
    if (directory) rmSync(directory, { recursive: true, force: true })
  })

  for (const remaining of [0, 1]) {
    test(`hidden tab bar stays hidden after closing to ${remaining} files and reopening`, async() => {
      const tabs = page.locator('.tabs-container > li')
      await openFile(app, path.join(directory, 'second.md'))
      await expect(tabs).toHaveCount(2)
      await clickMenuById(app, 'tabBarMenuItem')
      await expectTabBar(app, page, false)

      for (let count = 2; count > remaining; count--) {
        await sendIpcToRenderer(app, 'mt::editor-close-tab')
        await expect(tabs).toHaveCount(count - 1)
      }
      if (remaining === 0) await expect(page.locator('.recent-files-projects')).toBeVisible()
      await expectTabBar(app, page, false)

      await openFile(app, path.join(directory, 'first.md'))
      await expect(tabs).toHaveCount(1)
      await openFile(app, path.join(directory, 'second.md'))
      await expect(tabs).toHaveCount(2)
      await expectTabBar(app, page, false)

      await clickMenuById(app, 'tabBarMenuItem')
      await expectTabBar(app, page, true)
    })
  }

  test('new tabs and opening folders preserve the selected visibility', async() => {
    await clickMenuById(app, 'tabBarMenuItem')
    await expectTabBar(app, page, false)

    const fileMenu = (await readApplicationMenu(app)).items.find(item => item.label === 'File')
    expect(fileMenu?.submenu?.some(item => item.label === 'New Tab')).toBe(true)
    await clickMenuByLabel(app, 'New Tab')
    await expect(page.locator('.tabs-container > li')).toHaveCount(2)
    await expectTabBar(app, page, false)

    await openProjectFolder(app, page, directory, path.join(directory, 'first.md'))
    await expectTabBar(app, page, false)

    await clickMenuById(app, 'tabBarMenuItem')
    await expectTabBar(app, page, true)
    await openFile(app, path.join(directory, 'second.md'))
    await expect(page.locator('.tabs-container > li')).toHaveCount(2)
    await expectTabBar(app, page, true)
  })
})
