// tsx test/parity/myre.ts <external directory> <Windows mdre.exe> [pre-WASM mdre.exe] [previous WASM mdre.exe]
// Verify that the release WebView runs Rust. A blocked module and a trap
// during an edit must leave a usable editor with the same saved bytes.
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type CodeMirror from 'codemirror'
import type { Locator, Page } from 'playwright'
import type { MyRE } from '@myre/core'
import { isolatePasteFiles, openBenchmarkFile, settle, until } from './editor'
import { blockEdges, exerciseBlockEdges, exerciseParagraphRun, exerciseReplaceAll, exerciseTreeTransactions } from './myreTransactions'
import { markWindowsProfile, startPortable } from './webview'

const input = '# Title\n\nFirst paragraph\n\nSecond line\n'
const edited = input.replace('First paragraph', 'First paragraph 中文')
const mixed = [
  '# 采购 📝', '', '- [x] **钢笔**', '- [ ] 纸张', '  1. `白纸`', '  2. 彩纸', '',
  '> 第二段文字', '>', '> > 引用内容', '',
  '| 名称 | 库存 |', '| :--- | ---: |', '| 纸\\|张 | 12 |', '', 'End of document', ''
].join('\n')

const wrapped = [
  '# 记录 📝', '', '- [x] 复核', '  第二行', '  - 说明', '    续行 👋', '- [ ] 下一项', '',
  '> ## 备忘', '>', '> - 项目', '>   更多', '> - 下一条', '',
  '> [!TIP]', '> - 保持原样', '', '参阅说明[^n]和[指南][guide]。', '',
  '[guide]: ../笔记.md#示例 "本地指南"', '', '~~~~text', 'A', '~~~', 'B', '~~~~', '',
  '[^n]: 脚注', '    补充内容', '[^b]: 第二条', '', '收尾', ''
].join('\n')

const quotedTask = [
  '> - [x] 复查', '>', '>   - 说明', '>', '>     细节📝', '>', '>   回到父项', '>', '> - [ ] 归档', ''
]

const itemQuotes = [
  '1. 审阅', '   > 一致📝', '2. > 备注', '   > 保留原文', ''
]

const itemFences = (close: string) => [
  '- 运行', '  ```sh', '  echo 📝', '  ```', '  复核',
  '- ~~~~txt', '    原样  ', close, '- 完成', ''
]

const itemHeadings = [
  '+ ## 审阅📝', '  正文', '+ 记录', '  ### 结论 ###', '  后记', ''
]

const quoteAndReply = [
  '* > 摘录📝', '  > 引文续行', '', '  回到正文', '', '* 下一项', ''
]

const trailingBlocks = (close: string) => [
  ':tada: [帮助][manual]', '', '[Release   Notes]', '',
  '[manual]: ./help.md \'写作手册\'', '', '[release notes]:   ./notes.md  "变更📝"', '',
  '~~~txt', '边界📝', close, '', '&amp; 编码', '', '<https://example.org/notes>', ''
]

const indented = [
  '正文📝', '- 甲', '\t- 子项', '\t  - 末级', '-', '  续写', '- 乙', '# 结束', '',
  '1. 开始', '   ', '   - 左', '   - 右', '2. 末尾', '',
  ...quotedTask,
  ...itemQuotes,
  ...itemFences('  ~~~~~  '),
  ...itemHeadings,
  ...quoteAndReply,
  ...trailingBlocks('   ~~~~~  ')
].join('\n')

type Mode = 'WebAssembly' | 'fallback' | 'interrupted' | 'baseline' | 'previous'

const editFirstLineInSource = async(page: Page) => {
  await page.keyboard.press('Control+e')
  const source = page.locator('.source-code .CodeMirror-lines')
  await source.waitFor()
  await source.click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('End')
  await page.keyboard.insertText(' 复查')
  // Switch immediately. Waiting for the source debounce would miss a lost
  // final edit during the handoff back to the rich-text editor.
  await page.keyboard.press('Control+e')
  await source.waitFor({ state: 'detached' })
}

const roundTripSource = async(page: Page, file: string, saved: string) => {
  await editFirstLineInSource(page)
  const expected = saved.replace('# 记录 📝', '# 记录 📝 复查')
  await until(page, 'source edit survives immediate handoff', s => s.dirty && s.text === expected)
  await page.keyboard.press('Control+s')
  await until(page, 'save after source edit', s => !s.dirty && s.text === expected)
  assert.equal(readFileSync(file, 'utf8'), expected)
  await page.keyboard.press('Control+w')
  await until(page, 'close the saved tab', s => !s.tabs.includes(file))
  await openBenchmarkFile(page, file)
  await until(page, 'reopen wrapped document', s => s.name === file && !s.dirty && s.text === expected)
  await page.locator('.mu-editor #noteref-n').waitFor()
  assert.equal(await page.locator('.mu-editor .mu-footnote-backlink').count(), 2)
  assert.equal(await page.locator('.mu-editor li').filter({ hasText: '第二行 已读' }).count(), 1)
  assert.equal(await page.locator('.mu-editor blockquote h2').count(), 1)
  return expected
}

const exerciseListMarkers = async(page: Page, dir: string, mode: Mode) => {
  const file = join(dir, '相邻列表.md')
  const source = [
    '# 清单 📝', '', '- 父项', '  - 内一', '', '  - 内二', '- ', '- 末项',
    '+ 另起一组', '1. 甲', '2) 乙', '', '结束', ''
  ].join('\n')
  writeFileSync(file, source)
  const before = await page.evaluate(() => Reflect.get(window, '__myRECalls').parsed)
  await openBenchmarkFile(page, file)
  await until(page, 'open adjacent lists', s => s.name === file && s.text === source && !s.dirty)
  const items = page.locator('.mu-editor li')
  await items.nth(7).waitFor()
  await settle(page)
  if (mode === 'WebAssembly') {
    const parsed = await page.evaluate(() => Reflect.get(window, '__myRECalls').parsed)
    assert(parsed > before, 'Rust must recognize blank, nested and adjacent items')
  }
  assert.equal(await items.count(), 8)
  assert.equal(await page.locator('.mu-editor li li').count(), 2)
  assert.equal(await page.locator('.mu-editor ol').count(), 2)
  const layout = await items.evaluateAll(nodes => nodes.map(item => {
    const { x, y, width, height } = item.getBoundingClientRect()
    return [item.textContent, x, y, width, height]
  }))
  const child = page.locator('.mu-editor li li .mu-paragraph-content').filter({ hasText: '内二' })
  await child.click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' 已读')
  const expected = source.replace('内二', '内二 已读')
  await until(page, 'edit inside loose nested list', s => s.text === expected && s.dirty)
  await page.keyboard.press('Control+z')
  await until(page, 'undo within nested list', s => s.text === source && !s.dirty)
  await page.keyboard.press('Control+y')
  await until(page, 'redo within nested list', s => s.text === expected && s.dirty)
  await page.keyboard.press('Control+s')
  await until(page, 'save list markers', s => s.text === expected && !s.dirty)
  assert.equal(readFileSync(file, 'utf8'), expected)
  await page.keyboard.press('Control+w')
  await until(page, 'close the list tab', s => !s.tabs.includes(file))
  await openBenchmarkFile(page, file)
  await until(page, 'reopen list markers', s => s.name === file && !s.dirty && s.text === expected)
  await child.waitFor()
  assert.equal(await items.count(), 8)
  assert.equal(await child.innerText(), '内二 已读')
  return { layout, markdown: expected }
}

const exerciseIndentation = async(page: Page, dir: string, mode: Mode, format: 'lf' | 'bom-crlf') => {
  const file = join(dir, '列表缩进-' + format + '.md')
  // Both files reach the editor as LF text. The host must retain the
  // original on-disk format even when MyRE normalizes the list markers.
  const bytes = (text: string) => Buffer.from(format === 'lf' ? text : '\uFEFF' + text.replaceAll('\n', '\r\n'))
  const canonical = [
    '正文📝', '', '- 甲', '  - 子项', '    - 末级', '- 续写', '- 乙', '', '# 结束', '',
    '1. 开始', '', '   - 左', '   - 右', '', '2. 末尾', '',
    ...quotedTask,
    // The next list has a different marker. The writer keeps them adjacent.
    ...itemQuotes.slice(0, -1),
    ...itemFences('  ~~~~').slice(0, -1),
    ...itemHeadings.slice(0, -1),
    ...quoteAndReply,
    ...trailingBlocks('~~~')
  ].join('\n')
  const leaf = page.locator('.mu-editor li li li .mu-paragraph-content')
  const itemQuote = page.locator('.mu-editor li > blockquote .mu-paragraph-content')
  const reply = page.locator('.mu-editor li > blockquote + p .mu-paragraph-content')
  const codes = page.locator('.mu-editor li pre.mu-fenced-code .mu-codeblock-content')
  const title = page.locator('.mu-editor li h2')
  const checkShortcut = async() => {
    const link = page.locator('.mu-editor a.mu-reference-link').filter({ hasText: 'Release Notes' })
    assert.equal(await link.getAttribute('href'), './notes.md')
    assert.equal(await link.getAttribute('title'), '变更📝')
  }
  const checkHeadings = async(expected: string) => {
    await title.waitFor()
    assert((await title.innerText()).includes(expected))
    assert.equal(await page.locator('.mu-editor li h3').filter({ hasText: '结论' }).count(), 1)
    const outline = await leaf.evaluate(node => {
      const { myRE } = Reflect.get(node, '__MYRE_BLOCK__') as { myRE: MyRE }
      return myRE.getTOC().map(h => h.content)
    })
    assert.deepEqual(outline, ['结束'], 'Nested headings must stay out of the document outline')
  }
  const checkTree = async(text: string, detail = '细节📝', review = '一致📝') => {
    await leaf.waitFor()
    assert.equal(await page.locator('.mu-editor li').count(), 21)
    await checkHeadings('审阅📝')
    assert.deepEqual(await codes.allTextContents(), ['echo 📝', '  原样  '])
    assert.equal(await page.locator('.mu-editor pre.mu-fenced-code .mu-codeblock-content').last().textContent(), '边界📝')
    assert.equal(await page.locator('.mu-editor a[href="https://example.org/notes"]').count(), 1)
    assert.equal(await leaf.innerText(), text)
    assert.deepEqual(await page.locator('.mu-editor ol li li .mu-paragraph-content').allInnerTexts(), ['左', '右'])
    const quote = page.locator('.mu-editor blockquote').filter({ hasText: '复查' })
    assert.equal(await page.locator('.mu-editor blockquote').count(), 4)
    assert.deepEqual(await itemQuote.allInnerTexts(), [review, '备注\n保留原文', '摘录📝\n引文续行'])
    assert.deepEqual(await reply.allInnerTexts(), ['回到正文'])
    assert.deepEqual(await quote.locator('li li .mu-paragraph-content').allInnerTexts(), ['说明', detail])
    assert.deepEqual(await quote.locator('.mu-paragraph-content').allInnerTexts(), ['复查', '说明', detail, '回到父项', '归档'])
    assert.equal(await page.locator('.mu-editor h1').filter({ hasText: '结束' }).count(), 1)
    assert.equal(await page.locator('.mu-editor li h1').count(), 0)
    assert.equal(await page.locator('.mu-editor [data-emoji="🎉"]').count(), 1)
    const link = page.locator('.mu-editor a.mu-reference-link').filter({ hasText: '帮助' })
    assert.equal(await link.getAttribute('href'), './help.md')
    assert.equal(await link.getAttribute('title'), '写作手册')
    await checkShortcut()
  }
  const indexCount = () => page.evaluate<number>(() => Reflect.get(window, '__myRECalls').indexed)
  const before = await indexCount()
  writeFileSync(file, bytes(indented), { flag: 'wx' })
  await openBenchmarkFile(page, file)
  await until(page, 'open tab-indented lists without rewriting ' + format, s => s.name === file && s.text === indented && !s.dirty)
  await checkTree('末级')
  assert.equal((await indexCount()) > before, mode === 'WebAssembly', 'Only the active Rust module must index this file')
  if (format === 'lf') {
    // Exercise the WebView's full parser past the module's input limit.
    // Keep the large source and its result inside the page, off the live document.
    const oversized = await leaf.evaluate(node => {
      const { myRE } = Reflect.get(node, '__MYRE_BLOCK__') as { myRE: MyRE }
      const { jsonState } = myRE.editor
      const source = 'a'.repeat(8 * 1024 * 1024) + '\n\n[Foo   Bar]\n\n[foo bar]: ./file.md\n'
      const state = jsonState.markdownToState(source)
      return { count: state.length, matches: jsonState.getMarkdownFromState(state) === source }
    })
    assert.deepEqual(oversized, { count: 3, matches: true })
    console.log('PASS oversized paragraph and reference', mode)
  }
  await leaf.click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' 已读📝')
  const expected = canonical.replace('末级', '末级 已读📝')
  await until(page, 'edit tab-indented descendant', s => s.dirty && s.text === expected)
  await page.keyboard.press('Control+z')
  // Returning to the imported history position must restore the original bytes.
  await until(page, 'undo nested edit', s => !s.dirty && s.text === indented)
  await checkTree('末级')
  assert.deepEqual(readFileSync(file), bytes(indented))
  await page.keyboard.press('Control+y')
  await until(page, 'redo nested edit', s => s.dirty && s.text === expected)
  await page.keyboard.press('Control+s')
  await until(page, 'save normalized lists', s => !s.dirty && s.text === expected)
  assert.deepEqual(readFileSync(file), bytes(expected))
  await page.keyboard.press('Control+w')
  await until(page, 'close normalized lists', s => !s.tabs.includes(file))
  await openBenchmarkFile(page, file)
  await until(page, 'reopen normalized lists', s => s.name === file && !s.dirty && s.text === expected)
  await checkTree('末级 已读📝')
  const detail = page.locator('.mu-editor blockquote li li .mu-paragraph-content').last()
  await detail.click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' 确认')
  const updated = expected.replace('细节📝', '细节📝 确认')
  await until(page, 'edit the second paragraph of a quoted child item', s => s.dirty && s.text === updated)
  await page.keyboard.press('Control+z')
  await until(page, 'undo the paragraph edit', s => !s.dirty && s.text === expected)
  await checkTree('末级 已读📝')
  await page.keyboard.press('Control+y')
  await page.keyboard.press('Control+s')
  await until(page, 'save the redone paragraph immediately', s => !s.dirty && s.text === updated)
  assert.deepEqual(readFileSync(file), bytes(updated))
  await page.keyboard.press('Control+w')
  await until(page, 'close the edited list', s => !s.tabs.includes(file))
  await openBenchmarkFile(page, file)
  await until(page, 'reopen the edited list', s => s.name === file && !s.dirty && s.text === updated)
  await checkTree('末级 已读📝', '细节📝 确认')
  await itemQuote.first().click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' 通过')
  await page.keyboard.press('Control+s')
  const reviewed = updated.replace('一致📝', '一致📝 通过')
  await until(page, 'save inside an item quote immediately', s => s.name === file && !s.dirty && s.text === reviewed)
  assert.deepEqual(readFileSync(file), bytes(reviewed))
  await page.keyboard.press('Control+w')
  await until(page, 'close the reviewed list', s => !s.tabs.includes(file))
  await openBenchmarkFile(page, file)
  await until(page, 'reopen the quoted items', s => s.name === file && !s.dirty && s.text === reviewed)
  await checkTree('末级 已读📝', '细节📝 确认', '一致📝 通过')
  const editAndReopen = async(target: Locator, kind: string, previous: string, from: string) => {
    await target.click()
    await page.keyboard.press('End')
    await page.keyboard.insertText(' 通过')
    const change = previous.replace(from, from + ' 通过')
    await until(page, 'edit item ' + kind, s => s.dirty && s.text === change)
    await page.keyboard.press('Control+z')
    await until(page, 'undo item ' + kind, s => !s.dirty && s.text === previous)
    assert.deepEqual(readFileSync(file), bytes(previous))
    await page.keyboard.press('Control+y')
    await page.keyboard.press('Control+s')
    await until(page, 'immediately save redone item ' + kind, s => !s.dirty && s.text === change)
    assert.deepEqual(readFileSync(file), bytes(change))
    await page.keyboard.press('Control+w')
    await until(page, 'close item ' + kind, s => !s.tabs.includes(file))
    await openBenchmarkFile(page, file)
    await until(page, 'reopen item ' + kind, s => s.name === file && !s.dirty && s.text === change)
    return change
  }
  const scripted = await editAndReopen(codes.first(), 'code', reviewed, 'echo 📝')
  await codes.first().waitFor()
  assert.deepEqual(await codes.allTextContents(), ['echo 📝 通过', '  原样  '])
  const titled = await editAndReopen(title, 'heading', scripted, '## 审阅📝')
  await checkHeadings('审阅📝 通过')
  const replied = await editAndReopen(reply, 'paragraph after quote', titled, '回到正文')
  await reply.waitFor()
  assert.equal(await reply.innerText(), '回到正文 通过')
  await page.keyboard.press('Control+e')
  const source = page.locator('.source-code .CodeMirror')
  await source.waitFor()
  assert.equal(await source.evaluate(node => {
    const cm = (node as HTMLElement & { CodeMirror: CodeMirror.Editor }).CodeMirror
    return cm.getValue()
  }), replied)
  await page.keyboard.press('Control+e')
  await source.waitFor({ state: 'detached' })
  await checkHeadings('审阅📝 通过')
  assert.deepEqual(await codes.allTextContents(), ['echo 📝 通过', '  原样  '])
  assert.equal(await reply.innerText(), '回到正文 通过')
  await checkShortcut()
  assert.deepEqual(await itemQuote.allInnerTexts(), ['一致📝 通过', '备注\n保留原文', '摘录📝\n引文续行'])
  assert.deepEqual(readFileSync(file), bytes(replied))
}

// This document needs the full lexer. An edit elsewhere must not promote
// the literal checkbox, expand the lazy tab or trim either line of code.
const exerciseListWhitespace = async(page: Page, dir: string) => {
  const file = join(dir, '列表正文与代码.md')
  const raw = [
    '# 样本', '', '123.', '     [x] 原文', '\t续写', '124. [ ] 待办', '',
    '分隔', '', '-     code  ', '        ', '- next', '',
    '五格', '', ' -    第一项📝', '', '     单独代码', '',
    '六格', '', ' -    第二项📝', '', '      项内段落', '', '收尾', ''
  ].join('\n')
  const check = async() => {
    await page.locator('.mu-editor li .mu-paragraph-content').filter({ hasText: '[x] 原文' }).waitFor()
    await page.locator('.mu-editor li .mu-code').filter({ hasText: 'code' }).waitFor()
    // CommonMark 257–258 differ by one space at the content column.
    const code = page.locator('.mu-editor .mu-code').filter({ hasText: '单独代码' })
    await code.waitFor()
    assert.equal(await code.evaluate(el => el.closest('li') === null), true)
    const item = page.locator('.mu-editor li').filter({ hasText: '第二项📝' })
    assert.deepEqual(await item.locator('.mu-paragraph-content').allInnerTexts(), ['第二项📝', '项内段落'])
    const tasks = page.locator('.mu-editor .mu-task-list-checkbox')
    assert.equal(await tasks.count(), 1)
    assert.equal(await tasks.isChecked(), false)
  }
  writeFileSync(file, raw, { flag: 'wx' })
  await openBenchmarkFile(page, file)
  await until(page, 'open literal checkbox and code', s => s.name === file && !s.dirty && s.text === raw)
  await check()
  await page.locator('.mu-editor .mu-paragraph-content').filter({ hasText: '收尾' }).click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' 确认')
  // Only the loose item's padding can be normalized. Narrowing the first
  // marker would pull the standalone code into the list.
  const draft = raw.replace('收尾', '收尾 确认').replace(' -    第二项📝\n\n      项内段落', '- 第二项📝\n\n  项内段落')
  await until(page, 'keep list whitespace on an unrelated edit', s => s.dirty && s.text === draft)
  await editFirstLineInSource(page)
  const expected = draft.replace('# 样本', '# 样本 复查')
  await until(page, 'keep list whitespace across mode changes', s => s.dirty && s.text === expected)
  await page.keyboard.press('Control+s')
  await until(page, 'save literal checkbox and code', s => !s.dirty && s.text === expected)
  assert.equal(readFileSync(file, 'utf8'), expected)
  await page.keyboard.press('Control+w')
  await until(page, 'close whitespace sample', s => !s.tabs.includes(file))
  await openBenchmarkFile(page, file)
  await until(page, 'reopen literal checkbox and code', s => s.name === file && !s.dirty && s.text === expected)
  await check()
}

const exerciseWraps = async(page: Page, dir: string, mode: Mode) => {
  const file = join(dir, '续行.md')
  writeFileSync(file, wrapped)
  const before = await page.evaluate(() => Reflect.get(window, '__myRECalls').parsed)
  await openBenchmarkFile(page, file)
  await until(page, 'open wrapped items and consecutive notes', s => s.text === wrapped && !s.dirty)
  await page.locator('.mu-editor #noteref-n').waitFor()
  await settle(page)
  if (mode === 'WebAssembly') {
    const parsed = await page.evaluate(() => Reflect.get(window, '__myRECalls').parsed)
    assert(parsed > before, 'The compiled parser must handle the wrapped document')
  }
  assert.equal(await page.locator('.mu-editor .mu-footnote-backlink').count(), 2)
  assert.equal(await page.locator('.mu-editor .mu-github-alert[data-alert-type="tip"] li').count(), 1)
  assert.equal(await page.locator('.mu-editor blockquote h2').count(), 1)
  const layout = await page.locator('.mu-editor :is(h2, li, .mu-paragraph, .mu-footnote-backlink)')
    .evaluateAll(items => items.map(el => {
      const { x, y, width, height } = el.getBoundingClientRect()
      return [el.tagName, el.textContent, x, y, width, height]
    }))
  const line = page.locator('.mu-editor .mu-paragraph-content').filter({ hasText: '第二行' })
  await line.click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' 已读')
  const updated = wrapped.replace('第二行', '第二行 已读').replace('\n[^b]:', '\n\n[^b]:')
  await until(page, 'edit wrapped task text', s => s.text === updated && s.dirty)
  await page.keyboard.press('Control+z')
  // The two historical builds serialized the tree on undo, adding a blank
  // line between footnotes. Current builds must restore the unedited source.
  const legacy = mode === 'baseline' || mode === 'previous'
  const original = legacy ? updated.replace(' 已读', '') : wrapped
  await until(page, 'undo within wrapped text', s => s.text === original && s.dirty === legacy)
  assert.equal(readFileSync(file, 'utf8'), wrapped)
  await page.keyboard.press('Control+y')
  await until(page, 'redo within wrapped text', s => s.text === updated && s.dirty)
  await page.keyboard.press('Control+s')
  await until(page, 'save notes and wrapped items', s => s.text === updated && !s.dirty)
  assert.equal(readFileSync(file, 'utf8'), updated)
  const reopened = await roundTripSource(page, file, updated)
  return { layout, markdown: updated, reopened }
}

// These inputs could throw in the old lexer. Exercise them only on the new
// release, including both ways the WebAssembly module can become unavailable.
const exerciseBoundaries = async(page: Page, dir: string) => {
  await page.evaluate(() => window.electron.ipcRenderer.invoke('mt::preferences::update', {
    fancyLists: true, multilineBlockquote: false
  }))
  await settle(page)
  const file = join(dir, '标记边界.md')
  const raw = [
    '# 兼容性 📝', '', '> a. 子项', '续行', '>    ## 标题', '', '收尾', '',
    '>>>', 'literal', '>>>', '[site]: ./notes.md', '',
    '- [ref]: /path', '  [正文][ref]', '- -    child', '  sibling',
    '- <https://example.org/list>', '  ---', '- last', '',
    '[^id]: first', '      second', '    third', '', '', '    separate code', ''
  ].join('\n')
  writeFileSync(file, raw, { flag: 'wx' })
  await openBenchmarkFile(page, file)
  await until(page, 'open quoted list and literal fence', s => s.name === file && !s.dirty)
  const heading = page.locator('.mu-editor blockquote li h2')
  await heading.waitFor()
  const tail = page.locator('.mu-editor .mu-paragraph-content').filter({ hasText: '收尾' })
  await tail.click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' 确认')
  await page.keyboard.press('Control+s')
  const expected = raw.replace('收尾', '收尾 确认').replace('\n续行', '\n>    续行')
  await until(page, 'save literal fence, list and separate code intact', s => !s.dirty && s.text === expected)
  assert.equal(readFileSync(file, 'utf8'), expected)
  await page.keyboard.press('Control+w')
  await until(page, 'close repaired document', s => !s.tabs.includes(file))
  await openBenchmarkFile(page, file)
  await until(page, 'reopen repaired document', s => s.name === file && !s.dirty && s.text === expected)
  await heading.waitFor()
  assert.equal(await page.locator('.mu-editor .mu-paragraph-content').filter({ hasText: 'literal' }).count(), 1)
  assert.equal(await page.locator('.mu-editor .mu-code').filter({ hasText: 'separate code' }).count(), 1)
  assert.equal(await page.locator('.mu-editor li .mu-thematic-break').count(), 1)
  assert.equal(await page.locator('.mu-editor li a[href="https://example.org/list"]').count(), 1)
}

const exerciseReferencePaste = async(page: Page, dir: string) => {
  const file = join(dir, '引用目标.md')
  const raw = 'AB\n\n[说明][Straße   文档]: detail\n\n[STRASSE 文档]: ./old.md "[STRASSE 文档]"\n'
  const content = '前📝\n\n[STRASSE 文档]: ./new.md\n\n后'
  const changed = raw.replace('AB', 'A' + content + 'B')
  writeFileSync(file, raw, { flag: 'wx' })
  const check = async(step: string, text: string, saved = raw) => {
    await until(page, step, s => s.name === file && s.text === text && s.dirty === (text !== saved))
    const link = page.locator('.mu-editor .mu-paragraph-content a.mu-reference-link')
    assert.equal(await link.count(), 1)
    assert.equal(await link.getAttribute('href'), text === raw ? './old.md' : './new.md')
    assert.equal(readFileSync(file, 'utf8'), saved)
  }
  await openBenchmarkFile(page, file)
  await check('open reference before a colon', raw)
  const anchor = page.locator('.mu-editor .mu-paragraph-content').first()
  await anchor.click()
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowLeft')
  await settle(page)
  assert(await anchor.evaluate((node, text) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', text)
    return !node.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  }, content))
  await check('paste the winning definition', changed)
  await page.keyboard.press('Control+z')
  await check('restore the previous target', raw)
  await page.keyboard.press('Control+y')
  await check('restore the pasted target', changed)
  await page.keyboard.press('Control+s')
  await check('save both definitions', changed, changed)
  await page.keyboard.press('Control+w')
  await until(page, 'close saved definitions', s => !s.tabs.includes(file))
  await openBenchmarkFile(page, file)
  await check('reopen the updated target', changed, changed)
}

// A GitHub alert copied as HTML has two paragraphs. Switching the
// extension must not change the empty quoted line between them.
const exerciseAlertPaste = async(page: Page, dir: string, original: '' | '\n') => {
  const file = join(dir, original ? '粘贴提示-LF.md' : '粘贴提示-Windows.md')
  const expected = '> [!IMPORTANT]\n>\n> **Body**\n'
  writeFileSync(file, original, { flag: 'wx' })
  await openBenchmarkFile(page, file)
  await until(page, 'open empty alert target', s => s.name === file && !s.dirty)
  const paragraph = page.locator('.mu-editor .mu-paragraph-content').first()
  await paragraph.click()
  const handled = await paragraph.evaluate(node => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', 'Important\nBody')
    clipboardData.setData('text/html', '<div class="markdown-alert markdown-alert-important">' +
      '<p class="markdown-alert-title"><svg></svg>Important</p><p><strong>Body</strong></p></div>')
    return !node.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  assert(handled)
  const title = page.locator('.mu-editor .mu-github-alert .mu-alert-title')
  await title.waitFor()
  assert.equal(await title.innerText(), 'Important')
  const readEditor = () => paragraph.evaluate(node => {
    type Content = HTMLElement & { __MYRE_BLOCK__?: MyRE['editor']['activeContentBlock'] }
    const block = (node as Content).__MYRE_BLOCK__
    if (!block) throw new Error('Alert paragraph is detached')
    block.myRE.flush()
    return block.myRE.getMarkdown()
  })
  assert.equal(await readEditor(), expected)
  for (const githubAlerts of [false, true]) {
    await page.evaluate(value => window.electron.ipcRenderer.invoke('mt::preferences::update', {
      githubAlerts: value
    }), githubAlerts)
    await title.waitFor({ state: githubAlerts ? 'visible' : 'detached' })
    await settle(page)
    assert.equal(await readEditor(), expected)
    await until(page, 'preserve unsaved alert on preference change', s => s.name === file && s.dirty && s.text === expected)
    assert.equal(readFileSync(file, 'utf8'), original)
  }
  await page.keyboard.press('Control+s')
  await until(page, 'save pasted alert', s => s.name === file && !s.dirty && s.text === expected)
  // Empty files use Windows CRLF. An existing LF is preserved.
  assert.equal(readFileSync(file, 'utf8'), original ? expected : expected.replaceAll('\n', '\r\n'))
  await page.keyboard.press('Control+w')
  await until(page, 'close pasted alert', s => !s.tabs.includes(file))
  await openBenchmarkFile(page, file)
  await until(page, 'reopen pasted alert', s => s.name === file && !s.dirty && s.text === expected)
  await title.waitFor()
  assert.equal(await readEditor(), expected)
}

// The first dash keeps the non-1 marker inside the alert. The tab must
// indent the child item without pushing its parent's last paragraph out.
const exerciseAlertList = async(page: Page, dir: string) => {
  await page.evaluate(() => window.electron.ipcRenderer.invoke('mt::preferences::update', {
    listIndentation: 'tab'
  }))
  await settle(page)
  const file = join(dir, '提示与嵌套列表.md')
  const raw = [
    '> [!NOTE]', '> 0. > 首行', '>    - ', '> \t', '> \t 仍在提示内', '',
    '-', '\t- 嵌套条目', '', '  仍在外层', ''
  ].join('\n')
  writeFileSync(file, raw, { flag: 'wx' })
  const alert = page.locator('.mu-editor .mu-github-alert ol > li')
  const outer = page.locator('.mu-editor li').filter({ hasText: '仍在外层' })
  const checkTree = async() => {
    await alert.locator('blockquote').waitFor()
    assert.match(await alert.innerText(), /仍在提示内/)
    assert.equal(await alert.locator('ul > li').count(), 1)
    assert.equal(await outer.count(), 1)
    assert.equal((await outer.locator('li').innerText()).trim(), '嵌套条目')
  }
  await openBenchmarkFile(page, file)
  await until(page, 'open alert with loose ordered item', s => s.name === file && !s.dirty)
  await checkTree()
  await outer.locator('.mu-paragraph-content').filter({ hasText: '仍在外层' }).click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' 确认')
  await page.keyboard.press('Control+s')
  const expected = raw.replace('仍在外层', '仍在外层 确认')
  await until(page, 'save tab-indented list without losing its sibling', s => !s.dirty && s.text === expected)
  assert.equal(readFileSync(file, 'utf8'), expected)
  await page.keyboard.press('Control+w')
  await until(page, 'close alert list', s => !s.tabs.includes(file))
  await openBenchmarkFile(page, file)
  await until(page, 'reopen alert and outer paragraph', s => s.name === file && !s.dirty && s.text === expected)
  await checkTree()
}

// A tab in place of the footnote's four literal spaces moves the list
// outside the note. Dropping a quote prefix also shifts the next tab stop.
const exerciseTabFootnote = async(page: Page, dir: string) => {
  const file = join(dir, '引用与脚注列表.md')
  const raw = [
    '正文[^n]', '', '> - 甲', '  续行', '> - 乙', '', '~~~js', 'const n = 1', '~~~', '', '收尾', '',
    '[^n]: 注释', '', '    - 一', '      - 子项', '    - 二', ''
  ].join('\n')
  const bytes = (text: string) => Buffer.from('\uFEFF' + text.replaceAll('\n', '\r\n'))
  const leaf = page.locator('.mu-editor .mu-footnote li li .mu-paragraph-content')
  const checkTree = async(text: string) => {
    await leaf.waitFor()
    assert.equal(await leaf.innerText(), text)
    assert.equal(await page.locator('.mu-editor .mu-footnote li').count(), 3)
    assert.equal(await page.locator('.mu-editor blockquote ul').count(), 2)
    assert.equal(await page.locator('.mu-editor .mu-paragraph-content').filter({ hasText: '收尾' }).count(), 1)
  }
  writeFileSync(file, bytes(raw), { flag: 'wx' })
  await openBenchmarkFile(page, file)
  await until(page, 'open CRLF footnote with tab indentation enabled', s => s.name === file && s.text === raw && !s.dirty)
  await checkTree('子项')
  await leaf.click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' 保存')
  const expected = raw.replace('子项', '子项 保存')
  await until(page, 'edit inside the footnote list', s => s.dirty && s.text === expected)
  await page.keyboard.press('Control+z')
  await until(page, 'undo inside the footnote list', s => !s.dirty && s.text === raw)
  await page.keyboard.press('Control+y')
  await until(page, 'redo inside the footnote list', s => s.dirty && s.text === expected)
  await page.keyboard.press('Control+s')
  await until(page, 'save the footnote and quote', s => !s.dirty && s.text === expected)
  assert.deepEqual(readFileSync(file), bytes(expected))
  await page.keyboard.press('Control+w')
  await until(page, 'close the footnote', s => !s.tabs.includes(file))
  await openBenchmarkFile(page, file)
  await until(page, 'reopen the footnote and quote', s => s.name === file && !s.dirty && s.text === expected)
  await checkTree('子项 保存')
}

// The task marker shares a line with the first column. Duplicating it
// turns a two-column table into a paragraph when the file is reopened.
const exerciseTaskTable = async(page: Page, dir: string) => {
  const file = join(dir, '任务表格.md')
  const raw = '# 列表中的表格\n\n- [x] 商品 | 库存 |\n  | ---- | ---- |\n  | 白纸 | 12   |\n\n收尾\n'
  const expected = raw.replace('[x]', '[ ]')
  writeFileSync(file, raw, { flag: 'wx' })
  const check = page.locator('.mu-editor .mu-task-list-checkbox')
  const cells = page.locator('.mu-editor .mu-task-list .mu-table td')
  await openBenchmarkFile(page, file)
  await until(page, 'open table in checked item', s => s.name === file && !s.dirty)
  await cells.nth(3).waitFor()
  assert.deepEqual(await cells.allInnerTexts(), ['商品', '库存', '白纸', '12'])
  assert.equal(await check.isChecked(), true)
  await check.click()
  await until(page, 'uncheck item without changing the table', s => s.dirty && s.text === expected)
  await page.keyboard.press('Control+s')
  await until(page, 'save checkbox state alongside the table', s => !s.dirty && s.text === expected)
  assert.equal(readFileSync(file, 'utf8'), expected)
  await page.keyboard.press('Control+w')
  await until(page, 'close table', s => !s.tabs.includes(file))
  await openBenchmarkFile(page, file)
  await until(page, 'reopen unchecked item', s => s.name === file && !s.dirty && s.text === expected)
  await cells.nth(3).waitFor()
  assert.equal(await check.isChecked(), false)
  assert.deepEqual(await cells.allInnerTexts(), ['商品', '库存', '白纸', '12'])
}

// Exercise both a built-in Prism grammar and one fetched by the language
// loader after the editor is ready. They must use the same renderer instance.
const exerciseHighlight = async(page: Page, dir: string) => {
  const file = join(dir, '代码高亮.md')
  const raw = [
    '# Code', '', '```javascript', 'const answer = 42', '```', '',
    '```rust', 'fn main() {}', '```', '', 'End', ''
  ].join('\n')
  writeFileSync(file, raw, { flag: 'wx' })
  await openBenchmarkFile(page, file)
  await until(page, 'open syntax examples', s => s.name === file && s.text === raw && !s.dirty)
  const keywords = page.locator('.editor-component span.token.keyword')
  for (const token of [/^const$/, /^fn$/]) await keywords.filter({ hasText: token }).first().waitFor()
  await page.keyboard.press('Control+w')
  await until(page, 'close highlighted document', s => !s.tabs.includes(file))
  assert.equal(readFileSync(file, 'utf8'), raw)
}

const exerciseCheckpoint = async(page: Page, dir: string, profile: string) => {
  const file = join(dir, '大文档.md')
  const raw = '开头\n\n' + Array.from({ length: 1000 }, (_, i) =>
    i + ' ' + '中英混排 text 📝 '.repeat(7).trimEnd()).join('\n\n') + '\n'
  writeFileSync(file, raw, { flag: 'wx' })
  await openBenchmarkFile(page, file)
  await until(page, 'open large checkpoint fixture', s => s.name === file && s.text === raw)
  await page.locator('.mu-editor .mu-paragraph-content').first().click()
  await page.keyboard.press('End')
  await page.evaluate(() => {
    const saves: string[] = []
    window.electron.ipcRenderer.on('mt::state::document-saved', (_, result) => saves.push(result.savedMarkdown))
    Reflect.set(window, '__savedBodies', saves)
  })
  await page.keyboard.insertText(' 草稿')
  const draft = raw.replace('开头', '开头 草稿')
  await until(page, 'large draft pending', s => s.dirty && s.text === draft)
  const deadline = Date.now() + 10000
  for (;;) {
    const metadata = JSON.parse(readFileSync(join(profile, 'state/application-state.json'), 'utf8'))
    const owner = metadata.session.windows[0]
    const current = owner.documents.find((d: { id: string }) => d.id === owner.activeDocumentId)
    if (current?.resource.location?.path === file && current.content.kind === 'recovery') {
      const path = join(profile, 'recovery', owner.id, current.id + '.json')
      assert(existsSync(path))
      const record = JSON.parse(readFileSync(path, 'utf8'))
      assert.equal(record.status, 'dirty')
      assert.equal(record.markdown === draft, true)
      assert.equal(record.contentSha256, createHash('sha256').update(draft).digest('hex'))
      assert.equal(readFileSync(file, 'utf8') === raw, true)
      break
    }
    if (Date.now() >= deadline) throw new Error('Large draft recovery record was not committed')
    await delay(75)
  }
  await page.keyboard.insertText(' 完成')
  await page.keyboard.press('Control+s')
  const expected = draft.replace('草稿', '草稿 完成')
  await until(page, 'immediate save includes the last edit', s => !s.dirty && s.text === expected)
  assert.equal(readFileSync(file, 'utf8') === expected, true)
  await settle(page)
  assert(await page.evaluate(markdown => {
    const saves = Reflect.get(window, '__savedBodies')
    return saves.length === 1 && saves[0] === markdown
  }, expected), 'Exactly one complete saved event must reach the requesting window')
}

const exercise = async(root: string, exe: string, mode: Mode) => {
  const dir = mkdtempSync(join(root, mode + '-'))
  const profile = join(dir, 'profile')
  const file = join(dir, 'document.md')
  mkdirSync(profile)
  markWindowsProfile(profile)
  writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
    language: 'en', autoSave: false, openFilesInNewWindow: false, startUpAction: 'restoreAll',
    footnote: true, githubAlerts: true
  }))
  writeFileSync(file, input)
  const next = join(dir, '清单.md')
  writeFileSync(next, mixed)
  const host = await startPortable(exe, 'tauri', profile, [file])
  const { page } = host
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    if (mode === 'WebAssembly') {
      assert.equal(await page.locator('head script[type="module"][async]').count(), 1,
        'The desktop bridge must be able to start before styles finish loading')
      const preloads = await page.evaluate(() => Array.from(
        document.querySelectorAll<HTMLLinkElement>('head link[rel="modulepreload"]'), link => link.href
      ))
      assert(preloads.length > 0)
      assert.equal(new Set(preloads).size, preloads.length, 'Each module must be preloaded at most once')
    }
    // Install the probe only in the disposable page, before its next boot.
    // A passing fallback alone must not mask a missing module or a CSP error.
    await page.addInitScript(({ block, source, edges }) => {
      const calls = {
        loads: 0, parsed: 0, inline: 0, code: 0, measured: 0, keys: 0, traps: 0, fences: 0, indexed: 0, styled: false,
        edges: 0, plans: 0, trees: 0, candidates: 0, inverses: 0, batches: 0, aborted: 0,
        textPreviews: 0, textInverses: 0
      }
      Object.defineProperty(window, '__myRECalls', { value: calls })
      WebAssembly.Instance = new Proxy(WebAssembly.Instance, {
        construct(Target, args: [WebAssembly.Module, WebAssembly.Imports?]) {
          const instance = new Target(...args)
          const api = instance.exports
          const { parse_blocks: parse, scan_inline: inline, scan_backticks: code, measure, content_key: key } = api
          if (typeof parse !== 'function' || typeof inline !== 'function' ||
            typeof code !== 'function' || typeof key !== 'function' || typeof measure !== 'function') return instance
          calls.loads++
          const styles = document.querySelectorAll<HTMLLinkElement>('head link[rel="stylesheet"]')
          calls.styled = document.readyState === 'complete' && styles.length > 0 && Array.from(styles).every(link => link.sheet)
          if (block) throw new WebAssembly.CompileError('Simulated unavailable text module')
          const { fence_width: width, input: reserve, memory, spans } = api
          if (typeof reserve !== 'function' || !(memory instanceof WebAssembly.Memory) || typeof spans !== 'function') {
            throw new Error('Missing MyRE input or index exports')
          }
          const { plan_siblings: plan, plan_tree: tree, preview_text: preview, invert_text: invert, invert_siblings: batch } = api
          const { text_batch: textBatch } = api
          let candidate = 0
          let edgeSource = 0
          Object.defineProperty(instance, 'exports', { value: {
            ...api,
            input(length: number, ascii: number) {
              const address = reserve(length, ascii)
              candidate = !ascii && length === source.length ? address : 0
              edgeSource = !ascii && length === edges.length ? address : 0
              return address
            },
            ...typeof tree === 'function' ? {
              plan_tree() {
                const result = tree()
                if (result) calls.trees++
                return result
              }
            } : {},
            ...typeof invert === 'function' ? {
              invert_text(length: number) {
                const result = invert(length)
                if (result) calls.inverses++
                return result
              }
            } : {},
            ...typeof batch === 'function' ? {
              invert_siblings(...args: number[]) {
                const result = batch(...args)
                if (result) calls.batches++
                return result
              }
            } : {},
            ...typeof textBatch === 'function' ? {
              text_batch(inverse: number) {
                const result = textBatch(inverse)
                if (result) calls[inverse ? 'textInverses' : 'textPreviews']++
                return result
              }
            } : {},
            ...typeof plan === 'function' && typeof preview === 'function' ? {
              plan_siblings(length: number) {
                const result = plan(length)
                if (result) calls.plans++
                return result
              },
              preview_text(length: number) {
                if (Reflect.get(window, '__interruptTransaction')) {
                  calls.aborted++
                  throw new WebAssembly.RuntimeError('Simulated transaction interruption after sibling planning')
                }
                const result = preview(length)
                if (result) calls.candidates++
                return result
              }
            } : {},
            ...typeof width === 'function' ? {
              fence_width(tilde: number) {
                calls.fences++
                return width(tilde)
              }
            } : {},
            parse_blocks(flags: number) {
              const count = parse(flags)
              if (count) calls.parsed++
              if (count && edgeSource && String.fromCharCode(...new Uint16Array(memory.buffer, edgeSource, edges.length)) === edges) {
                calls.edges++
              }
              // A different parse on the same page must not satisfy this probe.
              if (count && candidate && String.fromCharCode(...new Uint16Array(memory.buffer, candidate, source.length)) === source) {
                const index = new Uint32Array(memory.buffer, spans(), count * 3)
                // Check exact UTF-16 positions, including each explicit quote marker.
                const ranges = [
                  [source.indexOf('末级'), 2, 0],
                  [source.indexOf('细节📝'), 4, 31],
                  [source.indexOf('回到父项'), 4, 31],
                  [source.indexOf('> 一致📝'), 6, 32],
                  [source.indexOf('备注'), 2, 3],
                  [source.indexOf('> 保留原文'), 6, 32],
                  [source.indexOf('```sh'), '```sh\n  echo 📝\n  ```'.length, 33],
                  [source.indexOf('~~~~txt'), '~~~~txt\n    原样  \n  ~~~~~  '.length, 0],
                  [source.indexOf('## 审阅📝'), '## 审阅📝'.length, 0],
                  [source.indexOf('### 结论 ###'), '### 结论 ###'.length, 34],
                  [source.indexOf('摘录📝'), '摘录📝'.length, 3],
                  [source.indexOf('> 引文续行'), '> 引文续行'.length, 32],
                  [source.indexOf('回到正文'), '回到正文'.length, 31],
                  [source.indexOf('[Release   Notes]'), '[Release   Notes]'.length, 0],
                  [source.indexOf('[release notes]'), '[release notes]:   ./notes.md  "变更📝"'.length, 20],
                  [source.indexOf('~~~txt\n边界'), '~~~txt\n边界📝\n   ~~~~~  '.length, 9],
                  [source.indexOf('&amp; 编码'), '&amp; 编码'.length, 0],
                  [source.indexOf('<https://example.org/notes>'), '<https://example.org/notes>'.length, 0]
                ]
                if (ranges.every(([start, length, kind]) => index.some((offset, i) =>
                  i % 3 === 0 && offset === start && index[i + 1] === start + length && index[i + 2] === kind))) calls.indexed++
              }
              return count
            },
            scan_inline() {
              const result = inline()
              if (result) calls.inline++
              return result
            },
            scan_backticks() {
              const result = code()
              if (result) calls.code++
              return result
            },
            measure(withKey: number) {
              if (withKey && Reflect.get(window, '__interruptMyRE')) {
                calls.traps++
                throw new WebAssembly.RuntimeError('Simulated failure during an edit')
              }
              if (withKey) calls.measured++
              return measure(withKey)
            },
            content_key() {
              calls.keys++
              return key()
            }
          } })
          return instance
        }
      })
    }, { block: mode === 'fallback', source: indented, edges: blockEdges })
    await page.reload({ waitUntil: 'domcontentloaded' })
    const scale = await page.evaluate(() => window.devicePixelRatio)
    console.log('Device scale', mode, scale)
    const paragraphs = page.locator('.mu-editor p.mu-paragraph')
    await paragraphs.nth(1).waitFor()
    await until(page, 'opened clean text', s => s.text === input && !s.dirty)
    await settle(page)
    const layout = await paragraphs.evaluateAll(items => items.map(el => {
      const { x, y, width, height } = el.getBoundingClientRect()
      return [el.textContent, x, y, width, height]
    }))
    const count = page.locator('.word-count')
    assert.equal((await count.innerText()).replace(/\s+/g, ' '), 'Words 6')
    await paragraphs.first().click()
    await page.keyboard.press('End')
    if (mode === 'interrupted') await page.evaluate(() => Reflect.set(window, '__interruptMyRE', true))
    await page.keyboard.insertText(' 中文')
    await until(page, 'edit changes the saved state', s => s.text === edited && s.dirty)
    assert.equal((await count.innerText()).replace(/\s+/g, ' '), 'Words 8')
    await page.keyboard.press('Control+z')
    await until(page, 'undo returns to the clean state', s => s.text === input && !s.dirty)
    await page.keyboard.press('Control+y')
    await until(page, 'redo restores the edited state', s => s.text === edited && s.dirty)
    await page.keyboard.press('Control+s')
    await until(page, 'save commits the edited text', s => s.text === edited && !s.dirty)
    assert.equal(readFileSync(file, 'utf8'), edited)
    const first = await page.evaluate(() => Reflect.get(window, '__myRECalls'))
    const active = mode === 'WebAssembly' || mode === 'previous'
    if (active) assert(first.parsed > 0 && first.inline > 0 && first.measured > 0 && first.keys > 0)
    if (mode === 'interrupted') assert(first.parsed > 0 && first.inline > 0 && first.traps === 1)
    // Retain the edited paragraph across the tab switch, as native edit
    // history can do. Check its links directly without waiting for GC.
    const discarded = mode === 'baseline' || mode === 'previous' ? null : await paragraphs.first().evaluateHandle(node => {
      const block = Reflect.get(node, '__MYRE_BLOCK__')
      if (!block?.parent || !block.prev || !block.next) throw new Error('Expected a paragraph between two blocks')
      return () => !node.isConnected && block.parent === null && block.prev === null && block.next === null
    })
    await openBenchmarkFile(page, next)
    await until(page, 'open task list and table in a new tab', s => s.text === mixed && !s.dirty)
    await page.locator('.mu-table td').nth(1).waitFor()
    await settle(page)
    if (discarded) {
      assert(await discarded.evaluate(check => check()), 'An edited paragraph retained its old siblings')
      await discarded.dispose()
    }
    assert.deepEqual(await page.locator('.mu-task-list-checkbox').evaluateAll(items =>
      items.map(item => (item as HTMLInputElement).checked)), [true, false])
    const blocks = await page.locator('.mu-editor .mu-task-list, .mu-editor blockquote, .mu-editor .mu-table td')
      .evaluateAll(items => items.map(el => {
        const { x, y, width, height } = el.getBoundingClientRect()
        return [el.textContent, el.getAttribute('data-align'), x, y, width, height]
      }))
    // MyRE uses td for both its header and body cells.
    assert.equal(blocks.length, 7)
    assert.equal(await page.locator('.mu-editor .mu-task-list ol > li').count(), 2)
    assert.equal(await page.locator('.mu-editor blockquote blockquote').count(), 1)
    assert.deepEqual(await page.locator('.mu-table td').allInnerTexts(), ['名称', '库存', '纸|张', '12'])
    await paragraphs.last().click()
    await page.keyboard.press('End')
    await page.keyboard.insertText(' 完成')
    await until(page, 'edit after a table', s => s.text.includes('End of document 完成') && s.dirty)
    await page.keyboard.press('Control+s')
    const saved = await until(page, 'save mixed blocks', s => s.text.includes('End of document 完成') && !s.dirty)
    assert.equal(readFileSync(next, 'utf8'), saved.text)
    assert.equal(readFileSync(file, 'utf8'), edited)
    const wraps = await exerciseWraps(page, dir, mode)
    const lists = await exerciseListMarkers(page, dir, mode)
    if (mode !== 'baseline' && mode !== 'previous') {
      await exerciseIndentation(page, dir, mode, 'lf')
      await exerciseIndentation(page, dir, mode, 'bom-crlf')
      await exerciseListWhitespace(page, dir)
      await exerciseBlockEdges(page, dir, active, editFirstLineInSource)
    }
    const calls = await page.evaluate(() => Reflect.get(window, '__myRECalls'))
    if (mode === 'WebAssembly') assert(calls.styled, 'The editor must start after its styles are ready')
    assert.equal(calls.loads, mode === 'baseline' ? 0 : 1)
    assert.equal(calls.traps, mode === 'interrupted' ? 1 : 0)
    // After a trap, the rest of the session must avoid the broken instance.
    if (mode === 'interrupted') assert.deepEqual(calls, first)
    else if (!active) assert.equal(calls.parsed + calls.inline + calls.code + calls.measured + calls.keys + calls.fences, 0)
    else assert(calls.parsed > first.parsed && calls.inline > first.inline &&
      calls.code > first.code && calls.measured > first.measured)
    if (mode === 'WebAssembly') assert(calls.fences > 0, 'Check code fences with the compiled module')
    if (mode !== 'baseline' && mode !== 'previous') {
      await exerciseBoundaries(page, dir)
      await exerciseTaskTable(page, dir)
      await exerciseHighlight(page, dir)
      await exerciseCheckpoint(page, dir, profile)
      await exerciseAlertList(page, dir)
      await exerciseTabFootnote(page, dir)
      await isolatePasteFiles(page)
      await exerciseReferencePaste(page, dir)
      await exerciseAlertPaste(page, dir, '')
      await exerciseAlertPaste(page, dir, '\n')
      await exerciseTreeTransactions(page, dir, active)
      await exerciseReplaceAll(page, dir, active)
      await exerciseParagraphRun(page, dir, active)
      if (active) await exerciseParagraphRun(page, dir, true, true)
    }
    assert.deepEqual(errors, [])
    console.log('PASS', mode, await page.evaluate(() => Reflect.get(window, '__myRECalls')))
    assert.equal(await page.evaluate(() => window.devicePixelRatio), scale, 'Display scale changed during ' + mode)
    return { scale, layout, blocks, markdown: saved.text, wraps, lists }
  } catch (error) {
    // Preserve the original failure even if an unsaved test page blocks close.
    console.error('MyRE probe failed', error, errors)
    throw error
  } finally {
    await host.close()
  }
}

const main = async() => {
  const [output, exe, baseline, previous] = process.argv.slice(2)
  const local = relative(resolve('../..'), output)
  assert(isAbsolute(output) && (isAbsolute(local) || local.startsWith('..\\')) && isAbsolute(exe))
  mkdirSync(output, { recursive: true })
  const normal = await exercise(output, exe, 'WebAssembly')
  const fallback = await exercise(output, exe, 'fallback')
  assert.deepEqual(normal, fallback)
  assert.deepEqual(normal, await exercise(output, exe, 'interrupted'))
  if (baseline) {
    assert(isAbsolute(baseline))
    assert.deepEqual(normal, await exercise(output, baseline, 'baseline'))
  }
  if (previous) {
    assert(isAbsolute(previous))
    assert.deepEqual(normal, await exercise(output, previous, 'previous'))
  }
  console.log('PASS identical text, task states, table alignment, list markers, wrapped items, notes, geometry and saved Markdown')
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
