import { expect, test } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expectNoRendererErrors, launchElectron, launchWithMarkdown, profilePath, toggleReadingMode, waitForEditor } from './helpers'

const markdown = '# Walk\n\nFirst paragraph.\n\n## River\n\n### Bridge\n\n## Home\n'
const preferences = { language: 'en', titleBarStyle: 'custom', autoSave: false }

test('upgrading the old left outline merges both panels once and keeps a later manual choice', async() => {
  const first = await launchWithMarkdown(markdown, {
    preferences: { ...preferences, tocPosition: 'left', restoreLayoutState: true },
    windowLayout: { showSideBar: true, showTabBar: true }
  })
  let app = first.app
  try {
    const userDataDir = await profilePath(app)
    const statePath = join(userDataDir, 'state', 'application-state.json')
    const prefPath = join(userDataDir, 'preferences.json')
    const state = async() => JSON.parse(await readFile(statePath, 'utf8'))
    const prefs = async() => JSON.parse(await readFile(prefPath, 'utf8'))
    await expect.poll(async() => (await state()).session.windows[0].layout).toMatchObject({
      sidebar: { visible: true }, outline: { position: 'left' }, tabBar: { visible: true }
    })
    await app.close()
    // The pre-sidebar build recorded its default as if the user had picked it.
    const previous = await state()
    delete previous.outlineLayoutVersion
    await writeFile(statePath, JSON.stringify(previous))
    const upgraded = await launchElectron([], { userDataDir })
    app = upgraded.app
    const { page } = upgraded
    await waitForEditor(page)
    await expect(page.locator('.side-bar .side-bar-toc')).toBeVisible()
    await expect(page.locator('.editor-tabs')).toBeVisible()
    await expect(page.locator('.document-outline')).toHaveCount(1)
    await expect(page.locator('.mu-container')).toContainText('First paragraph.')
    expect(await prefs()).toMatchObject({ tocPosition: 'sidebar', autoSave: false })
    const opening = app.waitForEvent('window')
    await page.locator('.settings-button').click()
    const settings = await opening
    const select = settings.locator('#setting-tocPosition .el-select__wrapper')
    await expect(select).toContainText('File sidebar')
    await select.click()
    await settings.getByRole('option', { name: 'Left', exact: true }).click()
    await expect(page.locator('.outline-resizer')).toBeVisible()
    await expect.poll(async() => (await state()).session.windows[0].layout.outline.position).toBe('left')
    await app.close()
    const reopened = await launchElectron([], { userDataDir })
    app = reopened.app
    await waitForEditor(reopened.page)
    await expect(reopened.page.locator('.outline-resizer')).toBeVisible()
    await expect(reopened.page.locator('.side-bar .document-outline')).toHaveCount(0)
    expect((await prefs()).tocPosition).toBe('left')
  } finally {
    await app.close()
  }
})

test('the file tree and the outline share a column and fold independently', async() => {
  const { app, page } = await launchWithMarkdown(markdown, { preferences, suppressErrorDialog: true })
  try {
    const sidebar = page.locator('.side-bar')
    const files = sidebar.locator('.files-toggle')
    const outline = sidebar.locator('.outline-toggle')
    const hide = page.locator('.sidebar-toggle')
    await expect(outline).toBeVisible()
    await expect(page.locator('.document-outline')).toHaveCount(1)
    await expect(sidebar.locator('.opened-file')).toBeVisible()
    const box = () => page.locator('.document-body').boundingBox()
    const original = await box()
    if (!original) throw new Error('No document area')
    await files.click()
    await expect(files).toHaveAttribute('aria-expanded', 'false')
    await expect(sidebar.locator('.tree-view')).toBeHidden()
    const river = sidebar.locator('.el-tree-node__label').filter({ hasText: /^River$/ })
    await river.click()
    await expect(sidebar.locator('.is-current > .el-tree-node__content')).toContainText('River')
    await outline.press('Enter')
    await expect(outline).toHaveAttribute('aria-expanded', 'false')
    await expect(sidebar.locator('.side-bar-toc')).toBeHidden()
    expect(await box()).toEqual(original)
    await files.press('Space')
    await expect(sidebar.locator('.tree-view')).toBeVisible()
    await hide.click()
    await expect(sidebar).toBeHidden()
    await expect.poll(async() => (await box())?.width).toBeGreaterThan(original.width)
    await hide.click()
    await expect(outline).toHaveAttribute('aria-expanded', 'false')
    await hide.click()
    await page.keyboard.press('Control+k')
    await expect(sidebar.locator('.side-bar-toc')).toBeVisible()
    await sidebar.locator('.outline-bulk-toggle').click()
    await expect(river).toBeHidden()
    await sidebar.locator('.outline-bulk-toggle').click()
    await expect(river).toBeVisible()
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('the bottom actions open full preferences and switch the current document mode', async() => {
  const { app, page } = await launchWithMarkdown(markdown, { preferences, suppressErrorDialog: true })
  try {
    const gear = page.locator('.settings-button')
    const source = page.locator('.source-mode-button')
    const count = page.locator('.document-statistics-trigger')
    await expect(source).toBeVisible()
    const before = await gear.boundingBox()
    await page.locator('.sidebar-toggle').click()
    await expect(page.locator('.side-bar')).toBeHidden()
    expect(await gear.boundingBox()).toEqual(before)
    const bounds = await page.locator('.document-body').boundingBox()
    const counter = await count.boundingBox()
    if (!bounds || !counter) throw new Error('Missing document or statistics')
    expect(counter.y).toBeGreaterThanOrEqual(bounds.y + bounds.height - 1)
    expect(counter.x).toBeGreaterThan(bounds.width / 2)
    const opening = app.waitForEvent('window')
    await gear.click()
    const settings = await opening
    await expect(settings.locator('.pref-general h4')).toBeVisible()
    await settings.locator('.pref-sidebar input').fill('file.save')
    await expect(settings.locator('.pref-autocomplete li').first()).toBeVisible()
    const closed = settings.waitForEvent('close')
    await settings.evaluate(() => window.electron.windowControl.close())
    await closed
    await source.click()
    await expect(source).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.source-code .CodeMirror')).toContainText('River')
    await page.keyboard.press('Control+End')
    await page.keyboard.type('Tail')
    await source.click()
    await expect(source).toHaveAttribute('aria-pressed', 'false')
    await expect(page.locator('.mu-container')).toContainText('Tail')
    await toggleReadingMode(page)
    await expect(source).toBeDisabled()
    await toggleReadingMode(page)
    await expect(source).toBeEnabled()
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('preferences can move an independent outline into the file sidebar and remember its folds', async() => {
  const launched = await launchWithMarkdown(markdown, {
    preferences: { ...preferences, tocPosition: 'right' }, suppressErrorDialog: true
  })
  const { page } = launched
  let app = launched.app
  try {
    await expect(page.locator('.document-outline')).toHaveClass(/is-right/)
    const opening = app.waitForEvent('window')
    await page.locator('.settings-button').click()
    const settings = await opening
    await settings.locator('.pref-sidebar input').fill('tocPosition')
    await settings.locator('.pref-autocomplete').getByText('Default table of contents position', { exact: true }).click()
    await settings.locator('#setting-tocPosition .el-select__wrapper').click()
    await settings.getByRole('option', { name: 'File sidebar', exact: true }).click()
    await expect(page.locator('.side-bar .side-bar-toc')).toBeVisible()
    await expect(page.locator('.document-outline')).toHaveCount(1)
    const closed = settings.waitForEvent('close')
    await settings.evaluate(() => window.electron.windowControl.close())
    await closed
    await page.locator('.files-toggle').click()
    await page.locator('.search-button').click()
    await expect(page.locator('.side-bar .search-input')).toBeVisible()
    await page.locator('.back-button').click()
    await expect(page.locator('.files-toggle')).toHaveAttribute('aria-expanded', 'false')
    await page.locator('.outline-toggle').click()
    const userDataDir = await profilePath(app)
    const state = join(userDataDir, 'state', 'application-state.json')
    await expect.poll(async() => JSON.parse(await readFile(state, 'utf8')).session.windows[0].layout).toMatchObject({
      sidebar: { visible: true, filesExpanded: false },
      outline: { visible: false, position: 'sidebar' }
    })
    await app.close()
    const restored = await launchElectron([], { userDataDir })
    app = restored.app
    await waitForEditor(restored.page)
    await expect(restored.page.locator('.files-toggle')).toHaveAttribute('aria-expanded', 'false')
    await expect(restored.page.locator('.outline-toggle')).toHaveAttribute('aria-expanded', 'false')
    await restored.page.keyboard.press('Control+k')
    await expect(restored.page.locator('.side-bar-toc .el-tree-node__label')).toHaveText(['Walk', 'River', 'Bridge', 'Home'])
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})
