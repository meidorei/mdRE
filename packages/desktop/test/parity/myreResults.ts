// tsx test/parity/myreResults.ts <measurements.json>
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
  quotes: ['10000-引用标题', '10000-引用换标记', '10000-引用有序列表', '10000-引用子项'],
  loose: ['10000-项内分段', '10000-任务分段', '10000-嵌套项内分段', '10000-引用项内分段'],
  'item-quotes': ['10000-项首引用', '10000-段后引用', '10000-任务项引用', '10000-引用内列表引文'],
  'item-fences': ['10000-项首围栏', '10000-段后围栏', '10000-任务项代码', '10000-引用内子项代码'],
  'item-headings': ['10000-项首标题', '10000-段后标题', '10000-任务项标题', '10000-引用内子项标题'],
  'after-quote': ['10000-项首引用后正文', '10000-两次引用后正文', '10000-任务引用后正文', '10000-嵌套引用后正文'],
  outline: ['1000-10个标题', '10000-100个标题', '1000-100个标题', '10000-1000个标题'],
  rename: ['1000-改名-10个标题', '10000-改名-100个标题', '1000-改名-100个标题', '10000-改名-1000个标题'],
  middle: ['1000-文中-10个标题', '10000-文中-100个标题', '1000-文中-100个标题', '10000-文中-1000个标题']
}
interface Report {
  hashes: { before: string; after: string }
  rounds: number
  samples: Row[]
  group?: keyof typeof cases
  option?: '--events' | '--open' | '--save'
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

const savePhases = ['toCheckpointMs', 'checkpointMs', 'toSaveMs', 'receiptMs', 'domMs', 'detectMs'] as const
const saveGaps = ['frameGapMs', 'timerGapMs', 'pollGapMs'] as const
const saveFields = [...savePhases, ...saveGaps, 'pageMs'] as const
type SaveProbe = Record<typeof saveFields[number], number> & {
  focused: boolean
  visible: boolean
  activeContent?: boolean
}

const checkSaving = (row: Row) => {
  const p = row.saving as SaveProbe
  assert(p && typeof p === 'object' && !Array.isArray(p), 'Missing save phases')
  if ('controlAt' in p) duration(p.controlAt, 'controlAt')
  const time = duration(p.pageMs, 'pageMs')
  const total = savePhases.reduce((sum, key) => sum + duration(p[key], key), 0)
  assert(Math.abs(total - time) <= tolerance, 'Inconsistent save timeline')
  // The renderer uses a different clock with 0.1 ms resolution.
  assert(time <= Number(row.saveMs) + 0.2, 'Save timeline exceeds the driver measurement')
  for (const key of saveGaps) assert(duration(p[key], key) <= time + tolerance, 'Gap exceeds the save timeline')
  assert(typeof p.focused === 'boolean' && typeof p.visible === 'boolean', 'Missing page state')
  return p
}

const [file, ...extra] = process.argv.slice(2)
assert(file && !extra.length, 'Supply one MyRE measurements.json file')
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
const variant = /^(?:myre|muya)-(views|sections)-/.exec(basename(dirname(file)))?.[1] ??
  /^(views|sections)\.json$/.exec(basename(file))?.[1]
const scenario = group ?? (views ? variant ?? 'views/sections' : arrows ? 'arrows' : 'keys')
if (group !== undefined) {
  assert(typeof group === 'string' && Object.hasOwn(cases, group) && !keyboard)
  assert(option === undefined || option === '--open' || option === '--events' || option === '--save')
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
const saveActivity = option === '--save'
  ? { before: { visible: 0, focused: 0 }, after: { visible: 0, focused: 0 } }
  : undefined
// Older probes did not record whether the shortcut had to send the active
// document. Never count an unobserved checkpoint as a metadata-only one.
const contentCheckpoints: Record<string, { before: number; after: number }> | undefined =
  saveActivity && (samples[0].saving as SaveProbe)?.activeContent !== undefined ? {} : undefined
// Older --events files have phase timings only. Keep them readable, but
// reject a partial set of focus, visibility or long-task observations.
const activityCounts = () => ({ events: 0, visible: 0, focused: 0, withLongTask: 0, over100ms: 0, frameOver100ms: 0 })
const activity = option === '--events' && (samples[0].phases as Probe[])?.[0]?.visible !== undefined
  ? { before: activityCounts(), after: activityCounts() }
  : undefined

const recordActivity = (probe: Probe, edition: 'before' | 'after') => {
  if (!activity) {
    assert(!('visible' in probe || 'focused' in probe || 'longTaskMs' in probe), 'Incomplete window observations')
    return
  }
  const { visible, focused, longTaskMs, pageMs, firstFrameMs, nextFrameMs } = probe
  assert([0, 1].includes(visible) && [0, 1].includes(focused), 'Missing window observations')
  assert(duration(longTaskMs, 'longTaskMs') <= pageMs + tolerance, 'Long task overlap exceeds input duration')
  const totals = activity[edition]
  totals.events++
  totals.visible += visible
  totals.focused += focused
  if (longTaskMs > 0) totals.withLongTask++
  if (pageMs > 100) totals.over100ms++
  if (firstFrameMs > 100 || nextFrameMs > 100) totals.frameOver100ms++
}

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
        assert.equal(row.paragraphIndex, group === 'middle' ? size / 2 - 6 : undefined, 'Unexpected edit position')
        assert.equal(row.wrapped, label.endsWith('-续行'))
        assert.equal('opening' in row, option === '--open')
        assert.equal('phases' in row, option === '--events')
        assert.equal('saving' in row, option === '--save')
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

    if (saveActivity) {
      const b = checkSaving(before)
      const a = checkSaving(after)
      if (contentCheckpoints) {
        assert(typeof b.activeContent === 'boolean' && typeof a.activeContent === 'boolean',
          'Missing checkpoint content flag')
        const counts = contentCheckpoints[label] ??= { before: 0, after: 0 }
        counts.before += Number(b.activeContent)
        counts.after += Number(a.activeContent)
      } else {
        assert(!('activeContent' in b || 'activeContent' in a), 'Partial checkpoint observations')
      }
      for (const key of saveFields) add(key, b[key], a[key])
      for (const key of ['visible', 'focused'] as const) {
        saveActivity.before[key] += Number(b[key])
        saveActivity.after[key] += Number(a[key])
      }
    }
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
      recordActivity(bp, 'before')
      recordActivity(ap, 'after')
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
console.log(JSON.stringify({
  scenario, option, hashes, rounds, initial, display, saved, activity, saveActivity, contentCheckpoints, metrics
}, null, 2))
