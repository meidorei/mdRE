// Supply bench and search measurements, optionally followed by scroll measurements
// for Electron migration goals, or startup.json from bench.ts --startup-only.
// Refuse partial runs instead of accidentally comparing unlike samples.
import { strict as assert } from 'node:assert'
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { Measurement } from './bench'
import { checkDirectoryUnits } from './benchPaths'
import { checkScroll, countScrollFramesOver, scrollFrames, scrollSummary, type ScrollTrial } from './scrollResults'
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

function checkPairs<T extends { edition: string; round: number }, K>(rows: T[], labels: K[], key: (r: T) => K) {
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

const [benchFile, searchFile, scrollFile, ...extra] = process.argv.slice(2)
assert(benchFile && !extra.length, 'Supply startup.json or bench, UI search and optional scroll measurements')
const startupOnly = basename(benchFile) === 'startup.json'
assert(startupOnly ? !searchFile && !scrollFile : searchFile, 'Do not mix startup probes with desktop measurements')
const bench: Measurement[] = JSON.parse(readFileSync(benchFile, 'utf8'))
const baseline = bench[0]?.edition === 'baseline' ? 'baseline' : 'electron'
const rounds = checkPairs(bench, ['fresh', 'repeat'], row => row.launch)
const fixtureDirectoryUnits = checkDirectoryUnits(bench.map(row => row.values.fixtureDirectoryUnits))

// Older Electron pairs have no companion files. A migration score always
// requires matching program hashes for all three workloads.
const readPrograms = (file: string) => {
  const path = join(dirname(file), 'programs.json')
  if (!existsSync(path)) {
    assert(!startupOnly && !scrollFile && baseline === 'electron', 'Missing program hashes for ' + file)
    return
  }
  const hashes = JSON.parse(readFileSync(path, 'utf8'))
  assert.deepEqual(Object.keys(hashes).sort(), [baseline, 'tauri'])
  for (const key of [baseline, 'tauri']) assert.match(hashes[key], /^[a-f0-9]{64}$/)
  return hashes
}
const programs = readPrograms(benchFile)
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

if (startupOnly) {
  for (const { edition, values: v, events } of bench) {
    assert.deepEqual(events, {})
    assert(v.clockInterval >= 0 && Number.isFinite(v.clockInterval))
    assert([0, 1].includes(v.visible) && [0, 1].includes(v.focused))
    assert(v.responseStart >= 0 && v.responseStart <= v.responseEnd && v.responseEnd <= v.domReady)
    assert(v.domReady <= v.navigationToEditable && v.navigationToEditable <= v.startupMs)
    if (edition !== 'electron')
      assert(v.bootStart > 0 && v.bootEnd >= v.bootStart && v.bootEnd <= v.navigationToEditable)
  }
  for (const state of ['fresh', 'repeat']) {
    const phase = (name: string, read: (v: Measurement['values']) => number) => {
      desktop(name + '-' + state, row => row.launch === state ? [read(row.values)] : [])
    }
    phase('launchToNavigation', v => v.startupMs - v.navigationToEditable)
    phase('responseStart', v => v.responseStart)
    phase('domReady', v => v.domReady)
    phase('domToEditable', v => v.navigationToEditable - v.domReady)
    phase('navigationToEditable', v => v.navigationToEditable)
    if (baseline === 'baseline') phase('desktopBoot', v => v.bootEnd - v.bootStart)
  }
  const focused = bench.filter(row => row.values.focused).length
  const visible = bench.filter(row => row.values.visible).length
  const clockInterval = summarize(bench.map(row => row.values.clockInterval))
  console.log(JSON.stringify({ rounds, refreshHz, programs, fixtureDirectoryUnits, focused, visible, clockInterval, metrics }, null, 2))
} else {
  const searches: Row[] = JSON.parse(readFileSync(searchFile, 'utf8'))
  const modes = ['quick', 'sidebar']
  const queries = ['some', 'none', 'limited', 'replaced']
  const searchRounds = checkPairs(searches, modes.flatMap(mode => queries.map(q => mode + '-' + q)), row => row.mode + '-' + row.query)
  assert.deepEqual(readPrograms(searchFile), programs, 'Bench and search builds differ')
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
  const frameRates = (perRound: number) => (counts: number[]) => ({
    ...summarize(counts.map(count => count * 100 / perRound)),
    mean: counts.reduce((sum, count) => sum + count, 0) * 100 / (counts.length * perRound)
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
    }, 'mean', frameRates(repetitions.frames))
  }

  const quickWaits: Record<string, number> = {}
  const recordedWaits = searches.some(row => row.quickWaitMs !== undefined)
  for (const row of searches) {
    const cap = row.mode === 'quick' ? 30 : 100
    assert.equal(row.count, row.query === 'limited' ? cap : row.query === 'none' ? 0 : 8)
    if (row.mode === 'quick') {
      const wait = recordedWaits ? row.quickWaitMs : 300
      assert(wait === 300 || (wait === 100 && row.edition !== 'electron'), 'Missing or invalid quick search wait')
      quickWaits[row.edition] ??= wait
      assert.equal(quickWaits[row.edition], wait, 'Inconsistent quick search wait')
      assert(row.elapsed >= wait - 5, 'Quick results preceded the workspace search')
    } else {
      assert.equal(row.quickWaitMs, undefined)
    }
  }
  for (const mode of modes) {
    for (const query of [...queries, 'all']) {
      metrics[mode + '-' + query] = compare(searches, row =>
        row.mode === mode && (query === 'all' || row.query === query) ? [row.elapsed] : [], 'median')
    }
  }
  const migrationGoals = (file: string) => {
    assert.equal(baseline, 'electron', 'Migration goals require the original Electron benchmark')
    assert.notEqual(programs.electron, programs.tauri, 'The two builds must differ')
    assert.deepEqual(readPrograms(file), programs, 'Bench and scroll builds differ')
    assert.equal(searchRounds, rounds, 'Bench and search rounds differ')
    const scroll: ScrollTrial[] = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(checkPairs(scroll, [scrollFrames], row => row.moved), rounds, 'Bench and scroll rounds differ')
    for (const row of scroll) checkScroll(row, scroll[0])
    // Only the companion summary records the refresh rate. Replay all intervals
    // at the editor benchmark's rate and score the raw measurements.
    const saved = JSON.parse(readFileSync(join(dirname(file), 'summary.json'), 'utf8'))
    assert.equal(saved.refreshHz, refreshHz, 'Bench and scroll refresh rates differ')
    assert.deepEqual(saved, scrollSummary(scroll, 'electron', rounds, refreshHz), 'Inconsistent scroll summary')
    metrics.scrollLongFramesPercent = compare(scroll, row =>
      [countScrollFramesOver(row.frames, doubleFrame)], 'mean', frameRates(scrollFrames))

    // docs/TESTING.md. Only the two frame proportions use a no-increase goal.
    const minimumReductionPercent = {
      'startup-fresh': 15, 'startup-repeat': 15, 'startup-all': 15, privateWorkingSet: 20,
      openPlainMs: 15, open10kMs: 15, openTablesMs: 15, switchPlain: 15, switchTables: 15,
      input10k: 20, filesFirst: 15, textFirst: 15, 'quick-all': 15, 'sidebar-all': 15,
      longFramesPercent: 0, scrollLongFramesPercent: 0
    }
    const goals = Object.entries(minimumReductionPercent).map(([key, minimum]) => {
      const { delta, percent } = metrics[key]
      // A shorter debounce changes the visible time even if every search
      // takes just as long. Keep the measured time but withhold that goal.
      if (key === 'quick-all' && quickWaits[baseline] !== quickWaits.tauri) {
        return { key, minimumReductionPercent: minimum, met: false, reason: 'different-quick-waits' }
      }
      return { key, minimumReductionPercent: minimum, met: minimum === 0 ? delta <= 0 : percent !== null && percent <= -minimum }
    })
    const missed = goals.filter(goal => !goal.met).map(goal => goal.key)
    return {
      met: goals.length - missed.length, total: goals.length, missed, goals,
      ...saved.editorHeights ? { editorHeights: saved.editorHeights } : {}
    }
  }
  const acceptance = scrollFile ? migrationGoals(scrollFile) : undefined
  console.log(JSON.stringify({ rounds, searchRounds, refreshHz, programs, fixtureDirectoryUnits, quickWaits, metrics, acceptance }, null, 2))
}
