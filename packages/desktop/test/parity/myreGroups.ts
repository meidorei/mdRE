// tsx test/parity/myreGroups.ts <external directory> <before.exe> <after.exe> [--grouped-baseline]
// Keep real browser selection and composition across a layout group boundary.
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { CDPSession, Page } from 'playwright'
import { isolatePasteFiles, openBenchmarkFile, settle, until } from './editor'
import { paragraphs, sha256 } from './myreComparison'
import { launchWindows, markWindowsProfile } from './webview'

const paste = async(page: Page, text: string) => {
  await page.evaluate(value => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', value)
    const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
    document.dispatchEvent(event)
    if (!event.defaultPrevented) throw new Error('Paste not handled')
  }, text)
}

const caret = async(page: Page) => page.evaluate(selector => {
  const selection = document.getSelection()
  if (!selection) throw new Error('Missing browser selection')
  const nodes = Array.from(document.querySelectorAll(selector))
  const [anchor, focus] = ['anchor', 'focus'].map((key) => {
    const node = key === 'anchor' ? selection.anchorNode : selection.focusNode
    const offset = key === 'anchor' ? selection.anchorOffset : selection.focusOffset
    const element = (node instanceof Element ? node : node?.parentElement)?.closest(selector)
    if (!element || !node) throw new Error('Selection escaped the paragraph')
    const range = new Range()
    range.selectNodeContents(element)
    range.setEnd(node, offset)
    return [nodes.indexOf(element), range.toString().length]
  })
  return { anchor, focus, text: selection.toString() }
}, paragraphs)

// Chromium can silently drop the composition if its text node is moved.
const switchStyleDuringInput = async(page: Page, session: CDPSession, file: string, original: string) => {
  const first = page.locator(paragraphs).first()
  const groups = page.locator('.mu-editor .mu-paragraph-group')
  const style = async(customCss: string) => {
    await page.evaluate(css => window.electron.ipcRenderer.send('mt::set-user-preference', { customCss: css }), customCss)
    await page.waitForFunction(enabled => !!document.querySelector('#custom-styles') === enabled, !!customCss)
    await settle(page)
  }
  for (const cross of [false, true]) {
    for (const commit of [false, true]) {
      await first.click()
      await page.keyboard.press('End')
      if (cross) {
        await page.keyboard.press('Shift+ArrowRight')
        await page.keyboard.press('Shift+ArrowRight')
      }
      await settle(page)
      const selected = await caret(page)
      const count = await groups.count()
      assert(count > 2)
      await session.send('Input.imeSetComposition', { text: 'nihao', selectionStart: 5, selectionEnd: 5 })
      await style('.mu-container > p { color: inherit }')
      assert.equal(await groups.count(), count)
      if (commit) {
        await session.send('Input.insertText', { text: '你好' })
        const after = original.replace(cross ? '10000\n\np' : '10000', '10000你好')
        await until(page, 'commit during style change', s => s.name === file && s.text === after && s.dirty)
      } else {
        await session.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
      }
      await groups.first().waitFor({ state: 'detached' })
      if (commit) await page.keyboard.press('Control+z')
      await until(page, 'restore after style change', s => s.name === file && s.text === original && !s.dirty)
      await settle(page)
      assert.equal(await first.textContent(), 'paragraph 10000')
      assert.deepEqual(await caret(page), selected)
      await style('')
      await page.keyboard.press('Control+w')
      await until(page, 'close after style change', s => !s.tabs.includes(file))
      await openBenchmarkFile(page, file)
      await until(page, 'reopen after style change', s => s.name === file && s.text === original && !s.dirty)
      await groups.first().waitFor({ state: 'attached' })
    }
  }
}

type Layout = 'legacy' | 'grouped' | 'custom'

const exercise = async(page: Page, file: string, variant: Layout) => {
  const lines = Array.from({ length: 1200 }, (_, i) => 'paragraph ' + (10000 + i))
  const initial = lines.join('\n\n')
  writeFileSync(file, initial, { flag: 'wx' })
  await openBenchmarkFile(page, file)
  const verify = async(step: string, text: string, dirty: boolean) => {
    await until(page, step, s => s.name === file && s.text === text && s.dirty === dirty)
  }
  await verify('open', initial, false)
  const blocks = page.locator(paragraphs)
  await blocks.last().waitFor()
  await settle(page)
  const edge = 96
  const last = lines[0].length
  const groups = page.locator('.mu-editor .mu-paragraph-group')
  if (variant === 'grouped') {
    assert(await groups.count() > 2)
    assert.equal(await groups.first().locator('p').count(), edge)
  } else {
    assert.equal(await groups.count(), 0)
  }
  const layout = []
  const session = await page.context().newCDPSession(page)
  for (const [width, height, scale] of [[1200, 800, 1], [720, 550, 1.5]]) {
    await session.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false })
    await settle(page)
    layout.push(await blocks.evaluateAll(items => {
      const root = document.querySelector('.mu-editor')
      if (!root) throw new Error('Missing editor')
      return [root.scrollHeight, ...items.flatMap(item => {
        const rect = item.getBoundingClientRect()
        return [rect.x, rect.y + root.scrollTop, rect.width, rect.height]
      })]
    }))
  }
  const place = async(index: number, key: 'Home' | 'End') => {
    await blocks.nth(index).click()
    await page.keyboard.press(key)
    await settle(page)
    assert.deepEqual((await caret(page)).focus, [index, key === 'Home' ? 0 : last])
  }
  const selections = []
  for (const [index, at, keys, target] of [
    [edge - 1, 'End', ['Shift+ArrowRight', 'Shift+ArrowRight'], [edge, 1]],
    [edge, 'Home', ['Shift+ArrowLeft', 'Shift+ArrowLeft'], [edge - 1, last - 1]],
    [edge - 1, 'End', ['Shift+ArrowDown'], [edge, last]],
    [edge, 'Home', ['Control+End'], [lines.length - 1, last]],
    [edge, 'End', ['Control+Home'], [0, 0]]
  ] as const) {
    await place(index, at)
    for (const key of keys) await page.keyboard.press(key)
    await settle(page)
    const snapshot = await caret(page)
    assert.deepEqual(snapshot.focus, target, keys.join(' '))
    selections.push(snapshot)
  }

  await place(edge, 'Home')
  await page.keyboard.press('Control+Shift+j')
  await page.waitForFunction(({ selector, index }) => {
    const items = document.querySelectorAll(selector)
    const opacity = [-1, 0, 1].map(delta => {
      const p = items[index + delta].closest('p')
      if (!p) throw new Error('Missing paragraph')
      return getComputedStyle(p).opacity
    })
    return document.querySelector('.mu-focus-mode') && opacity.join() === '0.25,1,0.25'
  }, { selector: paragraphs, index: edge })
  await page.keyboard.press('Control+Shift+j')
  await page.waitForFunction(() => !document.querySelector('.mu-focus-mode'))
  await page.keyboard.press('Control+a')
  await settle(page)
  assert.equal(await page.evaluate(() => document.getSelection()?.toString()), lines[edge])
  await page.keyboard.press('Control+a')
  await settle(page)
  const all = await page.evaluate(() => document.getSelection()?.toString())
  const selected = all?.trim().split(/\n+/)
  assert.equal(selected?.length, lines.length)
  assert(selected.every((text, i) => text === lines[i]), 'Select all must include all paragraphs in order')
  const copied = await page.evaluate(() => {
    const clipboardData = new DataTransfer()
    const event = new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true })
    document.dispatchEvent(event)
    if (!event.defaultPrevented) throw new Error('Copy not handled')
    return { text: clipboardData.getData('text/plain'), html: clipboardData.getData('text/html') }
  })
  assert(copied.text.trimEnd() === initial, 'Full selection must copy as the original Markdown')
  assert(!copied.html.includes('mu-paragraph-group'), 'Layout leaked into rich text')

  await place(edge - 1, 'End')
  const point = async(index: number, offset: number) => blocks.nth(index).evaluate((el, pos) => {
    const node = el.querySelector('.mu-plain-text')?.firstChild
    if (!(node instanceof Text)) throw new Error('Missing paragraph text')
    const range = new Range()
    range.setStart(node, pos)
    range.collapse(true)
    const rect = range.getBoundingClientRect()
    return [rect.x, rect.y + rect.height / 2] as const
  }, offset)
  const start = await point(edge - 1, 3)
  const end = await point(edge, 6)
  await page.mouse.move(...start)
  await page.mouse.down()
  await page.mouse.move(...end, { steps: 10 })
  await page.mouse.up()
  await settle(page)
  const drag = await caret(page)
  assert.deepEqual(drag.anchor, [edge - 1, 3])
  assert.deepEqual(drag.focus, [edge, 6])
  selections.push(drag)

  // Older builds cut the range separately and can retain part of the IME
  // preedit. Require a single undo in both new layouts.
  if (variant !== 'legacy') {
    await isolatePasteFiles(page)
    const checkReplacement = async(action: string, text: string) => {
      const replaced = initial.replace(lines[edge - 1] + '\n\n' + lines[edge],
        lines[edge - 1].slice(0, 3) + text + lines[edge].slice(6))
      await verify(action, replaced, true)
      for (const [key, expected] of [['Control+z', initial], ['Control+y', replaced], ['Control+z', initial]]) {
        await page.keyboard.press(key)
        await verify(key, expected, expected !== initial)
        if (expected === initial) assert.deepEqual(await caret(page), drag)
      }
    }
    await paste(page, '跨段📝')
    await checkReplacement('paste across groups', '跨段📝')
    await page.keyboard.press('x')
    await checkReplacement('type across groups', 'x')
    for (const text of ['ni', 'nihao', '']) {
      await session.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
      await verify(text ? 'composition in progress' : 'cancel composition', initial, false)
    }
    assert.deepEqual(await caret(page), drag)
    await session.send('Input.imeSetComposition', { text: 'nihao', selectionStart: 5, selectionEnd: 5 })
    await session.send('Input.insertText', { text: '你好' })
    await checkReplacement('commit composition across groups', '你好')
    // Split a group in its interior when a paragraph becomes a structural block.
    for (const [text, tag] of [['## 标题', 'h2'], ['- 列表', 'ul']]) {
      await place(edge + 12, 'End')
      await page.keyboard.press('Control+a')
      await settle(page)
      await paste(page, text)
      await verify('paste ' + tag, initial.replace(lines[edge + 12], text), true)
      assert.equal(await page.locator('.mu-editor .mu-container > ' + tag).count(), 1)
      await page.keyboard.press('Control+z')
      await verify('undo ' + tag, initial, false)
      assert.equal(await blocks.count(), lines.length)
    }
  }
  await place(edge, 'Home')
  await page.keyboard.press('Backspace')
  await verify('merge groups', initial.replace(lines[edge - 1] + '\n\n', lines[edge - 1]), true)
  await page.keyboard.press('Enter')
  await verify('split again', initial, false)
  await place(edge, 'End')
  await session.send('Input.imeSetComposition', { text: 'nihao', selectionStart: 5, selectionEnd: 5 })
  await session.send('Input.insertText', { text: '你好' })
  await page.keyboard.press('Control+s')
  const saved = initial.replace(lines[edge], lines[edge] + '你好')
  await verify('save after composition', saved, false)
  assert(readFileSync(file).equals(Buffer.from(saved)))
  await page.keyboard.press('Control+w')
  await until(page, 'close', s => !s.tabs.includes(file))
  await openBenchmarkFile(page, file)
  await verify('reopen', saved, false)
  assert.equal(await blocks.nth(edge).textContent(), lines[edge] + '你好')
  if (variant === 'grouped') await switchStyleDuringInput(page, session, file, saved)
  await session.detach()
  return { layout, selections, all, copied, saved: sha256(file) }
}

const exerciseSections = async(page: Page, file: string, previous: string, grouped: boolean) => {
  await page.keyboard.press('Control+w')
  await until(page, 'close previous document', s => !s.tabs.includes(previous))
  const shortRun = (chapter: number, count: number) =>
    Array.from({ length: count }, (_, i) => `section ${chapter} run ${count} line ${i}`)
  const chapters = 12
  const markdown = Array.from({ length: chapters }, (_, chapter) => [
    '## Section ' + chapter,
    ...Array.from({ length: 132 }, (_, i) => i === 95 || i === 96
      ? '段落 ' + chapter + '-' + i + ' **粗体** 和 `code`，跨行内容📝。'.repeat(5)
      : 'paragraph ' + chapter + '-' + i),
    // Use the serializer's spacing so undo must restore a clean tab and identical bytes.
    '> ## 引用\n>\n> 正文\n>\n> - 子项',
    ...shortRun(chapter, 7),
    '- [x] 已完成\n- [ ] 待完成',
    ...shortRun(chapter, 8),
    '| A   | B   |\n| --- | --- |\n| 甲  | 乙  |',
    ...shortRun(chapter, 9),
    '***',
    ...shortRun(chapter, 15)
  ].join('\n\n')).join('\n\n')
  writeFileSync(file, markdown, { flag: 'wx' })
  await openBenchmarkFile(page, file)
  const verify = async(step: string) => {
    await until(page, step, s => s.name === file && s.text === markdown && !s.dirty)
  }
  await verify('open sections')
  const root = page.locator('.editor-component .mu-container')
  const headings = root.locator(':scope > h2')
  await headings.nth(chapters - 1).waitFor()
  assert.equal(await headings.count(), chapters)
  assert.equal(await root.locator(':scope > figure.mu-table').count(), chapters)
  const groupSizes = await root.locator(':scope > .mu-paragraph-group')
    .evaluateAll(nodes => nodes.map(node => node.childElementCount))
  assert.equal(await root.locator('.mu-paragraph-group').count(), groupSizes.length)
  assert.deepEqual(groupSizes, grouped ? Array.from({ length: chapters }, () => [96, 36, 8, 9, 15]).flat() : [])
  const edit = shortRun(0, 8)[0]
  const line = root.locator('.mu-paragraph-content').filter({ hasText: edit })
  const index = await line.evaluate((node, selector) => Array.from(document.querySelectorAll(selector)).indexOf(node), paragraphs)
  assert(index >= 0)
  await line.click()
  await page.keyboard.press('End')
  const updated = edit + '更新📝'
  const changed = markdown.replace(edit, updated)
  for (const action of ['insert', 'Control+z', 'Control+y', 'Control+z']) {
    if (action === 'insert') await page.keyboard.insertText('更新📝')
    else await page.keyboard.press(action)
    const undo = action === 'Control+z'
    if (undo) await verify('undo short section')
    else await until(page, 'edit short section', s => s.name === file && s.dirty && s.text === changed)
    const position = [index, (undo ? edit : updated).length]
    assert.deepEqual(await caret(page), { anchor: position, focus: position, text: '' })
  }
  await line.click()
  await page.keyboard.press('Home')
  await page.keyboard.press('Control+Shift+End')
  await settle(page)
  const selected = await caret(page)
  const end = 'section ' + (chapters - 1) + ' run 15 line 14'
  assert.deepEqual(selected.anchor, [index, 0])
  assert.deepEqual(selected.focus, [await page.locator(paragraphs).count() - 1, end.length])
  assert(selected.text.startsWith(edit) && selected.text.trimEnd().endsWith(end))
  // Compare geometry at the same scroll position, including after unfolding.
  await page.keyboard.press('Control+Home')
  await settle(page)
  const layout = async() => {
    await settle(page)
    return root.evaluate(container => {
      const top = container.getBoundingClientRect().top
      const blocks = container.querySelectorAll(':scope > :not(.mu-paragraph-group), :scope > .mu-paragraph-group > *')
      return Array.from(blocks, el => {
        const { x, y, width, height } = el.getBoundingClientRect()
        return [el.tagName, x, height ? y - top : 0, width, height]
      })
    })
  }
  const expanded = await layout()
  const toggle = headings.first().locator('.mu-fold-toggle')
  await toggle.click()
  await root.locator('p.mu-folded-content').first().waitFor({ state: 'attached' })
  const folded = await layout()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  assert.equal(folded.filter(row => !row[4]).length, 175)
  await openBenchmarkFile(page, previous)
  await until(page, 'switch to another document', s => s.name === previous && !s.dirty)
  await page.keyboard.press('Control+w')
  await verify('restore sections')
  await root.locator('p.mu-folded-content').first().waitFor({ state: 'attached' })
  assert.deepEqual(await layout(), folded)
  await toggle.click()
  await root.locator('p.mu-folded-content').first().waitFor({ state: 'detached' })
  assert.deepEqual(await layout(), expanded)
  assert.equal(readFileSync(file, 'utf8'), markdown)
  return { expanded, folded, selected }
}

const exerciseDocuments = async(page: Page, root: string, name: string, layout: Layout) => {
  const file = join(root, name + '.md')
  const body = await exercise(page, file, layout)
  const sections = await exerciseSections(page, join(root, name + '-sections.md'), file, layout === 'grouped')
  return { body, sections }
}

const editingResult = ({ body, sections }: Awaited<ReturnType<typeof exerciseDocuments>>) => {
  const { selections, all, copied, saved } = body
  return { selections, all, copied, saved, selected: sections.selected }
}

const main = async() => {
  const [output, before, after, flag, ...extra] = process.argv.slice(2)
  assert(!extra.length && (flag === undefined || flag === '--grouped-baseline'))
  const outside = relative(resolve('../..'), output)
  assert(isAbsolute(output) && (isAbsolute(outside) || outside.startsWith('..' + sep)))
  assert(isAbsolute(before) && isAbsolute(after))
  mkdirSync(output, { recursive: true })
  const root = mkdtempSync(join(output, 'myre-groups-'))
  console.log(root)
  const run = async(name: string, exe: string, layout: Layout) => {
    const profile = join(root, name)
    mkdirSync(profile)
    markWindowsProfile(profile)
    writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
      language: 'zh-CN', autoSave: false, openFilesInNewWindow: false,
      customCss: layout === 'custom' ? '.mu-container > p { color: inherit }' : ''
    }))
    const host = await launchWindows(exe, profile, [])
    const errors: string[] = []
    host.page.on('pageerror', e => errors.push(e.message))
    try {
      await host.page.locator('.mu-editor .mu-content').first().waitFor()
      const result = await exerciseDocuments(host.page, root, name, layout)
      writeFileSync(join(root, name + '.json'), JSON.stringify({ program: sha256(exe), ...result }))
      return result
    } finally {
      await host.close()
      assert.deepEqual(errors, [])
    }
  }
  const reference = await run('before', before, flag ? 'grouped' : 'legacy')
  const current = await run('after', after, 'grouped')
  assert.deepEqual(current, reference, 'Changed layout, selection or saved bytes')
  // Current screen typography is intentionally disabled by custom CSS.
  // Compare all geometry within each style and editing across both styles.
  const control = flag ? await run('before-custom', before, 'custom') : reference
  const custom = await run('custom', after, 'custom')
  assert.deepEqual(custom, control, 'Changed custom layout, selection or saved bytes')
  assert.deepEqual(editingResult(custom), editingResult(current), 'Editing depends on custom CSS')
  console.log('PASS paragraph group boundaries, layout and custom styles')
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
