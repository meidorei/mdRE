import { expect, test } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { MyRE } from '@myre/core'
import type { Locator } from 'playwright'
import { pasteFromMemory } from './clipboardHelpers'
import {
  expectNoRendererErrors, getMarkdownContent, launchWithMarkdown, localSource, openInEditor,
  pressHistoryShortcut, pressHostKey, sendIpcToRenderer
} from './helpers'

const tail = '## 收起\n\n隐藏段落\n\n## 继续\n\n未选中的正文\n'
const original = '首段📝尾巴\n\n中间段落\n\n开头后文\n\n' + tail
const pasted = ['开始 **加粗**', '![图](figure.svg)', '[资料](./docs/readme.md)', '结束👩‍💻']
const point = (index: number, offset: number) => ({ path: [index, 'text'], offset })
const end = point(pasted.length - 1, pasted[pasted.length - 1].length)
const text = pasted.join('\n\n')
const primary = process.platform === 'darwin' ? 'meta' : 'control'

const editorSnapshot = (node: Element) => {
  const { myRE } = Reflect.get(node, '__MYRE_BLOCK__') as { myRE: MyRE }
  return { markdown: myRE.getMarkdown(), selection: myRE.getSelectionState() }
}

const selectParagraphs = async(paragraphs: Locator, anchor: ReturnType<typeof point>, focus: ReturnType<typeof point>) => {
  await paragraphs.first().click()
  await paragraphs.evaluateAll((nodes, { anchor, focus }) => {
    const first = document.createTreeWalker(nodes[Number(focus.path[0])], NodeFilter.SHOW_TEXT).nextNode()
    const last = document.createTreeWalker(nodes[Number(anchor.path[0])], NodeFilter.SHOW_TEXT).nextNode()
    const selection = document.getSelection()
    if (!selection || !first || !last) throw new Error('Missing paste endpoints')
    selection.setBaseAndExtent(last, anchor.offset, first, focus.offset)
  }, { anchor, focus })
}

test('A large backward replacement keeps one undo boundary and the saved state across tabs', async() => {
  const start = '首段📝尾巴\n\n中间段落\n\n开头后文\n\n末尾\n'
  const { app, page, filePath } = await launchWithMarkdown(start, {
    preferences: { autoSave: false, openFilesInNewWindow: false },
    windowLayout: { showTabBar: true },
    suppressErrorDialog: true
  })
  try {
    const paragraphs = page.locator('.editor-component .mu-paragraph-content')
    const tab = page.locator('.tabs-container li.active')
    const snapshot = () => paragraphs.first().evaluate(editorSnapshot)
    const focus = point(0, '首段📝'.length)
    const anchor = point(2, 2)
    const before = { markdown: start, selection: { kind: 'text', anchor, focus } }
    await selectParagraphs(paragraphs, anchor, focus)
    await expect.poll(snapshot).toEqual(before)
    const lines = Array.from({ length: 128 }, (_, index) => `新段落 ${index}👩‍💻`)
    const input = lines.join('\n\n')
    const markdown = `首段📝${input}后文\n\n末尾\n`
    const seam = point(lines.length - 1, lines[lines.length - 1].length)
    const after = { markdown, selection: { kind: 'text', anchor: seam, focus: seam } }
    await pasteFromMemory(app, page, input)
    await expect.poll(snapshot).toEqual(after)
    await expect(tab).toHaveClass(/unsaved/)
    await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, '# Other\n')
    await expect(page.locator('.tabs-container li')).toHaveCount(2)
    await page.locator('.tabs-container li').first().click()
    await expect.poll(snapshot).toEqual(after)
    expect(readFileSync(filePath, 'utf8')).toBe(start)
    await pressHostKey(app, page, 'S', [primary])
    await expect.poll(() => readFileSync(filePath, 'utf8')).toBe(markdown)
    await expect(tab).not.toHaveClass(/unsaved/)
    await pressHistoryShortcut(app, page, 'undo')
    await expect.poll(snapshot).toEqual(before)
    await expect(tab).toHaveClass(/unsaved/)
    expect(readFileSync(filePath, 'utf8')).toBe(markdown)
    await pressHistoryShortcut(app, page, 'redo')
    await expect.poll(snapshot).toEqual(after)
    await expect(tab).not.toHaveClass(/unsaved/)
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

for (const position of ['start', 'middle', 'backward range']) {
  test(`Multi-paragraph paste at ${position} preserves selection, folds and relative resources`, async() => {
    const { app, page, filePath } = await launchWithMarkdown(original, {
      preferences: { autoSave: false, openFilesInNewWindow: false },
      windowLayout: { showTabBar: true },
      suppressErrorDialog: true
    })
    try {
      const imagePath = join(dirname(filePath), 'figure.svg')
      writeFileSync(imagePath, '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="6"/></svg>')
      const paragraphs = page.locator('.editor-component .mu-paragraph-content')
      const toggle = page.locator('.editor-component .mu-fold-toggle').first()
      const tab = page.locator('.tabs-container li.active')
      const image = page.locator('.editor-component .mu-image-success img')
      const snapshot = () => paragraphs.first().evaluate(editorSnapshot)
      const checkFold = async() => {
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')
        await expect(page.locator('.editor-component .mu-folded-content')).toHaveText(['隐藏段落'])
      }
      const checkImage = async() => {
        await expect(image).toHaveCount(1)
        const src = await image.getAttribute('src')
        if (!src) throw new Error('Pasted image has no source')
        expect(fileURLToPath(localSource(src))).toBe(imagePath)
      }
      await toggle.click()
      await checkFold()
      const focus = point(0, position === 'start' ? 0 : '首段📝'.length)
      const anchor = position === 'backward range' ? point(2, 2) : focus
      await selectParagraphs(paragraphs, anchor, focus)
      const before = { markdown: original, selection: { kind: 'text', anchor, focus } }
      const markdown = position === 'start' ? text + original
        : position === 'middle' ? original.replace('尾巴', text + '尾巴')
          : '首段📝' + text + '后文\n\n' + tail
      const after = { markdown, selection: { kind: 'text', anchor: end, focus: end } }
      await expect.poll(snapshot).toEqual(before)
      await pasteFromMemory(app, page, text)
      await expect.poll(snapshot).toEqual(after)
      await expect(tab).toHaveClass(/unsaved/)
      await checkFold()
      await checkImage()

      await pressHistoryShortcut(app, page, 'undo')
      await expect.poll(snapshot).toEqual(before)
      await expect(tab).not.toHaveClass(/unsaved/)
      await expect(image).toHaveCount(0)
      await checkFold()
      await pressHistoryShortcut(app, page, 'redo')
      await expect.poll(snapshot).toEqual(after)
      await checkImage()
      expect(await getMarkdownContent(page, app)).toBe(markdown)
      await checkFold()
      expect(readFileSync(filePath, 'utf8')).toBe(original)

      await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, '# Other\n')
      await expect(page.locator('.tabs-container li')).toHaveCount(2)
      await page.locator('.tabs-container li').first().click()
      await expect.poll(snapshot).toEqual(after)
      await checkFold()
      await pressHostKey(app, page, 'S', [primary])
      await expect.poll(() => readFileSync(filePath, 'utf8')).toBe(markdown)
      await expect(tab).not.toHaveClass(/unsaved/)
      await pressHostKey(app, page, 'W', [primary])
      await expect(page.locator('.tabs-container li')).toHaveCount(1)
      await openInEditor(app, filePath)
      await checkImage()
      expect(await getMarkdownContent(page, app)).toBe(markdown)
      await expect(tab).not.toHaveClass(/unsaved/)
      await expectNoRendererErrors(app)
    } finally {
      await app.close()
    }
  })
}

for (const { existing, label, lookup, suffix = '', result } of [
  { existing: false, label: 'ref', lookup: 'REF', result: 'removes both links' },
  { existing: true, label: 'ref', lookup: 'REF', result: 'restores the earlier target' },
  { existing: true, label: 'ref', lookup: 'REF', suffix: ': detail', result: 'restores a link followed by a colon' },
  { existing: false, label: 'STRASSE 文档', lookup: 'Straße   文档', result: 'refreshes Unicode-equivalent labels' }
]) {
  test(`Undoing a pasted definition ${result}`, async() => {
    const before = `AB\n\n[旁边][${lookup}]${suffix}\n` + (existing ? '\n[REF]: ./old.md "[ref]"\n' : '')
    const content = `首段\n\n[文档][${label}]\n\n[${label}]: ./docs/notes.md\n\n尾段`
    const { app, page } = await launchWithMarkdown(before, {
      preferences: { autoSave: false },
      suppressErrorDialog: true
    })
    try {
      const paragraphs = page.locator('.editor-component .mu-paragraph-content')
      const links = paragraphs.locator('a')
      const snapshot = () => paragraphs.first().evaluate(editorSnapshot)
      const caret = point(0, 1)
      const initial = { markdown: before, selection: { kind: 'text', anchor: caret, focus: caret } }
      const check = async(changed: boolean) => {
        await expect(paragraphs).toHaveCount((existing ? 3 : 2) + (changed ? 3 : 0))
        await expect(links).toHaveText(changed ? ['文档', '旁边'] : existing ? ['旁边'] : [])
        for (const link of await links.all())
          await expect(link).toHaveAttribute('href', changed ? './docs/notes.md' : './old.md')
      }
      await expect(paragraphs.first()).toHaveText('AB')
      await check(false)
      await paragraphs.first().click()
      await page.keyboard.press('End')
      await page.keyboard.press('ArrowLeft')
      await expect.poll(snapshot).toEqual(initial)
      await check(false)
      await pasteFromMemory(app, page, content)
      await check(true)
      await pressHistoryShortcut(app, page, 'undo')
      await expect.poll(snapshot).toEqual(initial)
      await check(false)
      await pressHistoryShortcut(app, page, 'redo')
      await check(true)
      expect(await getMarkdownContent(page, app)).toBe(before.replace('AB', 'A' + content + 'B'))
      await expectNoRendererErrors(app)
    } finally {
      await app.close()
    }
  })
}
