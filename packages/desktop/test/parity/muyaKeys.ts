// tsx test/parity/muyaKeys.ts <external directory> <before.exe> <after.exe> [rounds=6] [--arrows]
// Run on an idle Windows desktop. Each sample uses real WebView2 keyboard
// input, except for the Chinese character, which measures insertText, not IME.
import { strict as assert } from 'node:assert'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { openBenchmarkFile, settle, until } from './editor'
import { compareMuya, paragraphs } from './muyaComparison'

type KeySample = { size: number; index: number; [key: string]: number }

const exercise = async(page: Page, size: number, index: number, original: string, arrows: boolean): Promise<KeySample> => {
  // Split inside a word so both paragraphs have content and the merge
  // cannot pass by simply dropping a trailing empty paragraph.
  const left = original.slice(0, -1)
  const right = original.slice(-1)
  const offset = left.length
  const check = async(step: string, text: string, cursor: number) => {
    const issue = await page.evaluate(({ selector, step, size, index, text, cursor }) => {
      const selection = document.getSelection()
      const node = selection?.focusNode
      if (!selection?.isCollapsed || !node) return 'selection'
      const active = (node instanceof Element ? node : node.parentElement)?.closest(selector)
      if (active?.textContent !== text) return 'active paragraph'
      const range = document.createRange()
      range.selectNodeContents(active)
      range.setEnd(node, selection.focusOffset)
      if (range.toString().length !== cursor) return 'caret offset'

      // Normal keystrokes only inspect the active paragraph. Check the whole
      // tree after a structural change, outside the measured intervals.
      if (step !== 'split' && step !== 'merge') return
      const nodes = document.querySelectorAll(selector)
      const split = Number(step === 'split')
      if (nodes.length !== size + split || nodes[index + split] !== active) return 'paragraph structure'
      const lines = Array.from(nodes, n => n.textContent ?? '')
      if (split) lines.splice(index, 2, lines[index] + lines[index + 1])
      if (!lines.every((line, i) => line === 'paragraph ' + (size + i))) return 'document content'
    }, { selector: paragraphs, step, size, index, text, cursor })
    assert(!issue, `${size} paragraphs, index ${index}, ${step}: invalid ${issue}`)
  }

  await page.locator(paragraphs).nth(index).click()
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowLeft')
  await settle(page)
  await check('start', original, offset)

  const measure = async(step: string, key: string, text: string, cursor: number) => {
    const start = performance.now()
    if (key === '中') await page.keyboard.insertText(key)
    else await page.keyboard.press(key)
    await settle(page)
    const elapsed = performance.now() - start
    await check(step, text, cursor)
    return elapsed
  }
  const moveLeft = () => measure('left', 'ArrowLeft', original, offset - 1)
  const moveRight = () => measure('right', 'ArrowRight', original, offset)
  if (arrows) {
    // Every pair starts at the same offset, without a preceding edit.
    const row: KeySample = { size, index }
    for (let n = 0; n < 12; n++) {
      row[`left${n}`] = await moveLeft()
      row[`right${n}`] = await moveRight()
    }
    return row
  }
  const englishMs = await measure('english', 'a', left + 'a' + right, offset + 1)
  const deleteEnglishMs = await measure('deleteEnglish', 'Backspace', original, offset)
  const chineseMs = await measure('chinese', '中', left + '中' + right, offset + 1)
  const deleteChineseMs = await measure('deleteChinese', 'Backspace', original, offset)
  const leftMs = await moveLeft()
  const rightMs = await moveRight()
  const splitMs = await measure('split', 'Enter', right, 0)
  const mergeMs = await measure('merge', 'Backspace', original, offset)
  return { size, index, englishMs, deleteEnglishMs, chineseMs, deleteChineseMs, leftMs, rightMs, splitMs, mergeMs }
}

compareMuya('keys', async(page, directory, size, arrows) => {
  const file = join(directory, `keys-${size}.md`)
  const lines = Array.from({ length: size }, (_, i) => 'paragraph ' + (size + i))
  const content = lines.join('\n\n')
  writeFileSync(file, content, { flag: 'wx' })
  await openBenchmarkFile(page, file)
  await page.waitForFunction(({ selector, size }) =>
    document.querySelectorAll(selector).length === size, { selector: paragraphs, size })
  await settle(page)
  const rows = []
  for (const index of [0, size / 2]) {
    rows.push(await exercise(page, size, index, lines[index], arrows))
    const step = arrows ? 'navigation' : 'merge'
    await until(page, `${size} ${step} at ${index}`, s => s.name === file && s.text === content && !s.dirty)
    assert(readFileSync(file).equals(Buffer.from(content)), 'Unexpected file changes')
  }
  return rows
}).catch(error => {
  console.error(error)
  process.exitCode = 1
})
