// Compare two independently started Windows releases. Changing CSS in one
// window can reuse already painted tiles and miss differences on first paint.
// tsx test/parity/themePaint.ts <outside repo> <before mdre.exe> <after mdre.exe>
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Locator } from 'playwright'
import {
  getApplicationBackgroundColor, isDarkThemeId, resolveApplicationTheme, themeBackgroundColors
} from '../../src/common/theme'
import { settle } from './editor'
import { launchPaintWindow, markWindowsProfile } from './webview'

const themes = ['light', ...themeBackgroundColors.keys()]
const width = 1200
const height = 802
type Fixture = 'inline' | 'prose' | 'tasks' | 'selection'
const withCode = (kind: Fixture) => kind === 'inline' || kind === 'selection'
const markdown = (kind: Fixture) => [
  '# 编辑与显示  Aa 123', '', '正文与 **粗体**，*emphasis* 和 ' + (withCode(kind) ? '`code`' : 'plain') + '。',
  '', 'مرحبا 世界 📝', '', ...(kind === 'tasks' ? ['- [x] 第一项', '- [ ] 第二项'] : ['第一项', '第二项']),
  '', '> 引用与 [链接](#abc)', '', '| 名称 | 内容 |', '| --- | --- |', '| 语言 | Rust |', '| 数值 | 42 |', '',
  ...Array<string>(45).fill('下一段正文。\n')
].join('\n')

const measure = (editor: Locator) => editor.evaluate(node => {
  const blocks = node.querySelectorAll('.mu-content, h1, code, blockquote, table, th, td, li')
  return {
    viewport: [innerWidth, innerHeight, devicePixelRatio],
    dark: document.body.classList.contains('dark'),
    active: !!document.querySelector('.title-bar.active'),
    hovering: [...document.querySelectorAll('.mu-front-button-wrapper')].some(button =>
      getComputedStyle(button).opacity !== '0'),
    text: (node as HTMLElement).innerText,
    selected: getSelection()?.toString(),
    size: [node.scrollHeight, node.scrollWidth, node.scrollTop, node.clientWidth, node.clientHeight],
    boxes: [...blocks].map(element => {
      const { x, y, width, height } = element.getBoundingClientRect()
      return [x, y, width, height]
    })
  }
})

// The same title breadcrumbs should be visible on every machine.
const fixtureFile = (dir: string) => join(dir, 'fixtures', '笔记', '主题', '多语言.md')

const capture = async(dir: string, exe: string, mode: string, kind: Fixture, deviceScaleFactor: number) => {
  const profile = join(dir, mode)
  mkdirSync(profile)
  markWindowsProfile(profile)
  writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
    language: 'zh-CN', autoSave: false, openFilesInNewWindow: false, theme: 'light', followSystemTheme: false
  }))
  const file = fixtureFile(dir)
  const host = await launchPaintWindow(exe, profile, file, deviceScaleFactor)
  const { page } = host
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const samples = []
  try {
    const ratio = await page.evaluate(() => devicePixelRatio)
    assert.equal(ratio, deviceScaleFactor)
    const screen = await page.context().newCDPSession(page)
    await screen.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false })
    await page.addStyleTag({ content: '* { caret-color: transparent !important }' })
    const editor = page.locator('.editor-component.mu-editor')
    await editor.locator('table').first().waitFor()
    assert.equal(await editor.locator('code.mu-inline-rule').count(), withCode(kind) ? 1 : 0)
    assert.equal(await editor.locator('li.mu-task-list-item').count(), kind === 'tasks' ? 2 : 0)
    if (kind === 'selection') {
      await editor.locator('.mu-paragraph-content').first().click({ position: { x: 2, y: 8 } })
      await page.keyboard.press('Home')
      await page.keyboard.press('Shift+ArrowDown')
      await page.keyboard.press('Shift+ArrowDown')
    }
    await page.mouse.move(2, 2)
    await delay(600)
    for (const theme of themes) {
      // Compare each legacy preference with its intended light/dark baseline on the old build.
      const target = mode === 'previous' ? resolveApplicationTheme(theme) : theme
      const hex = getApplicationBackgroundColor(theme)
      const rgb = [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16))
      await page.evaluate(theme => window.electron.ipcRenderer.send('mt::set-user-preference', { theme }), target)
      await page.waitForFunction(expected => {
        const parent = document.querySelector('.editor-with-tabs')
        // An inactive title has different text colour and no save-dot gutter.
        return parent && document.querySelector('.title-bar.active') &&
          getComputedStyle(parent).backgroundColor === expected
      }, 'rgb(' + rgb.join(', ') + ')')
      // A newly focused window can receive a late hover over the document.
      // Move away again and wait for MyRE's throttled handler to hide the button.
      await page.mouse.move(2, 2)
      await page.waitForFunction(() => [...document.querySelectorAll('.mu-front-button-wrapper')].every(button =>
        getComputedStyle(button).opacity === '0'))
      // The title bar and checkboxes have their own transitions.
      await settle(page)
      await page.waitForFunction(() => document.getAnimations().every(animation =>
        animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity))
      await delay(250)
      await settle(page)
      const state = await measure(editor)
      assert(state.active, 'Window lost focus before capture: ' + theme)
      assert(!state.hovering, 'Paragraph button still visible before capture: ' + theme)
      if (kind === 'selection') {
        assert(state.selected?.includes('粗体') && state.selected.includes('code') && state.selected.includes('世界'),
          'Missing cross-paragraph selection: ' + theme)
      }
      assert.equal(state.dark, isDarkThemeId(theme), theme)
      assert.equal(await page.locator('#ag-theme').getAttribute('data-theme'), resolveApplicationTheme(theme))
      assert.deepEqual(state.viewport, [width, height, ratio])
      assert(state.boxes.length > 40)
      const { data } = await screen.send('Page.captureScreenshot', { format: 'png' })
      const png = Buffer.from(data, 'base64')
      assert.equal(png.readUInt32BE(16), width * deviceScaleFactor)
      assert.equal(png.readUInt32BE(20), height * deviceScaleFactor)
      assert.deepEqual(await measure(editor), state, 'Layout or selection changed during capture: ' + theme)
      writeFileSync(join(dir, theme + '-' + mode + '.png'), png)
      samples.push({ theme, state, sha256: createHash('sha256').update(png).digest('hex') })
    }
    assert.deepEqual(errors, [])
  } finally {
    await host.close()
  }
  assert.equal(readFileSync(file, 'utf8'), markdown(kind))
  writeFileSync(join(dir, mode + '.json'), JSON.stringify(samples))
  return samples
}

const main = async() => {
  const [root, before, after] = process.argv.slice(2)
  assert([root, before, after].every(p => p && isAbsolute(p)))
  const rel = relative(resolve('../..'), root)
  assert(rel.startsWith('..\\') || isAbsolute(rel))
  const digests = [before, after].map(file => createHash('sha256').update(readFileSync(file)).digest('hex'))
  assert.notEqual(digests[0], digests[1], 'Expected two different releases')
  const output = mkdtempSync(join(root, 'theme-paint-'))
  console.log(output)
  writeFileSync(join(output, 'releases.json'), JSON.stringify(digests))
  const differences: string[] = []
  for (const scale of [1, 1.5]) {
    for (const kind of ['inline', 'prose', 'tasks', 'selection'] as const) {
      const label = kind + '-' + scale * 100
      const dir = join(output, label)
      const file = fixtureFile(dir)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, markdown(kind))
      const original = await capture(dir, before, 'previous', kind, scale)
      const current = await capture(dir, after, 'new', kind, scale)
      assert.equal(original.length, themes.length)
      assert.equal(current.length, themes.length)
      const changed = current.filter(({ theme, state, sha256 }, i) => {
        assert.equal(theme, original[i].theme)
        assert.deepEqual(state, original[i].state, label + ' ' + theme)
        return sha256 !== original[i].sha256
      })
      differences.push(...changed.map(item => label + ' ' + item.theme))
      console.log(label, themes.length, 'themes, changed screenshots', changed.map(item => item.theme))
    }
  }
  assert.deepEqual(differences, [])
}

// A broken debugging connection can drain the event loop during a capture.
// Only a complete comparison of both releases should count as success.
process.exitCode = 1
main().then(() => {
  process.exitCode = 0
}).catch(error => console.error(error))
