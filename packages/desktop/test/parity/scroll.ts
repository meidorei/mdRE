// Compare identical table documents and scroll distances on an idle desktop.
// tsx test/parity/scroll.ts <external dir> <baseline.exe> <mdre.exe> [rounds] [refresh Hz] [--tauri-baseline] [--editor-height=705]
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Page } from 'playwright'
import { benchmarkDirectory } from './benchPaths'
import { openBenchmarkFile, settle, showBenchmarkTabs, tableDocument } from './editor'
import { checkScroll, scrollFrames, scrollSummary, type ScrollTrial } from './scrollResults'
import { markWindowsProfile, startPortable } from './webview'

const measure = async(page: Page, small: string, large: string, editorHeight?: number) => {
  const screen = await page.context().newCDPSession(page)
  await screen.send('Emulation.setDeviceMetricsOverride', {
    width: 1200, height: 802, deviceScaleFactor: 1.5, mobile: false
  })
  await delay(1400)
  await showBenchmarkTabs(page)
  await openBenchmarkFile(page, small)
  await page.waitForFunction(() =>
    document.querySelector('.editor-component .mu-paragraph-content')?.textContent?.includes('Small document'))
  await settle(page)
  await openBenchmarkFile(page, large)
  await page.waitForFunction(() => document.querySelectorAll('.editor-component table').length === 55)
  await settle(page)
  const editor = page.locator('.editor-component.mu-editor')
  let naturalHeight: number | undefined
  if (editorHeight !== undefined) {
    // Older releases reserve less space for tabs and link hints. Limit the
    // real scroll surface before measuring, never rescale recorded samples.
    naturalHeight = await editor.evaluate((node, height) => {
      const original = node.clientHeight
      if (original < height) throw new Error('Requested editor height exceeds the available space')
      node.style.maxHeight = height + 'px'
      return original
    }, editorHeight)
    await settle(page)
    assert.equal(await editor.evaluate(node => node.clientHeight), editorHeight)
  }
  const result = await editor.evaluate(async(node, iterations) => {
    const frames: number[] = []
    const max = node.scrollHeight - node.clientHeight
    const steps = Math.min(600, Math.floor(max / 100))
    if (steps < 120) throw new Error('Table document is too short')
    const size = [innerWidth, innerHeight, node.clientWidth, node.clientHeight, devicePixelRatio]
    let moved = 0
    const origin = node.scrollTop
    let pos = origin
    let last = await new Promise<number>(resolve => requestAnimationFrame(resolve))
    for (let i = 1; i <= iterations; i++) {
      const n = i % (2 * steps)
      const expected = Math.min(n, 2 * steps - n) * 100
      node.scrollTop = expected
      const next = await new Promise<number>(resolve => requestAnimationFrame(resolve))
      const actual = node.scrollTop
      if (Math.abs(actual - pos) > 0.5) moved++
      if (Math.abs(actual - expected) > 1) throw new Error('Unexpected scroll position ' + actual + ' vs ' + expected)
      frames.push(next - last)
      last = next
      pos = actual
    }
    if (node.clientWidth !== size[2] || node.clientHeight !== size[3]) {
      throw new Error('Editor resized during scroll measurement')
    }
    return { size, origin, steps, max, moved, frames, stop: pos, tables: document.querySelectorAll('.editor-component table').length }
  }, scrollFrames)
  if (editorHeight === undefined) return result
  assert.equal(result.size[3], editorHeight, 'Scroll surface resized before measurement')
  return { ...result, naturalHeight }
}

const run = async() => {
  const args = process.argv.slice(2)
  const height = args.at(-1)?.startsWith('--editor-height=') ? args.pop() : undefined
  const editorHeight = height === undefined ? undefined : Number(height.slice('--editor-height='.length))
  if (editorHeight !== undefined) assert(Number.isSafeInteger(editorHeight) && editorHeight > 0 && editorHeight <= 802)
  const [dir, before, tauri, runs, rate, mode, ...extra] = args
  assert(!extra.length)
  assert(mode === undefined || mode === '--tauri-baseline')
  const baseline = mode ? 'baseline' : 'electron'
  const rounds = Number(runs ?? 10)
  const refreshHz = Number(rate ?? 60)
  assert(isAbsolute(dir) && isAbsolute(before) && isAbsolute(tauri))
  const local = relative(resolve('../..'), dir)
  assert(isAbsolute(local) || local.startsWith('..' + sep))
  assert(Number.isInteger(rounds) && rounds > 0 && Number.isFinite(refreshHz) && refreshHz > 0)
  mkdirSync(dir, { recursive: true })
  const root = mkdtempSync(join(dir, 'scroll-pair-'))
  console.log(root)
  const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')
  const hashes = { [baseline]: sha256(before), tauri: sha256(tauri) }
  writeFileSync(join(root, 'programs.json'), JSON.stringify(hashes, null, 2))
  const samples: ScrollTrial[] = []
  for (let round = 0; round < rounds; round++) {
    const order: ScrollTrial['edition'][] = round % 2 ? ['tauri', baseline] : [baseline, 'tauri']
    for (const edition of order) {
      const folder = benchmarkDirectory(root, edition === 'tauri', round, rounds)
      const profile = join(folder, 'profile')
      mkdirSync(profile, { recursive: true })
      const runtime = edition === 'electron' ? 'electron' : 'tauri'
      if (runtime === 'tauri') markWindowsProfile(profile)
      writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
        language: 'zh-CN', autoSave: false, openFilesInNewWindow: false, startUpAction: 'restoreAll'
      }))
      const small = join(folder, 'small.md')
      const large = join(folder, 'large.md')
      writeFileSync(small, 'Small document\n\n'.repeat(1000))
      writeFileSync(large, tableDocument())
      const exe = edition === 'tauri' ? tauri : before
      const initial = await startPortable(exe, runtime, profile)
      await initial.close()
      const host = await startPortable(exe, runtime, profile)
      try {
        const result = await measure(host.page, small, large, editorHeight)
        const trial = { round, edition, ...result }
        checkScroll(trial, samples[0])
        samples.push(trial)
        writeFileSync(join(root, 'measurements.json'), JSON.stringify(samples))
        console.log('Measured', round, edition, result.size, result.steps, result.moved)
      } finally {
        await host.close()
      }
    }
  }
  const report = scrollSummary(samples, baseline, rounds, refreshHz)
  writeFileSync(join(root, 'summary.json'), JSON.stringify(report, null, 2))
  console.log('PASS', samples.length * scrollFrames, 'scroll samples in matched windows')
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
