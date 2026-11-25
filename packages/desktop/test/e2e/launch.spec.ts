import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import { launchElectron, sendIpcToRenderer } from './helpers'

test.describe('Launch mdRE', () => {
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async() => {
    const { app: electronApp, page: firstPage } = await launchElectron()
    app = electronApp
    page = firstPage
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  test('names the window for a new document', async() => {
    const title = process.platform === 'darwin' ? 'Untitled-1' : 'Untitled-1 - mdRE'
    await expect(page).toHaveTitle(title)
  })

  test('shows the app name and version in About', async() => {
    await sendIpcToRenderer(app, 'mt::about-dialog')
    const about = page.locator('.about-dialog')
    await expect(about.locator('.title')).toHaveText('mdRE')
    await expect(about.locator('.text')).toHaveText(/^v\d+\.\d+\.\d+/)
  })
})
