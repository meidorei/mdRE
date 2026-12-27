// Compare screen scrolling, table painting and the original rendering in one window.
// tsx test/parity/tablePaint.ts <outside repo> <extracted mdre.exe>
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Locator, Page } from 'playwright'
import { getThemeBackgroundColor } from '../../src/common/theme'
import { settle, tableDocument } from './editor'
import { launchPaintWindow, markWindowsProfile } from './webview'

// A CDP clip re-rasterizes shadows at a different origin even at 100%.
// Extract the exact editor rectangle from a separately captured full frame.
// A detached canvas only decodes and crops the PNG, without any scaling.
const editorPixels = async(page: Page, data: string, rect: number[], scale: number): Promise<Buffer> => {
  const [x, y, width, height] = rect.map(n => Math.round(n * scale))
  const output = await page.evaluate(async({ data, x, y, width, height }) => {
    const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0))
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    try {
      if (x < 0 || y < 0 || x + width > bitmap.width || y + height > bitmap.height) {
        throw new Error('Editor outside captured viewport')
      }
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (!ctx) throw new Error('Missing 2D canvas')
      ctx.drawImage(bitmap, -x, -y)
      return canvas.toDataURL('image/png').split(',')[1]
    } finally {
      bitmap.close()
    }
  }, { data, x, y, width, height })
  const png = Buffer.from(output, 'base64')
  assert.equal(png.readUInt32BE(16), width)
  assert.equal(png.readUInt32BE(20), height)
  return png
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

const compare = async(root: string, exe: string, theme: string, deviceScaleFactor: number) => {
  const dir = join(root, theme + '-' + deviceScaleFactor * 100)
  const profile = join(dir, 'profile')
  mkdirSync(profile, { recursive: true })
  markWindowsProfile(profile)
  writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
    language: 'zh-CN', autoSave: false, openFilesInNewWindow: false, theme, followSystemTheme: false
  }))
  // The title bar shows the last three parent names. Keep the temporary
  // directory's random suffix out of the image across runs and DPI settings.
  const fixtures = join(dir, 'editor-fixtures', 'markdown-documents', 'table-layout')
  mkdirSync(fixtures, { recursive: true })
  const plain = join(fixtures, 'plain.md')
  const inline = join(fixtures, 'inline.md')
  const code = 'Text with `code` and **emphasis**.\n'
  writeFileSync(inline, code)
  const list = join(fixtures, 'list.md')
  writeFileSync(list, '- [x] checked\n- [ ] open\n\n1. ordinary\n')
  const tables = join(fixtures, 'tables.md')
  writeFileSync(plain, 'Plain text\n')
  const original = tableDocument()
  writeFileSync(tables, original)
  const host = await launchPaintWindow(exe, profile, plain, deviceScaleFactor)
  const { page } = host
  try {
    page.setDefaultTimeout(12000)
    const viewport = page.locator('.editor-component.mu-editor')
    const column = viewport.locator('.mu-container')
    const isolation = () => column.evaluate(node => getComputedStyle(node).isolation)
    const paint = () => viewport.evaluate(node => {
      const { backgroundColor, backgroundAttachment, willChange } = getComputedStyle(node)
      const parent = node.closest('.editor-with-tabs')
      if (!parent) throw new Error('Missing editor background')
      const theme = getComputedStyle(parent).backgroundColor
      const tables = Array.from(node.querySelectorAll('figure.mu-table'), table => getComputedStyle(table).contain)
      return {
        background: backgroundColor === theme ? 'theme' : backgroundColor,
        attachment: backgroundAttachment, willChange,
        layerAllowed: node.hasAttribute('data-scroll-layer'), tables: [...new Set(tables)]
      }
    })
    const ratio = await page.evaluate(() => devicePixelRatio)
    assert.equal(ratio, deviceScaleFactor)
    const originalPaint = {
      background: 'rgba(0, 0, 0, 0)', attachment: 'scroll', willChange: 'auto', layerAllowed: ratio === 1
    }
    const screenPaint = ratio === 1
      ? { background: 'theme', attachment: 'local', willChange: 'scroll-position', layerAllowed: true }
      : originalPaint
    const tablePaint = ['layout']
    const screen = await page.context().newCDPSession(page)
    await page.addStyleTag({ content: '* { caret-color: transparent !important }' })
    const resize = async(width: number, height: number) => {
      await screen.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false })
      await settle(page)
      assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]), [width, height, ratio])
    }
    await resize(1200, 802)
    await viewport.getByText('Plain text', { exact: true }).first().waitFor()
    assert.deepEqual(await paint(), { ...screenPaint, tables: [] })
    if (theme === 'light') {
      // Check the themes with translucent tracks and then switch back in
      // the same window. Only the isolated test profile gets updated.
      for (const target of ['graphite', 'material-dark', 'ulysses', 'light']) {
        await page.evaluate(theme => window.electron.ipcRenderer.send('mt::set-user-preference', { theme }), target)
        const hex = getThemeBackgroundColor(target)
        const channels = [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16))
        await page.waitForFunction(expected => {
          const editor = document.querySelector('.editor-with-tabs')
          return editor && getComputedStyle(editor).backgroundColor === expected
        }, 'rgb(' + channels.join(', ') + ')')
        await settle(page)
        const expected = target === 'light' ? screenPaint : { ...originalPaint, layerAllowed: false }
        assert.deepEqual(await paint(), { ...expected, tables: [] }, target)
      }
    }
    assert.equal(await isolation(), 'auto')
    const codeSpan = viewport.locator('code.mu-inline-rule')
    const paragraph = viewport.locator('.mu-paragraph-content').first()
    await paragraph.click()
    await page.keyboard.press('End')
    await page.keyboard.insertText(' `code`')
    await codeSpan.waitFor()
    assert.deepEqual(await paint(), { ...originalPaint, layerAllowed: false, tables: [] })
    await page.keyboard.press('Control+z')
    await codeSpan.waitFor({ state: 'detached' })
    assert.equal(await paragraph.innerText(), 'Plain text')
    assert.deepEqual(await paint(), { ...screenPaint, tables: [] })
    await page.keyboard.press('Control+y')
    await codeSpan.waitFor()
    assert.deepEqual(await paint(), { ...originalPaint, layerAllowed: false, tables: [] })
    await page.keyboard.press('Control+z')
    await codeSpan.waitFor({ state: 'detached' })
    assert.equal(await paragraph.innerText(), 'Plain text')
    assert.deepEqual(await paint(), { ...screenPaint, tables: [] })
    await page.evaluate(path => window.electron.ipcRenderer.send('mt::open-file', path, {}), inline)
    await viewport.locator('code.mu-inline-rule').first().waitFor()
    assert.deepEqual(await paint(), { ...originalPaint, layerAllowed: false, tables: [] })
    await page.evaluate(path => window.electron.ipcRenderer.send('mt::open-file', path, {}), list)
    await viewport.locator('li.mu-task-list-item').first().waitFor()
    await viewport.locator('ol li').first().waitFor()
    assert.deepEqual(await paint(), { ...originalPaint, layerAllowed: false, tables: [] })
    await page.evaluate(path => window.electron.ipcRenderer.send('mt::open-file', path, {}), tables)
    await page.waitForFunction(() => document.querySelectorAll('.editor-component table').length === 55)
    await settle(page)
    assert.equal(await page.evaluate(() => document.body.classList.contains('dark')), theme === 'dracula')
    assert.deepEqual(await paint(), { ...screenPaint, tables: tablePaint })
    // User styles can provide translucent colors or a background image.
    const custom = await page.addStyleTag({ content: '/* custom sheet */' })
    try {
      await custom.evaluate(node => {
        if (!(node instanceof HTMLStyleElement)) throw new Error('Expected a custom style element')
        node.id = 'custom-styles'
      })
      assert.deepEqual(await paint(), { ...originalPaint, tables: ['none'] })
    } finally {
      await custom.evaluate(node => { node.parentNode?.removeChild(node) })
    }
    assert.deepEqual(await paint(), { ...screenPaint, tables: tablePaint })
    await page.emulateMedia({ media: 'print' })
    assert.deepEqual(await paint(), { ...originalPaint, tables: ['none'] })
    assert.equal(await isolation(), 'auto')
    await page.emulateMedia({ media: 'screen' })
    await settle(page)
    await page.mouse.move(2, 2)
    await delay(700)

    // A burst capture can rasterize the clipped edge of the title differently
    // from the first frame after a pause, even when no layout or rule changes.
    // Compare the first frame across modes and the subsequent pair both
    // within and across modes. The editor must also match the first frame.
    const waitForFrame = async(): Promise<void> => {
      await settle(page)
      await delay(1700)
      await page.waitForFunction(() => document.getAnimations().every(animation =>
        animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity))
      await settle(page)
    }

    type View = Omit<Awaited<ReturnType<typeof measure>>, 'boxes'>
    const rows: Array<View & { name: string; boxes: number }> = []
    const check = async(name: string, selectText?: () => Promise<void>) => {
      const snapshot = async(mode: string, held?: Awaited<ReturnType<typeof measure>>) => {
        if (selectText) {
          // Keep the selection across the rule change, then open the toolbar
          // with the same real gesture in each mode. Changing paint groups
          // under an existing shadow can reuse partially rasterized tiles.
          if (held) assert.deepEqual(await measure(viewport), held, mode + ' changed the held selection or layout')
          await selectText()
        }
        await waitForFrame()
        const state = await measure(viewport)
        // Capture the entire frame, including the toolbar and shadows.
        // Playwright locator screenshots can reset the emulated scale
        // on a different CDP connection. Keep capture on this session.
        const [width, height] = await page.evaluate(() => [innerWidth, innerHeight])
        const takeFrame = async() => {
          const { data } = await screen.send('Page.captureScreenshot', { format: 'png' })
          const png = Buffer.from(data, 'base64')
          assert.equal(png.readUInt32BE(16), Math.round(width * deviceScaleFactor))
          assert.equal(png.readUInt32BE(20), Math.round(height * deviceScaleFactor))
          assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]), [width, height, ratio])
          return { data, png }
        }
        const first = await takeFrame()
        writeFileSync(join(dir, name + '-' + mode + '-initial.png'), first.png)
        await settle(page)
        const { png } = await takeFrame()
        writeFileSync(join(dir, name + '-' + mode + '.png'), png)
        await settle(page)
        const repeat = await takeFrame()
        if (!png.equals(repeat.png)) {
          writeFileSync(join(dir, name + '-' + mode + '-repeat.png'), repeat.png)
          assert.fail(name + ' changed between full captures in ' + mode)
        }
        const isolationPng = await editorPixels(page, repeat.data, state.rect, deviceScaleFactor)
        const initialEditor = await editorPixels(page, first.data, state.rect, deviceScaleFactor)
        assert.ok(initialEditor.equals(isolationPng), name + ' changed editor pixels after initial capture')
        assert.deepEqual(await measure(viewport), state, name + ' changed layout or selection during capture')
        writeFileSync(join(dir, name + '-' + mode + '-editor.png'), isolationPng)
        assert.equal(await page.evaluate(() => devicePixelRatio), ratio)
        return { state, initial: first.png, png, isolationPng }
      }
      assert.equal(await isolation(), 'isolate')
      const actual = await snapshot('release')
      const actualPaint = await paint()
      if (name === 'text') {
        assert.equal(actualPaint.layerAllowed, false)
        assert.equal(await page.locator('.mu-format-picker-container').evaluate(el => getComputedStyle(el).opacity), '1')
      }
      if (['top', 'middle', 'narrow'].includes(name)) assert.equal(actualPaint.layerAllowed, ratio === 1)
      assert.deepEqual(actualPaint, actualPaint.layerAllowed
        ? { ...screenPaint, tables: tablePaint }
        : { ...originalPaint, layerAllowed: false, tables: tablePaint })
      // Compare to the previous rules, then to the same document with
      // the existing table isolation disabled too.
      await page.evaluate(() => document.documentElement.removeAttribute('data-webview2'))
      try {
        assert.equal(await isolation(), 'isolate')
        assert.deepEqual(await paint(), { ...originalPaint, layerAllowed: actualPaint.layerAllowed, tables: ['none'] })
        const before = await snapshot('previous', actual.state)
        assert.deepEqual(actual.state, before.state, name + ' changed layout or selection from previous release')
        assert.ok(actual.initial.equals(before.initial), name + ' changed initial frame from previous release')
        assert.ok(actual.png.equals(before.png), name + ' changed screen pixels from previous release')
        assert.ok(actual.isolationPng.equals(before.isolationPng), name + ' changed editor pixels from previous release')
        const control = await page.addStyleTag({ content: '.editor-component .mu-container { isolation: auto !important }' })
        try {
          assert.equal(await isolation(), 'auto')
          const reference = await snapshot('control', actual.state)
          assert.deepEqual(actual.state, reference.state, name + ' changed layout or selection')
          assert.ok(actual.initial.equals(reference.initial), name + ' changed initial frame')
          assert.ok(actual.png.equals(reference.png), name + ' changed screen pixels')
          assert.ok(actual.isolationPng.equals(reference.isolationPng), name + ' changed editor pixels')
        } finally {
          await control.evaluate(style => { style.parentNode?.removeChild(style) })
        }
      } finally {
        await page.evaluate(() => document.documentElement.setAttribute('data-webview2', ''))
      }
      const { boxes, ...view } = actual.state
      assert.equal(boxes.length, 55 * (2 + 21 * 2 * 2))
      rows.push({ name, ...view, boxes: boxes.length })
      console.log('PASS', theme, deviceScaleFactor, name, boxes.length, 'boxes and identical PNGs')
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
    const text = await check('text', async() => {
      await cell(1, 1).click({ position: { x: 32, y: 12 } })
      await page.keyboard.press('Shift+ArrowRight')
    })
    assert.equal(text.text?.length, 1)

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
  assert.equal(readFileSync(plain, 'utf8'), 'Plain text\n')
  assert.equal(readFileSync(inline, 'utf8'), code)
  assert.equal(readFileSync(list, 'utf8'), '- [x] checked\n- [ ] open\n\n1. ordinary\n')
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
  for (const scale of [1, 1.5]) {
    for (const theme of ['light', 'dracula']) await compare(dir, exe, theme, scale)
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
