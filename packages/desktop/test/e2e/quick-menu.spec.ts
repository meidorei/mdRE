import { expect, test } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PANDOC_EXPORT_FORMATS } from '../../src/shared/pandocFormats'
import type { MenuTemplate } from '../../src/shared/types/menu'
import { titleMenu } from '../../src/renderer/src/components/titleBar/titleMenu'
import { sessionDialogs } from '../parity/sessionDialogs'
import { enterSourceMode, expectNoRendererErrors, launchWithMarkdown, profilePath, toggleReadingMode } from './helpers'

test.skip(process.platform === 'darwin', 'macOS uses the native application menu')

test('the title bar offers document commands, export and preferences with the current shortcuts', async() => {
  const { app, page } = await launchWithMarkdown('# Quick menu\n', {
    preferences: { language: 'en', titleBarStyle: 'custom', showPandocConvert: true },
    userDataFiles: { 'keybindings.json': JSON.stringify({ 'file.save': 'Ctrl+Shift+F9' }) },
    suppressErrorDialog: true
  })
  try {
    const trigger = page.getByRole('button', { name: 'Application Menu' })
    const menu = page.getByRole('menu', { name: 'Application Menu' })
    const item = (name: string) => menu.getByRole('menuitem', { name, exact: true })
    const original = await page.evaluate(() => window.electron.ipcRenderer.invoke('mt::menu::application-items'))
    const ids = (items: MenuTemplate): number[] => items.flatMap(entry => {
      if (entry.type === 'separator') return []
      if (entry.submenu) return ids(entry.submenu)
      return entry.commandId === undefined ? [] : [entry.commandId]
    })
    const expected = ids(original.filter(entry => entry.id !== 'themeMenu'))
    expect(new Set(ids(titleMenu(original)))).toEqual(new Set(expected))
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await trigger.click()
    const entries = ['New Tab', 'Open File...', 'Save', 'Export', 'File', 'Edit', 'View', 'Window', 'Help', 'Command Palette', 'Preferences']
    await expect(menu.getByRole('menuitem')).toHaveCount(entries.length)
    for (const name of entries) {
      await expect(item(name)).toBeVisible()
    }
    await expect(item('Save')).toContainText('Ctrl+Shift+F9')
    await expect(item('Preferences')).toContainText('Ctrl+,')
    await item('Export').hover()
    const formats = page.getByRole('menu', { name: 'Export', exact: true })
    await expect(formats.getByRole('menuitem')).toHaveCount(2 + PANDOC_EXPORT_FORMATS.length)
    for (const { label } of PANDOC_EXPORT_FORMATS) {
      await expect(formats.getByRole('menuitem', { name: label, exact: true })).toBeVisible()
    }
    await expect(formats.getByRole('menuitem', { name: 'Export as PDF' })).toContainText('Ctrl+Alt+E')
    await formats.getByRole('menuitem', { name: 'Export as HTML' }).click()
    await expect(menu).toBeHidden()
    const dialog = page.locator('.print-settings-dialog .el-dialog')
    await expect(dialog.getByText('The page title', { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await trigger.click()
    await item('Command Palette').click()
    const palette = page.locator('.command-palette')
    await expect(palette.locator('input')).toBeVisible()
    await palette.locator('input').fill('Export File')
    await palette.getByText('Export File', { exact: true }).click()
    await expect(palette.locator('.command-item')).toHaveCount(2 + PANDOC_EXPORT_FORMATS.length)
    await expect(palette.getByText('Word (.docx)', { exact: true })).toBeVisible()
    await expect(palette.getByText('Export as HTML', { exact: true })).toBeVisible()
    await expect(palette.getByText('Export as PDF', { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await trigger.click()
    const opened = app.waitForEvent('window')
    await item('Preferences').click()
    const settings = await opened
    await settings.getByRole('button', { name: 'Appearance', exact: true }).click()
    await expect(settings.locator('.theme-preview')).toHaveCount(2)
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('a normal click exposes the original file and editing actions without a second menu', async() => {
  const { app, page } = await launchWithMarkdown('# Application menu\n', {
    preferences: { language: 'en', titleBarStyle: 'custom', showPandocConvert: false }, suppressErrorDialog: true
  })
  try {
    const trigger = page.getByRole('button', { name: 'Application Menu' })
    const group = (name: string) => page.getByRole('menu', { name, exact: true })
    const action = (name: string) => page.getByRole('menuitem', { name, exact: true })
    await trigger.click()
    await action('File').click()
    await expect(group('File').getByRole('menuitemcheckbox', { name: 'Auto Save' })).toBeVisible()
    for (const name of ['New Window', 'Open Folder...', 'Add Folder…', 'Open Recent', 'Save As...', 'Move To', 'Rename', 'Import', 'Print', 'Close Tab', 'Close Window', 'Quit']) {
      await expect(group('File').getByRole('menuitem', { name, exact: true })).toBeVisible()
    }
    await action('Open Recent').click()
    await expect(action('Search Recent...')).toBeVisible()
    await page.keyboard.press('ArrowLeft')
    await expect(action('Open Recent')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(action('File')).toBeFocused()
    await action('Edit').click()
    await expect(action('Paragraph')).toBeVisible()
    await expect(action('Format')).toBeVisible()
    await page.keyboard.press('Escape')
    await action('Export').click()
    await expect(group('Export').getByRole('menuitem')).toHaveCount(2)
    await expect(action('Export as PDF')).toBeVisible()
    await expect(action('Export as HTML')).toBeVisible()
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('every built-in conversion is reachable by normal clicks and preserves unsaved text', async() => {
  test.skip(!process.env.MDRE_E2E_WINDOWS_PATH, 'Windows includes the document converters')
  const original = '# Original\n'
  const { app, page, filePath } = await launchWithMarkdown(original, {
    preferences: { language: 'en', titleBarStyle: 'custom', autoSave: false }, suppressErrorDialog: true
  })
  try {
    const profile = await profilePath(app)
    const files = PANDOC_EXPORT_FORMATS.map(format => join(profile, 'document' + format.extension))
    const fromPalette = join(profile, 'palette.org')
    const dialogs = await sessionDialogs(app, { saves: [...files, fromPalette], choices: [1] })
    await enterSourceMode(page, app)
    await page.locator('.source-code .CodeMirror').click()
    await page.keyboard.press('Control+End')
    await page.keyboard.insertText('\nUnsaved draft')
    const trigger = page.getByRole('button', { name: 'Application Menu' })
    const item = (name: string) => page.getByRole('menuitem', { name, exact: true })
    for (const [index, format] of PANDOC_EXPORT_FORMATS.entries()) {
      await trigger.click()
      await item('Export').click()
      await item(format.label).click()
      await expect.poll(() => existsSync(files[index])).toBe(true)
      const output = readFileSync(files[index])
      if (['docx', 'epub', 'odt'].includes(format.id)) expect(output.subarray(0, 2).toString()).toBe('PK')
      else if (format.id === 'rtf') expect(output.toString()).toMatch(/^\{\\rtf1/)
      else expect(output.toString()).toContain('Unsaved draft')
    }
    await trigger.click()
    await item('Command Palette').click()
    const palette = page.locator('.command-palette')
    await palette.locator('input').fill('Export File')
    await palette.getByText('Export File', { exact: true }).click()
    await palette.locator('input').fill('org')
    await palette.getByText('Org mode (.org)', { exact: true }).click()
    await expect.poll(() => existsSync(fromPalette)).toBe(true)
    expect(readFileSync(fromPalette, 'utf8')).toContain('Unsaved draft')
    expect(await dialogs.saveCount()).toBe(files.length + 1)
    expect(readFileSync(filePath, 'utf8')).toBe(original)
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('the title bar respects reading mode, keyboard navigation, focus and dismissal', async() => {
  const { app, page } = await launchWithMarkdown('# Menu focus\n', {
    preferences: { language: 'en', titleBarStyle: 'custom' }, suppressErrorDialog: true
  })
  try {
    const trigger = page.getByRole('button', { name: 'Application Menu' })
    const menu = page.getByRole('menu', { name: 'Application Menu' })
    const item = (name: string) => page.getByRole('menuitem', { name, exact: true })
    await toggleReadingMode(page)
    await trigger.press('ArrowDown')
    await expect(item('New Tab')).toBeFocused()
    await expect(item('Save')).toBeDisabled()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect(item('Export')).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(item('Export as PDF')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(item('Export')).toBeFocused()
    await expect(item('Export as PDF')).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    await expect(menu).toBeHidden()
    await trigger.click()
    await expect(menu).toBeVisible()
    await page.mouse.click(380, 360)
    await expect(menu).toBeHidden()
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('inline export stays closed on the way to preferences and opens on click', async() => {
  const { app, page } = await launchWithMarkdown('Small window\n', {
    preferences: { language: 'en', titleBarStyle: 'custom', showPandocConvert: true }, suppressErrorDialog: true
  })
  try {
    await page.setViewportSize({ width: 510, height: 420 })
    await page.getByRole('button', { name: 'Application Menu' }).click()
    await page.getByRole('menu', { name: 'Application Menu' }).evaluate(async menu => {
      await Promise.all(menu.getAnimations().map(animation => animation.finished))
    })
    const item = (name: string) => page.getByRole('menuitem', { name, exact: true })
    const top = (name: string) => item(name).evaluate(element => element.getBoundingClientRect().top)
    const before = await top('Preferences')
    await item('Export').hover()
    await expect(item('Export as PDF')).toBeHidden()
    expect(await top('Preferences')).toBe(before)
    await item('Export').click()
    await expect(item('Export as PDF')).toBeInViewport({ ratio: 1 })
    expect(await top('Export as PDF')).toBeGreaterThan(await top('Export'))
    await page.keyboard.press('End')
    await expect(item('Textile (.textile)')).toBeFocused()
    await expect(item('Textile (.textile)')).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Home')
    await item('Export as PDF').click()
    await expect(page.locator('.print-settings-dialog .el-dialog')).toContainText('Page size')
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('the quick menu preserves the source selection, saves the edit and opens one new tab', async() => {
  const { app, page, filePath } = await launchWithMarkdown('Before\n', {
    preferences: { language: 'en', titleBarStyle: 'custom', autoSave: false },
    windowLayout: { showTabBar: true }, suppressErrorDialog: true
  })
  try {
    const trigger = page.getByRole('button', { name: 'Application Menu' })
    await enterSourceMode(page, app)
    await page.locator('.source-code .CodeMirror').click()
    await page.keyboard.press('Control+A')
    await trigger.click()
    await page.keyboard.press('Escape')
    await page.keyboard.type('After')
    await trigger.click()
    await page.getByRole('menuitem', { name: 'Save', exact: true }).click()
    await expect.poll(() => readFileSync(filePath, 'utf8').trim()).toBe('After')
    await trigger.click()
    await page.getByRole('menuitem', { name: 'New Tab', exact: true }).click()
    await expect(page.locator('.tabs-container > li')).toHaveCount(2)
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})
