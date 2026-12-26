// tsx test/parity/muya.ts <external directory> <Windows mdre.exe> [earlier Tauri mdre.exe]
// Verify that the release WebView runs Rust. A blocked module and a trap
// during an edit must leave a usable editor with the same saved bytes.
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { openBenchmarkFile, settle, until } from './editor'
import { markWindowsProfile, startPortable } from './webview'

const input = '# Title\n\nFirst paragraph\n\nSecond line\n'
const edited = input.replace('First paragraph', 'First paragraph 中文')
const mixed = [
  '# 采购 📝', '', '- [x] **钢笔**', '- [ ] 纸张', '  1. `白纸`', '  2. 彩纸', '',
  '> 第二段文字', '>', '> > 引用内容', '',
  '| 名称 | 库存 |', '| :--- | ---: |', '| 纸\\|张 | 12 |', '', 'End of document', ''
].join('\n')

type Mode = 'WebAssembly' | 'fallback' | 'interrupted' | 'baseline'

const exercise = async(root: string, exe: string, mode: Mode) => {
  const dir = mkdtempSync(join(root, mode + '-'))
  const profile = join(dir, 'profile')
  const file = join(dir, 'document.md')
  mkdirSync(profile)
  markWindowsProfile(profile)
  writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
    language: 'en', autoSave: false, openFilesInNewWindow: false, startUpAction: 'restoreAll'
  }))
  writeFileSync(file, input)
  const next = join(dir, '清单.md')
  writeFileSync(next, mixed)
  const host = await startPortable(exe, 'tauri', profile, [file])
  const { page } = host
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    // Install the probe only in the disposable page, before its next boot.
    // A passing fallback alone must not mask a missing module or a CSP error.
    await page.addInitScript(block => {
      const calls = { loads: 0, parsed: 0, inline: 0, code: 0, measured: 0, keys: 0, traps: 0 }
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
          Object.defineProperty(instance, 'exports', { value: {
            ...api,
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
    if (mode === 'WebAssembly') assert(first.parsed > 0 && first.inline > 0 && first.measured > 0 && first.keys > 0)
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
    const calls = await page.evaluate(() => Reflect.get(window, '__muyaCalls'))
    assert.equal(calls.loads, mode === 'baseline' ? 0 : 1)
    assert.equal(calls.traps, mode === 'interrupted' ? 1 : 0)
    // After a trap, the rest of the session must avoid the broken instance.
    if (mode === 'interrupted') assert.deepEqual(calls, first)
    else if (mode !== 'WebAssembly') assert.equal(calls.parsed + calls.inline + calls.code + calls.measured + calls.keys, 0)
    else assert(calls.parsed > first.parsed && calls.inline > first.inline &&
      calls.code > first.code && calls.measured > first.measured)
    assert.deepEqual(errors, [])
    console.log('PASS', mode, calls)
    return { layout, blocks, markdown: saved.text }
  } catch (error) {
    // Preserve the original failure even if an unsaved test page blocks close.
    console.error('Muya probe failed', error, errors)
    throw error
  } finally {
    await host.close()
  }
}

const main = async() => {
  const [output, exe, baseline] = process.argv.slice(2)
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
  console.log('PASS identical text, task states, table alignment, geometry and saved Markdown')
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
