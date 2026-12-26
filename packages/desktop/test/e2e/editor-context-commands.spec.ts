import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import {
  clickMenuById, getMarkdownContent, launchElectron, launchWithMarkdown, readApplicationMenu,
  type ApplicationMenuItem
} from './helpers'
import { windowsSession } from '../parity/specHost'

for (const side of ['before', 'after']) {
  test('deleting the whole table keeps typing in the paragraph ' + side, async() => {
    const markdown = '| head |\n| --- |\n| body |'
    const { app, page } = await launchWithMarkdown(side === 'before' ? 'Text\n\n' + markdown : markdown + '\n\nText')
    try {
      const cell = page.locator('.mu-table td').last()
      await cell.click()
      await cell.hover()
      await page.locator('.mu-front-button').click()
      await page.getByRole('button', { name: 'Remove Column' }).click()
      await expect(page.locator('.mu-table')).toHaveCount(0)
      await expect.poll(() => page.evaluate(() => document.getSelection()?.anchorNode?.parentElement
        ?.closest('.mu-paragraph-content')?.textContent)).toBe('Text')
      await page.keyboard.type('!')
      await expect(page.locator('.mu-paragraph-content')).toContainText('!')
    } finally {
      await app.close()
    }
  })
}

test('table menu targets the cell containing a selected image', async() => {
  const imagePath = resolve('static/logo-small.png').replaceAll('\\', '/')
  const { app, page } = await launchWithMarkdown('| Keep | Delete |\n| --- | --- |\n| first | ![logo](<' + imagePath + '>) |')
  try {
    const table = page.locator('.mu-table')
    await table.locator('img').click()
    await expect(page.locator('.mu-image-toolbar .item.edit')).toBeInViewport()
    await page.locator('.mu-front-button').click()
    await expect(page.locator('.table-position')).toHaveText('Row 2, Column 2')
    await page.getByRole('button', { name: 'Remove Column' }).click()
    await expect(table.locator('td')).toHaveText(['Keep', 'first'])
  } finally {
    await app.close()
  }
})

test('dismissed table controls cannot receive focus or execute a stale command', async() => {
  const { app, page } = await launchWithMarkdown('| Keep |\n| --- |\n| body |')
  try {
    const table = page.locator('.mu-table')
    await table.locator('td').last().click()
    await page.locator('.mu-front-button').click()
    const menu = page.locator('.mu-front-menu')
    const remove = menu.getByRole('button', { name: 'Remove Column', includeHidden: true })
    await remove.focus()
    await page.keyboard.press('Escape')
    await expect(menu.locator('..')).toHaveCSS('opacity', '0')
    await page.keyboard.press('Tab')
    await remove.evaluate(button => (button as HTMLButtonElement).focus())
    await expect(remove).not.toBeFocused()
    await remove.evaluate(button => (button as HTMLButtonElement).click())
    await expect(table.locator('td')).toHaveText(['Keep', 'body'])
  } finally {
    await app.close()
  }
})

test('right-click commands use the current selection and window menu', async() => {
  const { app, page } = await launchWithMarkdown('word\n')
  try {
    const saved = await page.evaluate(() => window.electron.ipcRenderer.invoke(
      'mt::keybinding-save-user-keybindings', new Map([['format.strong', 'F8']])
    ))
    expect(saved).toBe(true)
    await expect.poll(async() =>
      (await readApplicationMenu(app)).getMenuItemById('strongMenuItem')?.accelerator
    ).toBe('F8')
    const paragraph = page.locator('.mu-paragraph-content').first()
    const position = { x: 8, y: 8 }
    await paragraph.dblclick({ position })
    await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('word')
    for (const id of ['strongMenuItem', 'heading2MenuItem']) {
      if (windowsSession(app)) {
        const expected = (await readApplicationMenu(app)).getMenuItemById(id)
        if (!expected) throw new Error('Missing application command: ' + id)
        await page.evaluate(({ command, expected }) => {
          window.__mdreSpec.mocks.set('mt::menu::popup', template => {
            const entries = [...template as ApplicationMenuItem[]]
            for (const item of entries) if (item.submenu) entries.push(...item.submenu)
            const entry = entries.find(item => item.id?.startsWith(command + '-mi-'))
            if (!entry?.enabled) throw new Error('Missing or disabled command: ' + command)
            for (const key of ['label', 'enabled', 'checked', 'accelerator'] as const) {
              if (entry[key] !== expected[key]) throw new Error('Menu state differs: ' + key)
            }
            window.__mdreSpec.dispatch({ channel: 'mt::menu::click', args: [{ id: entry.id }] })
            window.__mdreSpec.dispatch({ channel: 'mt::menu::closed', args: [] })
          })
        }, { command: id, expected })
      } else await app.evaluate(({ Menu, BrowserWindow }, command) => {
        const popup = Menu.prototype.popup
        Menu.prototype.popup = function(options) {
          Menu.prototype.popup = popup
          const expected = Menu.getApplicationMenu()?.getMenuItemById(command)
          const entry = this.getMenuItemById(command)
          if (!entry || !expected) throw new Error('Missing command: ' + command)
          for (const key of ['label', 'enabled', 'checked', 'accelerator'] as const) {
            if (entry[key] !== expected[key]) throw new Error('Menu state differs: ' + key)
          }
          const win = options?.window ?? BrowserWindow.getFocusedWindow()
          if (!(win instanceof BrowserWindow)) throw new Error('Missing editor window')
          entry.click(undefined, win, win.webContents)
        }
      }, id)
      await paragraph.click({ button: 'right', position })
      if (id === 'strongMenuItem') {
        await expect(page.locator('.mu-editor strong')).toContainText('word')
        await page.keyboard.press('ArrowRight')
      }
    }
    expect((await getMarkdownContent(page, app)).trim()).toBe('## **word**')
  } finally {
    await app.close()
  }
})

test('table front button edits the displayed cell and saves column alignment', async() => {
  const { app, page, filePath } = await launchWithMarkdown('| A |\n| --- |\n| x |\n\nBetween\n\n| B | C |\n| --- | --- |\n| y | z |\n')
  try {
    const tables = page.locator('.mu-table')
    const table = tables.nth(1)
    const cell = table.locator('tr').nth(1).locator('td').nth(1)
    const menu = page.locator('.mu-front-menu')
    const open = async() => {
      await cell.click()
      await cell.hover()
      await page.locator('.mu-front-button').click()
      await expect(menu.locator('.table-position')).toHaveText('Row 2, Column 2')
    }
    for (const align of ['Left', 'Right', 'Center', 'Center']) {
      await open()
      await menu.getByRole('button', { name: 'Align ' + align }).click()
      await expect(cell).toHaveCSS('text-align', align.toLowerCase())
      await expect(table.locator('td[data-align="' + align.toLowerCase() + '"]')).toHaveCount(2)
    }
    for (const [action, rows, columns] of [
      ['Insert Row Above', 3, 2], ['Insert Row Below', 3, 2], ['Insert Column Left', 2, 3],
      ['Insert Column Right', 2, 3], ['Remove Row', 1, 2], ['Remove Column', 2, 1]
    ] as const) {
      await open()
      await menu.getByRole('button', { name: action }).click()
      await expect(table.locator('tr')).toHaveCount(rows)
      await expect(table.locator('tr').first().locator('td')).toHaveCount(columns)
      if (action.startsWith('Insert')) {
        const row = action === 'Insert Row Above' ? 2 : 1
        const column = action === 'Insert Column Left' ? 2 : 1
        await expect(table.locator('tr').nth(row).locator('td').nth(column)).toHaveText('z')
      } else {
        await expect(table).not.toContainText('z')
      }
      await clickMenuById(app, 'undoMenuItem')
      await expect(cell).toHaveText('z')
    }
    const firstTable = tables.first()
    await firstTable.locator('td').first().hover()
    const button = page.locator('.mu-front-button')
    await expect.poll(async() => {
      const handle = await button.boundingBox()
      const target = await firstTable.boundingBox()
      return !!handle && !!target && Math.abs(handle.y - target.y) < handle.height
    }).toBe(true)
    await button.click()
    await expect(menu.locator('.table-position')).toHaveText('Row 1, Column 1')
    await page.keyboard.press('Escape')
    expect(await getMarkdownContent(page, app)).toMatch(/\|\s*-+\s*\|\s*:-+:\s*\|/)
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8')).toMatch(/\|\s*:-+:\s*\|/)
  } finally {
    await app.close()
  }
  const reopened = await launchElectron([filePath])
  try {
    await expect(reopened.page.locator('.mu-table').nth(1).locator('td[data-align="center"]')).toHaveCount(2)
  } finally {
    await reopened.app.close()
  }
})

for (const theme of ['light', 'dark']) {
  test('Chinese table controls and final-column deletion in ' + theme, async() => {
    const { app, page } = await launchWithMarkdown('| 标题 |\n| --- |\n| 正文 |\n', {
      preferences: { language: 'zh-CN', followSystemTheme: false, theme },
      windowLayout: { showSideBar: false }
    })
    try {
      if (windowsSession(app)) await page.setViewportSize({ width: 800, height: 600 })
      else await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(800, 600))
      const table = page.locator('.mu-table')
      const cell = table.locator('td').last()
      await cell.click()
      await cell.hover()
      await page.locator('.mu-front-button').click()
      const menu = page.locator('.mu-front-menu')
      await expect(menu.locator('.table-position')).toHaveText('第 2 行，第 1 列')
      await expect(menu.getByRole('button', { name: '居中对齐' })).toBeInViewport({ ratio: 1 })
      await menu.getByRole('button', { name: '删除所在列' }).click()
      await expect(table).toHaveCount(0)
      await clickMenuById(app, 'undoMenuItem')
      await expect(cell).toHaveText('正文')
      await clickMenuById(app, 'redoMenuItem')
      await expect(table).toHaveCount(0)
      await page.keyboard.type('next')
      await expect(page.locator('.mu-paragraph-content')).toContainText('next')
    } finally {
      await app.close()
    }
  })
}
