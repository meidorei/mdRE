// Read the two measurement files produced by bench.ts and search.ts.
// Refuse partial runs instead of accidentally comparing unlike samples.
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Measurement } from './bench'
import type { Row } from './search'

type Statistic = 'median' | 'p95' | 'mean'
const summarize = (samples: number[]) => {
  assert(samples.length && samples.every(value => Number.isFinite(value) && value >= 0))
  const sorted = [...samples].sort((a, b) => a - b)
  const n = sorted.length
  return {
    count: n,
    median: (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2,
    p95: sorted[Math.ceil(n * 0.95) - 1],
    mean: sorted.reduce((sum, value) => sum + value, 0) / n,
    min: sorted[0],
    max: sorted[n - 1]
  }
}

function compare<T extends { edition: string }>(
  rows: T[], values: (row: T) => number[], statistic: Statistic, aggregate = summarize
) {
  const sample = (edition: string) => aggregate(rows.filter(row => row.edition === edition).flatMap(values))
  const reference = sample(baseline)
  const tauri = sample('tauri')
  assert.equal(reference.count, tauri.count)
  const delta = tauri[statistic] - reference[statistic]
  const percent = reference[statistic] === 0 ? null : 100 * delta / reference[statistic]
  return { statistic, [baseline]: reference, tauri, delta, percent }
}

function checkPairs<T extends { edition: string; round: number }>(rows: T[], labels: string[], key: (r: T) => string) {
  const rounds = rows.length / (2 * labels.length)
  assert(Number.isInteger(rounds) && rounds > 0, 'Missing benchmark samples')
  let index = 0
  for (let round = 0; round < rounds; round++) {
    const order = round % 2 ? ['tauri', baseline] : [baseline, 'tauri']
    for (const edition of order) {
      for (const label of labels) {
        const row = rows[index++]
        assert.deepEqual([row.round, row.edition, key(row)], [round, edition, label])
      }
    }
  }
  return rounds
}

const [benchFile, searchFile] = process.argv.slice(2)
assert(benchFile && searchFile, 'Supply measurements.json from bench and UI search')
const bench: Measurement[] = JSON.parse(readFileSync(benchFile, 'utf8'))
const searches: Row[] = JSON.parse(readFileSync(searchFile, 'utf8'))
const baseline = bench[0]?.edition === 'baseline' ? 'baseline' : 'electron'
const rounds = checkPairs(bench, ['fresh', 'repeat'], row => row.launch)
const modes = ['quick', 'sidebar']
const queries = ['some', 'none', 'limited', 'replaced']
const searchRounds = checkPairs(searches, modes.flatMap(mode => queries.map(q => mode + '-' + q)), row => row.mode + '-' + row.query)
// Legacy Electron measurements have no companion file. Same-host runs
// must name the same two releases in both sets of measurements.
const readPrograms = (file: string) => {
  const hashes = JSON.parse(readFileSync(join(dirname(file), 'programs.json'), 'utf8'))
  assert.deepEqual(Object.keys(hashes).sort(), ['baseline', 'tauri'])
  for (const key of ['baseline', 'tauri']) assert.match(hashes[key], /^[a-f0-9]{64}$/)
  return hashes
}
const programs = baseline === 'baseline' ? readPrograms(benchFile) : undefined
if (programs) assert.deepEqual(readPrograms(searchFile), programs, 'Bench and search builds differ')
const metrics: Record<string, ReturnType<typeof compare>> = {}
const desktop = (name: string, values: (row: Measurement) => number[], statistic: Statistic = 'median') => {
  metrics[name] = compare(bench, values, statistic)
}

const refreshHz = bench[0].values.refreshHz
assert(Number.isFinite(refreshHz) && refreshHz > 0)
for (const row of bench) assert.equal(row.values.refreshHz, refreshHz)
for (const state of ['all', 'fresh', 'repeat']) {
  desktop('startup-' + state, row => state === 'all' || row.launch === state ? [row.values.startupMs] : [])
}
for (const key of ['processes', 'workingSet', 'privateWorkingSet', 'privateBytes', 'multiWorkingSet',
  'multiPrivateWorkingSet', 'longPrivateWorkingSet', 'openPlainMs', 'openTablesMs', 'open10kMs',
  'saveMs', 'save10kMs']) {
  const repeatOnly = !['processes', 'workingSet', 'privateWorkingSet', 'privateBytes'].includes(key)
  const divisor = /WorkingSet|workingSet|Bytes/.test(key) ? 1024 ** 2 : 1
  desktop(key, row => repeatOnly && row.launch === 'fresh' ? [] : [row.values[key] / divisor])
}

const repetitions = {
  switchPlain: 10, switchTables: 10, filesFirst: 5, filesAll: 5, textFirst: 5, textAll: 5,
  input: 27, inputDispatch: 27, input10k: 12, input10kDispatch: 12, frames: 120
}
for (const [key, count] of Object.entries(repetitions)) {
  desktop(key, row => {
    if (row.launch === 'fresh') return []
    assert.equal(row.events[key].length, count, 'Unexpected event count for ' + key)
    return row.events[key]
  }, /^(input|frames)/.test(key) ? 'p95' : 'median')
}

// Each round has the same number of frames. Add integer counts before
// division so two equal totals cannot differ by a floating-point rounding bit.
const frameRates = (counts: number[]) => ({
  ...summarize(counts.map(count => count * 100 / repetitions.frames)),
  mean: counts.reduce((sum, count) => sum + count, 0) * 100 / (counts.length * repetitions.frames)
})
const doubleFrame = 2000 / refreshHz
for (const [key, threshold] of Object.entries({
  longFramesPercent: doubleFrame,
  overTwoRoundedFramesPercent: Math.ceil(doubleFrame * 10) / 10 + 1e-6,
  over33msPercent: 33.34
})) {
  metrics[key] = compare(bench, row => {
    if (row.launch === 'fresh') return []
    const count = row.events.frames.filter(ms => ms > threshold).length
    assert.equal(row.values[key], count * 100 / repetitions.frames, 'Inconsistent frame rate for ' + key)
    return [count]
  }, 'mean', frameRates)
}

for (const row of searches) {
  const cap = row.mode === 'quick' ? 30 : 100
  assert.equal(row.count, row.query === 'limited' ? cap : row.query === 'none' ? 0 : 8)
}
for (const mode of modes) {
  for (const query of [...queries, 'all']) {
    metrics[mode + '-' + query] = compare(searches, row =>
      row.mode === mode && (query === 'all' || row.query === query) ? [row.elapsed] : [], 'median')
  }
}
console.log(JSON.stringify({ rounds, searchRounds, refreshHz, programs, metrics }, null, 2))
