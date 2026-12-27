// Compare two Tauri releases on the same WebView2 runtime, without injecting
// a profiler. Run on an idle desktop. All edits target generated files.
// tsx test/parity/muyaBench.ts <external directory> <before.exe> <after.exe> [rounds] [standard|lists]
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Page } from 'playwright'
import { openBenchmarkFile, settle, showBenchmarkTabs, state } from './editor'
import { emulatedRatio, markWindowsProfile, startPortable } from './webview'

type Edition = 'before' | 'after'
type Size = 1000 | 10000
type Example = {
  size: Size
  label: string
  replacement?: string
  items: number
}

const original: Example[] = ([1000, 10000] as const).map(size => ({ size, label: '正文', items: 0 }))
const standard = original.concat(original.map(({ size }) => ({
  size, label: '续行', items: 1, replacement: '- 记录 📝\n  续行'
})))

const lists: Example[] = [
  { size: 10000, label: '空项', replacement: '- foo\n- \n- bar', items: 3 },
  { size: 10000, label: '子项分段', replacement: '- a\n  - b\n\n  - c\n- d', items: 4 },
  { size: 10000, label: '制表符', replacement: '- a\n\t\n- b', items: 2 },
  { size: 10000, label: '相邻列表', replacement: '- foo\n- bar\n+ foobar\n+ baz', items: 4 }
]

// Both releases see the same order. Each pair of rounds swaps which binary
// runs first, then the next list moves to the front. Eight rounds cover all
// four positions in both orders. Adjacent documents have distinct block counts.
const examples = (group: string, round: number) => {
  if (group === 'standard') return standard
  const first = Math.floor(round / 2) % lists.length
  return lists.slice(first).concat(lists.slice(0, first))
}

const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')
const normalize = (text: string) => text.replaceAll('\r\n', '\n').trimEnd()

// Preserve the plain fixtures and input order used by bench.ts. In the
// second pair exactly one paragraph becomes a list item with a soft wrap.
const fixture = ({ size, replacement }: Example) => {
  const paragraph = (i: number) => size === 1000 ? 'Small document' : 'paragraph ' + i
  const lines = Array.from({ length: size }, (_, i) => paragraph(i))
  if (replacement) lines[Math.floor(size / 2)] = replacement
  const content = lines.join('\n\n') + (size === 1000 ? '\n\n' : '')
  const text = size === 1000 ? '测试输入中文内容以及表情📝共三十次连续输入操作用于计时' : '中文测试文档内容与输入📝'
  return { first: paragraph(0), content, text }
}

const exercise = async(page: Page, directory: string, example: Example) => {
  const { size, label, items } = example
  const name = String(size) + '-' + label
  const file = join(directory, name + '.md')
  const wrapped = label === '续行'
  const { first, content, text } = fixture(example)
  writeFileSync(file, content, { flag: 'wx' })
  const start = performance.now()
  await openBenchmarkFile(page, file)
  await page.waitForFunction(n =>
    document.querySelectorAll('.editor-component .mu-paragraph-content').length === n, size + Math.max(0, items - 1))
  await settle(page)
  const openMs = performance.now() - start
  const top = page.locator('.editor-component .mu-paragraph-content').first()
  assert.equal(await top.innerText(), first)
  if (items > 1) assert.equal(await page.locator('.mu-editor li').count(), items)
  if (wrapped) assert.equal(await page.locator('.mu-editor li').filter({ hasText: '续行' }).count(), 1)
  await top.click()
  await page.keyboard.press('End')
  await settle(page)

  const events = []
  let previous = ''
  for (const char of text) {
    const kind = !previous ? 'first' : char === '📝' ? 'emoji' : previous === '📝' ? 'afterEmoji' : 'ordinary'
    const at = performance.now()
    await page.keyboard.insertText(char)
    const insertMs = performance.now() - at
    await settle(page)
    events.push({ kind, insertMs, totalMs: performance.now() - at })
    previous = char
  }
  assert.equal(await top.innerText(), first + text)
  const snapshot = await state(page)
  assert(snapshot.dirty && snapshot.name === file)
  // Both writers canonicalize the tab-only line to an empty separator.
  const saved = label === '制表符' ? content.replace('\n\t\n', '\n\n') : content
  const expected = normalize(saved.replace(first, first + text))
  assert.equal(normalize(snapshot.text), expected)
  const saving = performance.now()
  await page.keyboard.press('Control+s')
  await page.waitForFunction(() => !!document.querySelector('.tabs-container li.active:not(.unsaved)'))
  const saveMs = performance.now() - saving
  assert.equal((await state(page)).dirty, false)
  assert.equal(normalize(readFileSync(file, 'utf8')), expected)
  return { name, size, wrapped, openMs, events, saveMs, sha256: sha256(file) }
}

const main = async() => {
  const [output, before, after, count = '10', group = 'standard'] = process.argv.slice(2)
  assert(group === 'standard' || group === 'lists')
  const rounds = Number(count)
  assert(Number.isInteger(rounds) && rounds > 0)
  const local = relative(resolve('../..'), output)
  assert(isAbsolute(output) && (isAbsolute(local) || local.startsWith('..\\')))
  assert(isAbsolute(before) && isAbsolute(after))
  const programs = { before, after }
  const hashes = { before: sha256(before), after: sha256(after) }
  assert.notEqual(hashes.before, hashes.after, 'Choose two different programs')
  mkdirSync(output, { recursive: true })
  const root = mkdtempSync(join(output, 'muya-bench-'))
  const samples = []
  const saved = new Map<string, string>()
  console.log(root, hashes)
  for (let round = 0; round < rounds; round++) {
    const order: Edition[] = round % 2 ? ['after', 'before'] : ['before', 'after']
    for (const edition of order) {
      const directory = join(root, edition + '-' + round)
      const profile = join(directory, 'profile')
      mkdirSync(profile, { recursive: true })
      markWindowsProfile(profile)
      writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
        language: 'zh-CN', autoSave: false, openFilesInNewWindow: false, startUpAction: 'restoreAll'
      }))
      const host = await startPortable(programs[edition], 'tauri', profile)
      const { page } = host
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      try {
        // Compare editor costs at identical dimensions even when a previous
        // host reserved a different frame inset. frames.ts verifies real bounds.
        const viewport = () => page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio])
        const initial = await viewport()
        const screen = await page.context().newCDPSession(page)
        await screen.send('Emulation.setDeviceMetricsOverride', {
          width: 1200, height: 800, deviceScaleFactor: 1, mobile: false
        })
        await showBenchmarkTabs(page)
        await delay(400)
        const display = await viewport()
        assert.deepEqual(display, [1200, 800, emulatedRatio(initial[2], 1)])
        for (const example of examples(group, round)) {
          const row = await exercise(page, directory, example)
          assert.deepEqual(errors, [])
          if (saved.has(row.name)) assert.equal(row.sha256, saved.get(row.name), 'Saved bytes differ for ' + row.name)
          saved.set(row.name, row.sha256)
          assert.deepEqual(await viewport(), display)
          samples.push({ round, edition, initial, display, ...row })
          writeFileSync(join(root, 'measurements.json'), JSON.stringify({ hashes, rounds, samples }))
          console.log(round, edition, row.name, row.openMs.toFixed(1), row.saveMs.toFixed(1), row.events.length)
        }
      } finally {
        await host.close()
      }
    }
  }
  assert.equal(samples.length, 8 * rounds)
  console.log('PASS', samples.length, 'documents with matching saved bytes')
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
