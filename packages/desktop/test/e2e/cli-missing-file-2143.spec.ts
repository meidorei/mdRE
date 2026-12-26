import { expect, test } from '@playwright/test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { forwardFrom, launchElectron, sendIpcToRenderer, sendToWindow } from './helpers'
import { sessionDialogs } from '../parity/sessionDialogs'

test('CLI opens a named buffer without writing until Save (#2143)', async() => {
  const directory = mkdtempSync(path.join(tmpdir(), 'marktext-2143-e2e-'))
  const pathname = path.join(directory, 'first.md')
  const { app, page } = await launchElectron([pathname], { windowLayout: { showTabBar: true },
    preferences: { openFilesInNewWindow: false, autoSave: false,}
  })
  try {
    await expect(page.locator('.tabs-container > li').filter({ hasText: 'first.md' })).toHaveCount(
      1
    )
    expect(existsSync(pathname)).toBe(false)
    await sendIpcToRenderer(app, 'mt::editor-ask-file-save')
    await expect.poll(() => existsSync(pathname)).toBe(true)
    expect(readFileSync(pathname, 'utf8')).toBe('')

    if (process.platform === 'darwin') {
      await app.evaluate(({ app, BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0].minimize()
        if (process.platform === 'darwin') app.hide()
      })
      await expect
        .poll(() =>
          app.evaluate(({ app, BrowserWindow }) => ({
            minimized: BrowserWindow.getAllWindows()[0].isMinimized(),
            hidden: process.platform === 'darwin' && app.isHidden()
          }))
        )
        .toEqual({ minimized: true, hidden: process.platform === 'darwin' })
    }
    await forwardFrom(app, directory, 'second.md')
    await expect(page.locator('.tabs-container > li').filter({ hasText: 'second.md' })).toHaveCount(
      1
    )
    expect(existsSync(path.join(directory, 'second.md'))).toBe(false)
    if (process.platform === 'darwin') {
      await expect
        .poll(() =>
          app.evaluate(({ app, BrowserWindow }) => ({
            minimized: BrowserWindow.getAllWindows()[0].isMinimized(),
            hidden: process.platform === 'darwin' && app.isHidden(),
            active: process.platform !== 'darwin' || app.isActive()
          }))
        )
        .toEqual({ minimized: false, hidden: false, active: true })
    }
    await forwardFrom(app, directory, 'second.md')
    await expect(page.locator('.tabs-container > li').filter({ hasText: 'second.md' })).toHaveCount(
      1
    )
    await sendIpcToRenderer(app, 'mt::editor-close-tab')
    await expect(page.locator('.tabs-container > li').filter({ hasText: 'second.md' })).toHaveCount(
      0
    )
    expect(existsSync(path.join(directory, 'second.md'))).toBe(false)

    await forwardFrom(app, directory, '--new-window', 'third.md')
    await expect.poll(() => app.windows().length).toBe(2)
    const newPage = app.windows().find((window) => window !== page)
    if (!newPage) throw new Error('Expected a new editor window')
    await expect(
      newPage.locator('.tabs-container > li').filter({ hasText: 'third.md' })
    ).toHaveCount(1)
    const thirdPath = path.join(directory, 'third.md')
    expect(existsSync(thirdPath)).toBe(false)
    writeFileSync(thirdPath, 'external content')
    const prompts = await sessionDialogs(app, { choices: [1] })
    await sendToWindow(app, newPage, 'mt::editor-ask-file-save')
    await expect.poll(prompts.count).toBe(1)
    expect(readFileSync(thirdPath, 'utf8')).toBe('external content')
  } finally {
    await app.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
