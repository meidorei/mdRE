// Optional WebView2 trace for inputTimings. Keep only renderer compilation
// intervals and clock alignment, never script contents, URLs or trace arguments.
import { strict as assert } from 'node:assert'
import { setTimeout as delay } from 'node:timers/promises'
import type { Page } from 'playwright'

const first = 'mdre-input-start'
const last = 'mdre-input-end'
const compile = 'V8.CompileCode'
type Span = [start: number, end: number]
interface TraceEvent {
  name: string
  thread: string
  at: number
  duration?: number
}

// Resolve the page's renderer thread using two marks. A browser trace can
// include workers, other windows and events received out of timestamp order.
export const alignCompilation = (events: readonly TraceEvent[], start: number, end: number) => {
  const markers = events.filter(e => e.name === first || e.name === last).sort((a, b) => a.at - b.at)
  assert.deepEqual(markers.map(e => e.name), [first, last])
  const [a, b] = markers
  assert.equal(a.thread, b.thread, 'Input trace crossed renderer threads')
  const driftMs = (b.at - end) - (a.at - start)
  assert(Math.abs(driftMs) < 1, 'Trace timestamps do not match the page clock')
  const offset = a.at - start + driftMs / 2
  const spans: Span[] = []
  for (const { name, thread, at, duration } of events) {
    if (name !== compile || thread !== a.thread) continue
    assert(Number.isFinite(at) && duration !== undefined && Number.isFinite(duration) && duration >= 0,
      'Invalid CompileCode event')
    spans.push([at - offset, at - offset + duration])
  }
  assert(spans.length, 'No V8.CompileCode events on the page thread')
  return { driftMs, spans: spans.sort(([x], [y]) => x - y) }
}

// V8 also reports nested parse and bytecode phases. Count only CompileCode
// events and take their union clipped to the input handler, in page milliseconds.
export const handlerCompilation = (spans: readonly Span[], start: number, end: number) => {
  assert(Number.isFinite(start) && Number.isFinite(end) && start <= end)
  let covered = start
  let compileEvents = 0
  let handlerCompileMs = 0
  for (const [from, to] of spans) {
    if (from >= end) break
    if (Math.min(end, to) <= Math.max(start, from)) continue
    compileEvents++
    handlerCompileMs += Math.max(0, Math.min(end, to) - Math.max(covered, from))
    covered = Math.max(covered, to)
  }
  return { compileEvents, handlerCompileMs }
}

export const observeCompilation = async(page: Page) => {
  const browser = page.context().browser()
  assert(browser)
  const session = await browser.newBrowserCDPSession()
  const events: TraceEvent[] = []
  session.on('Tracing.dataCollected', ({ value }) => {
    for (const { name, pid, tid, ts, dur, ph } of value) {
      if (name !== first && name !== last && name !== compile) continue
      events.push({
        name, thread: pid + '.' + tid, at: Number(ts) / 1000,
        duration: ph === 'X' ? Number(dur) / 1000 : undefined
      })
    }
  })
  const complete = new Promise<boolean>(resolve => {
    session.once('Tracing.tracingComplete', event => resolve(!event.dataLossOccurred))
  })
  await session.send('Tracing.start', {
    categories: '-*,blink.user_timing,disabled-by-default-v8.compile',
    transferMode: 'ReportEvents'
  })
  const mark = (name: string) => page.evaluate(label => performance.mark(label).startTime, name)
  const start = await mark(first)
  return async() => {
    try {
      const end = await mark(last)
      await session.send('Tracing.end')
      assert(await Promise.race([complete, delay(10000, false, { ref: false })]), 'Incomplete compilation trace')
      return alignCompilation(events, start, end)
    } finally {
      await session.detach()
    }
  }
}
