import { strict as assert } from 'node:assert'
import type { Page } from 'playwright'
import { observeTrace, traceClock, type TraceEvent } from './webviewTrace'

const compile = 'V8.CompileCode'
type Span = [start: number, end: number]

export const alignCompilation = (events: readonly TraceEvent[], start: number, end: number) => {
  const { driftMs, offset, renderer } = traceClock(events, start, end)
  const spans: Span[] = []
  for (const { name, thread, at, duration } of events) {
    if (name !== compile || thread !== renderer) continue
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

export const observeCompilation = (page: Page) =>
  observeTrace(page, 'disabled-by-default-v8.compile', compile, alignCompilation)
