// tsx test/parity/muya.ts <external directory> <Windows mdre.exe> [pre-WASM mdre.exe] [previous WASM mdre.exe]
// Verify that the release WebView runs Rust. A blocked module and a trap
// during an edit must leave a usable editor with the same saved bytes.
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Page } from 'playwright'
import type { Muya } from '@muyajs/core'
import { openBenchmarkFile, settle, until } from './editor'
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

type Mode = 'WebAssembly' | 'fallback' | 'interrupted' | 'baseline' | 'previous'

const roundTripSource = async(page: Page, file: string, saved: string) => {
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
  const before = await page.evaluate(() => Reflect.get(window, '__muyaCalls').parsed)
  await openBenchmarkFile(page, file)
  await until(page, 'open adjacent lists', s => s.name === file && s.text === source && !s.dirty)
  const items = page.locator('.mu-editor li')
  await items.nth(7).waitFor()
  await settle(page)
  if (mode === 'WebAssembly') {
    const parsed = await page.evaluate(() => Reflect.get(window, '__muyaCalls').parsed)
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

const exerciseWraps = async(page: Page, dir: string, mode: Mode) => {
  const file = join(dir, '续行.md')
  writeFileSync(file, wrapped)
  const before = await page.evaluate(() => Reflect.get(window, '__muyaCalls').parsed)
  await openBenchmarkFile(page, file)
  await until(page, 'open wrapped items and consecutive notes', s => s.text === wrapped && !s.dirty)
  await page.locator('.mu-editor #noteref-n').waitFor()
  await settle(page)
  if (mode === 'WebAssembly') {
    const parsed = await page.evaluate(() => Reflect.get(window, '__muyaCalls').parsed)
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
  const undone = await until(page, 'undo within wrapped text', s => s.text === updated.replace(' 已读', ''))
  await page.keyboard.press('Control+y')
  await until(page, 'redo within wrapped text', s => s.text === updated && s.dirty)
  await page.keyboard.press('Control+s')
  await until(page, 'save notes and wrapped items', s => s.text === updated && !s.dirty)
  assert.equal(readFileSync(file, 'utf8'), updated)
  const reopened = await roundTripSource(page, file, updated)
  return { layout, markdown: updated, dirtyAfterUndo: undone.dirty, reopened }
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
    '- [ref]: /path', '  [正文][ref]', '- -    child', '  sibling', '- last', '',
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
    type Content = HTMLElement & { __MUYA_BLOCK__?: Muya['editor']['activeContentBlock'] }
    const block = (node as Content).__MUYA_BLOCK__
    if (!block) throw new Error('Alert paragraph is detached')
    block.muya.flush()
    return block.muya.getMarkdown()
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
      const preloads = await page.evaluate(() => Array.from(
        document.querySelectorAll<HTMLLinkElement>('head link[rel="modulepreload"]'), link => link.href
      ))
      assert(preloads.length > 0)
      assert.equal(new Set(preloads).size, preloads.length, 'Each module must be preloaded at most once')
    }
    // Install the probe only in the disposable page, before its next boot.
    // A passing fallback alone must not mask a missing module or a CSP error.
    await page.addInitScript(block => {
      const calls = { loads: 0, parsed: 0, inline: 0, code: 0, measured: 0, keys: 0, traps: 0, fences: 0 }
      Object.defineProperty(window, '__muyaCalls', { value: calls })
      WebAssembly.Instance = new Proxy(WebAssembly.Instance, {
        construct(Target, args: [WebAssembly.Module, WebAssembly.Imports?]) {
          const instance = new Target(...args)
          const api = instance.exports
          const { parse_blocks: parse, scan_inline: inline, scan_backticks: code, measure, content_key: key } = api
          if (typeof parse !== 'function' || typeof inline !== 'function' ||
            typeof code !== 'function' || typeof key !== 'function' || typeof measure !== 'function') return instance
          calls.loads++
          if (block) throw new WebAssembly.CompileError('Simulated unavailable text module')
          const width = api.fence_width
          Object.defineProperty(instance, 'exports', { value: {
            ...api,
            ...typeof width === 'function' ? {
              fence_width(tilde: number) {
                calls.fences++
                return width(tilde)
              }
            } : {},
            parse_blocks(flags: number) {
              const count = parse(flags)
              if (count) calls.parsed++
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
              if (withKey && Reflect.get(window, '__interruptMuya')) {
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
    }, mode === 'fallback')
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
    if (mode === 'interrupted') await page.evaluate(() => Reflect.set(window, '__interruptMuya', true))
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
    const first = await page.evaluate(() => Reflect.get(window, '__muyaCalls'))
    const active = mode === 'WebAssembly' || mode === 'previous'
    if (active) assert(first.parsed > 0 && first.inline > 0 && first.measured > 0 && first.keys > 0)
    if (mode === 'interrupted') assert(first.parsed > 0 && first.inline > 0 && first.traps === 1)
    await openBenchmarkFile(page, next)
    await until(page, 'open task list and table in a new tab', s => s.text === mixed && !s.dirty)
    await page.locator('.mu-table td').nth(1).waitFor()
    await settle(page)
    assert.deepEqual(await page.locator('.mu-task-list-checkbox').evaluateAll(items =>
      items.map(item => (item as HTMLInputElement).checked)), [true, false])
    const blocks = await page.locator('.mu-editor .mu-task-list, .mu-editor blockquote, .mu-editor .mu-table td')
      .evaluateAll(items => items.map(el => {
        const { x, y, width, height } = el.getBoundingClientRect()
        return [el.textContent, el.getAttribute('data-align'), x, y, width, height]
      }))
    // Muya uses td for both its header and body cells.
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
    const calls = await page.evaluate(() => Reflect.get(window, '__muyaCalls'))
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
      await exerciseAlertPaste(page, dir, '')
      await exerciseAlertPaste(page, dir, '\n')
    }
    assert.deepEqual(errors, [])
    console.log('PASS', mode, calls)
    assert.equal(await page.evaluate(() => window.devicePixelRatio), scale, 'Display scale changed during ' + mode)
    return { scale, layout, blocks, markdown: saved.text, wraps, lists }
  } catch (error) {
    // Preserve the original failure even if an unsaved test page blocks close.
    console.error('Muya probe failed', error, errors)
    throw error
  } finally {
    await host.close()
  }
}

const main = async() => {
  const [output, exe, baseline, previous] = process.argv.slice(2)
  const local = relative(resolve('../..'), output)
  assert(isAbsolute(output) && (isAbsolute(local) || local.startsWith('..')) && isAbsolute(exe))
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
