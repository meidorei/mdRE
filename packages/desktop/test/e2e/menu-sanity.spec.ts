import { expect, test } from '@playwright/test'
import type { ElectronApplication } from 'playwright'
import { launchElectron, waitForMenuReady, readApplicationMenu } from './helpers'

test.describe('Application menu wiring', () => {
  let app: ElectronApplication

  test.beforeAll(async() => {
    const { app: electronApp } = await launchElectron([], {
      preferences: { theme: 'dracula', followSystemTheme: false }
    })
    app = electronApp
    await waitForMenuReady(app)
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  test('Top-level menu has the expected categories', async() => {
    const labels = (await readApplicationMenu(app)).items.map(item => item.label)
    expect(labels.length).toBeGreaterThanOrEqual(5)
  })

  test('Known menu IDs are registered', async() => {
    const expected = [
      'heading1MenuItem',
      'heading2MenuItem',
      'heading3MenuItem',
      'quoteBlockMenuItem',
      'codeFencesMenuItem',
      'bulletListMenuItem',
      'orderListMenuItem',
      'taskListMenuItem',
      'horizontalLineMenuItem',
      'mathBlockMenuItem',
      'paragraphMenuItem',
      'strongMenuItem',
      'emphasisMenuItem',
      'inlineCodeMenuItem',
      'strikeMenuItem',
      'highlightMenuItem',
      'underlineMenuItem',
      'superscriptMenuItem',
      'subscriptMenuItem',
      'inlineMathMenuItem',
      'sourceCodeModeMenuItem',
      'typewriterModeMenuItem',
      'focusModeMenuItem',
      'sideBarMenuItem',
      'tabBarMenuItem',
      'tocMenuItem',
      'autoSaveMenuItem',
      'dark',
      'light',
      'follow-system-theme'
    ]
    const menu = await readApplicationMenu(app)
    const themeMenu = menu.getMenuItemById('themeMenu')?.submenu
    expect(themeMenu?.filter(item => item.type === 'radio').map(item => item.id)).toEqual(['light', 'dark'])
    expect(menu.getMenuItemById('dark')).toMatchObject({ checked: true, enabled: true, label: 'Dark' })
    expect(menu.getMenuItemById('light')).toMatchObject({ checked: false, enabled: true, label: 'Light' })
    expect(menu.getMenuItemById('dracula')).toBeUndefined()
    expect(menu.getMenuItemById('nord')).toBeUndefined()
    const present = expected.map((id) => !!menu.getMenuItemById(id))
    expected.forEach((id, idx) => {
      expect(present[idx], `menu id "${id}" should exist`).toBe(true)
    })
  })
})
