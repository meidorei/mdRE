// Only muyaBench --save installs the probe. The outer clock includes Playwright
// key dispatch, waiting for a clean tab, and the response to the driver.
import { strict as assert } from 'node:assert'
import type { Page } from 'playwright'
import type { WindowCheckpointRequest } from '../../src/shared/types/applicationState'

const observeSaving = (page: Page) => page.evaluateHandle(() => {
  const tab = document.querySelector('.tabs-container li.active.unsaved')
  if (!tab) throw new Error('Expected a dirty active tab')
  const ipc = window.electron.ipcRenderer
  const invoke = ipc.invoke
  type Checkpoint = { start: number; end?: number; content?: string }
  const checkpoints: Checkpoint[] = []
  const requests: number[] = []
  const receipts: number[] = []
  const frames: number[] = []
  const timers: number[] = []
  const polls: number[] = []
  let markdown: string | undefined
  let control: number | undefined
  let clean: number | undefined
  let focused = document.hasFocus()
  let visible = !document.hidden
  const controller = new AbortController()
  const { signal } = controller
  window.addEventListener('blur', () => { focused = false }, { signal })
  document.addEventListener('visibilitychange', () => { visible &&= !document.hidden }, { signal })
  // The host stops propagation of KeyS. Control is the first trusted event
  // delivered by the same shortcut, before the renderer queues its flush.
  window.addEventListener('keydown', event => {
    if (event.key === 'Control' && event.isTrusted) control ??= performance.now()
  }, { capture: true, signal })
  const [frame] = [() => {
    if (control !== undefined) frames.push(performance.now())
    if (!signal.aborted) requestAnimationFrame(frame)
  }]
  requestAnimationFrame(frame)
  const timer = setInterval(() => {
    if (control !== undefined) timers.push(performance.now())
  }, 16)
  ipc.invoke = new Proxy(invoke, {
    apply(target, receiver, args) {
      if (control !== undefined && args[0] === 'mt::state::checkpoint') {
        const item: Checkpoint = { start: performance.now() }
        const request = args[1] as WindowCheckpointRequest
        item.content = request.dirtyContents.find(d => d.documentId === request.activeDocumentId)?.markdown
        checkpoints.push(item)
        const result: Promise<unknown> = Reflect.apply(target, receiver, args)
        // Preserve the original promise and the application's error handling.
        void result.then(() => { item.end = performance.now() }, () => {})
        return result
      }
      if (args[0] === 'mt::state::save-document') requests.push(performance.now())
      return Reflect.apply(target, receiver, args)
    }
  })
  const off = ipc.on('mt::state::document-saved', (_, saved) => {
    receipts.push(performance.now())
    markdown = saved.savedMarkdown
  })
  const observer = new MutationObserver(() => {
    if (!tab.classList.contains('unsaved')) clean ??= performance.now()
  })
  observer.observe(tab, { attributes: true, attributeFilter: ['class'] })
  return {
    poll() {
      polls.push(performance.now())
      return document.querySelector('.tabs-container li.active:not(.unsaved)') === tab
    },
    finish(expected: string) {
      const checkpoint = checkpoints.filter(item => item.start <= requests[0]).at(-1)
      // A previous automatic checkpoint may already have sent the last edit.
      // Compare contents in the page and retain only the presence flag.
      if (checkpoint?.content !== undefined && checkpoint.content !== expected) {
        throw new Error('The checkpoint does not contain the expected active document')
      }
      return {
        control, requests, receipts, clean, polls, frames, timers, focused, visible,
        checkpoint: checkpoint && {
          start: checkpoint.start, end: checkpoint.end, activeContent: checkpoint.content !== undefined
        },
        matches: markdown === expected
      }
    },
    dispose() {
      ipc.invoke = invoke
      off()
      controller.abort()
      clearInterval(timer)
      observer.disconnect()
    }
  }
})

export const measureSave = async(page: Page, expected: string, trace: boolean) => {
  const probe = trace ? await observeSaving(page) : undefined
  try {
    const start = performance.now()
    await page.keyboard.press('Control+s')
    if (probe) await page.waitForFunction(p => p.poll(), probe)
    else await page.waitForFunction(() => !!document.querySelector('.tabs-container li.active:not(.unsaved)'))
    const saveMs = performance.now() - start
    if (!probe) return { saveMs }
    const record = await probe.evaluate((p, text) => p.finish(text), expected)
    const { control, checkpoint, requests, receipts, clean, polls, frames, timers, focused, visible, matches } = record
    assert(matches && requests.length === 1 && receipts.length === 1, 'Expected one matching save receipt')
    const detected = polls.at(-1)
    assert(control !== undefined && checkpoint?.end !== undefined && clean !== undefined && detected !== undefined,
      'Incomplete save timeline')
    const gap = (ticks: number[]) => {
      const points = [control, ...ticks.filter(t => t < detected), detected]
      return Math.max(...points.slice(1).map((t, i) => t - points[i]))
    }
    const saving = {
      controlAt: control,
      activeContent: checkpoint.activeContent,
      toCheckpointMs: checkpoint.start - control,
      checkpointMs: checkpoint.end - checkpoint.start,
      toSaveMs: requests[0] - checkpoint.end,
      receiptMs: receipts[0] - requests[0],
      domMs: clean - receipts[0],
      detectMs: detected - clean,
      pageMs: detected - control,
      frameGapMs: gap(frames),
      timerGapMs: gap(timers),
      pollGapMs: gap(polls),
      focused, visible
    }
    return { saveMs, saving }
  } finally {
    if (probe) {
      await probe.evaluate(p => p.dispose())
      await probe.dispose()
    }
  }
}
