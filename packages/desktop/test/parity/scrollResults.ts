// Use the same viewport checks and interval thresholds for live measurements
// and for replaying a completed run without starting either application.
import { strict as assert } from 'node:assert'

export interface ScrollTrial {
  edition: 'electron' | 'baseline' | 'tauri'
  round: number
  size: number[]
  naturalHeight?: number
  origin: number
  steps: number
  max: number
  moved: number
  frames: number[]
  stop: number
  tables: number
}

export const scrollFrames = 1200

export const checkScroll = (result: ScrollTrial, first?: ScrollTrial) => {
  assert(result.size.length === 5 && result.size.every(n => Number.isFinite(n) && n > 0))
  assert.deepEqual([result.size[0], result.size[1], result.size[4]], [1200, 802, 1.5])
  if (result.naturalHeight !== undefined) {
    assert(Number.isSafeInteger(result.naturalHeight) && result.naturalHeight >= result.size[3] &&
      result.naturalHeight <= result.size[1], 'Invalid natural editor height')
  }
  assert([result.max, result.origin, result.stop].every(Number.isFinite))
  assert(result.steps >= 120 && result.steps === Math.min(600, Math.floor(result.max / 100)))
  assert.equal(result.moved, scrollFrames)
  assert.equal(result.tables, 55)
  assert.equal(result.frames.length, scrollFrames)
  assert(result.frames.every(ms => Number.isFinite(ms) && ms > 0))
  if (first) {
    assert.equal(result.naturalHeight === undefined, first.naturalHeight === undefined, 'Mixed scroll viewport modes')
    assert.deepEqual(result.size, first.size)
    assert.equal(result.steps, first.steps)
    assert.equal(result.origin, first.origin)
    assert.equal(result.stop, first.stop)
  }
}

export const countScrollFramesOver = (frames: number[], ms: number) =>
  frames.filter(frame => frame > ms + 1e-6).length

const summarize = (values: number[], refreshHz: number) => {
  const sorted = [...values].sort((a, b) => a - b)
  const n = sorted.length
  const count = (ms: number) => countScrollFramesOver(values, ms)
  const percentile = (q: number) => sorted[Math.ceil(n * q) - 1]
  const budget = 2000 / refreshHz
  return {
    n, p50: (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2,
    p95: percentile(0.95), p99: percentile(0.99), peak: sorted[n - 1],
    double: count(budget), rounded: count(Math.ceil(budget * 10) / 10),
    slow: count(33.34), over50: count(50), over100: count(100)
  }
}

export const scrollSummary = (
  samples: ScrollTrial[], baseline: 'electron' | 'baseline', rounds: number, refreshHz: number
) => {
  const measured = samples[0].size[3]
  const natural = (edition: ScrollTrial['edition']) => {
    const heights = new Set(samples.filter(row => row.edition === edition).map(row => row.naturalHeight))
    assert.equal(heights.size, 1, 'Natural editor height changed between rounds')
    return [...heights][0]
  }
  const left = natural(baseline)
  const right = natural('tauri')
  assert.equal(left === undefined, right === undefined, 'Mixed scroll viewport modes')
  if (left !== undefined && right !== undefined) {
    assert.equal(measured, Math.min(left, right), 'Use the smaller natural editor height')
  }
  const summary = (edition: ScrollTrial['edition']) => {
    const rows = samples.filter(trial => trial.edition === edition)
    assert.equal(rows.length, rounds)
    return {
      ...summarize(rows.flatMap(row => row.frames), refreshHz),
      rounds: rows.map(row => summarize(row.frames, refreshHz))
    }
  }
  return {
    refreshHz, steps: samples[0].steps, size: samples[0].size,
    ...left === undefined ? {} : { editorHeights: { [baseline]: left, tauri: right, measured } },
    [baseline]: summary(baseline), tauri: summary('tauri')
  }
}
