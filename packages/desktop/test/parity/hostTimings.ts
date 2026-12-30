// tsx test/parity/hostTimings.ts <external directory> <exe> search|open|layout|save|render|render-host [windows] [option]
// For search, pass input or keyup (legacy default). For save, pass saves per document and optionally --vsync.
// render uses an ordinary release. All other modes need parity-tests.
// Diagnostic only. These measurements never feed into the migration score.
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import type { Page } from 'playwright'
import { openBenchmarkFile, settle, showBenchmarkTabs, state, until } from './editor'
import { examples, exercise as exerciseDocument, fixture as documentFixture, observeOpening } from './muyaBench'
import { sha256 } from './muyaComparison'
import { measureSave } from './saveTimings'
import { fixture as searchFixture, openSearch, run as search } from './search'
import { markWindowsProfile, startPortable } from './webview'
import { observeVSync, type VSyncTrace } from './webviewTrace'

type Host = Awaited<ReturnType<typeof startPortable>>
type Marks = Record<string, number>
const ordered = (marks: Marks, order: string[]) => {
  for (const [i, key] of order.entries()) {
    assert(Number.isFinite(marks[key]), 'Missing timestamp ' + key)
    if (i) assert(marks[key] >= marks[order[i - 1]], 'Unexpected order at ' + key)
  }
}

// Rust Instant and performance.now() have different origins. Each sync
// marker lies between the page request and its resolution. Keep the full
// uncertainty interval, including one tick of the WebView timer.
const connect = async({ page, child }: Host) => {
  const records: { id: string; stage: string; ms: number }[] = []
  const pipe = createInterface({ input: child.stderr })
  pipe.on('line', line => {
    const match = /^mdre-timing (\S+) (\w+) (\d+)$/.exec(line)
    if (match) records.push({ id: match[1], stage: match[2], ms: Number(match[3]) / 1000 })
  })
  const take = async(id: string, count: number) => {
    const deadline = Date.now() + 3000
    for (;;) {
      const rows = records.filter(r => r.id === id)
      if (rows.length >= count) {
        assert.equal(rows.length, count, 'Extra timing markers for ' + id)
        return rows
      }
      assert(Date.now() < deadline, 'Missing ' + id + ' markers. Check the parity-tests build and MDRE_TEST_TIMINGS.')
      await delay(10)
    }
  }
  const bounds = await page.evaluate(async() => {
    const stamps = []
    for (let i = 0; i < 16; i++) {
      const start = performance.now()
      await window.electron.ipcRenderer.invoke('mt::boot-info-async')
      stamps.push([start, performance.now()])
    }
    return stamps
  })
  const anchors = await take('clock', bounds.length)
  const low = Math.max(...anchors.map(({ ms }, i) => bounds[i][0] - ms)) - 0.1
  const high = Math.min(...anchors.map(({ ms }, i) => bounds[i][1] - ms)) + 0.1
  assert(low <= high, 'Clock intervals do not intersect')
  const align = (rows: typeof records, order: string[], extra: string[] = []) => {
    const result: Marks = Object.fromEntries(rows.map(({ stage, ms }) => [stage, ms + (low + high) / 2]))
    assert.deepEqual(Object.keys(result).sort(), [...order, ...extra].sort())
    ordered(result, order)
    return result
  }
  const read = async(id: string, order: string[], extra: string[] = []) => {
    const result = align(await take(id, order.length + extra.length), order, extra)
    records.splice(0, records.length)
    return result
  }
  const readSave = async() => {
    const order = ['entry', 'begin', 'write', 'written', 'persisted', 'reply']
    const saveEvents = await take('save', order.length)
    const save = align(saveEvents, order)
    // The session also checkpoints on a timer. Its queue is serial. Only
    // the last completed request before this save belongs to the shortcut.
    const steps = ['entry', 'apply', 'stored', 'reply']
    const last = records.filter(row => row.id === 'checkpoint' && row.ms <= saveEvents[0].ms).slice(-steps.length)
    const checkpoint = align(last, steps)
    records.splice(0, records.length)
    return { checkpoint, save }
  }
  return { read, readSave, uncertaintyMs: (high - low) / 2 }
}
type Clock = Awaited<ReturnType<typeof connect>>

const observeSearch = async(page: Page) => page.evaluateHandle(() => {
  const field = document.querySelector<HTMLInputElement>('.command-palette input.search')
  const panel = document.querySelector('.command-palette')
  if (!field || !panel) throw new Error('Missing quick open')
  const api = window.ripgrep
  const start = api.start
  const stamps: Marks = {}
  const data = { id: '', count: 0, cancelled: false, stamps }
  const controller = new AbortController()
  const { signal } = controller
  field.addEventListener('keydown', event => {
    if (event.key === 'z') stamps.down = performance.now()
  }, { capture: true, signal })
  field.addEventListener('input', event => {
    if (event instanceof InputEvent && event.data === 'z') stamps.input = performance.now()
  }, { capture: true, signal })
  field.addEventListener('keyup', event => {
    if (event.key === 'z') stamps.up = performance.now()
  }, { capture: true, signal })
  // A replacement query may also start a scan for the previous text.
  // Match the final keydown, searchId and the UI's final request.
  api.start = request => {
    const { searchId } = request as { searchId: string }
    stamps.request = performance.now()
    data.id = searchId
    data.count = 0
    data.cancelled = false
    for (const key of ['ack', 'first', 'terminal', 'dom']) delete stamps[key]
    const pending = start(request)
    void pending.then(reply => {
      if (data.id === searchId && reply.searchId === searchId) stamps.ack = performance.now()
    })
    return pending
  }
  const [current] = [(message: unknown) => data.id && (message as { searchId: string }).searchId === data.id]
  const stop = [
    api.onMatch(message => {
      if (!current(message)) return
      stamps.first ??= performance.now()
      data.count++
    }),
    api.onDone(message => { if (current(message)) stamps.terminal = performance.now() }),
    api.onCancelled(message => {
      if (!current(message)) return
      data.cancelled = true
      stamps.terminal = performance.now()
    })
  ]
  const dom = new MutationObserver(() => {
    if (!stamps.terminal || stamps.dom) return
    if (!panel.querySelector('.command-item, .no-results')) return
    stamps.dom = performance.now()
  })
  dom.observe(panel, { childList: true, subtree: true })
  return {
    data,
    finish() {
      api.start = start
      controller.abort()
      stop.forEach(off => off())
      dom.disconnect()
    }
  }
})

const searchRows = async(page: Page, clock: Clock, names: string[], round: number, trigger: 'input' | 'keyup') => {
  await openSearch(page)
  await page.locator('.command-palette input.search').waitFor()
  // Rotate the first query between windows. Within a window repeat the same
  // order so each query has two later observations in the same position.
  const queries = ['some', 'none', 'limited', 'replaced'] as const
  const offset = round % queries.length
  const order = [...queries.slice(offset), ...queries.slice(0, offset)]
  const rows = []
  for (let cycle = 0; cycle < 3; cycle++) {
    for (const query of order) {
      const probe = await observeSearch(page)
      const visibility: Marks = {}
      const result = await search(page, 'quick', query, names, 100, markers => { Object.assign(visibility, markers) })
      await probe.evaluate(async({ data }) => {
        const deadline = performance.now() + 3000
        while (!data.stamps.ack && performance.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10))
      })
      const { id, count, cancelled, stamps: p } = await probe.evaluate(({ data, finish }) => {
        finish()
        return data
      })
      await probe.dispose()
      assert.match(id, /^rg-\d{13}-\d+$/)
      assert.equal(count, query === 'limited' ? 31 : result.count)
      assert.equal(cancelled, query === 'limited')
      Object.assign(p, visibility)
      const origin = trigger === 'input' ? 'input' : 'up'
      ordered(p, ['down', 'start', 'input', 'up'])
      ordered(p, [origin, 'request', ...(count ? ['first'] : []), 'terminal', 'dom', 'detected', 'frame', 'visible'])
      ordered(p, ['request', 'ack'])
      assert(p.request - p[origin] >= 95, 'Missing debounce after ' + trigger)
      const h = await clock.read(id, ['entry', 'authorize', 'authorized', 'spawn', 'worker', 'scan',
        ...(count ? ['first'] : []), 'terminal'], ['reply'])
      ordered(h, ['spawn', 'reply'])
      // Neither first match nor completion is required to wait for the start reply.
      assert(h.entry >= p.request - clock.uncertaintyMs && h.reply <= p.ack + clock.uncertaintyMs)
      if (count) assert(h.first <= p.first + clock.uncertaintyMs)
      assert(h.terminal <= p.terminal + clock.uncertaintyMs)
      rows.push({
        cycle, query, id, count, host: h, page: p,
        durations: {
          keyToInputMs: p.input - p.start, inputToUpMs: p.up - p.input,
          waitMs: p.request - p[origin], ingressMs: h.entry - p.request, dispatchMs: h.authorize - h.entry,
          authorizeMs: h.authorized - h.authorize, registerMs: h.spawn - h.authorized,
          workerMs: h.worker - h.spawn, scannerMs: h.scan - h.worker, scanToEndMs: h.terminal - h.scan,
          ...(count ? { scanToFirstMs: h.first - h.scan, firstDeliveryMs: p.first - h.first } : {}),
          hostReplyMs: h.reply - h.entry, returnMs: p.ack - h.reply, ackMs: p.ack - p.request,
          terminalMs: p.terminal - p.request, deliveryMs: p.terminal - h.terminal,
          domMs: p.dom - p.terminal, detectionMs: p.detected - p.dom,
          firstFrameMs: p.frame - p.detected, nextFrameMs: p.visible - p.frame,
          frameWaitMs: p.visible - p.dom, totalMs: result.elapsed
        }
      })
    }
  }
  return rows
}

// Native endpoint reads can synchronously lay out a newly mounted document.
// Time only the reads made by the editor. An extra read here would change
// which operation has to wait for layout. Never keep DOM nodes in the report.
const observeAnchorReads = async(page: Page) => {
  const trace = await page.evaluateHandle(() => {
    const selection = document.getSelection()
    const read = Object.getOwnPropertyDescriptor(Selection.prototype, 'anchorNode')?.get
    if (!selection || !read || Object.hasOwn(selection, 'anchorNode')) throw new Error('Unexpected selection')
    const reads: { start: number; end: number; empty: boolean; visible: boolean; focused: boolean }[] = []
    Object.defineProperty(selection, 'anchorNode', {
      configurable: true,
      get() {
        const start = performance.now()
        const node: Node | null = read.call(this)
        reads.push({
          start, end: performance.now(), empty: node === null,
          visible: document.visibilityState === 'visible', focused: document.hasFocus()
        })
        return node
      }
    })
    return { reads, selection }
  })
  return async() => {
    try {
      return await trace.evaluate(({ reads, selection }) => {
        if (!Reflect.deleteProperty(selection, 'anchorNode') || selection !== document.getSelection()) {
          throw new Error('Selection changed during observation')
        }
        return reads
      })
    } finally {
      await trace.dispose()
    }
  }
}

const correlateOpen = async(clock: Clock, p: Marks) => {
  const h = await clock.read('open', ['entry', 'locked', 'read', 'loaded', 'flushed', 'send', 'sent'])
  assert(h.entry >= p.request - clock.uncertaintyMs && h.send <= p.update + clock.uncertaintyMs)
  return {
    host: h,
    durations: {
      ingressMs: h.entry - p.request, dispatchAndLockMs: h.locked - h.entry,
      resolveMs: h.read - h.locked, readMs: h.loaded - h.read, flushMs: h.flushed - h.loaded,
      registerMs: h.send - h.flushed, sendMs: h.sent - h.send, toStoreMs: p.update - h.send
    }
  }
}

type OpenProbe = { mode: 'open' | 'layout' | 'render-host'; clock: Clock } | { mode: 'render' }

const openRows = async(page: Page, directory: string, round: number, options: OpenProbe) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const metrics = async(): Promise<Marks> => {
    const { metrics } = await cdp.send('Performance.getMetrics')
    return Object.fromEntries(metrics.map(m => [m.name, m.value]))
  }
  await showBenchmarkTabs(page)
  const standard = options.mode === 'render' || options.mode === 'render-host'
  if (standard) await delay(400)
  const rows = []
  for (const sample of examples(standard ? 'standard' : 'indent', round)) {
    const label = standard ? sample.size + '-' + sample.label : sample.label
    const file = join(directory, label + '.md')
    const { content } = documentFixture(sample)
    writeFileSync(file, content, { flag: 'wx' })
    const collect = await observeOpening(page)
    const collectReads = options.mode === 'layout' ? await observeAnchorReads(page) : undefined
    const before = await metrics()
    const start = performance.now()
    const probe = await page.evaluateHandle(({ path, standard, hasItems }) => {
      const marks: Marks = {}
      const ipc = window.electron.ipcRenderer
      // The editor subscribed before this probe. It can parse and mount
      // synchronously before our document-opened listener is called.
      type Store = { $onAction(handler: (action: { name: string }) => void): () => void }
      const app = document.getElementById('app') as unknown as {
        __vue_app__: { config: { globalProperties: { $pinia: { _s: Map<string, Store> } } } }
      }
      const editor = app.__vue_app__.config.globalProperties.$pinia._s.get('editor')
      if (!editor) throw new Error('Missing editor store')
      const off = editor.$onAction(({ name }) => {
        if (name !== 'UPDATE_CURRENT_FILE') return
        marks.update = performance.now()
        off()
      })
      ipc.once('mt::state::document-opened', () => { marks.opened = performance.now() })
      const container = document.querySelector('.editor-component')
      if (!container) throw new Error('Missing editor')
      const observer = new MutationObserver(() => {
        if (!marks.opened || !container.querySelector(hasItems ? 'li' : '.mu-paragraph-content')) return
        observer.disconnect()
        marks.dom = performance.now()
        // Force the first outstanding layout explicitly in this diagnostic.
        marks.height = container.scrollHeight
        marks.layout = performance.now()
        requestAnimationFrame(() => {
          marks.frame = performance.now()
          requestAnimationFrame(() => { marks.second = performance.now() })
        })
        if (standard) setTimeout(() => { marks.timer = performance.now() }, 0)
      })
      observer.observe(container, { childList: true, subtree: true })
      marks.visible = Number(!document.hidden)
      marks.focused = Number(document.hasFocus())
      marks.request = performance.now()
      ipc.send('mt::open-file', path, {})
      return marks
    }, { path: file, standard, hasItems: sample.items > 0 })
    const dispatched = performance.now()
    await page.waitForFunction(n =>
      document.querySelectorAll('.editor-component .mu-paragraph-content').length === n,
    sample.size - 1 + (sample.paragraphs ?? Math.max(1, sample.items)))
    const counted = performance.now()
    await settle(page)
    const settled = performance.now()
    const after = await metrics()
    const reads = await collectReads?.()
    const rendering: Marks = {}
    for (const key of ['LayoutDuration', 'RecalcStyleDuration', 'LayoutCount', 'RecalcStyleCount']) {
      const delta = after[key] - before[key]
      assert(Number.isFinite(delta) && delta >= 0, 'Invalid render counters for ' + key)
      rendering[key] = delta
    }
    // A delayed timer must not extend the measured opening interval.
    if (standard) await page.waitForFunction(marks => Number.isFinite(marks.timer), probe)
    const p = await probe.jsonValue()
    await probe.dispose()
    let times: number[] = []
    const opening = await collect(marks => { times = marks })
    const first = reads?.find(read => read.start >= times[7] && read.end <= p.dom)
    for (const read of reads ?? []) {
      assert(Number.isFinite(read.start) && Number.isFinite(read.end) && read.end >= read.start)
    }
    ordered(p, ['request', 'update', 'opened', 'dom', 'layout', 'frame', 'second'])
    assert(p.height > 0 && times[0] >= p.update && p.dom >= times[7], JSON.stringify({ p, times }))
    if (standard) ordered(p, ['layout', 'timer'])
    const correlated = options.mode === 'render' ? undefined : await correlateOpen(options.clock, p)
    const active = await state(page)
    assert.equal(active.name, file)
    assert.equal(active.text, content)
    assert(!active.dirty)
    assert.equal(await page.locator('.editor-component li').count(), sample.items)
    assert.equal(readFileSync(file, 'utf8'), content)
    rows.push({
      label, host: correlated?.host, page: p, times, rendering, anchorReads: reads,
      durations: {
        // These three waits run in the driver. Keep the page clock separate.
        dispatchMs: dispatched - start, waitForBlocksMs: counted - dispatched,
        settleMs: settled - counted, elapsedMs: settled - start,
        ...correlated?.durations, requestToUpdateMs: p.update - p.request,
        beforeParseMs: times[0] - p.update, ...opening, parseToMountMs: times[2] - times[1], afterMountMs: p.dom - times[7],
        timerMs: standard ? p.timer - p.layout : undefined,
        firstAnchorMs: first ? first.end - first.start : undefined,
        styleMs: rendering.RecalcStyleDuration * 1000, layoutMs: rendering.LayoutDuration * 1000,
        remainingLayoutMs: p.layout - p.dom, firstFrameMs: p.frame - p.layout, nextFrameMs: p.second - p.frame,
        totalMs: p.second - p.request
      }
    })
  }
  await cdp.detach()
  return rows
}

const correlateSave = async(clock: Clock, row: Awaited<ReturnType<typeof measureSave>>) => {
  const p = row.saving
  assert(p)
  const { checkpoint, save } = await clock.readSave()
  const checkpointStart = p.controlAt + p.toCheckpointMs
  const checkpointEnd = checkpointStart + p.checkpointMs
  const request = checkpointEnd + p.toSaveMs
  const receipt = request + p.receiptMs
  const { uncertaintyMs } = clock
  assert(checkpoint.entry >= checkpointStart - uncertaintyMs && checkpoint.reply <= checkpointEnd + uncertaintyMs,
    'Checkpoint markers do not match the measured request')
  assert(save.entry >= request - uncertaintyMs && save.reply <= receipt + uncertaintyMs,
    'Save markers do not match the measured request')
  assert(checkpoint.reply <= save.entry)
  return {
    saveMs: row.saveMs, page: p, checkpoint, save,
    durations: {
      checkpointIngressMs: checkpoint.entry - checkpointStart,
      decodeAndLockMs: checkpoint.apply - checkpoint.entry,
      applyMs: checkpoint.stored - checkpoint.apply,
      checkpointFinishMs: checkpoint.reply - checkpoint.stored,
      checkpointReturnMs: checkpointEnd - checkpoint.reply,
      saveIngressMs: save.entry - request,
      dispatchMs: save.begin - save.entry,
      prepareMs: save.write - save.begin,
      writeMs: save.written - save.write,
      persistMs: save.persisted - save.written,
      saveFinishMs: save.reply - save.persisted,
      saveReturnMs: receipt - save.reply
    }
  }
}

const saveRows = async(
  page: Page, clock: Clock, directory: string, round: number, savesPerDocument: number, vsync?: VSyncTrace
) => {
  await showBenchmarkTabs(page)
  await delay(400)
  const rows = []
  const reopen = new Map<string, string>()
  for (const sample of examples('item-fences', round)) {
    // Limit each GPU trace to one document. Long runs can overflow the
    // browser trace buffer. Stop tracing only between measurements.
    const stop = vsync ? await observeVSync(page) : undefined
    const row = await exerciseDocument(page, directory, sample, '--save')
    const { label } = sample
    rows.push({ label, index: 0, sha256: row.sha256, ...await correlateSave(clock, row) })
    if (savesPerDocument > 1) {
      // Keep typing at the caret from the first measured save. Never use a
      // per-window delay to aim for or avoid a particular animation frame.
      const file = join(directory, row.name + '.md')
      let expected = readFileSync(file, 'utf8')
      for (let index = 1; index < savesPerDocument; index++) {
        const char = ['📝', '甲', 'a', '乙'][index % 4]
        await page.keyboard.insertText(char)
        expected = expected.replace('\n', char + '\n')
        await page.waitForFunction(() => !!document.querySelector('.tabs-container li.active.unsaved'))
        const before = await state(page)
        assert(before.dirty && before.name === file && before.text === expected, 'Unexpected edit before repeated save')
        const timing = await measureSave(page, expected, true)
        const result = await correlateSave(clock, timing)
        const after = await state(page)
        assert(!after.dirty && after.name === file && after.text === expected, 'Stale editor after repeated save')
        assert(readFileSync(file, 'utf8') === expected, 'Saved document does not contain every edit')
        rows.push({ label, index, sha256: sha256(file), ...result })
      }
      reopen.set(file, expected)
    }
    if (vsync && stop) {
      const trace = await stop()
      vsync.driftMs = Math.max(vsync.driftMs, Math.abs(trace.driftMs))
      vsync.queries.push(...trace.queries)
    }
  }
  // Keep other documents open so closing a tab never closes the last window.
  for (const [file, text] of reopen) {
    await openBenchmarkFile(page, file)
    await until(page, 'select saved tab', s => s.name === file && !s.dirty && s.text === text)
    await page.keyboard.press('Control+w')
    await until(page, 'close saved tab', s => !s.tabs.includes(file))
    await openBenchmarkFile(page, file)
    await until(page, 'reopen all edits', s => s.name === file && !s.dirty && s.text === text)
    await page.locator('.editor-component .mu-paragraph-content').first().waitFor()
    assert.equal(await page.locator('.editor-component .mu-paragraph-content').first().innerText(), text.slice(0, text.indexOf('\n')))
    assert.equal(await page.locator('.mu-editor li pre.mu-fenced-code').count(), 1)
  }
  return rows
}

const main = async() => {
  const args = process.argv.slice(2)
  const traceVSync = args.at(-1) === '--vsync'
  if (traceVSync) args.pop()
  const [output, exe, mode, repeats = '8', option, ...rest] = args
  assert(isAbsolute(output) && isAbsolute(exe) && !rest.length)
  assert(!traceVSync || mode === 'save')
  assert(mode === 'search' || mode === 'open' || mode === 'layout' || mode === 'save' ||
    mode === 'render' || mode === 'render-host')
  assert(option === undefined || mode === 'save' || (mode === 'search' && (option === 'input' || option === 'keyup')))
  const searchTrigger = option === 'input' ? 'input' : 'keyup'
  const savesPerDocument = mode === 'save' ? Number(option ?? 1) : 1
  assert(Number.isSafeInteger(savesPerDocument) && savesPerDocument > 0)
  const local = relative(resolve('../..'), output)
  assert(isAbsolute(local) || local.startsWith('..' + sep))
  const rounds = Number(repeats)
  assert(Number.isSafeInteger(rounds) && rounds > 0)
  mkdirSync(output, { recursive: true })
  const root = mkdtempSync(join(output, 'host-' + mode + (traceVSync ? '-vsync-' : '-')))
  console.log(root)
  const project = join(root, 'project')
  const names = mode === 'search' ? searchFixture(project, 1000) : []
  const report = {
    mode, rounds, savesPerDocument: mode === 'save' ? savesPerDocument : undefined,
    searchTrigger: mode === 'search' ? searchTrigger : undefined,
    sha256: sha256(exe), windows: [] as unknown[]
  }
  if (mode !== 'render') process.env.MDRE_TEST_TIMINGS = '1'
  for (let round = 0; round < rounds; round++) {
    const profile = join(root, String(round))
    mkdirSync(profile)
    markWindowsProfile(profile)
    writeFileSync(join(profile, 'preferences.json'), JSON.stringify({
      language: mode === 'save' ? 'zh-CN' : 'en',
      autoSave: false, openFolderInNewWindow: false, openFilesInNewWindow: false
    }))
    const host = await startPortable(exe, 'tauri', profile, mode === 'search' ? [project] : [])
    const { page } = host
    const errors: string[] = []
    page.on('pageerror', e => errors.push(e.message))
    try {
      const clock = mode === 'render' ? undefined : await connect(host)
      if (mode === 'save' || mode === 'render' || mode === 'render-host') {
        const screen = await page.context().newCDPSession(page)
        await screen.send('Emulation.setDeviceMetricsOverride', {
          width: 1200, height: 800, deviceScaleFactor: 1, mobile: false
        })
      }
      const viewport = await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio])
      const vsync: VSyncTrace | undefined = traceVSync ? { driftMs: 0, queries: [] } : undefined
      let samples
      if (mode === 'render') samples = await openRows(page, profile, round, { mode })
      else if (!clock) throw new Error('Missing host clock')
      else if (mode === 'search') samples = await searchRows(page, clock, names, round, searchTrigger)
      else if (mode === 'save') samples = await saveRows(page, clock, profile, round, savesPerDocument, vsync)
      else samples = await openRows(page, profile, round, { mode, clock })
      assert.deepEqual(errors, [])
      assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]), viewport)
      report.windows.push({ round, viewport, uncertaintyMs: clock?.uncertaintyMs, samples, vsync })
      console.log(round, samples.length, 'samples', clock ? 'clock uncertainty ±' + clock.uncertaintyMs + ' ms' : 'page only')
      writeFileSync(join(root, 'timings.json'), JSON.stringify(report, null, 2))
    } finally {
      await host.close()
    }
  }
  console.log('PASS', mode, rounds, 'windows')
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
