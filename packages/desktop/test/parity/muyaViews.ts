// tsx test/parity/muyaViews.ts <external directory> <before.exe> <after.exe> [rounds=6] [--sections]
// Compare two Tauri releases on an idle desktop. Only generated files are edited.
import { strict as assert } from 'node:assert'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type CodeMirror from 'codemirror'
import type { Page } from 'playwright'
import { openBenchmarkFile, settle, until } from './editor'
import { compareMuya, paragraphs, sha256 } from './muyaComparison'

const exercise = async(page: Page, directory: string, size: 1000 | 10000, sections: boolean) => {
  const file = join(directory, `view-${size}.md`)
  const lines = Array.from({ length: size }, (_, i) => `paragraph ${i + (size === 1000 ? 0 : 10001)}`)
  const middle = size / 2
  const original = lines[middle]
  const markdown = () => sections
    ? lines.map((line, i) => i % 100 === 0 ? `## 第 ${i / 100 + 1} 节\n\n${line}` : line).join('\n\n')
    : lines.join('\n\n')
  const before = markdown()
  const addition = ' 新文字📝'
  const edited = original + addition
  lines[middle] = edited
  const after = markdown()
  writeFileSync(file, before, { flag: 'wx' })

  const visible = (text: string) => page.waitForFunction(({ selector, size, middle, text, sections }) => {
    const nodes = document.querySelectorAll(selector)
    if (sections && document.querySelectorAll('.editor-component h2').length !== size / 100) return false
    return nodes.length === size && nodes[middle].textContent === text
  }, { selector: paragraphs, size, middle, text, sections })
  // Undo can repaint before the saved-state comparison completes. Keep the
  // asynchronous check and disk reads outside the visible transition time.
  const verify = async(step: string, text: string, dirty: boolean, disk = before) => {
    await until(page, `${size} ${step}`, s => s.name === file && s.text === text && s.dirty === dirty)
    assert(readFileSync(file).equals(Buffer.from(disk)), `Unexpected bytes after ${step}`)
  }
  const measure = async(action: () => Promise<void>) => {
    const start = performance.now()
    await action()
    await settle(page)
    return performance.now() - start
  }
  const press = (key: string, ready: () => Promise<unknown>) => measure(async() => {
    await page.keyboard.press(key)
    await ready()
  })

  const openMs = await measure(async() => {
    await openBenchmarkFile(page, file)
    await visible(original)
  })
  await verify('open', before, false)
  await page.locator(paragraphs).nth(middle).click()
  await page.keyboard.press('End')
  await settle(page)
  const source = page.locator('.source-code .CodeMirror-lines')
  const toSourceMs = await press('Control+e', () => source.waitFor())
  const caret = await page.locator('.source-code .CodeMirror').evaluate(wrapper => {
    const cm = (wrapper as HTMLElement & { CodeMirror: CodeMirror.Editor }).CodeMirror
    const { line, ch } = cm.getCursor()
    cm.focus()
    return { line, ch, text: cm.getLine(line) }
  })
  const headingsBefore = sections ? Math.floor(middle / 100) + 1 : 0
  assert.deepEqual(caret, { line: 2 * (middle + headingsBefore), ch: original.length, text: original })

  // Switch immediately so a pending source edit must survive the handoff.
  const start = performance.now()
  await page.keyboard.insertText(addition)
  const insertMs = performance.now() - start
  const restoreMs = await press('Control+e', async() => {
    await source.waitFor({ state: 'detached' })
    await visible(edited)
  })
  await verify('restore', after, true)
  const undoMs = await press('Control+z', () => visible(original))
  await verify('undo', before, false)
  const redoMs = await press('Control+y', () => visible(edited))
  await verify('redo', after, true)
  const saveMs = await press('Control+s', () =>
    page.waitForFunction(() => !!document.querySelector('.tabs-container li.active:not(.unsaved)')))
  await verify('save', after, false, after)
  return [{ size, openMs, toSourceMs, insertMs, restoreMs, undoMs, redoMs, saveMs, sha256: sha256(file) }]
}

compareMuya('views', exercise).catch(error => {
  console.error(error)
  process.exitCode = 1
})
