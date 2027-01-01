// tsx test/parity/myreHistory.ts <external directory> <before.exe> <after.exe> [rounds=6]
import { strict as assert } from 'node:assert'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { MyRE } from '@myre/core'
import type { Page } from 'playwright'
import { openBenchmarkFile, settle, until } from './editor'
import { compareMyRE, paragraphs, sha256 } from './myreComparison'
import { dragFirstBelowSecond } from './myreTransactions'

type Content = HTMLElement & { __MYRE_BLOCK__?: MyRE['editor']['activeContentBlock'] }

// Time the public synchronous call separately from the two frame callbacks.
// The shortcut route is covered independently in myreTransactions.ts.
const replay = (page: Page, action: 'undo' | 'redo') =>
  page.evaluate(async({ selector, action }) => {
    const myRE = document.querySelector<Content>(selector)?.__MYRE_BLOCK__?.myRE
    if (!myRE) throw new Error('Missing editor')
    const state = myRE.editor.jsonState
    const revision = state.revision
    const controller = new AbortController()
    let focused = document.hasFocus() && !document.hidden
    try {
      for (const [target, type] of [[window, 'blur'], [document, 'visibilitychange']] as const) {
        target.addEventListener(type, () => { focused = false }, { signal: controller.signal })
      }
      const start = performance.now()
      myRE[action]()
      const syncMs = performance.now() - start
      if (state.revision !== revision + 1) throw new Error('Expected one synchronous ' + action)
      await document.fonts.ready
      const readyMs = performance.now() - start
      let firstMs = 0
      await new Promise<void>(resolve => requestAnimationFrame(() => {
        firstMs = performance.now() - start
        requestAnimationFrame(() => resolve())
      }))
      const framesMs = performance.now() - start
      if (!focused || state.revision !== revision + 1) throw new Error('Lost focus or unexpected revision')
      return { syncMs, fontsMs: readyMs - syncMs, firstFrameMs: firstMs - readyMs, nextFrameMs: framesMs - firstMs, framesMs }
    } finally {
      controller.abort()
    }
  }, { selector: paragraphs, action })

export const measureHistory = async(page: Page, verifyUndo: () => Promise<void>) => {
  const undo = await replay(page, 'undo')
  await verifyUndo()
  const redo = await replay(page, 'redo')
  return {
    undoMs: undo.syncMs, undoFontsMs: undo.fontsMs, undoFirstFrameMs: undo.firstFrameMs,
    undoNextFrameMs: undo.nextFrameMs, undoFramesMs: undo.framesMs,
    redoMs: redo.syncMs, redoFontsMs: redo.fontsMs, redoFirstFrameMs: redo.firstFrameMs,
    redoNextFrameMs: redo.nextFrameMs, redoFramesMs: redo.framesMs
  }
}

const exercise = async(page: Page, directory: string, size: number, historyEdit: 'text' | 'drag') => {
  const file = join(directory, `history-${size}-${historyEdit}.md`)
  const lines = Array.from({ length: size }, (_, i) => 'paragraph ' + i)
  const first = '首段📝'
  lines[0] = first
  const original = lines.join('\n\n')
  const drag = historyEdit === 'drag'
  if (drag) lines.splice(0, 2, lines[1], first)
  else lines[0] = '首段'
  const edited = lines.join('\n\n')
  writeFileSync(file, original, { flag: 'wx' })
  const body = page.locator(paragraphs)
  const verify = async(step: string, changed: boolean, saved = false) => {
    const text = changed ? edited : original
    await until(page, historyEdit + ' ' + step, s => s.name === file && s.text === text && s.dirty === (changed && !saved))
    assert.equal(readFileSync(file, 'utf8'), saved ? edited : original)
    assert.equal(await body.count(), size)
    const index = Number(changed && drag)
    const active = changed ? lines[index] : first
    assert.equal(await body.nth(index).innerText(), active)
    const selection = await body.first().evaluate(node => (node as Content).__MYRE_BLOCK__?.myRE.getSelectionState())
    const point = { path: [index, 'text'], offset: active.length }
    assert.deepEqual(selection, { kind: 'text', anchor: point, focus: point })
  }
  await openBenchmarkFile(page, file)
  // mt::open-file is asynchronous. An old tab can still contain a visible
  // paragraph while the new document and its saved selection are loading.
  await until(page, 'load ' + historyEdit, s => s.name === file && !s.dirty && s.text === original)
  await page.waitForFunction(({ selector, size, first }) => {
    const nodes = document.querySelectorAll(selector)
    return nodes.length === size && nodes[0].textContent === first
  }, { selector: paragraphs, size, first })
  await settle(page)
  await body.first().click()
  await page.keyboard.press('End')
  await settle(page)
  await verify('open', false)
  if (drag) await dragFirstBelowSecond(page, body)
  else await page.keyboard.press('Backspace')
  await verify('edit', true)
  await settle(page)
  const times = await measureHistory(page, () => verify('undo', false))
  await verify('redo', true)
  await page.keyboard.press('Control+s')
  await verify('save', true, true)
  return { size, historyEdit, sha256: sha256(file), ...times }
}

if (require.main === module) {
  compareMyRE('history', async(page, directory, size) => [
    await exercise(page, directory, size, 'text'),
    await exercise(page, directory, size, 'drag')
  ]).catch(error => {
    console.error(error)
    process.exitCode = 1
  })
}
