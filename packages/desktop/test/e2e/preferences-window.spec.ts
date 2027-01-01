import { expect, test } from '@playwright/test'
import en from '../../static/locales/en.json'
import { windowsSession } from '../parity/specHost'
import type { ElectronApplication, Page } from 'playwright'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expectNoRendererErrors, launchWithMarkdown, profilePath, sendIpcToRenderer } from './helpers'

const openSettings = async(app: ElectronApplication, editor: Page): Promise<Page> => {
  const opened = app.waitForEvent('window')
  await editor.evaluate(() => window.electron.ipcRenderer.send('mt::open-setting-window'))
  const settings = await opened
  await expect(settings.locator('.pref-general h4')).toBeVisible()
  await expect(settings.locator('.pref-sidebar input')).toBeVisible()
  return settings
}

const closeSettings = async(settings: Page): Promise<void> => {
  const closed = settings.waitForEvent('close')
  await settings.evaluate(() => window.electron.windowControl.close())
  await closed
}

const preferences = async(app: ElectronApplication): Promise<Record<string, unknown>> => {
  const directory = await profilePath(app)
  return JSON.parse(readFileSync(join(directory, 'preferences.json'), 'utf8'))
}

test('the full settings window indexes searchable controls without renderer exceptions', async() => {
  const { app, page } = await launchWithMarkdown('# Preferences\n', {
    preferences: { language: 'en', autoSave: false },
    suppressErrorDialog: true
  })
  try {
    const settings = await openSettings(app, page)
    await settings.locator('.pref-sidebar input').fill('auto')
    await expect(settings.locator('.pref-autocomplete li').first()).toBeVisible()
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('window switches keep the ink and thumb in sync through reversals and reduced motion', async() => {
  const { app, page } = await launchWithMarkdown('# Window settings\n', {
    preferences: { openFilesInNewWindow: false }, suppressErrorDialog: true
  })
  try {
    const settings = await openSettings(app, page)
    await settings.emulateMedia({ reducedMotion: 'no-preference' })
    const row = settings.locator('#setting-openFilesInNewWindow')
    const input = row.getByRole('switch')
    const track = row.locator('.el-switch__core')
    // Collect actual transitions without depending on a particular frame rate.
    const motion = await track.evaluateHandle(core => {
      const seen = { ink: false, thumb: false }
      core.addEventListener('transitionrun', event => {
        if (!(event instanceof TransitionEvent) || event.propertyName !== 'transform') return
        if (event.target === core && event.pseudoElement === '::before') seen.ink = true
        if (event.target === core.querySelector('.el-switch__action')) seen.thumb = true
      })
      return seen
    })
    const appearance = () => track.evaluate(core => {
      const ink = getComputedStyle(core, '::before')
      const knob = core.querySelector('.el-switch__action')
      if (!knob) throw new Error('Missing switch thumb')
      const bounds = core.getBoundingClientRect()
      const radius = parseFloat(ink.width) / 2
      const inkCenter = parseFloat(ink.left) + radius
      const inkRadius = radius * new DOMMatrixReadOnly(ink.transform).a
      return {
        clipped: getComputedStyle(core).overflow === 'hidden',
        filled: inkCenter + inkRadius >= core.clientWidth,
        right: knob.getBoundingClientRect().left > bounds.left + bounds.width / 2,
        moving: core.getAnimations({ subtree: true }).length > 0
      }
    })

    await expect(input).not.toBeChecked()
    const off = { clipped: true, filled: false, right: false, moving: false }
    expect(await appearance()).toEqual(off)
    await track.click()
    await expect(input).toBeChecked()
    await input.press('Space')
    await expect(input).not.toBeChecked()
    await input.press('Enter')
    await expect(input).toBeChecked()
    await expect(input).toBeFocused()
    await expect.poll(appearance).toEqual({ clipped: true, filled: true, right: true, moving: false })
    expect(await motion.jsonValue()).toEqual({ ink: true, thumb: true })
    await expect.poll(async() => (await preferences(app)).openFilesInNewWindow).toBe(true)

    await settings.emulateMedia({ reducedMotion: 'reduce' })
    await input.press('Space')
    await expect(input).not.toBeChecked()
    await expect(input).toHaveAttribute('aria-checked', 'false')
    expect(await appearance()).toEqual(off)
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('settings search focuses the exact control, including repeated selections', async() => {
  const { app, page } = await launchWithMarkdown('# Search preferences\n', {
    preferences: { language: 'en' }, suppressErrorDialog: true
  })
  try {
    const settings = await openSettings(app, page)
    const search = settings.locator('.pref-sidebar input')
    for (let attempt = 0; attempt < 2; attempt++) {
      await search.fill('editorLineWidth')
      await settings.locator('.pref-autocomplete').getByText(en.preferences.editor.textEditor.maxWidth, { exact: true }).click()
      await expect(settings.locator('#setting-editorLineWidth')).toBeFocused()
      await expect(settings.locator('#setting-editorLineWidth input')).toBeVisible()
      // Autocomplete defers blur handling; finish closing before the next search.
      await expect(settings.locator('.pref-autocomplete')).toBeHidden()
    }
    await search.fill('imageRelativeDirectoryName')
    await settings.locator('.pref-autocomplete').getByText(en.preferences.image.folderSetting.relativeFolderName, { exact: true }).click()
    await expect(settings.locator('#setting-imageRelativeDirectoryName')).toBeFocused()
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('unified search finds shortcuts before their page opens and reveals their functional group', async() => {
  const { app, page } = await launchWithMarkdown('# Shortcut search\n', {
    preferences: { language: 'en' }, suppressErrorDialog: true
  })
  try {
    const settings = await openSettings(app, page)
    await settings.locator('.pref-sidebar input').fill('file.save')
    await settings.locator('.pref-autocomplete li').first().click()
    const command = settings.locator('[id="setting-keybinding-file.save"]')
    await expect(command).toBeFocused()
    await expect(settings.getByRole('region', { name: 'File', exact: true }).locator('[id="setting-keybinding-file.save"]')).toBeVisible()
    await expect(settings.locator('.pref-keybindings input:not([type="hidden"]):visible')).toHaveCount(0)
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('shortcut conflict notices name and reveal the command occupying the binding', async() => {
  const { app, page } = await launchWithMarkdown('# Conflicting shortcuts\n', {
    preferences: { language: 'en' }, suppressErrorDialog: true
  })
  try {
    const settings = await openSettings(app, page)
    await settings.locator('.pref-sidebar input').fill('file.save')
    await settings.locator('.pref-autocomplete li').first().click()
    const row = settings.locator('[id="setting-keybinding-file.save"]').locator('xpath=ancestor::li')
    await row.getByRole('button', { name: 'Edit shortcut for Save', exact: true }).click()
    const recorder = settings.locator('.shortcut-recorder')
    await recorder.press(process.platform === 'darwin' ? 'Meta+O' : 'Control+O')
    const notice = settings.locator('.mt-notification')
    await expect(notice.locator('.mt-notification__text')).toContainText('Open')
    await notice.getByRole('button', { name: /^View / }).click()
    await expect(settings.locator('[id="setting-keybinding-file.open-file"]')).toBeFocused()
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('theme previews keep the two system choices independent and preserve legacy settings until selected', async() => {
  const { app, page } = await launchWithMarkdown('# Theme choices\n', {
    preferences: {
      language: 'en', theme: 'graphite', followSystemTheme: false,
      lightModeTheme: 'solarized-light', darkModeTheme: 'nord', customCss: '/* retained */'
    }, suppressErrorDialog: true
  })
  try {
    const settings = await openSettings(app, page)
    await settings.getByRole('button', { name: 'Appearance', exact: true }).click()
    const choices = settings.locator('#setting-theme')
    const style = page.locator('#ag-theme')
    await expect(choices.locator('.theme-preview')).toHaveCount(2)
    await expect(style).toHaveAttribute('data-theme', 'light')
    expect((await preferences(app)).theme).toBe('graphite')
    await expect(choices.getByRole('button')).toHaveCount(2)
    await expect(settings.getByRole('button', { name: 'Light', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await settings.getByRole('button', { name: 'Dark', exact: true }).click()
    await expect.poll(async() => (await preferences(app)).theme).toBe('dark')
    await expect(page.locator('body')).toHaveClass(/dark/)
    await expect(style).toHaveAttribute('data-theme', 'dark')
    const follow = settings.getByRole('switch', { name: 'Follow system appearance', exact: true })
    await follow.locator('..').click()
    await expect(choices.locator('.theme-preview')).toHaveCount(2)
    const light = choices.getByRole('combobox', { name: 'Light mode theme' })
    const dark = choices.getByRole('combobox', { name: 'Dark mode theme' })
    await expect(light).toBeEnabled()
    await expect(dark).toBeEnabled()
    await expect.poll(() => preferences(app)).toMatchObject({
      followSystemTheme: true, lightModeTheme: 'solarized-light', darkModeTheme: 'nord'
    })
    const systemTheme = (await preferences(app)).theme
    expect(['solarized-light', 'nord']).toContain(systemTheme)
    const active = systemTheme === 'nord' ? 'dark' : 'light'
    await expect(style).toHaveAttribute('data-theme', active)
    await expect(settings.locator('#ag-theme')).toHaveAttribute('data-theme', active)
    await settings.locator('.pref-sidebar input').fill('lightModeTheme')
    await settings.locator('.pref-autocomplete li').first().click()
    await expect(settings.locator('#setting-lightModeTheme')).toBeFocused()
    await settings.keyboard.press('Tab')
    await expect(light).toBeFocused()
    await light.press('Enter')
    await expect(settings.getByRole('option')).toHaveText(['Light'])
    await settings.getByRole('option', { name: 'Light', exact: true }).click()
    await expect.poll(() => preferences(app)).toMatchObject({
      followSystemTheme: true, lightModeTheme: 'light', darkModeTheme: 'nord',
      theme: active === 'dark' ? 'nord' : 'light'
    })
    await expect(style).toHaveAttribute('data-theme', active)
    await settings.locator('#setting-darkModeTheme .theme-preview').click()
    await expect(dark).toHaveAttribute('aria-expanded', 'true')
    await expect(settings.getByRole('option')).toHaveText(['Dark'])
    await settings.getByRole('option', { name: 'Dark', exact: true }).click()
    await expect.poll(() => preferences(app)).toMatchObject({
      followSystemTheme: true, lightModeTheme: 'light', darkModeTheme: 'dark', theme: active
    })
    await expect(style).toHaveAttribute('data-theme', active)
    await expect(settings.locator('#ag-theme')).toHaveAttribute('data-theme', active)
    await follow.locator('..').click()
    await expect(choices.getByRole('button', { pressed: true })).toHaveAccessibleName(active === 'dark' ? 'Dark' : 'Light')
    await expect.poll(() => preferences(app)).toMatchObject({
      followSystemTheme: false, lightModeTheme: 'light', darkModeTheme: 'dark'
    })
    await settings.locator('.pref-sidebar input').fill('customCss')
    await settings.locator('.pref-autocomplete li').first().click()
    await expect(settings.locator('#setting-customCss')).toHaveAttribute('open', '')
    await expect(settings.locator('.custom-css-input')).toHaveValue('/* retained */')
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('changing the inactive theme from the palette keeps the system appearance and the other choice', async() => {
  const { app, page } = await launchWithMarkdown('Theme shortcuts\n', {
    preferences: {
      language: 'en', followSystemTheme: true, theme: 'solarized-light',
      lightModeTheme: 'solarized-light', darkModeTheme: 'nord'
    }, suppressErrorDialog: true
  })
  try {
    const theme = (await preferences(app)).theme
    const dark = theme === 'nord'
    const style = page.locator('#ag-theme')
    await expect(style).toHaveAttribute('data-theme', dark ? 'dark' : 'light')
    await sendIpcToRenderer(app, 'mt::show-command-palette')
    const commands = page.locator('.command-palette')
    await commands.getByText('Change Theme', { exact: true }).click()
    const choice = commands.locator('.command-item').filter({ hasText: dark ? 'Light' : 'Dark' })
    await expect(choice).toContainText(dark ? 'Light mode theme' : 'Dark mode theme')
    await choice.click()
    await expect.poll(() => preferences(app)).toMatchObject({
      theme, followSystemTheme: true,
      lightModeTheme: dark ? 'light' : 'solarized-light',
      darkModeTheme: dark ? 'nord' : 'dark'
    })
    await expect(style).toHaveAttribute('data-theme', dark ? 'dark' : 'light')
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('conversion settings show the built-in converter or external command for the active host', async() => {
  const { app, page } = await launchWithMarkdown('# Conversion settings\n', {
    preferences: { language: 'en' }, suppressErrorDialog: true
  })
  try {
    const settings = await openSettings(app, page)
    await settings.getByRole('button', { name: 'Images & export', exact: true }).click()
    const general = settings.locator('.pref-general')
    const detection = general.locator('.command-detection')
    if (windowsSession(app)) {
      await expect(general.getByText('Convert Document', { exact: true })).toBeVisible()
      await expect(general).toContainText('The converter is built in.')
      await expect(general.locator('#setting-showPandocConvert').getByRole('switch')).toBeEnabled()
      await expect(detection).toHaveCount(0)
      await expect(general).not.toContainText('Pandoc')
    } else {
      await expect(general.getByText(en.preferences.general.pandoc.title, { exact: true })).toBeVisible()
      await expect(detection).toBeVisible()
    }
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('Pandoc and PicGo share explicit checking, found, missing and failed states', async() => {
  const { app, page } = await launchWithMarkdown('# Command detection\n', {
    preferences: { language: 'en', imageInsertAction: 'upload' }, suppressErrorDialog: true
  })
  try {
    const settings = await openSettings(app, page)
    const probes = windowsSession(app) ? await settings.evaluateHandle(() => {
      const state = {
        picgo: false,
        pandoc: null as string | null,
        fail: false,
        block: false,
        release: undefined as ((found: boolean) => void) | undefined
      }
      window.__mdreSpec.mocks.set('mt::pandoc::command', () => ({ command: state.pandoc }))
      window.__mdreSpec.mocks.set('mt::cmd::exists', name => {
        if (name !== 'picgo') return true
        if (state.fail) throw new Error('Simulated command detection failure')
        if (state.block) return new Promise<boolean>(resolve => { state.release = resolve })
        return state.picgo
      })
      return state
    }) : await app.evaluateHandle(({ ipcMain }) => {
      const state = {
        picgo: false,
        pandoc: null as string | null,
        fail: false,
        block: false,
        release: undefined as ((found: boolean) => void) | undefined
      }
      ipcMain.removeHandler('mt::pandoc::command')
      ipcMain.handle('mt::pandoc::command', () => ({ command: state.pandoc }))
      ipcMain.removeHandler('mt::cmd::exists')
      ipcMain.handle('mt::cmd::exists', (_event, name: string) => {
        if (name !== 'picgo') return true
        if (state.fail) throw new Error('Simulated command detection failure')
        if (state.block) return new Promise<boolean>(resolve => { state.release = resolve })
        return state.picgo
      })
      return state
    })
    await settings.getByRole('button', { name: 'Images & export', exact: true }).click()
    const pandoc = settings.locator('.pref-general .command-detection')
    const picgo = settings.locator('.picgo .command-detection')
    await expect(pandoc).toHaveAttribute('data-state', 'not-found')
    await expect(picgo).toHaveAttribute('data-state', 'not-found')
    await probes.evaluate(state => { state.picgo = true; state.pandoc = '/test/pandoc'; state.block = true })
    await picgo.getByRole('button', { name: 'Check again', exact: true }).click()
    await expect(picgo).toHaveAttribute('data-state', 'checking')
    await expect(picgo.getByRole('status')).toHaveText('Checking…')
    await expect(picgo.getByRole('button')).toBeDisabled()
    await probes.evaluate(state => { state.block = false; state.release?.(state.picgo) })
    await expect(picgo).toHaveAttribute('data-state', 'found')
    await pandoc.getByRole('button', { name: 'Check again', exact: true }).click()
    await expect(pandoc).toHaveAttribute('data-state', 'found')
    await expect(pandoc.getByRole('status')).toContainText('/test/pandoc')
    await probes.evaluate(state => { state.fail = true })
    await picgo.getByRole('button', { name: 'Check again', exact: true }).click()
    await expect(picgo).toHaveAttribute('data-state', 'failed')
    await settings.locator('.debug-info summary').click()
    await expect(settings.locator('.debug-info pre')).toContainText('Simulated command detection failure')
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('uploader keeps its complete offline guide and persists a custom script', async() => {
  const { app, page } = await launchWithMarkdown('# Uploader settings\n', {
    preferences: { language: 'en', imageInsertAction: 'path' }, suppressErrorDialog: true
  })
  try {
    let settings = await openSettings(app, page)
    await settings.locator('.pref-sidebar input').fill('imageUploader')
    await settings.locator('.pref-autocomplete li').first().click()
    const guide = settings.locator('.uploader-guide')
    await expect(guide).not.toHaveAttribute('open', '')
    await guide.locator('summary').click()
    await expect(guide.locator('code').filter({ hasText: 'picgo set uploader' })).toBeVisible()
    await expect(guide.locator('code').filter({ hasText: 'picgo config' })).toBeVisible()
    await settings.locator('#setting-imageUploader .el-select__wrapper').click()
    await settings.getByRole('option', { name: 'CLI Script', exact: true }).click()
    const script = settings.locator('#setting-cliScript input')
    await script.fill(process.execPath)
    const dataDirectory = await profilePath(app)
    const savedScript = () => JSON.parse(readFileSync(join(dataDirectory, 'dataCenter.json'), 'utf8')).cliScript
    await expect.poll(savedScript).toBe(process.execPath)
    await expect(settings.locator('#setting-imageUploader').getByRole('button', { name: 'Save', exact: true })).toHaveCount(0)
    await expect(settings.locator('#setting-cliScript .el-input__wrapper')).toHaveCSS('height', '36px')
    await expect(settings.locator('#setting-imageUploader .el-select__wrapper')).toHaveCSS('height', '36px')
    await script.fill(join(dataDirectory, 'missing-script'))
    await expect(settings.locator('#setting-cliScript [role="alert"]')).toBeVisible()
    expect(savedScript()).toBe(process.execPath)
    await expect.poll(async() => (await preferences(app)).imageInsertAction).toBe('path')
    await closeSettings(settings)
    await expect.poll(() => app.windows().length).toBe(1)
    settings = await openSettings(app, page)
    await settings.locator('.pref-sidebar input').fill('imageUploader')
    await settings.locator('.pref-autocomplete li').first().click()
    await expect(settings.locator('#setting-cliScript input')).toHaveValue(process.execPath)
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('image insertion behavior switches its related settings and preserves search access', async() => {
  const { app, page } = await launchWithMarkdown('# Image settings\n', {
    preferences: { language: 'en', imageInsertAction: 'path' }, suppressErrorDialog: true
  })
  try {
    const settings = await openSettings(app, page)
    await settings.getByRole('button', { name: 'Images & export', exact: true }).click()
    await expect(settings.getByRole('heading', { name: 'Image', exact: true })).toBeVisible()
    const folder = settings.locator('.image-folder')
    const uploader = settings.locator('#setting-imageUploader')
    await expect(folder).toBeVisible()
    await expect(uploader).toHaveCount(0)
    const chooseAction = async(label: string) => {
      await settings.locator('#setting-imageInsertAction .el-select__wrapper').click()
      await settings.getByRole('option', { name: label, exact: true }).click()
    }
    await chooseAction('Upload to cloud')
    await expect(uploader).toBeVisible()
    await expect(folder).toHaveCount(0)
    await expect.poll(async() => (await preferences(app)).imageInsertAction).toBe('upload')
    await settings.locator('.pref-sidebar input').fill('imageRelativeDirectoryBase')
    await settings.locator('.pref-autocomplete li').first().click()
    const copyLocation = settings.locator('#setting-imageRelativeDirectoryBase')
    await expect(copyLocation).toBeFocused()
    await expect(copyLocation.getByRole('combobox', { name: 'Copy image relative to', exact: true })).toBeVisible()
    await expect.poll(async() => (await preferences(app)).imageInsertAction).toBe('upload')
    await chooseAction('Copy to folder')
    await expect(folder).toBeVisible()
    await expect(uploader).toHaveCount(0)
    await chooseAction('Use absolute path')
    await expect(folder).toBeVisible()
    await expect(uploader).toHaveCount(0)
    await settings.locator('.pref-sidebar input').fill('imageUploader')
    await settings.locator('.pref-autocomplete li').first().click()
    await expect(uploader).toBeFocused()
    await expect.poll(async() => (await preferences(app)).imageInsertAction).toBe('path')
    await chooseAction('Copy to folder')
    await expect(uploader).toHaveCount(0)
    await expect(folder).toBeVisible()
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('file-tree rule tags retain glob commas when adding and reopening settings', async() => {
  const { app, page } = await launchWithMarkdown('# Exclusion rules\n', {
    preferences: { language: 'en', treePathExcludePatterns: ['**/{drafts,archive}/**'] },
    suppressErrorDialog: true
  })
  try {
    let settings = await openSettings(app, page)
    await settings.getByRole('button', { name: 'General', exact: true }).click()
    const rules = settings.locator('.exclude-patterns')
    await expect(rules.locator('.el-tag__content')).toHaveText(['**/{drafts,archive}/**'])
    const input = rules.getByRole('textbox', { name: 'New exclusion rule', exact: true })
    await input.fill(' **/{cache,backup}/** ')
    await input.press('Enter')
    await expect.poll(async() => (await preferences(app)).treePathExcludePatterns)
      .toEqual(['**/{drafts,archive}/**', ' **/{cache,backup}/** '])
    await rules.locator('.el-tag__close').first().click()
    await expect.poll(async() => (await preferences(app)).treePathExcludePatterns)
      .toEqual([' **/{cache,backup}/** '])
    await closeSettings(settings)
    await expect.poll(() => app.windows().length).toBe(1)
    settings = await openSettings(app, page)
    await settings.locator('.pref-sidebar input').fill('treePathExcludePatterns')
    await settings.locator('.pref-autocomplete li').first().click()
    await expect(settings).toHaveURL(/preference\/general/)
    await expect(settings.locator('#setting-treePathExcludePatterns')).toBeFocused()
    await expect(settings.locator('.exclude-patterns .el-tag__content'))
      .toHaveText([' **/{cache,backup}/** '])
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('actual settings clicks persist autosave and language and update the editor', async() => {
  const { app, page, filePath } = await launchWithMarkdown('# Before\n', {
    preferences: { language: 'en', autoSave: false, autoSaveDelay: 1000 },
    suppressErrorDialog: true
  })
  try {
    const settings = await openSettings(app, page)
    await settings.getByRole('button', { name: 'Files & saving', exact: true }).click()
    const autoSave = settings.getByRole('switch', { name: 'Auto save', exact: true })
    await expect(autoSave).not.toBeChecked()
    await autoSave.locator('..').click()
    await expect(autoSave).toBeChecked()
    await expect.poll(async() => (await preferences(app)).autoSave).toBe(true)

    await settings.getByRole('button', { name: 'General', exact: true }).click()
    const language = settings.locator('.pref-select-item').filter({
      has: settings.getByRole('combobox', { name: 'Interface language', exact: true })
    })
    await language.locator('.el-select__wrapper').click()
    await settings.getByRole('option', { name: '简体中文', exact: true }).click()
    await expect(settings.locator('.pref-general h4')).toHaveText('通用')
    await expect.poll(async() => (await preferences(app)).language).toBe('zh-CN')
    await settings.getByRole('button', { name: '文件与保存', exact: true }).click()
    await expect(settings.getByRole('switch', { name: '自动保存', exact: true })).toBeChecked()

    await page.locator('[contenteditable=true]').first().fill('Saved after enabling autosave')
    await expect.poll(() => readFileSync(filePath, 'utf8')).toContain('Saved after enabling autosave')
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})


test('startup settings use shared controls and persist policy, switches and folder selection', async() => {
  const { app, page, filePath } = await launchWithMarkdown('# Startup settings\n', {
    preferences: { language: 'en', autoSave: false },
    suppressErrorDialog: true
  })
  try {
    const settings = await openSettings(app, page)
    await settings.getByRole('button', { name: 'Files & saving', exact: true }).click()
    const startup = settings.locator('.recovery-settings')
    await expect(startup.locator('h6.title')).toHaveText('Startup and recovery')
    await expect(startup.locator('.el-switch')).toHaveCount(3)
    await expect(startup.locator('select')).toHaveCount(0)
    await expect(startup.locator('.startup-directory')).toHaveCount(0)
    await startup.locator('.el-select__wrapper').click()
    await settings.getByRole('option', { name: 'Restore the last active window', exact: true }).click()
    await expect.poll(async() => (await preferences(app)).startUpAction).toBe('restoreLastWindow')
    await expect(startup.locator('.startup-directory')).toHaveCount(0)
    const restoreFiles = startup.getByRole('switch', { name: 'Restore opened files', exact: true })
    await restoreFiles.locator('..').click()
    await expect(restoreFiles).not.toBeChecked()
    await expect.poll(async() => (await preferences(app)).restoreEditors).toBe(false)
    if (windowsSession(app)) {
      await settings.evaluate(folder => {
        window.__mdreSpec.mocks.set('mt::preferences::choose-directory', () => folder)
      }, dirname(filePath))
    } else {
      await app.evaluate(({ dialog }, folder) => {
        dialog.showOpenDialog = async() => ({ canceled: false, filePaths: [folder] })
      }, dirname(filePath))
    }
    await startup.locator('.el-select__wrapper').click()
    await settings.getByRole('option', { name: 'Open the selected folder', exact: true }).click()
    await expect(startup.locator('.startup-directory')).toBeVisible()
    await startup.getByRole('button', { name: 'Select Folder', exact: true }).click()
    await expect.poll(() => preferences(app)).toMatchObject({
      startUpAction: 'folder', defaultDirectoryToOpen: dirname(filePath), restoreEditors: false
    })
    await expect(startup.locator('.startup-directory')).toContainText(dirname(filePath))
    await startup.locator('.el-select__wrapper').click()
    await settings.getByRole('option', { name: 'New blank document', exact: true }).click()
    await expect(startup.locator('.startup-directory')).toHaveCount(0)
    await expect.poll(() => preferences(app)).toMatchObject({
      startUpAction: 'blank', defaultDirectoryToOpen: dirname(filePath)
    })
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})
