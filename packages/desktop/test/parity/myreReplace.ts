// tsx test/parity/myreReplace.ts <external directory> <before.exe> <after.exe> [rounds=6]
import { strict as assert } from 'node:assert'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { MyRE } from '@myre/core'
import type { Page } from 'playwright'
import { openBenchmarkFile, settle, until } from './editor'
import { compareMyRE, paragraphs, sha256 } from './myreComparison'
import { measureHistory } from './myreHistory'

type Content = HTMLElement & { __MYRE_BLOCK__?: MyRE['editor']['activeContentBlock'] }

// Keep highlighting on. Exercise the same public search and replace methods
// used by the toolbar. Flush immediately, as a save or document change would.
const measure = (page: Page, hits: number) =>
  page.evaluate(async({ selector, hits }) => {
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
      myRE.setSearchVisible(true)
      const query = performance.now()
      const result = myRE.search('旧词', { selectHighlight: false })
      const searchMs = performance.now() - query
      if (result.matches.length !== hits || state.revision !== revision) throw new Error('Wrong search results')
      await document.fonts.ready
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      const start = performance.now()
      const remaining = myRE.replace('更新📝', { isSingle: false, isRegexp: false, fromSelection: true })
      const replaceMs = performance.now() - start
      myRE.flush()
      const commitMs = performance.now() - start
      if (remaining?.matches.length !== 0 || state.revision !== revision + 1) throw new Error('Incomplete replacement')
      await document.fonts.ready
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      const totalMs = performance.now() - start
      if (!focused || state.revision !== revision + 1) throw new Error('Lost focus or unexpected commit count')
      myRE.search('', { selectHighlight: false })
      return { searchMs, replaceMs, flushMs: commitMs - replaceMs, commitMs, totalMs }
    } finally {
      controller.abort()
    }
  }, { selector: paragraphs, hits })

const exercise = async(page: Page, directory: string, size: number, count: number) => {
  const file = join(directory, `replace-${size}-${count}.md`)
  const indices = new Set(Array.from({ length: count }, (_, i) => 1 + Math.floor(i * (size - 1) / count)))
  const lines = Array.from({ length: size }, (_, i) => indices.has(i) ? '旧词 ' + i + ' 👩‍💻 旧词' : '段落 ' + i)
  const raw = lines.join('\n\n')
  const changed = raw.replaceAll('旧词', '更新📝')
  writeFileSync(file, raw, { flag: 'wx' })
  await openBenchmarkFile(page, file)
  await until(page, 'open replace fixture', s => s.name === file && s.text === raw && !s.dirty)
  const body = page.locator(paragraphs)
  await body.first().click()
  await page.keyboard.press('End')
  await settle(page)
  const verify = async(edited: boolean, saved = false) => {
    const text = edited ? changed : raw
    await until(page, 'verify replacement', s => s.name === file && s.text === text && s.dirty === (edited && !saved))
    assert.equal(readFileSync(file, 'utf8'), saved ? changed : raw)
    assert.equal(await body.count(), size)
    assert.equal(await body.nth(1).innerText(), text.split('\n\n')[1])
    const point = { path: [0, 'text'], offset: lines[0].length }
    const selection = await body.first().evaluate(node => (node as Content).__MYRE_BLOCK__?.myRE.getSelectionState())
    assert.deepEqual(selection, { kind: 'text', anchor: point, focus: point })
  }
  await verify(false)
  const replace = await measure(page, count * 2)
  await verify(true)
  const replay = await measureHistory(page, () => verify(false))
  await verify(true)
  await page.keyboard.press('Control+s')
  await verify(true, true)
  return { size, historyEdit: 'replace' + count, ...replace, ...replay, sha256: sha256(file) }
}

compareMyRE('replace', async(page, directory, size) => [
  await exercise(page, directory, size, 32),
  await exercise(page, directory, size, 512)
]).catch(error => {
  console.error(error)
  process.exitCode = 1
})
