// tsx test/parity/myrePaste.ts <external directory> <before.exe> <after.exe> [rounds=6] [--phases|--nested|--nested-html|--batch|--batch-dom]
// Normal runs use unmodified releases. Only the test bundle exposes the parsers.
import { strict as assert } from 'node:assert'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { MyRE } from '@myre/core'
import type { Page } from 'playwright'
import { isolatePasteFiles, openBenchmarkFile, settle, until } from './editor'
import { compareMyRE, paragraphs, sha256 } from './myreComparison'
import { measureHistory } from './myreHistory'

type Content = HTMLElement & { __MYRE_BLOCK__?: MyRE['editor']['activeContentBlock'] }
type Probe = boolean | 'preview'
type Mode = Probe | 'batch' | 'batch-dom'

const measure = (page: Page, text: string, html: string, phases: Probe) =>
  page.evaluate(async({ selector, text, html, phases }) => {
    const block = document.querySelector<Content>(selector)?.__MYRE_BLOCK__
    if (!block?.parent) throw new Error('Missing paragraph')
    const { myRE } = block
    const { transactions, jsonState, scrollPage } = myRE.editor
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', text)
    if (html) clipboardData.setData('text/html', html)
    const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
    const times: Record<string, number> = {}
    const restore: (() => void)[] = []
    const controller = new AbortController()
    let focused = document.hasFocus() && !document.hidden
    let timer = 0
    try {
      if (phases) {
        // A normal release exposes the transaction boundary, but not the
        // parser test hooks. Keep cold/warm list probes separate from --phases.
        const parsers = phases === true ? await window.__mdreSpec.pasteParsers() : null
        // A paragraph render can preview the pending document. Charge each
        // nested interval to the innermost measured method only.
        let children = 0
        const probes: [object, string, string][] = parsers ? [
          [parsers.html, 'generate', 'html'],
          [parsers.markdown, 'generate', 'parse'],
          [block.parent.constructor, 'create', 'create'],
          [scrollPage, 'insertBefore', 'mount'],
          [transactions, 'enqueue', 'enqueue'],
          [jsonState, 'preview', 'preview'],
          [Object.getPrototypeOf(block), 'setCursor', 'caret'],
          [transactions, 'flush', 'flush']
        ] : [[jsonState, 'preview', 'preview']]
        for (const [object, key, name] of probes) {
          if (!object) throw new Error('Missing probe target ' + key)
          const method = Reflect.get(object, key)
          if (typeof method !== 'function') throw new Error('Missing method ' + key)
          const own = Object.getOwnPropertyDescriptor(object, key)
          times[name + 'Ms'] = times[name + 'Calls'] = 0
          const proxy = new Proxy(method, {
            apply(target, receiver, args) {
              const prior = children
              children = 0
              const start = performance.now()
              try {
                return Reflect.apply(target, receiver, args)
              } finally {
                const elapsed = performance.now() - start
                times[name + 'Calls']++
                times[name + 'Ms'] += elapsed - children
                if (phases === 'preview') times.lastPreviewMs = elapsed - children
                children = prior + elapsed
              }
            }
          })
          Object.defineProperty(object, key, { value: proxy, configurable: true })
          restore.push(() => {
            if (own) Object.defineProperty(object, key, own)
            else Reflect.deleteProperty(object, key)
          })
        }
      }
      for (const [target, type] of [[window, 'blur'], [document, 'visibilitychange']] as const) {
        target.addEventListener(type, () => { focused = false }, { signal: controller.signal })
      }
      const revision = jsonState.revision
      const committed = new Promise<void>((resolve, reject) => {
        myRE.once('json-change', () => resolve())
        timer = window.setTimeout(() => reject(new Error('No paste commit')), 30000)
      })
      const start = performance.now()
      if (myRE.domNode.dispatchEvent(event)) throw new Error('Paste ignored')
      await committed
      const commitMs = performance.now() - start
      for (const dispose of restore.splice(0)) dispose()
      await document.fonts.ready
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      const totalMs = performance.now() - start
      if (!focused || jsonState.revision !== revision + 1) throw new Error('Lost focus or unexpected commit count')
      return { commitMs, totalMs, ...times }
    } finally {
      clearTimeout(timer)
      controller.abort()
      for (const dispose of restore) dispose()
    }
  }, { selector: paragraphs, text, html, phases })

// Locating a paragraph through the Playwright selector engine can allocate
// more than the edit itself. Keep the original run and a separate DOM control.
const inspectBlocks = async(page: Page, nested: boolean, dom: boolean) => {
  if (dom) return page.evaluate(({ selector, nested }) => {
    const nodes = document.querySelectorAll<Content>(selector)
    return {
      selection: nodes[0].__MYRE_BLOCK__?.myRE.getSelectionState(),
      count: nodes.length,
      items: nested ? document.querySelectorAll('.mu-editor li').length : 0,
      tight: nested ? document.querySelectorAll('.mu-editor .mu-tight-list').length : 0
    }
  }, { selector: paragraphs, nested })
  return {
    selection: await page.locator(paragraphs).first().evaluate(node =>
      (node as Content).__MYRE_BLOCK__?.myRE.getSelectionState()),
    count: await page.locator(paragraphs).count(),
    items: nested ? await page.locator('.mu-editor li').count() : 0,
    tight: nested ? await page.locator('.mu-editor .mu-tight-list').count() : 0
  }
}

const clickParagraph = async(page: Page, index: number, dom: boolean) => {
  if (!dom) return page.locator(paragraphs).nth(index).click()
  const handle = await page.waitForFunction(({ selector, index }) =>
    document.querySelectorAll<HTMLElement>(selector)[index], { selector: paragraphs, index })
  try {
    const element = handle.asElement()
    assert(element, 'Missing target paragraph')
    await element.click()
  } finally {
    await handle.dispose()
  }
}

const exercise = async(page: Page, directory: string, size: number, pasted: number, phases: Mode, nested: boolean, trial: number) => {
  const batch = phases === 'batch' || phases === 'batch-dom'
  const dom = phases === 'batch-dom'
  const container = nested ? 'list' : 'root'
  const suffix = batch ? '-' + container : trial ? '-' + trial : ''
  const file = join(directory, `paste-${size}-${pasted}${suffix}.md`)
  const middle = size / 2
  const left = '前文📝'
  const right = '后文'
  const lines = Array.from({ length: size }, (_, i) => 'paragraph ' + i)
  lines[middle] = nested ? '- ' + left + right + '\n- tail' : left + right
  const original = lines.join('\n\n')
  writeFileSync(file, original, { flag: 'wx' })
  const rich = pasted === 20
  const content = Array.from({ length: pasted }, (_, i) => '粘贴 ' + i + (rich ? ' **加粗**' : '') + ' 📝')
  const html = rich ? content.map(p => '<p>' + p.replace('**加粗**', '<strong>加粗</strong>') + '</p>').join('') : ''
  const markdown = content.join('\n\n')
  lines[middle] = nested ? '- ' + left + content.join('\n\n  ') + right + '\n\n- tail' : left + markdown + right
  const expected = lines.join('\n\n')
  const verify = async(step: string, changed: boolean, saved = false) => {
    const text = changed ? expected : original
    await until(page, step, s => s.name === file && s.text === text && s.dirty === (changed && !saved))
    assert(readFileSync(file).equals(Buffer.from(saved ? expected : original)), 'Wrong bytes after ' + step)
    const { selection, count, items, tight } = await inspectBlocks(page, nested, dom)
    const path = nested
      ? [middle, 'children', 0, 'children', changed ? pasted - 1 : 0, 'text']
      : [changed ? middle + pasted - 1 : middle, 'text']
    const offset = changed ? content[pasted - 1].length : left.length
    assert.deepEqual(selection, { kind: 'text', anchor: { path, offset }, focus: { path, offset } })
    assert.equal(count, size + Number(nested) + (changed ? pasted - 1 : 0))
    if (nested) {
      assert.equal(items, 2)
      assert.equal(tight, Number(!changed))
    }
  }
  await openBenchmarkFile(page, file)
  await until(page, 'open paste fixture', s => s.name === file && s.text === original && !s.dirty)
  await clickParagraph(page, middle, dom)
  await page.keyboard.press('End')
  for (let i = 0; i < right.length; i++) await page.keyboard.press('ArrowLeft')
  await settle(page)
  await verify('before paste', false)
  const times = await measure(page, rich ? 'plain fallback' : markdown, html, batch ? false : phases)
  await verify('paste', true)
  const history: Record<string, number | string> = {}
  if (batch) {
    history.historyEdit = container + pasted
    if (dom) history.targeting = 'dom'
    Object.assign(history, await measureHistory(page, () => verify('undo', false)))
  } else {
    await page.keyboard.press('Control+z')
    await verify('undo', false)
    await page.keyboard.press('Control+y')
  }
  await verify('redo', true)
  await page.keyboard.press('Control+s')
  await verify('save', true, true)
  const fixture = batch ? history : { pasted, ...nested ? { container } : {}, ...trial ? { trial } : {} }
  return { size, ...fixture, ...times, sha256: sha256(file) }
}

export const pasteSamples = async(page: Page, directory: string, size: number, phases: Mode, nested = false) => {
  if (size === 1000) await isolatePasteFiles(page)
  const rows = []
  const repeated = phases === 'preview'
  const batch = phases === 'batch' || phases === 'batch-dom'
  for (const [i, count] of (batch ? [512, 512] : repeated ? [20, 20] : [20, 512]).entries()) {
    // A stalled WebView cannot run the in-page commit timer. Keep this
    // deadline in the runner, outside both the renderer and its measurements.
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Paste timed out: ${size} paragraphs, ${count} pasted`)), 60000)
    })
    try {
      const paste = exercise(page, directory, size, count, phases, batch ? i === 1 : nested, repeated ? i + 1 : 0)
      rows.push(await Promise.race([paste, timeout]))
    } finally {
      clearTimeout(timer)
    }
  }
  return rows
}

if (require.main === module) {
  const repeated = process.argv.at(-1) === '--nested-html'
  const nested = repeated || process.argv.at(-1) === '--nested'
  const batch = process.argv.at(-1) === '--batch-dom' ? 'batch-dom' : process.argv.at(-1) === '--batch' ? 'batch' : null
  compareMyRE(nested ? 'nested' : 'paste', (page, dir, size, variant) =>
    pasteSamples(page, dir, size, batch ?? (repeated ? 'preview' : !nested && variant), nested)).catch(error => {
    console.error(error)
    process.exitCode = 1
  })
}
