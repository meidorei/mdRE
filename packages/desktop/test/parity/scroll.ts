// Compare identical table documents and scroll distances on an idle desktop.
// tsx test/parity/scroll.ts <external dir> <baseline.exe> <mdre.exe> [rounds] [refresh Hz] [--tauri-baseline]
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Page } from 'playwright'
import { openBenchmarkFile, settle, showBenchmarkTabs, tableDocument } from './editor'
import { markWindowsProfile, startPortable } from './webview'

const measure = async(page: Page, small: string, large: string) => {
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
  return page.locator('.editor-component.mu-editor').evaluate(async node => {
    const frames: number[] = []
    const max = node.scrollHeight - node.clientHeight
    const steps = Math.min(600, Math.floor(max / 100))
    if (steps < 120) throw new Error('Table document is too short')
    const size = [innerWidth, innerHeight, node.clientWidth, node.clientHeight, devicePixelRatio]
    let moved = 0
    const origin = node.scrollTop
    let pos = origin
    let last = await new Promise<number>(resolve => requestAnimationFrame(resolve))
    for (let i = 1; i <= 1200; i++) {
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
    return { size, origin, steps, max, moved, frames, stop: pos, tables: document.querySelectorAll('.editor-component table').length }
  })
}

const summarize = (values: number[], refreshHz: number) => {
  const sorted = [...values].sort((a, b) => a - b)
  const n = sorted.length
  const count = (ms: number) => sorted.filter(frame => frame > ms + 1e-6).length
  const percentile = (q: number) => sorted[Math.ceil(n * q) - 1]
  const budget = 2000 / refreshHz
  return {
    n, p50: (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2,
    p95: percentile(0.95), p99: percentile(0.99), peak: sorted[n - 1],
    double: count(budget), rounded: count(Math.ceil(budget * 10) / 10),
    slow: count(33.34), over50: count(50), over100: count(100)
  }
}

type Edition = 'electron' | 'baseline' | 'tauri'
type Trial = { edition: Edition; round: number } & Awaited<ReturnType<typeof measure>>

const run = async() => {
  const [dir, before, tauri, runs, rate, mode] = process.argv.slice(2)
  assert(mode === undefined || mode === '--tauri-baseline')
  const baseline: Edition = mode ? 'baseline' : 'electron'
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
  const samples: Trial[] = []
  for (let round = 0; round < rounds; round++) {
    const order: Edition[] = round % 2 ? ['tauri', baseline] : [baseline, 'tauri']
    for (const edition of order) {
      const folder = join(root, edition + '-' + round)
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
        const result = await measure(host.page, small, large)
        assert.deepEqual([result.size[0], result.size[1], result.size[4]], [1200, 802, 1.5])
        assert.equal(result.moved, 1200)
        assert.equal(result.tables, 55)
        assert.equal(result.frames.length, 1200)
        assert(result.frames.every(ms => Number.isFinite(ms) && ms > 0))
        if (samples.length) {
          assert.deepEqual(result.size, samples[0].size)
          assert.equal(result.steps, samples[0].steps)
          assert.equal(result.origin, samples[0].origin)
          assert.equal(result.stop, samples[0].stop)
        }
        samples.push({ round, edition, ...result })
        writeFileSync(join(root, 'measurements.json'), JSON.stringify(samples))
        console.log('Measured', round, edition, result.size, result.steps, result.moved)
      } finally {
        await host.close()
      }
    }
  }
  const summary = (edition: Edition) => {
    const rows = samples.filter(trial => trial.edition === edition)
    assert.equal(rows.length, rounds)
    return {
      ...summarize(rows.flatMap(row => row.frames), refreshHz),
      rounds: rows.map(row => summarize(row.frames, refreshHz))
    }
  }
  const report = {
    refreshHz, steps: samples[0].steps, size: samples[0].size,
    [baseline]: summary(baseline), tauri: summary('tauri')
  }
  writeFileSync(join(root, 'summary.json'), JSON.stringify(report, null, 2))
  console.log('PASS', samples.length * 1200, 'scroll samples in matched windows')
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
