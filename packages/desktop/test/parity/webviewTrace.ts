// Optional WebView2 probes. Keep the selected event's timing only, never
// script contents, URLs, command lines or raw trace arguments.
import { strict as assert } from 'node:assert'
import { setTimeout as delay } from 'node:timers/promises'
import type { Page } from 'playwright'

const first = 'mdre-input-start'
const last = 'mdre-input-end'
const query = 'WinVSyncProvider::GetVSyncIntervalIfAvailable'

export interface TraceEvent {
  name: string
  thread: string
  threadName?: string
  at: number
  duration?: number
  cpuMs?: number
}

// Trace data can arrive out of order. Align monotonic browser time with
// page-relative milliseconds using marks on the same renderer thread.
export const traceClock = (events: readonly TraceEvent[], start: number, end: number) => {
  const markers = events.filter(e => e.name === first || e.name === last).sort((a, b) => a.at - b.at)
  assert.deepEqual(markers.map(e => e.name), [first, last])
  const [a, b] = markers
  assert.equal(a.thread, b.thread, 'Input trace crossed renderer threads')
  const driftMs = (b.at - end) - (a.at - start)
  assert(Math.abs(driftMs) < 1, 'Trace timestamps do not match the page clock')
  const offset = a.at - start + driftMs / 2
  return { driftMs, offset, renderer: a.thread }
}

export const observeTrace = async<T>(
  page: Page, category: string, task: string,
  align: (events: readonly TraceEvent[], start: number, end: number) => T
) => {
  const browser = page.context().browser()
  assert(browser)
  const session = await browser.newBrowserCDPSession()
  const events: TraceEvent[] = []
  const threads = new Map<string, string>()
  session.on('Tracing.dataCollected', ({ value }) => {
    for (const { name, pid, tid, ts, dur, tdur, ph, args } of value) {
      if (ph === 'M' && name === 'thread_name' && args && typeof args === 'object') {
        const label = Reflect.get(args, 'name')
        if (typeof label === 'string') threads.set(pid + '.' + tid, label)
      }
      if (name !== first && name !== last && name !== task) continue
      events.push({
        name, thread: pid + '.' + tid, at: Number(ts) / 1000,
        duration: ph === 'X' ? Number(dur) / 1000 : undefined,
        cpuMs: tdur === undefined ? undefined : Number(tdur) / 1000
      })
    }
  })
  const complete = new Promise<'lost' | 'complete'>(resolve => {
    session.once('Tracing.tracingComplete', event => resolve(event.dataLossOccurred ? 'lost' : 'complete'))
  })
  const mark = (name: string) => page.evaluate(label => performance.mark(label).startTime, name)
  await session.send('Tracing.start', {
    categories: '-*,blink.user_timing,' + category, transferMode: 'ReportEvents'
  })
  const start = await mark(first)
  return async() => {
    try {
      const end = await mark(last)
      await session.send('Tracing.end')
      const result = await Promise.race([complete, delay(10000, 'timeout', { ref: false })])
      assert.equal(result, 'complete', result === 'lost' ? 'Lost events in ' + task : 'Timeout draining ' + task)
      for (const event of events) event.threadName = threads.get(event.thread)
      return align(events, start, end)
    } finally {
      await session.detach()
    }
  }
}

export const alignVSync = (events: readonly TraceEvent[], start: number, end: number) => {
  const { driftMs, offset } = traceClock(events, start, end)
  const queries = []
  for (const { threadName, name, at, duration, cpuMs } of events) {
    if (name !== query || threadName !== 'GpuVSyncThread') continue
    assert(Number.isFinite(at) && duration !== undefined && Number.isFinite(duration) && duration >= 0,
      'Invalid VSync interval query')
    assert(cpuMs === undefined || (Number.isFinite(cpuMs) && cpuMs >= 0))
    // Missing thread CPU time is different from an observed zero.
    queries.push({ start: at - offset, end: at - offset + duration, cpuMs })
  }
  assert(queries.length, 'No Windows VSync interval queries on the GPU sync thread')
  return { driftMs, queries: queries.sort((a, b) => a.start - b.start) }
}

export const observeVSync = (page: Page) => observeTrace(page, 'gpu', query, alignVSync)

export type VSyncTrace = ReturnType<typeof alignVSync>
