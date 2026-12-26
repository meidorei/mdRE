// Compare the release's table paint grouping with the same view without it.
// tsx test/parity/tablePaint.ts <outside repo> <extracted mdre.exe>
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Locator, Page } from 'playwright'
import { tableDocument } from './editor'
import { launchWindows, markWindowsProfile } from './webview'

const settle = async(page: Page) => {
  await page.evaluate(async() => {
    await document.fonts.ready
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  })
}

const measure = (viewport: Locator) => viewport.evaluate(node => {
  const cells = node.querySelectorAll('figure.mu-table, table, th, td, .mu-table-cell-content')
  const [rect, ...boxes] = [node, ...cells].map(element => {
    const { x, y, width, height } = element.getBoundingClientRect()
    return [x, y, width, height]
  })
  return {
    rect,
    scroll: [node.clientWidth, node.clientHeight, node.scrollHeight, node.scrollTop],
    text: getSelection()?.toString(),
    selected: node.querySelectorAll('.mu-table-cell-selected').length,
    boxes
  }
})

const compare = async(root: string, exe: string, theme: string) => {
  const dir = join(root, theme)
  const profile = join(dir, 'profile')
  mkdirSync(profile, { recursive: true })
  markWindowsProfile(profile)
  writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
    language: 'zh-CN', autoSave: false, openFilesInNewWindow: false, theme, followSystemTheme: false
  }))
  const plain = join(dir, 'plain.md')
  const tables = join(dir, 'tables.md')
  writeFileSync(plain, 'Plain text\n')
  const original = tableDocument()
  writeFileSync(tables, original)
  const host = await launchWindows(exe, profile, [plain])
  const { page } = host
  try {
    page.setDefaultTimeout(12000)
    const viewport = page.locator('.editor-component.mu-editor')
    const column = viewport.locator('.mu-container')
    const isolation = () => column.evaluate(node => getComputedStyle(node).isolation)
    const screen = await page.context().newCDPSession(page)
    const resize = async(width: number, height: number) => {
      await screen.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1.5, mobile: false })
      await settle(page)
    }
    await resize(1200, 802)
    await viewport.getByText('Plain text', { exact: true }).first().waitFor()
    assert.equal(await isolation(), 'auto')
    await page.evaluate(path => window.electron.ipcRenderer.send('mt::open-file', path, {}), tables)
    await page.waitForFunction(() => document.querySelectorAll('.editor-component table').length === 55)
    await settle(page)
    assert.equal(await page.evaluate(() => document.body.classList.contains('dark')), theme === 'dracula')
    await page.emulateMedia({ media: 'print' })
    assert.equal(await isolation(), 'auto')
    await page.emulateMedia({ media: 'screen' })
    await settle(page)
    await page.mouse.move(2, 2)
    await delay(700)

    type View = Omit<Awaited<ReturnType<typeof measure>>, 'boxes'>
    const rows: Array<View & { name: string; boxes: number }> = []
    const check = async(name: string) => {
      const snapshot = async(mode: string) => {
        await settle(page)
        await delay(180)
        const state = await measure(viewport)
        const png = await viewport.screenshot({
          path: join(dir, name + '-' + mode + '.png'), animations: 'disabled', caret: 'hide'
        })
        return { state, png }
      }
      assert.equal(await isolation(), 'isolate')
      const actual = await snapshot('release')
      const control = await page.addStyleTag({ content: '.editor-component .mu-container { isolation: auto !important }' })
      try {
        assert.equal(await isolation(), 'auto')
        const reference = await snapshot('control')
        assert.deepEqual(actual.state, reference.state, name + ' changed layout or selection')
        assert.ok(actual.png.equals(reference.png), name + ' changed screen pixels')
      } finally {
        await control.evaluate(style => { style.parentNode?.removeChild(style) })
      }
      const { boxes, ...view } = actual.state
      assert.equal(boxes.length, 55 * (2 + 21 * 2 * 2))
      rows.push({ name, ...view, boxes: boxes.length })
      console.log('PASS', theme, name, boxes.length, 'boxes and identical PNGs')
      return view
    }

    assert.equal((await check('top')).scroll[3], 0)
    await viewport.evaluate(node => { node.scrollTop = 27542 })
    assert.ok(Math.abs((await check('middle')).scroll[3] - 27542) <= 1)
    await resize(740, 600)
    await check('narrow')
    await resize(1200, 802)
    await viewport.evaluate(node => { node.scrollTop = 0 })
    await settle(page)
    const trs = viewport.locator('table').first().locator('tr')
    const cell = (row: number, col: number) => trs.nth(row).locator('td').nth(col)
    await cell(1, 1).click({ position: { x: 32, y: 12 } })
    await page.keyboard.press('Shift+ArrowRight')
    assert.equal((await check('text')).text?.length, 1)

    const start = await cell(1, 0).boundingBox()
    const end = await cell(3, 1).boundingBox()
    assert(start && end)
    await page.mouse.move(start.x + 18, start.y + 10)
    await page.mouse.down()
    await page.mouse.move(end.x + 30, end.y + 10, { steps: 12 })
    await page.mouse.up()
    await page.waitForFunction(() => document.querySelectorAll('.mu-table-cell-selected').length === 6)
    assert.equal((await check('cells')).selected, 6)
    writeFileSync(join(dir, 'results.json'), JSON.stringify(rows, null, 2))
  } finally {
    await host.close()
  }
  assert.equal(readFileSync(tables, 'utf8'), original)
}

const main = async() => {
  const [output, exe] = process.argv.slice(2)
  assert(output && isAbsolute(output) && exe && isAbsolute(exe))
  const local = relative(resolve('../..'), output)
  assert(local.startsWith('..') || isAbsolute(local))
  mkdirSync(output, { recursive: true })
  const dir = mkdtempSync(join(output, 'table-paint-'))
  console.log(dir)
  for (const theme of ['light', 'dracula']) await compare(dir, exe, theme)
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
