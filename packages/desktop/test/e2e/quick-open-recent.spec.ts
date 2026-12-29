import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { expectNoRendererErrors, launchWithMarkdown, openProjectFolder, sendIpcToRenderer, writeTempMarkdown } from './helpers'

test('quick open ignores Enter while a replacement search is pending', async() => {
  const { app, page, filePath } = await launchWithMarkdown('# Search\n', {
    windowLayout: { showSideBar: true },
    preferences: { openFolderInNewWindow: false }
  })
  const input = page.locator('.command-palette input.search')
  const selected = page.locator('.command-palette .command-item.active')
  try {
    await openProjectFolder(app, page, path.dirname(filePath), filePath)
    await sendIpcToRenderer(app, 'mt::execute-command-by-id', 'file.quick-open')
    await input.pressSequentially('note')
    await expect(selected).toContainText(path.basename(filePath))

    await input.press('x')
    await page.keyboard.press('Enter')
    await expect(page.locator('.command-palette .no-results')).toBeVisible()
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('notex')

    await input.press('Backspace')
    await expect(selected).toContainText(path.basename(filePath))
    // Like a paste from the context menu, fill changes the value without keyup.
    await input.fill('missing-quick-open-document')
    await input.press('Enter')
    await expect(page.locator('.command-palette .no-results')).toBeVisible()
    await expect(input).toBeFocused()

    await input.fill('not')
    await input.press('e')
    await expect(selected).toContainText(path.basename(filePath))
    await input.press('Enter')
    await expect(input).toBeHidden()
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('quick open follows input without keyup when replacing and clearing a workspace query', async() => {
  const { app, page, filePath } = await launchWithMarkdown('# Current\n', {
    windowLayout: { showSideBar: true },
    preferences: { openFolderInNewWindow: false, openFilesInNewWindow: false }
  })
  const input = page.locator('.command-palette input.search')
  const items = page.locator('.command-palette .command-item')
  try {
    const folder = path.dirname(filePath)
    const target = path.join(folder, '粘贴目标.md')
    fs.writeFileSync(target, '# From workspace\n')
    await openProjectFolder(app, page, folder, target)
    await sendIpcToRenderer(app, 'mt::execute-command-by-id', 'file.quick-open')
    await input.press('z')
    // Replace a pending request without any further keyboard events.
    await input.fill('粘贴目标')
    await expect(items).toHaveCount(1)
    await expect(items.first()).toContainText('粘贴目标.md')
    await input.fill('')
    await expect(items.first()).toContainText(path.basename(filePath))

    await page.keyboard.insertText('粘贴目标')
    await expect(items.first()).toContainText('粘贴目标.md')
    await input.press('Enter')
    await expect(input).toBeHidden()
    await expect(page.locator('.editor-component')).toContainText('From workspace')
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('quick open matches literal filename punctuation and a partial extension in the workspace', async() => {
  const { app, page, filePath } = await launchWithMarkdown('# Current\n', {
    windowLayout: { showSideBar: true },
    preferences: { openFolderInNewWindow: false, openFilesInNewWindow: false }
  })
  try {
    const root = path.dirname(filePath)
    const directory = path.join(root, '记录')
    fs.mkdirSync(directory)
    for (const name of ['录音[01]', '录音0', '草稿{一,二}', '草稿一', '周报', '周报.m2']) {
      fs.writeFileSync(path.join(directory, name + '.md'), '# ' + name + '\n', { flag: 'wx' })
    }
    await openProjectFolder(app, page, root, filePath)
    await sendIpcToRenderer(app, 'mt::execute-command-by-id', 'file.quick-open')
    const input = page.locator('.command-palette input.search')
    const items = page.locator('.command-palette .command-item .title')
    await input.fill('记录/录音[01].md')
    await expect(items).toHaveCount(1)
    await expect(items.first()).toContainText('录音[01].md')
    await input.fill('草稿{一,二}')
    await expect(items).toHaveCount(1)
    await expect(items.first()).toContainText('草稿{一,二}.md')
    await input.fill('周报.m')
    await expect(items).toHaveCount(2)
    await expect(items.filter({ hasText: '周报.md' })).toHaveCount(1)
    await expect(items.filter({ hasText: '周报.m2.md' })).toHaveCount(1)
    await input.fill('录音[')
    await expect(items).toHaveCount(1)
    await expect(items.first()).toContainText('录音[01].md')
    await input.press('Enter')
    await expect(input).toBeHidden()
    await expect(page.locator('.editor-component')).toContainText('录音[01]')
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('quick open leaves arrows and the confirming Enter to the input method', async() => {
  const original = writeTempMarkdown('# Recent\n')
  const recent = path.join(path.dirname(original), 'note中文.md')
  fs.renameSync(original, recent)
  const { app, page } = await launchWithMarkdown('# Open\n', {
    userDataFiles: { 'recently-used-documents.json': JSON.stringify([recent]) }
  })
  const input = page.locator('.command-palette input.search')
  const items = page.locator('.command-palette .command-item')
  try {
    await sendIpcToRenderer(app, 'mt::execute-command-by-id', 'file.quick-open')
    await input.pressSequentially('note')
    await expect(items).toHaveCount(2)
    await expect(items.first()).toHaveClass(/active/)
    const session = await page.context().newCDPSession(page)
    const compose = async(text: string): Promise<void> => {
      await session.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    }
    try {
      await compose('zhong')
      await expect(input).toHaveValue('notezhong')
      const arrowAccepted = await input.evaluate(el => el.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'ArrowDown', code: 'ArrowDown', bubbles: true, cancelable: true, isComposing: true
      })))
      expect(arrowAccepted).toBe(true)
      await expect(items).toHaveCount(2)
      await expect(items.first()).toHaveClass(/active/)
      await compose('')
      await expect(input).toHaveValue('note')
      await expect(items).toHaveCount(2)
      await compose('zhongwen')
      await expect(input).toHaveValue('notezhongwen')
      await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
      await session.send('Input.insertText', { text: '中文' })
    } finally {
      await session.detach()
    }
    await expect(input).toHaveValue('note中文')
    await expect(items).toHaveCount(1)
    await expect(items.first()).toContainText('note中文.md')
    // Chromium can end composition before sending the matching keyup.
    await input.dispatchEvent('keyup', { key: 'Enter', isComposing: false })
    await expect(input).toBeFocused()
    await expect(items.first()).toHaveClass(/active/)
    await input.press('Enter')
    await expect(input).toBeHidden()
    await expect(page.locator('.editor-component')).toContainText('Recent')
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('closing quick open during a search restores recent files on reopen', async() => {
  const { app, page, filePath } = await launchWithMarkdown('# Cancel\n', {
    windowLayout: { showSideBar: true },
    preferences: { openFolderInNewWindow: false }
  })
  const input = page.locator('.command-palette input.search')
  try {
    // A window without a workspace now has only synchronous local matches.
    await openProjectFolder(app, page, path.dirname(filePath), filePath)
    await sendIpcToRenderer(app, 'mt::execute-command-by-id', 'file.quick-open')
    await input.fill('never-a-local-match')
    await input.press('x')
    await expect(page.locator('.command-palette .cpt-loading')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(input).toBeHidden()

    await sendIpcToRenderer(app, 'mt::execute-command-by-id', 'file.quick-open')
    await expect(input).toBeVisible()
    await expect(input).toHaveValue('')
    await expect(page.locator('.command-palette .command-item').first()).toContainText(path.basename(filePath))
    await input.press('Escape')
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('quick open allows a local match before the workspace finishes and keeps it after merging', async() => {
  const recent = writeTempMarkdown('# Recent\n')
  const { app, page, filePath } = await launchWithMarkdown('# Open\n', {
    windowLayout: { showSideBar: true },
    preferences: { openFolderInNewWindow: false },
    userDataFiles: { 'recently-used-documents.json': JSON.stringify([recent]) }
  })
  const input = page.locator('.command-palette input.search')
  const items = page.locator('.command-palette .command-item')
  try {
    const folder = path.dirname(filePath)
    const extra = path.join(folder, 'note-elsewhere.md')
    fs.writeFileSync(extra, '# Workspace\n')
    await openProjectFolder(app, page, folder, extra)
    await sendIpcToRenderer(app, 'mt::execute-command-by-id', 'file.quick-open')
    await input.fill('note')
    // Read after Vue's DOM flush in the same task, before any debounce timer can run.
    const local = await input.evaluate(async el => {
      el.dispatchEvent(new KeyboardEvent('keyup', { key: 'e', bubbles: true }))
      await Promise.resolve()
      const count = document.querySelectorAll('.command-palette .command-item').length
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
      await Promise.resolve()
      const selected = document.querySelector('.command-palette .command-item.active .title')?.textContent?.trim() ?? ''
      return { count, selected }
    })
    expect(local.count).toBe(2)
    expect(local.selected).toContain('note.md')
    await expect(items).toHaveCount(3)
    await expect(items.nth(1)).toHaveClass(/active/)
    await expect(items.nth(1).locator('.title')).toHaveText(local.selected)
    await expect(items.last()).toContainText('note-elsewhere.md')
    // Removing an earlier recent result must not move Enter to the next file.
    await items.first().locator('button.remove').click()
    await expect(items).toHaveCount(2)
    await expect(items.first()).toHaveClass(/active/)
    await expect(items.first().locator('.title')).toHaveText(local.selected)
    await input.fill('note.md')
    await input.evaluate(async el => {
      el.dispatchEvent(new KeyboardEvent('keyup', { key: 'd', bubbles: true }))
      await Promise.resolve()
      el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }))
    })
    await expect(input).toBeHidden()
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('quick open lists recent files and the recent picker opens, filters and removes them (#1609)', async() => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-recent-folder-'))
  const folderName = path.basename(folder)
  const launched = await launchWithMarkdown('# Recent\n', {
    suppressErrorDialog: true,
    preferences: { language: 'en', openFolderInNewWindow: false },
    userDataFiles: {
      'recently-used-documents.json': JSON.stringify([folder])
    }
  })
  const { app, page, filePath } = launched
  const name = path.basename(filePath)

  try {
    await page.waitForTimeout(500)

    await sendIpcToRenderer(app, 'mt::execute-command-by-id', 'file.quick-open')
    const quickInput = page.locator('input.search:visible').first()
    await expect(quickInput).toHaveAttribute('placeholder', 'Search file to open')
    await expect(page.locator('.commands .group-header').first()).toHaveText('recently opened')
    await expect(
      page.locator('.commands li.command-item').filter({ hasText: name })
    ).toHaveCount(1)
    await quickInput.press('Escape')
    await expect(page.locator('input.search:visible')).toHaveCount(0)

    await sendIpcToRenderer(app, 'mt::execute-command-by-id', 'file.quick-open-recent')
    const recentInput = page.locator('input.search:visible').first()
    await expect(recentInput).toHaveAttribute('placeholder', 'Search recent files and folders')
    await expect(page.locator('.commands .group-header').first()).toHaveText('folders')

    const folderItem = page.locator('.commands li.command-item').filter({ hasText: folderName })
    await expect(folderItem).toHaveCount(1)
    await folderItem.click()
    await expect(page.locator('.project-root')).toHaveCount(1)
    await expect(page.locator('.project-root')).toContainText(folderName)
    expect(app.windows()).toHaveLength(1)
    await expect(page.locator('input.search:visible')).toHaveCount(0)

    await sendIpcToRenderer(app, 'mt::execute-command-by-id', 'file.quick-open-recent')
    const reopenedInput = page.locator('input.search:visible').first()
    await expect(reopenedInput).toHaveAttribute('placeholder', 'Search recent files and folders')

    const recentItem = page.locator('.commands li.command-item').filter({ hasText: name })
    await expect(recentItem).toHaveCount(1)

    await reopenedInput.pressSequentially(name.slice(0, 4))
    await expect(page.locator('.commands li.command-item')).toHaveCount(1)

    await recentItem.locator('button.remove').click()
    await expect(page.locator('.commands li.command-item')).toHaveCount(0)
    await expect(page.locator('.no-results')).toHaveText('No matching results')
    await expect(reopenedInput).toBeFocused()
    await page.keyboard.type('hello')
    await expect(reopenedInput).toHaveValue(`${name.slice(0, 4)}hello`)
    await reopenedInput.press('Escape')
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
    fs.rmSync(folder, { recursive: true, force: true })
  }
})
