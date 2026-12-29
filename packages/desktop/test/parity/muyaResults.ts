// tsx test/parity/muyaResults.ts <measurements.json>
// Pair the same round, fixture and action before sorting. Retain every sample.
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'

type Row = Record<string, unknown>
type Probe = Record<string, number>
type Pair = [number, number]
const tolerance = 0.0001 // milliseconds
const cases = {
  standard: ['1000-正文', '10000-正文', '1000-续行', '10000-续行'],
  lists: ['10000-空项', '10000-子项分段', '10000-制表符', '10000-相邻列表'],
  indent: ['10000-子项制表符', '10000-空项续行', '10000-空行子项', '10000-段落中断'],
  quotes: ['10000-引用标题', '10000-引用换标记', '10000-引用有序列表', '10000-引用子项']
}
interface Report {
  hashes: { before: string; after: string }
  rounds: number
  samples: Row[]
  group?: keyof typeof cases
  option?: '--events' | '--open'
  trace?: boolean
}

const summarize = (values: number[]) => {
  const sorted = values.sort((a, b) => a - b)
  const n = sorted.length
  return {
    median: (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2,
    p95: sorted[Math.ceil(0.95 * n) - 1],
    max: sorted[n - 1]
  }
}
const compare = (pairs: Pair[]) => ({
  count: pairs.length,
  faster: pairs.filter(([before, after]) => after < before).length,
  before: summarize(pairs.map(pair => pair[0])),
  after: summarize(pairs.map(pair => pair[1]))
})

const sha256 = (value: unknown) => {
  assert(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value), 'Invalid SHA-256')
  return value
}
const duration = (value: unknown, name: string) => {
  assert(typeof value === 'number' && Number.isFinite(value) && value >= 0, 'Invalid or missing ' + name)
  return value
}

const [file, ...extra] = process.argv.slice(2)
assert(file && !extra.length, 'Supply one Muya measurements.json file')
const { hashes, rounds, samples, group, option, trace }: Report = JSON.parse(readFileSync(file, 'utf8'))
assert.deepEqual(Object.keys(hashes).sort(), ['after', 'before'])
assert.notEqual(sha256(hashes.before), sha256(hashes.after), 'The builds must differ')
assert(Number.isSafeInteger(rounds) && rounds > 0 && Array.isArray(samples) && samples.length)
const { initial, display } = samples[0]
assert(Array.isArray(initial) && initial.length === 3 && initial.every(n => Number.isFinite(n) && n > 0))
assert.deepEqual(display, [1200, 800, initial[2] * Math.fround(1 / initial[2])])

// Views and sections have the same schema. Retain the fixture label in
// the original run directory or a named archive, otherwise leave it open.
const keyboard = 'index' in samples[0]
const arrows = keyboard && 'left0' in samples[0]
const views = !keyboard && group === undefined
const variant = /^muya-(views|sections)-/.exec(basename(dirname(file)))?.[1] ??
  /^(views|sections)\.json$/.exec(basename(file))?.[1]
const scenario = group ?? (views ? variant ?? 'views/sections' : arrows ? 'arrows' : 'keys')
if (group !== undefined) {
  assert(typeof group === 'string' && Object.hasOwn(cases, group) && !keyboard)
  assert(option === undefined || option === '--open' || option === '--events')
  assert.equal(trace, option === '--events')
} else assert(option === undefined && trace === undefined)
const labels = group ? cases[group] : views ? ['1000', '10000'] : ['1000-0', '1000-500', '10000-0', '10000-5000']
const fields = keyboard
  ? ['englishMs', 'deleteEnglishMs', 'chineseMs', 'deleteChineseMs', 'leftMs', 'rightMs', 'splitMs', 'mergeMs']
  : views ? ['openMs', 'toSourceMs', 'insertMs', 'restoreMs', 'undoMs', 'redoMs', 'saveMs'] : ['openMs', 'saveMs']
const arrowPairs = 12
assert.equal(samples.length, rounds * 2 * labels.length, 'Incomplete or extra rounds')
const saved: Record<string, string> = {}
const measurements: Record<string, Record<string, Pair[]>> = {}

for (let round = 0; round < rounds; round++) {
  // Lists rotate every two rounds. Both executables see the same order.
  const shift = group && group !== 'standard' ? Math.floor(round / 2) : 0
  for (let i = 0; i < labels.length; i++) {
    const label = labels[(i + shift) % labels.length]
    const size = Number(label.split('-')[0])
    const read = (edition: 'before' | 'after'): Row => {
      const slot = edition === (round % 2 ? 'after' : 'before') ? 0 : 1
      const row = samples[(2 * round + slot) * labels.length + i]
      assert.deepEqual([row.round, row.edition, row.size], [round, edition, size], 'Unexpected sample order')
      assert.deepEqual(row.initial, initial, 'Native display changed')
      assert.deepEqual(row.display, display, 'Emulated display changed')
      if (keyboard) {
        assert.equal(row.index, Number(label.split('-')[1]))
        assert.equal(Object.keys(row).length, 6 + (arrows ? 2 * arrowPairs : fields.length))
      } else {
        const digest = sha256(row.sha256)
        saved[label] ??= digest
        assert.equal(digest, saved[label], 'Saved bytes differ for ' + label)
      }
      if (group) {
        assert.equal(row.name, label)
        assert.equal(row.wrapped, label.endsWith('-续行'))
        assert.equal('opening' in row, option === '--open')
        assert.equal('phases' in row, option === '--events')
      }
      return row
    }
    const before = read('before')
    const after = read('after')
    const buckets = keyboard ? [String(size), label] : [label]
    const add = (name: string, b: unknown, a: unknown) => {
      const pair: Pair = [duration(b, name), duration(a, name)]
      for (const bucket of buckets) {
        const metrics = measurements[bucket] ??= {}
        const values = metrics[name] ??= []
        values.push(pair)
      }
    }

    if (arrows) {
      for (let n = 0; n < arrowPairs; n++) {
        for (const direction of ['left', 'right']) {
          const key = direction + n
          add(direction + 'Ms', before[key], after[key])
          add('arrowsMs', before[key], after[key])
        }
      }
      continue
    }
    for (const key of fields) add(key, before[key], after[key])
    if (!group) continue

    if (option === '--open') {
      const [b, a] = [before.opening, after.opening] as Probe[]
      for (const key of ['parseMs', 'mountMs', 'disposeMs', 'createMs', 'attachMs']) {
        add(key, b[key], a[key])
      }
      for (const p of [b, a]) {
        assert(p.disposeMs + p.createMs + p.attachMs <= p.mountMs + tolerance, 'Opening phases exceed mount time')
      }
      assert(b.parseMs + b.mountMs <= Number(before.openMs) + tolerance &&
        a.parseMs + a.mountMs <= Number(after.openMs) + tolerance, 'Opening phases exceed total time')
    }
    const count = size === 1000 ? 27 : 12
    const emoji = size === 1000 ? 12 : 11
    for (const row of [before, after]) {
      assert(Array.isArray(row.events) && row.events.length === count, 'Unexpected input count')
      if (option === '--events') assert(Array.isArray(row.phases) && row.phases.length === count)
    }
    for (let j = 0; j < count; j++) {
      const kind = !j ? 'first' : j === emoji ? 'emoji' : j === emoji + 1 ? 'afterEmoji' : 'ordinary'
      const b = (before.events as Row[])[j]
      const a = (after.events as Row[])[j]
      assert(b.kind === kind && a.kind === kind, 'Unexpected input order')
      for (const key of ['insertMs', 'totalMs']) add(key, b[key], a[key])
      assert(Number(b.totalMs) >= Number(b.insertMs) && Number(a.totalMs) >= Number(a.insertMs))
      if (option !== '--events') continue
      const bp = (before.phases as Probe[])[j]
      const ap = (after.phases as Probe[])[j]
      if (j) add('gapMs', bp.gapMs, ap.gapMs)
      else assert(!('gapMs' in bp) && !('gapMs' in ap))
      for (const key of ['beforeMs', 'beforeHandlerMs', 'editMs', 'handlerMs', 'fontsMs', 'firstFrameMs', 'nextFrameMs', 'pageMs']) {
        add(key, bp[key], ap[key])
      }
      for (const p of [bp, ap]) {
        assert(Math.abs(p.beforeHandlerMs + p.editMs - p.beforeMs) <= tolerance, 'Inconsistent beforeinput timing')
        const total = p.beforeMs + p.handlerMs + p.fontsMs + p.firstFrameMs + p.nextFrameMs
        assert(Math.abs(total - p.pageMs) <= tolerance, 'Inconsistent input and frame timing')
      }
    }
  }
}

const metrics = Object.fromEntries(Object.entries(measurements).map(([label, values]) =>
  [label, Object.fromEntries(Object.entries(values).map(([key, pairs]) => [key, compare(pairs)]))]))
console.log(JSON.stringify({ scenario, option, hashes, rounds, initial, display, saved, metrics }, null, 2))
